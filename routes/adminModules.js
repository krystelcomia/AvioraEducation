const express = require('express');
const crypto = require('crypto');
const { buildCertificatePdfBuffer } = require('../utils/pdfGenerator');

module.exports = function createAdminModulesRouter(deps) {
  const {
    db,
    resolveConversationId,
    syncRemoteMessageRecord,
    bcrypt,
    fs,
    path,
    uploadsDir,
    upload,
    authenticateToken,
    requireRole,
    sendNotification,
    flushPendingEmails,
    isUserOnline,
    getPublicAppBaseUrl,
    isVercel,
    emitRealtimeMessage,
    approveSubscriptionByAdmin,
    rejectSubscriptionByAdmin,
    reconcileStudentSubscriptions,
    resolveEffectiveUserAvatarUrl,
    applyResolvedAvatarOnRows
  } = deps;

  const resolveAvatar = typeof resolveEffectiveUserAvatarUrl === 'function'
    ? resolveEffectiveUserAvatarUrl
    : (u) => (u ? u.avatar_url : null);
  const applyAvatarOnRows = typeof applyResolvedAvatarOnRows === 'function'
    ? applyResolvedAvatarOnRows
    : (rows) => rows;

  const router = express.Router();

  // ==========================================
  // SHARED HELPERS & RBAC
  // ==========================================
  function safeJsonParse(str, fallback = null) {
    if (!str) return fallback;
    if (typeof str === 'object') return str;
    try {
      return JSON.parse(str);
    } catch (e) {
      return fallback;
    }
  }

  function csvEscape(val) {
    const s = val == null ? '' : String(val);
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function logAdminActivity(req, { module, action, targetType = null, targetId = null, details = '' }) {
    try {
      const actor = req?.user || {};
      db.prepare(`
        INSERT INTO admin_activity_logs (actor_id, actor_name, actor_email, actor_role, module, action, target_type, target_id, details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        actor.id || null,
        actor.name || 'System Admin',
        actor.email || '',
        actor.role || 'admin',
        String(module || 'general'),
        String(action || 'update'),
        targetType ? String(targetType) : null,
        targetId != null ? String(targetId) : null,
        String(details || '').slice(0, 1000)
      );
    } catch (err) {
      console.warn('Activity log notice:', err.message);
    }
  }

  function getEmployeeRecordForUser(userId) {
    if (!userId) return null;
    try {
      const emp = db.prepare(`
        SELECT e.*, u.name, u.email, u.role as user_role, u.status as user_status, u.avatar_url, u.phone
        FROM employees e
        JOIN users u ON e.user_id = u.id
        WHERE e.user_id = ?
      `).get(userId);
      if (!emp) return null;
      return {
        ...emp,
        permissions: safeJsonParse(emp.permissions_json, [])
      };
    } catch (e) {
      return null;
    }
  }

  function requireModuleAccess(moduleKey) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      if (req.user.role === 'admin') {
        return next();
      }
      if (req.user.role === 'employee') {
        const emp = getEmployeeRecordForUser(req.user.id);
        if (emp) {
          const isReadOnly = req.method === 'GET' || req.method === 'HEAD';
          if (emp.user_status !== 'active' && !isReadOnly) {
            return res.status(403).json({ error: `Your employee account is ${emp.user_status}. Active operations are disabled.` });
          }
          const perms = Array.isArray(emp.permissions) ? emp.permissions : [];
          if (perms.includes('all') || perms.includes(moduleKey)) {
            req.employeeProfile = emp;
            return next();
          }
        }
      }
      return res.status(403).json({ error: 'Access denied. Administrator or authorized employee permission required.' });
    };
  }

  function getDefaultSetupConfig() {
    return {
      siteName: 'Aviora Education',
      tagline: 'Your Potential. Your Path. Your Future.',
      description: 'Aviora Education is a next-generation academic mentorship platform dedicated to student excellence, personalized tutoring, and educator empowerment.',
      logoUrl: '/assets/logo.png?v=3',
      wordmarkUrl: '/assets/wordmark.png?v=1',
      contactEmail: 'avioracompany28@gmail.com',
      supportPhone: '+1 (800) 555-AVIO',
      officeAddress: 'Global Online Campus & Academic Center',
      instagramHandle: 'avioraeducationph',
      facebookName: 'Aviora Education',
      xHandle: 'AvioraEducation',
      tiktokHandle: 'avioraeducation',
      announcementEnabled: false,
      announcementText: '',
      announcementType: 'info',
      defaultTimezone: 'America/New_York',
      defaultCurrency: 'USD',
      allowStudentSignup: true,
      allowTutorSignup: true,
      trialEnabled: true,
      maintenanceMode: false,
      learningCategories: [
        'STEM & Mathematics',
        'Sciences & Pre-Med',
        'Computer Science & AI',
        'Humanities & Writing',
        'Languages & ESL',
        'Arts & Creative Studio',
        'Test Preparation'
      ],
      subjects: [
        'AP Calculus AB/BC',
        'Physics Mechanics',
        'Organic Chemistry',
        'Python Programming',
        'College Admissions Essays',
        'Algebra & Geometry',
        'Biology & Life Sciences',
        'English & Literature'
      ],
      termsTitle: 'Aviora Education Terms of Service',
      termsContent: '',
      privacyTitle: 'Aviora Education Privacy Policy',
      privacyContent: ''
    };
  }

  function getSetupConfig() {
    const defaults = getDefaultSetupConfig();
    try {
      const row = db.prepare("SELECT value, updated_at FROM platform_settings WHERE key = 'aviora_setup_config'").get();
      if (!row || !row.value) return { ...defaults, updated_at: null };
      const parsed = safeJsonParse(row.value, {});
      return {
        ...defaults,
        ...(parsed || {}),
        learningCategories: Array.isArray(parsed?.learningCategories) ? parsed.learningCategories : defaults.learningCategories,
        subjects: Array.isArray(parsed?.subjects) ? parsed.subjects : defaults.subjects,
        updated_at: row.updated_at || null
      };
    } catch (e) {
      return { ...defaults, updated_at: null };
    }
  }

  function saveSetupConfig(partial = {}) {
    const current = getSetupConfig();
    delete current.updated_at;
    const next = { ...current };

    const strFields = [
      'siteName', 'tagline', 'description', 'logoUrl', 'wordmarkUrl',
      'contactEmail', 'supportPhone', 'officeAddress',
      'instagramHandle', 'facebookName', 'xHandle', 'tiktokHandle',
      'announcementText', 'announcementType', 'defaultTimezone', 'defaultCurrency',
      'termsTitle', 'termsContent', 'privacyTitle', 'privacyContent'
    ];
    for (const k of strFields) {
      if (Object.prototype.hasOwnProperty.call(partial, k) && partial[k] !== undefined) {
        next[k] = String(partial[k] == null ? '' : partial[k]).trim();
      }
    }

    const boolFields = ['announcementEnabled', 'allowStudentSignup', 'allowTutorSignup', 'trialEnabled', 'maintenanceMode'];
    for (const k of boolFields) {
      if (Object.prototype.hasOwnProperty.call(partial, k)) {
        next[k] = Boolean(partial[k]);
      }
    }

    if (Array.isArray(partial.learningCategories)) {
      next.learningCategories = partial.learningCategories.map(s => String(s).trim()).filter(Boolean);
    }
    if (Array.isArray(partial.subjects)) {
      next.subjects = partial.subjects.map(s => String(s).trim()).filter(Boolean);
    }

    db.prepare(`
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES ('aviora_setup_config', ?, CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
    `).run(JSON.stringify(next));

    return getSetupConfig();
  }

  function generateCertificateCode() {
    const d = new Date();
    const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    return `AVI-CERT-${ymd}-${rand}`;
  }

  function getRecipientsForRole(targetRole) {
    const roleKey = String(targetRole || 'all').toLowerCase().trim();
    const activeUsers = db.prepare("SELECT id, name, email, role FROM users WHERE status = 'active'").all();
    if (roleKey === 'student' || roleKey === 'students') {
      return activeUsers.filter(u => u.role === 'student');
    }
    if (roleKey === 'tutor' || roleKey === 'tutors' || roleKey === 'teacher' || roleKey === 'teachers') {
      return activeUsers.filter(u => u.role === 'tutor' || u.role === 'teacher');
    }
    if (roleKey === 'employee' || roleKey === 'employees') {
      return activeUsers.filter(u => u.role === 'employee' || u.role === 'admin');
    }
    return activeUsers;
  }

  async function dispatchAnnouncementCampaign(campaignId, baseUrl = null) {
    const campaign = db.prepare('SELECT * FROM admin_announcements WHERE id = ?').get(campaignId);
    if (!campaign || campaign.status === 'cancelled') return { delivered: 0, targeted: 0 };

    const recipients = getRecipientsForRole(campaign.target_role);
    let delivered = 0;
    for (const u of recipients) {
      const nid = sendNotification(
        u.id,
        campaign.title,
        campaign.message,
        campaign.category || 'announcement',
        campaign.link || '#home',
        { baseUrl }
      );
      if (nid) {
        delivered++;
        try {
          db.prepare('UPDATE notifications SET campaign_id = ? WHERE id = ?').run(campaign.id, nid);
        } catch (e) {}
      }
    }

    db.prepare(`
      UPDATE admin_announcements
      SET status = 'sent',
          sent_at = CURRENT_TIMESTAMP,
          target_count = ?,
          delivered_count = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(recipients.length, delivered, campaign.id);

    if (isVercel && typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(2500); } catch (e) {}
    }

    return { targeted: recipients.length, delivered };
  }

  async function dispatchDueScheduledAnnouncements(baseUrl = null) {
    try {
      const nowIso = new Date().toISOString();
      const scheduled = db.prepare("SELECT * FROM admin_announcements WHERE status = 'scheduled' AND scheduled_for IS NOT NULL").all();
      let dispatchedCount = 0;
      for (const c of scheduled) {
        const dueMs = Date.parse(c.scheduled_for);
        if (!Number.isNaN(dueMs) && dueMs <= Date.parse(nowIso)) {
          await dispatchAnnouncementCampaign(c.id, baseUrl);
          dispatchedCount++;
        }
      }
      return dispatchedCount;
    } catch (e) {
      return 0;
    }
  }

  // ==========================================
  // PUBLIC & STUDENT / INTEGRATED ENDPOINTS
  // ==========================================

  // Public Platform Setup (Reflected cleanly on Website Header/Footer/Terms/Subjects)
  router.get('/api/public/setup', (req, res) => {
    try {
      const cfg = getSetupConfig();
      res.json({ success: true, setup: cfg });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch platform setup configuration.' });
    }
  });

  // Public Subscription Plans (Reflected cleanly on Pricing Grid & Student Subscriptions)
  router.get('/api/public/subscription-plans', (req, res) => {
    try {
      const includeInactive = req.query.include_inactive === '1';
      const rows = db.prepare(`
        SELECT * FROM subscription_plans
        ${includeInactive ? '' : 'WHERE is_active = 1'}
        ORDER BY sort_order ASC, id ASC
      `).all();

      const plans = rows.map(p => ({
        ...p,
        features: safeJsonParse(p.features_json, []),
        is_trial: Number(p.is_trial) === 1,
        is_popular: Number(p.is_popular) === 1,
        is_suggested: Number(p.is_suggested) === 1,
        is_active: Number(p.is_active) === 1
      }));

      res.json({ success: true, plans });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load subscription plans.' });
    }
  });

  // Public & Authenticated Certificate Verification by Unique ID
  router.get('/api/certifications/verify/:code', (req, res) => {
    try {
      const code = String(req.params.code || '').trim();
      if (!code) {
        return res.status(400).json({ error: 'Certificate ID is required.' });
      }
      const cert = db.prepare(`
        SELECT c.*, u.name as student_name, u.avatar_url as student_avatar
        FROM student_certifications c
        JOIN users u ON c.student_id = u.id
        WHERE LOWER(c.certificate_code) = LOWER(?)
      `).get(code);

      if (!cert) {
        return res.status(404).json({
          valid: false,
          status: 'not_found',
          error: 'No Aviora Education certificate found matching that verification ID.'
        });
      }

      const setup = getSetupConfig();
      res.json({
        valid: cert.status === 'issued',
        status: cert.status,
        certificate: {
          id: cert.id,
          certificate_code: cert.certificate_code,
          student_name: cert.student_name,
          course_title: cert.course_title,
          program_type: cert.program_type,
          completion_date: cert.completion_date,
          issued_at: cert.issued_at,
          issuer_name: cert.issuer_name || setup.siteName,
          status: cert.status,
          revocation_reason: cert.status === 'revoked' ? cert.revocation_reason : null
        }
      });
    } catch (e) {
      res.status(500).json({ error: 'Certificate verification failed.' });
    }
  });

  // Download Certificate PDF (Authorized Student owner for issued certs OR Admin/Permitted Employee)
  router.get('/api/certifications/:id/pdf', authenticateToken, (req, res) => {
    try {
      const cert = db.prepare(`
        SELECT c.*, u.name as student_name, u.email as student_email
        FROM student_certifications c
        JOIN users u ON c.student_id = u.id
        WHERE c.id = ?
      `).get(req.params.id);

      if (!cert) {
        return res.status(404).json({ error: 'Certificate not found.' });
      }

      const isAdminOrStaff = req.user.role === 'admin' || (req.user.role === 'employee' && getEmployeeRecordForUser(req.user.id)?.permissions?.some(p => p === 'all' || p === 'certifications'));
      const isOwningStudent = req.user.role === 'student' && Number(cert.student_id) === Number(req.user.id);

      if (!isAdminOrStaff && !isOwningStudent) {
        return res.status(403).json({ error: 'You do not have permission to download this certificate.' });
      }
      if (isOwningStudent && cert.status !== 'issued') {
        return res.status(403).json({ error: 'Only issued certificates can be downloaded.' });
      }

      const setup = getSetupConfig();
      const pdfBuf = buildCertificatePdfBuffer(cert, setup);
      const safeFile = String(cert.certificate_code || 'Aviora-Certificate').replace(/[^a-zA-Z0-9_-]/g, '_');

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="Aviora-Certificate-${safeFile}.pdf"`);
      res.setHeader('Content-Length', pdfBuf.length);
      return res.send(pdfBuf);
    } catch (err) {
      console.error('Certificate PDF error:', err);
      return res.status(500).json({ error: 'Failed to generate certificate PDF.' });
    }
  });

  // Student Portal: Earned Certifications, Requests & Approved Achievements
  router.get('/api/student/certifications', authenticateToken, requireRole('student'), (req, res) => {
    try {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      const studentId = req.user.id;
      const certifications = db.prepare(`
        SELECT c.*, u.name as student_name
        FROM student_certifications c
        JOIN users u ON c.student_id = u.id
        WHERE c.student_id = ?
        ORDER BY COALESCE(c.issued_at, c.created_at) DESC, c.id DESC
      `).all(studentId);

      const completedCourses = db.prepare(`
        SELECT subject, COUNT(*) as completed_lessons, MAX(requested_date) as last_lesson_date
        FROM tutoring_requests
        WHERE student_id = ? AND status = 'completed'
        GROUP BY subject
        ORDER BY last_lesson_date DESC
      `).all(studentId);

      const achievements = db.prepare(`
        SELECT id, title, category, category_label, award, summary, reflection, materials, image_data, supporting_doc_url, supporting_doc_name, mentor_name, status, is_featured, created_at
        FROM student_achievements
        WHERE student_id = ? AND status = 'approved'
        ORDER BY COALESCE(reviewed_at, created_at) DESC, id DESC
      `).all(studentId);

      res.json({
        success: true,
        certifications,
        completedCourses,
        achievements
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch student certifications.' });
    }
  });

  router.post('/api/student/certifications/request', authenticateToken, requireRole('student'), (req, res) => {
    try {
      const studentId = req.user.id;
      const { course_title, program_type = 'Course Completion', completion_date } = req.body || {};
      const cleanTitle = String(course_title || '').trim();
      if (!cleanTitle) {
        return res.status(400).json({ error: 'Please specify the course or program title for certification.' });
      }

      const duplicate = db.prepare(`
        SELECT id, status FROM student_certifications
        WHERE student_id = ? AND LOWER(course_title) = LOWER(?) AND status IN ('pending', 'issued')
      `).get(studentId, cleanTitle);
      if (duplicate) {
        return res.status(409).json({
          error: duplicate.status === 'issued'
            ? 'You have already been issued a certificate for this course.'
            : 'A certification request for this course is already pending review.'
        });
      }

      const code = generateCertificateCode();
      const compDate = (completion_date && String(completion_date).trim()) || new Date().toISOString().slice(0, 10);
      const ins = db.prepare(`
        INSERT INTO student_certifications (certificate_code, student_id, course_title, program_type, completion_date, status, request_source)
        VALUES (?, ?, ?, ?, ?, 'pending', 'student')
      `).run(code, studentId, cleanTitle, String(program_type || 'Course Completion').trim(), compDate);

      // Notify all active admins
      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
      for (const adm of admins) {
        sendNotification(
          adm.id,
          'New Certification Request',
          `${req.user.name} requested a certification for "${cleanTitle}" (${code}). Review in Admin Certifications.`,
          'certification',
          '#admin-portal?section=certifications'
        );
      }

      const created = db.prepare('SELECT * FROM student_certifications WHERE id = ?').get(ins.lastInsertRowid);
      res.status(201).json({
        success: true,
        message: 'Certification request submitted for administrator review.',
        certification: created
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to submit certification request.' });
    }
  });

  // ==========================================
  // MODULE 1: ADMIN CENTRALIZED MESSAGING
  // ==========================================
  router.get('/api/student/admin-contact', authenticateToken, (req, res) => {
    try {
      const targetId = req.query.user_id ? Number(req.query.user_id) : null;
      let contact = null;
      if (targetId) {
        contact = db.prepare(`
          SELECT id, id as user_id, name, email, avatar_url, role, is_online
          FROM users WHERE id = ? AND role IN ('admin', 'employee') AND status = 'active'
        `).get(targetId);
      }
      if (!contact) {
        contact = db.prepare(`
          SELECT id, id as user_id, name, email, avatar_url, role, is_online
          FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id ASC LIMIT 1
        `).get();
      }
      if (!contact) {
        return res.status(404).json({ error: 'Administrator contact unavailable.' });
      }
      res.json({
        success: true,
        tutor: {
          ...contact,
          isAdminContact: true,
          headline: 'Aviora Administration & Student Support',
          is_online: typeof isUserOnline === 'function' ? isUserOnline(contact.id) : Number(contact.is_online) === 1
        }
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load administrator contact.' });
    }
  });

  router.get('/api/student/messages/admin/:userId', authenticateToken, (req, res) => {
    try {
      const targetUserId = Number(req.params.userId);
      const adminUser = db.prepare(`
        SELECT id, id as user_id, name, email, avatar_url, role, is_online
        FROM users WHERE id = ? AND role IN ('admin', 'employee')
      `).get(targetUserId);
      if (!adminUser) {
        return res.status(404).json({ error: 'Administrator contact not found.' });
      }
      const adminOnline = typeof isUserOnline === 'function' ? isUserOnline(adminUser.id) : Number(adminUser.is_online) === 1;
      const adminConvId = typeof resolveConversationId === 'function' ? resolveConversationId(req.user.id, adminUser.id) : `conv_admin_${req.user.id}`;
      const rows = db.prepare(`
        SELECT m.*
        FROM messages m
        WHERE m.conversation_id = ?
           OR (m.sender_id = ? AND m.receiver_id = ?)
           OR (m.sender_id = ? AND m.receiver_id = ?)
        ORDER BY datetime(m.created_at) ASC, m.id ASC
      `).all(adminConvId, req.user.id, adminUser.id, adminUser.id, req.user.id);

      const readUpd = db.prepare(`
        UPDATE messages SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP), status = 'seen'
        WHERE receiver_id = ? AND sender_id = ? AND is_read = 0
      `).run(req.user.id, adminUser.id);
      if (readUpd.changes > 0 && typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([adminUser.id, req.user.id], {
          type: 'messages_read',
          reader_id: req.user.id,
          peer_id: adminUser.id
        }, { includeAdminStaff: true });
      }

      const messages = rows.map(r => ({
        id: r.id,
        sender: Number(r.sender_id) === Number(adminUser.id) ? 'tutor' : 'student',
        senderName: r.sender_name,
        text: r.content,
        content: r.content,
        attachment_url: r.attachment_url,
        attachment_name: r.attachment_name,
        attachment_type: r.attachment_type,
        attachment_size: r.attachment_size,
        time: r.created_at ? new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        status: Number(r.is_read) === 1 ? 'seen' : (adminOnline || r.status === 'delivered' ? 'delivered' : 'sent'),
        is_read: r.is_read,
        created_at: r.created_at
      }));

      res.json({
        success: true,
        messages,
        tutor: { ...adminUser, isAdminContact: true, headline: 'Aviora Administration & Student Support', is_online: adminOnline }
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load messages with Administration.' });
    }
  });

  router.post('/api/student/messages/admin/:userId', authenticateToken, async (req, res) => {
    try {
      const targetUserId = Number(req.params.userId);
      const adminUser = db.prepare(`
        SELECT id, name, email, role FROM users WHERE id = ? AND role IN ('admin', 'employee') AND status = 'active'
      `).get(targetUserId);
      if (!adminUser) {
        return res.status(404).json({ error: 'Administrator contact not found.' });
      }
      const { subject = 'Student Message to Administration', message, content, attachment_url, attachment_name, attachment_type, attachment_size } = req.body || {};
      const cleanText = String(message || content || '').trim();
      if (!cleanText && !attachment_url) {
        return res.status(400).json({ error: 'Message content cannot be empty.' });
      }
      const adminOnline = typeof isUserOnline === 'function' ? isUserOnline(adminUser.id) : false;
      const initialStatus = adminOnline ? 'delivered' : 'sent';
      const deliveredAt = adminOnline ? new Date().toISOString() : null;

      const convId = typeof resolveConversationId === 'function' ? resolveConversationId(req.user.id, adminUser.id) : `conv_admin_${req.user.id}`;
      const bodyContent = cleanText || (attachment_name ? `Attachment: ${attachment_name}` : '');
      const recentDup = db.prepare(`
        SELECT * FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND content = ?
          AND datetime(created_at) >= datetime('now', '-5 seconds')
        ORDER BY id DESC LIMIT 1
      `).get(req.user.id, adminUser.id, bodyContent);
      if (recentDup) {
        return res.status(200).json({
          success: true,
          deduplicated: true,
          message: { ...recentDup, sender: 'student', senderName: req.user.name, text: recentDup.content },
          tutor: { id: adminUser.id, user_id: adminUser.id, isAdminContact: true, is_online: adminOnline }
        });
      }
      const ins = db.prepare(`
        INSERT INTO messages (
          conversation_id, sender_id, receiver_id, sender_name, sender_email, subject, content,
          status, delivered_at, is_read, attachment_url, attachment_name, attachment_type, attachment_size
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      `).run(
        convId,
        req.user.id,
        adminUser.id,
        req.user.name,
        req.user.email,
        String(subject).trim(),
        cleanText || (attachment_name ? `Attachment: ${attachment_name}` : ''),
        initialStatus,
        deliveredAt,
        attachment_url || null,
        attachment_name || null,
        attachment_type || null,
        attachment_size ? String(attachment_size) : null
      );

      db.prepare(`
        INSERT INTO admin_conversation_states (peer_user_id, is_archived, updated_at)
        VALUES (?, 0, CURRENT_TIMESTAMP)
        ON CONFLICT(peer_user_id) DO UPDATE SET is_archived = 0, updated_at = CURRENT_TIMESTAMP
      `).run(req.user.id);

      sendNotification(
        adminUser.id,
        `Message from ${req.user.name}`,
        `Message from ${req.user.name}`,
        'message',
        '#admin-portal?section=messages'
      );

      const created = db.prepare('SELECT * FROM messages WHERE id = ?').get(ins.lastInsertRowid);
      if (typeof syncRemoteMessageRecord === 'function') {
        await syncRemoteMessageRecord(created).catch(() => {});
      }
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([adminUser.id, req.user.id], {
          type: 'message_new',
          sender_id: req.user.id,
          receiver_id: adminUser.id,
          message: {
            ...created,
            sender: 'student',
            senderName: req.user.name,
            text: created.content
          }
        }, { includeAdminStaff: true });
      }
      res.status(201).json({
        success: true,
        message: {
          ...created,
          sender: 'student',
          senderName: req.user.name,
          text: created.content
        },
        tutor: { id: adminUser.id, user_id: adminUser.id, isAdminContact: true, is_online: adminOnline }
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to send message to Administration.' });
    }
  });

  router.get('/api/admin/modules/messages/conversations', authenticateToken, requireModuleAccess('messages'), (req, res) => {
    try {
      const roleFilter = String(req.query.role || 'all').toLowerCase().trim();
      const search = String(req.query.search || '').trim().toLowerCase();
      const adminUsers = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
      const adminIds = new Set(adminUsers.map(a => Number(a.id)));
      adminIds.add(Number(req.user.id));

      const peers = db.prepare(`
        SELECT
          u.id, u.name, u.email, u.role, u.avatar_url, u.status, u.is_online, u.last_active_at,
          e.department, e.position_title, e.employee_role,
          acs.is_archived
        FROM users u
        LEFT JOIN employees e ON e.user_id = u.id
        LEFT JOIN admin_conversation_states acs ON acs.peer_user_id = u.id
        WHERE u.id != ? AND u.role IN ('student', 'tutor', 'teacher', 'employee')
        ORDER BY u.name ASC
      `).all(req.user.id);

      const allMsgs = db.prepare(`
        SELECT m.*, su.role as sender_role_db, ru.role as receiver_role_db
        FROM messages m
        LEFT JOIN users su ON m.sender_id = su.id
        LEFT JOIN users ru ON m.receiver_id = ru.id
        ORDER BY datetime(m.created_at) ASC, m.id ASC
      `).all();

      const convMap = new Map();
      for (const m of allMsgs) {
        const sId = Number(m.sender_id || 0);
        const rId = Number(m.receiver_id || 0);
        const senderIsAdmin = adminIds.has(sId) || m.sender_role_db === 'admin';
        const receiverIsAdmin = adminIds.has(rId) || m.receiver_role_db === 'admin';
        if (!senderIsAdmin && !receiverIsAdmin) continue;
        const peerId = senderIsAdmin ? rId : sId;
        if (!peerId || adminIds.has(peerId)) continue;
        if (!convMap.has(peerId)) convMap.set(peerId, []);
        convMap.get(peerId).push(m);
      }

      let conversations = peers.map(p => {
        const msgs = convMap.get(Number(p.id)) || [];
        const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
        const unreadCount = msgs.filter(m => !adminIds.has(Number(m.sender_id)) && Number(m.is_read) === 0).length;
        const normalizedRole = (p.role === 'teacher' || p.role === 'tutor') ? 'tutor' : p.role;
        const lastStatusRaw = lastMsg ? (Number(lastMsg.is_read) === 1 || lastMsg.status === 'seen' ? 'read' : (lastMsg.status || 'sent')) : null;
        const matchesKeyword = !search
          || (p.name || '').toLowerCase().includes(search)
          || (p.email || '').toLowerCase().includes(search)
          || normalizedRole.includes(search)
          || (p.department || '').toLowerCase().includes(search)
          || msgs.some(m => (m.content || '').toLowerCase().includes(search) || (m.subject || '').toLowerCase().includes(search));

        return {
          peer_id: p.id,
          name: p.name,
          email: p.email,
          role: normalizedRole,
          raw_role: p.role,
          department: p.department || null,
          position_title: p.position_title || null,
          avatar_url: p.avatar_url || '/assets/favicon.png',
          account_status: p.status,
          is_online: (typeof isUserOnline === 'function' ? isUserOnline(p.id) : Number(p.is_online) === 1),
          is_archived: Number(p.is_archived || 0) === 1,
          message_count: msgs.length,
          unread_count: unreadCount,
          last_message: lastMsg ? (lastMsg.content || lastMsg.attachment_name || 'Attachment') : '',
          last_message_at: lastMsg ? lastMsg.created_at : null,
          last_sender_is_admin: lastMsg ? (adminIds.has(Number(lastMsg.sender_id)) || lastMsg.sender_role_db === 'admin') : false,
          last_message_status: lastStatusRaw,
          _matchesKeyword: matchesKeyword
        };
      });

      const counts = {
        all: conversations.filter(c => !c.is_archived).length,
        student: conversations.filter(c => c.role === 'student' && !c.is_archived).length,
        tutor: conversations.filter(c => c.role === 'tutor' && !c.is_archived).length,
        employee: conversations.filter(c => c.role === 'employee' && !c.is_archived).length,
        archived: conversations.filter(c => c.is_archived).length,
        unreadTotal: conversations.reduce((s, c) => s + c.unread_count, 0)
      };

      conversations = conversations.filter(c => {
        if (!c._matchesKeyword) return false;
        if (roleFilter === 'archived') return c.is_archived;
        if (c.is_archived) return false;
        if (roleFilter === 'all') return true;
        return c.role === roleFilter;
      });

      conversations.sort((a, b) => {
        if (a.unread_count !== b.unread_count) return b.unread_count - a.unread_count;
        if (Boolean(a.last_message_at) !== Boolean(b.last_message_at)) return a.last_message_at ? -1 : 1;
        if (a.last_message_at && b.last_message_at) {
          return String(b.last_message_at).localeCompare(String(a.last_message_at));
        }
        return String(a.name).localeCompare(String(b.name));
      });

      conversations.forEach(c => delete c._matchesKeyword);

      res.json({ success: true, conversations, counts });
    } catch (err) {
      console.error('Admin messages conversations error:', err);
      res.status(500).json({ error: 'Failed to load admin conversations.' });
    }
  });

  router.get('/api/admin/modules/messages/thread/:peerId', authenticateToken, requireModuleAccess('messages'), (req, res) => {
    try {
      const peerId = Number(req.params.peerId);
      const peer = db.prepare(`
        SELECT u.id, u.name, u.email, u.role, u.avatar_url, u.status, u.is_online,
               e.department, e.position_title, acs.is_archived
        FROM users u
        LEFT JOIN employees e ON e.user_id = u.id
        LEFT JOIN admin_conversation_states acs ON acs.peer_user_id = u.id
        WHERE u.id = ?
      `).get(peerId);

      if (!peer) {
        return res.status(404).json({ error: 'Conversation recipient not found.' });
      }

      const adminIds = db.prepare("SELECT id FROM users WHERE role = 'admin'").all().map(a => Number(a.id));
      if (!adminIds.includes(Number(req.user.id))) adminIds.push(Number(req.user.id));

      const placeholders = adminIds.map(() => '?').join(', ');

      if (req.query.mark_read !== '0') {
        const readUpd = db.prepare(`
          UPDATE messages
          SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP), status = 'seen'
          WHERE sender_id = ? AND receiver_id IN (${placeholders}) AND (is_read = 0 OR status != 'seen')
        `).run(peerId, ...adminIds);
        if (readUpd.changes > 0 && typeof emitRealtimeMessage === 'function') {
          emitRealtimeMessage([peerId, ...adminIds], {
            type: 'messages_read',
            reader_id: req.user.id,
            peer_id: peerId
          }, { includeAdminStaff: true });
        }
      }

      const rawMsgs = db.prepare(`
        SELECT m.*, su.name as sender_account_name, su.role as sender_role_db
        FROM messages m
        LEFT JOIN users su ON m.sender_id = su.id
        WHERE (m.sender_id = ? AND m.receiver_id IN (${placeholders}))
           OR (m.receiver_id = ? AND m.sender_id IN (${placeholders}))
        ORDER BY datetime(m.created_at) ASC, m.id ASC
      `).all(peerId, ...adminIds, peerId, ...adminIds);

      const messages = rawMsgs.map(m => {
        const isFromAdmin = adminIds.includes(Number(m.sender_id)) || m.sender_role_db === 'admin';
        const displayStatus = Number(m.is_read) === 1 || m.status === 'seen' ? 'Read' : (m.status === 'delivered' ? 'Delivered' : 'Sent');
        return {
          ...m,
          is_from_admin: isFromAdmin,
          display_status: displayStatus,
          sender_display_name: m.sender_account_name || m.sender_name || (isFromAdmin ? 'Aviora Administrator' : peer.name)
        };
      });

      res.json({
        success: true,
        peer: {
          ...peer,
          role: (peer.role === 'teacher' || peer.role === 'tutor') ? 'tutor' : peer.role,
          is_online: typeof isUserOnline === 'function' ? isUserOnline(peer.id) : Number(peer.is_online) === 1,
          is_archived: Number(peer.is_archived || 0) === 1
        },
        messages
      });
    } catch (err) {
      console.error('Admin message thread error:', err);
      res.status(500).json({ error: 'Failed to load conversation history.' });
    }
  });

  router.post('/api/admin/modules/messages/send', authenticateToken, requireModuleAccess('messages'), async (req, res) => {
    try {
      const {
        receiver_id,
        subject = 'Direct Message from Aviora Administration',
        content,
        attachment_url = null,
        attachment_name = null,
        attachment_type = null,
        attachment_size = null
      } = req.body || {};

      const peerId = Number(receiver_id);
      if (!peerId) {
        return res.status(400).json({ error: 'Recipient user ID is required.' });
      }
      const cleanText = String(content || '').trim();
      if (!cleanText && !attachment_url) {
        return res.status(400).json({ error: 'Please write a message or attach a file.' });
      }

      const recipient = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(peerId);
      if (!recipient) {
        return res.status(404).json({ error: 'Recipient user not found.' });
      }

      const recipientOnline = typeof isUserOnline === 'function' ? isUserOnline(peerId) : false;
      const initialStatus = recipientOnline ? 'delivered' : 'sent';
      const deliveredAt = recipientOnline ? new Date().toISOString() : null;

      const convId = typeof resolveConversationId === 'function' ? resolveConversationId(req.user.id, peerId) : `conv_admin_${peerId}`;
      const bodyContent = cleanText || (attachment_name ? `Attachment: ${attachment_name}` : '');
      const recentDup = db.prepare(`
        SELECT * FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND content = ?
          AND datetime(created_at) >= datetime('now', '-5 seconds')
        ORDER BY id DESC LIMIT 1
      `).get(req.user.id, peerId, bodyContent);
      if (recentDup) {
        return res.status(200).json({
          success: true,
          deduplicated: true,
          message: { ...recentDup, is_from_admin: true, display_status: recentDup.status === 'delivered' ? 'Delivered' : 'Sent' }
        });
      }
      const ins = db.prepare(`
        INSERT INTO messages (
          conversation_id, sender_id, receiver_id, sender_name, sender_email, subject, content,
          status, delivered_at, is_read, is_edited,
          attachment_url, attachment_name, attachment_type, attachment_size
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
      `).run(
        convId,
        req.user.id,
        peerId,
        req.user.name,
        req.user.email,
        String(subject).trim(),
        cleanText || (attachment_name ? `Attachment: ${attachment_name}` : ''),
        initialStatus,
        deliveredAt,
        attachment_url || null,
        attachment_name || null,
        attachment_type || null,
        attachment_size ? String(attachment_size) : null
      );

      // Unarchive thread automatically if admin messages a previously archived peer
      db.prepare(`
        INSERT INTO admin_conversation_states (peer_user_id, is_archived, updated_at)
        VALUES (?, 0, CURRENT_TIMESTAMP)
        ON CONFLICT(peer_user_id) DO UPDATE SET is_archived = 0, updated_at = CURRENT_TIMESTAMP
      `).run(peerId);

      const notifLink = ['student', 'tutor', 'teacher', 'tutor_applicant'].includes(recipient.role)
        ? `#messages?admin=${req.user.id}`
        : '#admin-portal?section=messages';

      sendNotification(
        peerId,
        'Message from Aviora Administration',
        'Message from Aviora Administration',
        'message',
        notifLink,
        { baseUrl: typeof getPublicAppBaseUrl === 'function' ? getPublicAppBaseUrl(req) : undefined, forceEmail: true, forceInApp: true }
      );

      const created = db.prepare('SELECT * FROM messages WHERE id = ?').get(ins.lastInsertRowid);
      if (typeof syncRemoteMessageRecord === 'function') {
        await syncRemoteMessageRecord(created).catch(() => {});
      }
      const enrichedCreated = {
        ...created,
        is_from_admin: true,
        display_status: initialStatus === 'delivered' ? 'Delivered' : 'Sent'
      };
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([peerId, req.user.id], {
          type: 'message_new',
          sender_id: req.user.id,
          receiver_id: peerId,
          message: enrichedCreated
        }, { includeAdminStaff: true });
      }

      if (isVercel && typeof flushPendingEmails === 'function') {
        try { await flushPendingEmails(1500); } catch (e) {}
      }

      logAdminActivity(req, {
        module: 'messages',
        action: 'send_message',
        targetType: recipient.role,
        targetId: peerId,
        details: `Sent message to ${recipient.name} (${recipient.role})`
      });

      res.status(201).json({
        success: true,
        message: enrichedCreated
      });
    } catch (err) {
      console.error('Admin send message error:', err);
      res.status(500).json({ error: 'Failed to send message.' });
    }
  });

  router.post('/api/admin/modules/messages/:peerId/archive', authenticateToken, requireModuleAccess('messages'), (req, res) => {
    try {
      const peerId = Number(req.params.peerId);
      const archived = req.body?.archived !== false ? 1 : 0;
      const peer = db.prepare('SELECT id, name FROM users WHERE id = ?').get(peerId);
      if (!peer) {
        return res.status(404).json({ error: 'User not found.' });
      }
      db.prepare(`
        INSERT INTO admin_conversation_states (peer_user_id, is_archived, archived_by, archived_at, updated_at)
        VALUES (?, ?, ?, CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END, CURRENT_TIMESTAMP)
        ON CONFLICT(peer_user_id) DO UPDATE SET
          is_archived = excluded.is_archived,
          archived_by = excluded.archived_by,
          archived_at = excluded.archived_at,
          updated_at = CURRENT_TIMESTAMP
      `).run(peerId, archived, req.user.id, archived);

      logAdminActivity(req, {
        module: 'messages',
        action: archived ? 'archive_conversation' : 'unarchive_conversation',
        targetType: 'conversation',
        targetId: peerId,
        details: `${archived ? 'Archived' : 'Unarchived'} conversation with ${peer.name}`
      });

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([peerId, req.user.id], {
          type: 'conversation_updated',
          peer_id: peerId,
          is_archived: archived === 1
        }, { includeAdminStaff: true });
      }

      res.json({ success: true, is_archived: archived === 1, message: archived ? 'Conversation archived.' : 'Conversation restored to active inbox.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update conversation archive state.' });
    }
  });

  // ==========================================
  // MODULE 2: AVIORA SET-UP
  // ==========================================
  router.get('/api/admin/modules/setup', authenticateToken, requireModuleAccess('setup'), (req, res) => {
    try {
      const setup = getSetupConfig();
      const history = db.prepare(`
        SELECT * FROM admin_activity_logs
        WHERE module = 'setup'
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT 15
      `).all();
      res.json({ success: true, setup, history });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load Aviora Set-up settings.' });
    }
  });

  router.put('/api/admin/modules/setup', authenticateToken, requireModuleAccess('setup'), (req, res) => {
    try {
      const body = req.body || {};
      if (body.siteName !== undefined && !String(body.siteName).trim()) {
        return res.status(400).json({ error: 'Website name cannot be empty.' });
      }
      if (body.contactEmail !== undefined && body.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.contactEmail).trim())) {
        return res.status(400).json({ error: 'Please provide a valid public contact email address.' });
      }

      const saved = saveSetupConfig(body);
      logAdminActivity(req, {
        module: 'setup',
        action: 'update_platform_setup',
        targetType: 'platform_settings',
        targetId: 'aviora_setup_config',
        details: `Updated platform setup (${Object.keys(body).join(', ')})`
      });

      res.json({
        success: true,
        message: 'Aviora Set-up saved and applied to corresponding platform sections.',
        setup: saved
      });
    } catch (err) {
      console.error('Save setup error:', err);
      res.status(500).json({ error: 'Failed to save Aviora Set-up settings.' });
    }
  });

  router.post('/api/admin/modules/setup/logo', authenticateToken, requireModuleAccess('setup'), (req, res) => {
    upload.single('logo')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Logo upload failed.' });
      if (!req.file) return res.status(400).json({ error: 'Please choose a valid logo image file.' });
      const logoUrl = `/uploads/${req.file.filename}`;
      const saved = saveSetupConfig({ logoUrl });
      logAdminActivity(req, {
        module: 'setup',
        action: 'upload_logo',
        targetType: 'platform_settings',
        targetId: 'logoUrl',
        details: `Uploaded platform logo (${req.file.originalname})`
      });
      res.json({ success: true, logoUrl, setup: saved });
    });
  });

  // ==========================================
  // MODULE 3: EMPLOYEES MANAGEMENT
  // ==========================================
  router.get('/api/admin/modules/employees', authenticateToken, requireModuleAccess('employees'), (req, res) => {
    try {
      const search = String(req.query.search || '').trim().toLowerCase();
      const status = String(req.query.status || 'all').toLowerCase().trim();
      const roleFilter = String(req.query.employee_role || 'all').toLowerCase().trim();

      const rows = db.prepare(`
        SELECT
          e.*,
          u.name, u.email, u.phone, u.avatar_url, u.role as user_role, u.status as account_status,
          u.is_online, u.last_active_at, u.created_at as account_created_at,
          (SELECT COUNT(*) FROM admin_activity_logs al WHERE al.actor_id = u.id) as activity_count
        FROM employees e
        JOIN users u ON e.user_id = u.id
        ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, datetime(e.created_at) DESC, e.id DESC
      `).all();

      let employees = rows.map(r => ({
        ...r,
        permissions: safeJsonParse(r.permissions_json, []),
        is_online: typeof isUserOnline === 'function' ? isUserOnline(r.user_id) : Number(r.is_online) === 1,
        is_primary_admin: String(r.email || '').toLowerCase() === 'adminaviorastephanie@gmail.com' || r.user_role === 'admin'
      }));

      const counts = {
        all: employees.length,
        active: employees.filter(e => e.account_status === 'active').length,
        inactive: employees.filter(e => e.account_status !== 'active').length
      };

      employees = employees.filter(e => {
        if (status !== 'all' && e.account_status !== status) return false;
        if (roleFilter !== 'all' && String(e.employee_role).toLowerCase() !== roleFilter) return false;
        if (search) {
          const hit = (e.name || '').toLowerCase().includes(search)
            || (e.email || '').toLowerCase().includes(search)
            || (e.employee_code || '').toLowerCase().includes(search)
            || (e.department || '').toLowerCase().includes(search)
            || (e.position_title || '').toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      });

      const recentLogs = db.prepare(`
        SELECT * FROM admin_activity_logs
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT 30
      `).all();

      res.json({ success: true, employees, counts, recentLogs });
    } catch (err) {
      console.error('Get employees error:', err);
      res.status(500).json({ error: 'Failed to load employee records.' });
    }
  });

  router.get('/api/admin/modules/employees/:id', authenticateToken, requireModuleAccess('employees'), (req, res) => {
    try {
      const emp = db.prepare(`
        SELECT
          e.*, u.name, u.email, u.phone, u.avatar_url, u.role as user_role,
          u.status as account_status, u.is_online, u.last_active_at, u.created_at as account_created_at
        FROM employees e
        JOIN users u ON e.user_id = u.id
        WHERE e.id = ?
      `).get(req.params.id);

      if (!emp) return res.status(404).json({ error: 'Employee account not found.' });

      const logs = db.prepare(`
        SELECT * FROM admin_activity_logs
        WHERE actor_id = ? OR (target_type = 'employee' AND target_id = ?)
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT 50
      `).all(emp.user_id, String(emp.id));

      res.json({
        success: true,
        employee: {
          ...emp,
          permissions: safeJsonParse(emp.permissions_json, []),
          is_primary_admin: String(emp.email || '').toLowerCase() === 'adminaviorastephanie@gmail.com' || emp.user_role === 'admin'
        },
        activityLogs: logs
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load employee details.' });
    }
  });

  router.post('/api/admin/modules/employees', authenticateToken, requireModuleAccess('employees'), (req, res) => {
    try {
      const {
        name,
        email,
        password,
        phone = '',
        department = 'Operations',
        position_title = 'Academic Support Specialist',
        employee_role = 'staff',
        permissions = ['messages', 'inquiries', 'students'],
        notes = '',
        status = 'active'
      } = req.body || {};

      if (!name || !String(name).trim() || !email || !String(email).trim() || !password || String(password).length < 6) {
        return res.status(400).json({ error: 'Full name, valid email, and password (6+ characters) are required.' });
      }

      const cleanEmail = String(email).toLowerCase().trim();
      const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email address already exists.' });
      }

      const validStatus = ['active', 'inactive'].includes(status) ? status : 'active';
      const salt = bcrypt.genSaltSync(10);
      const hash = bcrypt.hashSync(String(password), salt);
      const defaultAvatar = 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=300&q=80';
      const permsArr = Array.isArray(permissions) ? permissions.map(String) : [];

      const createdId = db.transaction(() => {
        const uIns = db.prepare(`
          INSERT INTO users (name, email, canonical_email, password_hash, role, phone, avatar_url, token_version, status)
          VALUES (?, ?, LOWER(?), ?, 'employee', ?, ?, 1, ?)
        `).run(String(name).trim(), cleanEmail, cleanEmail, hash, phone ? String(phone).trim() : null, defaultAvatar, validStatus);

        const uid = uIns.lastInsertRowid;
        const empCode = `EMP-${new Date().getUTCFullYear()}-${String(uid).padStart(4, '0')}`;
        const eIns = db.prepare(`
          INSERT INTO employees (user_id, employee_code, department, position_title, employee_role, permissions_json, notes, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          uid,
          empCode,
          String(department || 'Operations').trim(),
          String(position_title || 'Operations Specialist').trim(),
          String(employee_role || 'staff').trim(),
          JSON.stringify(permsArr),
          notes ? String(notes).trim() : null,
          req.user.id
        );
        return { empId: eIns.lastInsertRowid, userId: uid, empCode };
      })();

      sendNotification(
        createdId.userId,
        'Welcome to the Aviora Operations Team',
        `Your employee account (${createdId.empCode} • ${position_title}) has been created with assigned modules: ${permsArr.join(', ') || 'standard access'}.`,
        'info',
        '#admin-portal'
      );

      logAdminActivity(req, {
        module: 'employees',
        action: 'create_employee',
        targetType: 'employee',
        targetId: createdId.empId,
        details: `Added employee ${name.trim()} (${cleanEmail}) as ${employee_role}`
      });

      const created = db.prepare(`
        SELECT e.*, u.name, u.email, u.phone, u.avatar_url, u.role as user_role, u.status as account_status
        FROM employees e JOIN users u ON e.user_id = u.id WHERE e.id = ?
      `).get(createdId.empId);

      res.status(201).json({
        success: true,
        message: 'Employee account created successfully.',
        employee: { ...created, permissions: permsArr }
      });
    } catch (err) {
      console.error('Create employee error:', err);
      res.status(500).json({ error: 'Failed to create employee account.' });
    }
  });

  router.put('/api/admin/modules/employees/:id', authenticateToken, requireModuleAccess('employees'), (req, res) => {
    try {
      const emp = db.prepare(`
        SELECT e.*, u.id as uid, u.email, u.role as user_role, u.status as account_status
        FROM employees e JOIN users u ON e.user_id = u.id WHERE e.id = ?
      `).get(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee account not found.' });

      const { name, email, phone, department, position_title, employee_role, permissions, notes } = req.body || {};

      if (email && String(email).toLowerCase().trim() !== String(emp.email).toLowerCase()) {
        const collision = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?').get(String(email).toLowerCase().trim(), emp.uid);
        if (collision) {
          return res.status(409).json({ error: 'Another account already uses this email address.' });
        }
      }

      const nextPerms = Array.isArray(permissions) ? permissions.map(String) : safeJsonParse(emp.permissions_json, []);

      db.transaction(() => {
        db.prepare(`
          UPDATE users
          SET name = COALESCE(?, name),
              email = COALESCE(?, email),
              canonical_email = COALESCE(?, canonical_email),
              phone = COALESCE(?, phone),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          name ? String(name).trim() : null,
          email ? String(email).toLowerCase().trim() : null,
          email ? String(email).toLowerCase().trim() : null,
          phone !== undefined ? (String(phone).trim() || null) : null,
          emp.uid
        );

        db.prepare(`
          UPDATE employees
          SET department = COALESCE(?, department),
              position_title = COALESCE(?, position_title),
              employee_role = COALESCE(?, employee_role),
              permissions_json = ?,
              notes = COALESCE(?, notes),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          department ? String(department).trim() : null,
          position_title ? String(position_title).trim() : null,
          employee_role ? String(employee_role).trim() : null,
          JSON.stringify(nextPerms),
          notes !== undefined ? String(notes).trim() : null,
          emp.id
        );
      })();

      sendNotification(
        emp.uid,
        'Employee Profile & Permissions Updated',
        `Your staff profile and role permissions (${employee_role || emp.employee_role}) were updated by an administrator.`,
        'info',
        '#admin-portal'
      );

      logAdminActivity(req, {
        module: 'employees',
        action: 'update_employee',
        targetType: 'employee',
        targetId: emp.id,
        details: `Updated profile/permissions for ${name || emp.email}`
      });

      const updated = db.prepare(`
        SELECT e.*, u.name, u.email, u.phone, u.avatar_url, u.role as user_role, u.status as account_status
        FROM employees e JOIN users u ON e.user_id = u.id WHERE e.id = ?
      `).get(emp.id);

      res.json({
        success: true,
        message: 'Employee profile and permissions saved.',
        employee: { ...updated, permissions: nextPerms }
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update employee information.' });
    }
  });

  router.post('/api/admin/modules/employees/:id/status', authenticateToken, requireModuleAccess('employees'), (req, res) => {
    try {
      const emp = db.prepare(`
        SELECT e.*, u.id as uid, u.name, u.email, u.role as user_role
        FROM employees e JOIN users u ON e.user_id = u.id WHERE e.id = ?
      `).get(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found.' });

      const nextStatus = String(req.body?.status || '').toLowerCase().trim();
      if (!['active', 'inactive'].includes(nextStatus)) {
        return res.status(400).json({ error: 'Status must be active or inactive.' });
      }
      if (Number(emp.uid) === Number(req.user.id)) {
        return res.status(403).json({ error: 'You cannot deactivate your own active administrator session.' });
      }
      if (emp.user_role === 'admin' || String(emp.email).toLowerCase() === 'adminaviorastephanie@gmail.com') {
        return res.status(403).json({ error: 'Primary administrator accounts cannot be deactivated.' });
      }

      db.prepare('UPDATE users SET status = ? WHERE id = ?').run(nextStatus, emp.uid);
      sendNotification(
        emp.uid,
        nextStatus === 'active' ? 'Employee Account Activated' : 'Employee Account Deactivated',
        `Your Aviora staff account status has been set to ${nextStatus}.`,
        nextStatus === 'active' ? 'success' : 'warning',
        '#admin-portal'
      );

      logAdminActivity(req, {
        module: 'employees',
        action: nextStatus === 'active' ? 'activate_employee' : 'deactivate_employee',
        targetType: 'employee',
        targetId: emp.id,
        details: `Set ${emp.name} status to ${nextStatus}`
      });

      res.json({ success: true, status: nextStatus, message: `Employee account ${nextStatus === 'active' ? 'activated' : 'deactivated'}.` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update employee status.' });
    }
  });

  router.post('/api/admin/modules/employees/:id/reset-password', authenticateToken, requireModuleAccess('employees'), (req, res) => {
    try {
      const emp = db.prepare(`
        SELECT e.*, u.id as uid, u.name, u.email, u.role as user_role
        FROM employees e JOIN users u ON e.user_id = u.id WHERE e.id = ?
      `).get(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee account not found.' });

      if (emp.user_role === 'admin' && Number(req.user.id) !== Number(emp.uid) && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Insufficient privileges to reset an administrator password.' });
      }

      const providedPw = req.body?.new_password ? String(req.body.new_password).trim() : '';
      const finalPassword = providedPw || `Aviora#${crypto.randomBytes(4).toString('hex')}9`;
      if (finalPassword.length < 8) {
        return res.status(400).json({ error: 'New employee password must be at least 8 characters long.' });
      }

      const salt = bcrypt.genSaltSync(10);
      const hash = bcrypt.hashSync(finalPassword, salt);

      db.transaction(() => {
        db.prepare('UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(hash, emp.uid);
        db.prepare('UPDATE employees SET last_password_reset_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(emp.id);
      })();

      sendNotification(
        emp.uid,
        'Employee Password Reset Completed',
        `Your staff password was reset securely by an administrator (${req.user.name}). Please sign in with your updated credentials.`,
        'security',
        '#login',
        { criticalSecurity: true }
      );

      logAdminActivity(req, {
        module: 'employees',
        action: 'reset_employee_password',
        targetType: 'employee',
        targetId: emp.id,
        details: `Secure password reset performed for ${emp.name} (${emp.email})`
      });

      res.json({
        success: true,
        message: `Password securely reset for ${emp.name}.`,
        temporaryPassword: providedPw ? null : finalPassword
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to reset employee password.' });
    }
  });

  router.delete('/api/admin/modules/employees/:id', authenticateToken, requireModuleAccess('employees'), (req, res) => {
    try {
      if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Only an Administrator can permanently delete employee accounts.' });
      }
      if (req.body?.confirm !== true && req.query?.confirm !== '1') {
        return res.status(400).json({ error: 'Explicit confirmation is required before deleting an employee account.' });
      }

      const emp = db.prepare(`
        SELECT e.*, u.id as uid, u.name, u.email, u.role as user_role
        FROM employees e JOIN users u ON e.user_id = u.id WHERE e.id = ?
      `).get(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee account not found.' });

      if (Number(emp.uid) === Number(req.user.id) || emp.user_role === 'admin' || String(emp.email).toLowerCase() === 'adminaviorastephanie@gmail.com') {
        return res.status(403).json({ error: 'Primary administrator accounts cannot be deleted.' });
      }

      db.prepare('DELETE FROM users WHERE id = ?').run(emp.uid);
      logAdminActivity(req, {
        module: 'employees',
        action: 'delete_employee',
        targetType: 'employee',
        targetId: emp.id,
        details: `Deleted employee account ${emp.name} (${emp.email})`
      });

      res.json({ success: true, message: `Employee account "${emp.name}" permanently deleted.` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete employee account.' });
    }
  });

  // ==========================================
  // MODULE 4: ENHANCED STUDENTS MANAGEMENT
  // ==========================================
  router.get('/api/admin/modules/students', authenticateToken, requireModuleAccess('students'), (req, res) => {
    try {
      const search = String(req.query.search || '').trim().toLowerCase();
      const status = String(req.query.status || 'all').toLowerCase().trim();
      const subFilter = String(req.query.subscription_status || 'all').toLowerCase().trim();
      const dateFrom = String(req.query.date_from || '').trim();
      const dateTo = String(req.query.date_to || '').trim();

      const rawRows = db.prepare(`
        SELECT
          u.id, u.name, u.email, u.phone, u.avatar_url, u.country, u.status, u.wallet_balance, u.trial_used, u.created_at,
          sp.grade_level, sp.school, sp.learning_goals, sp.target_subjects,
          (SELECT COUNT(*) FROM tutoring_requests WHERE student_id = u.id) as request_count,
          (SELECT COUNT(*) FROM tutoring_requests WHERE student_id = u.id AND status = 'completed') as completed_count,
          (SELECT COALESCE(SUM(duration_hours), 0) FROM tutoring_requests WHERE student_id = u.id AND status = 'completed') as completed_hours,
          (SELECT COUNT(*) FROM tutor_tasks WHERE student_id = u.id AND status = 'graded') as graded_tasks_count,
          (SELECT COUNT(*) FROM tutor_tasks WHERE student_id = u.id) as total_tasks_count,
          (SELECT COUNT(*) FROM student_certifications WHERE student_id = u.id AND status = 'issued') as certs_count,
          (SELECT COUNT(*) FROM student_achievements WHERE student_id = u.id AND status = 'approved') as achievements_count
        FROM users u
        LEFT JOIN student_profiles sp ON sp.user_id = u.id
        WHERE u.role = 'student'
        ORDER BY datetime(u.created_at) DESC, u.id DESC
      `).all();
      const rows = applyAvatarOnRows(rawRows, 'id', 'avatar_url');

      const latestSubs = db.prepare(`
        SELECT ss.*
        FROM student_subscriptions ss
        INNER JOIN (
          SELECT user_id, MAX(id) as max_id FROM student_subscriptions GROUP BY user_id
        ) latest ON ss.id = latest.max_id
      `).all();
      const subByUser = new Map(latestSubs.map(s => [Number(s.user_id), s]));

      const isGenericSocial = (val) => {
        const n = String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');
        return !n || ['google scholar', 'facebook scholar', 'google user', 'facebook user', 'fb user', 'google test user', 'facebook test user', 'fb test user', 'social user'].includes(n);
      };

      let students = rows.map(s => {
        const sub = subByUser.get(Number(s.id)) || null;
        let subStatus = 'none';
        if (sub) {
          const isExp = sub.expires_at && Date.parse(String(sub.expires_at).replace(' ', 'T') + (String(sub.expires_at).includes('T') ? '' : 'Z')) < Date.now();
          subStatus = (sub.status === 'active' && isExp) ? 'expired' : sub.status;
        }
        const resolvedName = !isGenericSocial(s.name) ? String(s.name).trim() : `Registered Student #${s.id}`;
        return {
          ...s,
          name: resolvedName,
          account_code: `STU-${String(s.id).padStart(4, '0')}`,
          subscription: sub ? { ...sub, computed_status: subStatus } : null,
          subscription_status: subStatus
        };
      });

      const counts = {
        all: students.length,
        active: students.filter(s => s.status === 'active').length,
        restricted: students.filter(s => ['inactive', 'suspended', 'restricted'].includes(s.status)).length,
        subscribed: students.filter(s => s.subscription_status === 'active').length
      };

      students = students.filter(s => {
        if (status !== 'all') {
          if (status === 'restricted_all') {
            if (!['inactive', 'suspended', 'restricted'].includes(s.status)) return false;
          } else if (s.status !== status) {
            return false;
          }
        }
        if (subFilter !== 'all' && s.subscription_status !== subFilter) return false;
        if (dateFrom && String(s.created_at || '').slice(0, 10) < dateFrom) return false;
        if (dateTo && String(s.created_at || '').slice(0, 10) > dateTo) return false;
        if (search) {
          const hit = (s.name || '').toLowerCase().includes(search)
            || (s.email || '').toLowerCase().includes(search)
            || String(s.id) === search
            || (s.account_code || '').toLowerCase().includes(search)
            || (s.grade_level || '').toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      });

      res.json({ success: true, students, counts });
    } catch (err) {
      console.error('Admin module students error:', err);
      res.status(500).json({ error: 'Failed to load student records.' });
    }
  });

  router.get('/api/admin/modules/students/export/csv', authenticateToken, requireModuleAccess('students'), (req, res) => {
    try {
      const students = db.prepare(`
        SELECT u.id, u.name, u.email, u.phone, u.country, u.status, u.created_at,
               sp.grade_level, sp.school,
               (SELECT COUNT(*) FROM tutoring_requests tr WHERE tr.student_id = u.id) as total_lessons,
               (SELECT COUNT(*) FROM tutoring_requests tr WHERE tr.student_id = u.id AND tr.status = 'completed') as completed_lessons,
               (SELECT plan_name || ' (' || status || ')' FROM student_subscriptions ss WHERE ss.user_id = u.id ORDER BY ss.id DESC LIMIT 1) as latest_subscription
        FROM users u
        LEFT JOIN student_profiles sp ON sp.user_id = u.id
        WHERE u.role = 'student'
        ORDER BY datetime(u.created_at) DESC
      `).all();

      const header = ['Account ID', 'Name', 'Email', 'Phone', 'Country', 'Grade Level', 'School', 'Account Status', 'Total Lessons', 'Completed Lessons', 'Subscription', 'Registered Date'];
      const lines = [header.map(csvEscape).join(',')];
      for (const s of students) {
        lines.push([
          `STU-${String(s.id).padStart(4, '0')}`,
          s.name,
          s.email,
          s.phone || '',
          s.country || '',
          s.grade_level || '',
          s.school || '',
          s.status,
          s.total_lessons,
          s.completed_lessons,
          s.latest_subscription || 'None',
          s.created_at || ''
        ].map(csvEscape).join(','));
      }

      logAdminActivity(req, {
        module: 'students',
        action: 'export_students_csv',
        targetType: 'export',
        details: `Exported ${students.length} student records to CSV`
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="aviora-students-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(lines.join('\r\n'));
    } catch (err) {
      res.status(500).json({ error: 'Failed to export student records.' });
    }
  });

  router.get('/api/admin/modules/students/:id', authenticateToken, requireModuleAccess('students'), (req, res) => {
    try {
      const studentId = Number(req.params.id);
      const student = db.prepare(`
        SELECT u.id, u.name, u.email, u.phone, u.avatar_url, u.country, u.status, u.wallet_balance, u.trial_used, u.created_at, u.last_active_at,
               sp.grade_level, sp.school, sp.learning_goals, sp.target_subjects
        FROM users u
        LEFT JOIN student_profiles sp ON sp.user_id = u.id
        WHERE u.id = ? AND u.role = 'student'
      `).get(studentId);

      if (!student) return res.status(404).json({ error: 'Student account not found.' });
      student.avatar_url = resolveAvatar(student) || student.avatar_url;

      const tutoringHistory = db.prepare(`
        SELECT tr.*, t.name as tutor_name, t.email as tutor_email
        FROM tutoring_requests tr
        JOIN users t ON tr.tutor_id = t.id
        WHERE tr.student_id = ?
        ORDER BY datetime(tr.created_at) DESC, tr.id DESC
      `).all(studentId);

      const tasks = db.prepare(`
        SELECT tt.*, t.name as tutor_name
        FROM tutor_tasks tt
        JOIN users t ON tt.tutor_id = t.id
        WHERE tt.student_id = ?
        ORDER BY datetime(tt.created_at) DESC
      `).all(studentId);

      const subscriptions = db.prepare(`
        SELECT * FROM student_subscriptions
        WHERE user_id = ?
        ORDER BY id DESC
      `).all(studentId);

      const certifications = db.prepare(`
        SELECT * FROM student_certifications
        WHERE student_id = ?
        ORDER BY id DESC
      `).all(studentId);

      const achievements = db.prepare(`
        SELECT * FROM student_achievements
        WHERE student_id = ?
        ORDER BY id DESC
      `).all(studentId);

      const completedLessons = tutoringHistory.filter(r => r.status === 'completed');
      const totalHours = completedLessons.reduce((acc, r) => acc + (Number(r.duration_hours) || 1), 0);

      res.json({
        success: true,
        student: {
          ...student,
          account_code: `STU-${String(student.id).padStart(4, '0')}`
        },
        progress: {
          total_sessions: tutoringHistory.length,
          completed_sessions: completedLessons.length,
          total_hours: Number(totalHours.toFixed(1)),
          total_tasks: tasks.length,
          completed_tasks: tasks.filter(t => ['submitted', 'graded'].includes(t.status)).length,
          earned_certificates: certifications.filter(c => c.status === 'issued').length,
          approved_achievements: achievements.filter(a => a.status === 'approved').length
        },
        tutoringHistory,
        tasks,
        subscriptions,
        certifications,
        achievements
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load student profile.' });
    }
  });

  router.put('/api/admin/modules/students/:id', authenticateToken, requireModuleAccess('students'), (req, res) => {
    try {
      const studentId = Number(req.params.id);
      const student = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'student'").get(studentId);
      if (!student) return res.status(404).json({ error: 'Student account not found.' });
      student.avatar_url = resolveAvatar(student) || student.avatar_url;

      const { name, email, phone, country, grade_level, school, learning_goals, target_subjects } = req.body || {};
      if (email && String(email).toLowerCase().trim() !== String(student.email).toLowerCase()) {
        const dup = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?').get(String(email).toLowerCase().trim(), studentId);
        if (dup) return res.status(409).json({ error: 'Email address is already registered to another account.' });
      }

      db.transaction(() => {
        const cleanUpdatedName = name ? String(name).trim().replace(/\s+/g, ' ') : null;
        db.prepare(`
          UPDATE users
          SET name = COALESCE(?, name),
              email = COALESCE(?, email),
              phone = COALESCE(?, phone),
              country = COALESCE(?, country),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          cleanUpdatedName,
          email ? String(email).toLowerCase().trim() : null,
          phone !== undefined ? (String(phone).trim() || null) : null,
          country ? String(country).trim() : null,
          studentId
        );
        if (cleanUpdatedName) {
          try { db.prepare('UPDATE oauth_linked_accounts SET name = ? WHERE user_id = ?').run(cleanUpdatedName, studentId); } catch (e) {}
          try { db.prepare('UPDATE messages SET sender_name = ? WHERE sender_id = ?').run(cleanUpdatedName, studentId); } catch (e) {}
        }
        if (country && String(country).trim()) {
          try { db.prepare('UPDATE user_preferences SET country = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(String(country).trim(), studentId); } catch (e) {}
        }

        const hasProfile = db.prepare('SELECT id FROM student_profiles WHERE user_id = ?').get(studentId);
        if (hasProfile) {
          db.prepare(`
            UPDATE student_profiles
            SET grade_level = COALESCE(?, grade_level),
                school = COALESCE(?, school),
                learning_goals = COALESCE(?, learning_goals),
                target_subjects = COALESCE(?, target_subjects),
                updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?
          `).run(
            grade_level !== undefined ? String(grade_level).trim() : null,
            school !== undefined ? String(school).trim() : null,
            learning_goals !== undefined ? String(learning_goals).trim() : null,
            target_subjects !== undefined ? String(target_subjects).trim() : null,
            studentId
          );
        } else {
          db.prepare(`
            INSERT INTO student_profiles (user_id, grade_level, school, learning_goals, target_subjects)
            VALUES (?, ?, ?, ?, ?)
          `).run(studentId, grade_level || 'Grade 11', school || '', learning_goals || '', target_subjects || '');
        }
      })();

      sendNotification(
        studentId,
        'Student Profile Updated',
        'Your student profile details were updated by an Aviora Administrator.',
        'info',
        '#student-profile'
      );

      logAdminActivity(req, {
        module: 'students',
        action: 'update_student_profile',
        targetType: 'student',
        targetId: studentId,
        details: `Updated profile details for ${name || student.name}`
      });

      res.json({ success: true, message: 'Student account information updated.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update student record.' });
    }
  });

  router.post('/api/admin/modules/students/:id/status', authenticateToken, requireModuleAccess('students'), (req, res) => {
    try {
      const studentId = Number(req.params.id);
      const { status, reason = '' } = req.body || {};
      if (!['active', 'inactive', 'restricted', 'suspended'].includes(status)) {
        return res.status(400).json({ error: 'Invalid student account status.' });
      }
      const student = db.prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'student'").get(studentId);
      if (!student) return res.status(404).json({ error: 'Student not found.' });

      db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, studentId);
      sendNotification(
        studentId,
        status === 'active' ? 'Account Activated' : `Account Status: ${status.toUpperCase()}`,
        `Your Aviora Education student account has been set to ${status}.${reason ? ' Note: ' + reason : ''}`,
        status === 'active' ? 'success' : 'warning',
        '#student-portal'
      );

      logAdminActivity(req, {
        module: 'students',
        action: `student_status_${status}`,
        targetType: 'student',
        targetId: studentId,
        details: `Updated ${student.name} status to ${status}${reason ? ` (${reason})` : ''}`
      });

      res.json({ success: true, status, message: `Student account status changed to ${status}.` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to change student account status.' });
    }
  });

  // ==========================================
  // MODULE 5: CERTIFICATIONS MANAGEMENT
  // ==========================================
  router.get('/api/admin/modules/certifications', authenticateToken, requireModuleAccess('certifications'), (req, res) => {
    try {
      const statusFilter = String(req.query.status || 'all').toLowerCase().trim();
      const search = String(req.query.search || '').trim().toLowerCase();

      const rawRows = db.prepare(`
        SELECT c.*,
               u.name as student_name, u.email as student_email, u.avatar_url as student_avatar,
               ru.name as reviewer_name
        FROM student_certifications c
        JOIN users u ON c.student_id = u.id
        LEFT JOIN users ru ON c.reviewed_by = ru.id
        ORDER BY CASE c.status WHEN 'pending' THEN 0 WHEN 'issued' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
                 datetime(c.created_at) DESC, c.id DESC
      `).all();
      const rows = applyAvatarOnRows(rawRows, 'student_id', 'student_avatar');

      const counts = {
        all: rows.length,
        pending: rows.filter(r => r.status === 'pending').length,
        issued: rows.filter(r => r.status === 'issued').length,
        rejected: rows.filter(r => r.status === 'rejected').length,
        revoked: rows.filter(r => r.status === 'revoked').length
      };

      const certifications = rows.filter(r => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (search) {
          const hit = (r.student_name || '').toLowerCase().includes(search)
            || (r.student_email || '').toLowerCase().includes(search)
            || (r.certificate_code || '').toLowerCase().includes(search)
            || (r.course_title || '').toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      });

      const students = db.prepare(`
        SELECT u.id, u.name, u.email, sp.grade_level,
               (SELECT GROUP_CONCAT(DISTINCT tr.subject) FROM tutoring_requests tr WHERE tr.student_id = u.id) as studied_subjects
        FROM users u
        LEFT JOIN student_profiles sp ON sp.user_id = u.id
        WHERE u.role = 'student'
        ORDER BY u.name ASC
      `).all();

      res.json({ success: true, certifications, counts, students });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load certifications.' });
    }
  });

  router.post('/api/admin/modules/certifications', authenticateToken, requireModuleAccess('certifications'), (req, res) => {
    try {
      const {
        student_id,
        course_title,
        program_type = 'Certificate of Completion',
        completion_date,
        issuer_name = 'Aviora Education Academic Board',
        admin_notes = '',
        issue_immediately = true
      } = req.body || {};

      const studentId = Number(student_id);
      if (!studentId || !course_title || !String(course_title).trim()) {
        return res.status(400).json({ error: 'Please select a student and enter the course or program title.' });
      }
      const student = db.prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'student'").get(studentId);
      if (!student) return res.status(404).json({ error: 'Student account not found.' });
      student.avatar_url = resolveAvatar(student) || student.avatar_url;

      const code = generateCertificateCode();
      const status = issue_immediately ? 'issued' : 'pending';
      const compDate = (completion_date && String(completion_date).trim()) || new Date().toISOString().slice(0, 10);

      const ins = db.prepare(`
        INSERT INTO student_certifications (
          certificate_code, student_id, course_title, program_type, completion_date,
          issued_at, issuer_name, status, request_source, admin_notes, reviewed_by, reviewed_at
        )
        VALUES (?, ?, ?, ?, ?, ${issue_immediately ? 'CURRENT_TIMESTAMP' : 'NULL'}, ?, ?, 'admin', ?, ?, ${issue_immediately ? 'CURRENT_TIMESTAMP' : 'NULL'})
      `).run(
        code,
        studentId,
        String(course_title).trim(),
        String(program_type || 'Certificate of Completion').trim(),
        compDate,
        String(issuer_name || 'Aviora Education Academic Board').trim(),
        status,
        admin_notes ? String(admin_notes).trim() : null,
        issue_immediately ? req.user.id : null
      );

      if (issue_immediately) {
        sendNotification(
          studentId,
          'Official Aviora Certificate Issued!',
          `Congratulations ${student.name}! Your official certificate for "${course_title.trim()}" (${code}) has been issued and is ready for PDF download in your Student Portal.`,
          'success',
          '#student-portal'
        );
      }

      logAdminActivity(req, {
        module: 'certifications',
        action: issue_immediately ? 'issue_certificate' : 'create_certificate_draft',
        targetType: 'certificate',
        targetId: ins.lastInsertRowid,
        details: `${issue_immediately ? 'Issued' : 'Created'} certificate ${code} for ${student.name} (${course_title.trim()})`
      });

      const created = db.prepare(`
        SELECT c.*, u.name as student_name, u.email as student_email
        FROM student_certifications c JOIN users u ON c.student_id = u.id WHERE c.id = ?
      `).get(ins.lastInsertRowid);

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([studentId], { type: 'certification_updated', student_id: Number(studentId), action: 'create' }, { includeAdminStaff: true });
      }
      res.status(201).json({ success: true, message: 'Certificate generated successfully.', certification: created });
    } catch (err) {
      res.status(500).json({ error: 'Failed to create certificate.' });
    }
  });

  router.post('/api/admin/modules/certifications/:id/approve', authenticateToken, requireModuleAccess('certifications'), (req, res) => {
    try {
      const cert = db.prepare(`
        SELECT c.*, u.name as student_name
        FROM student_certifications c JOIN users u ON c.student_id = u.id WHERE c.id = ?
      `).get(req.params.id);
      if (!cert) return res.status(404).json({ error: 'Certificate record not found.' });

      const { admin_notes = '', issuer_name } = req.body || {};
      db.prepare(`
        UPDATE student_certifications
        SET status = 'issued',
            issued_at = COALESCE(issued_at, CURRENT_TIMESTAMP),
            issuer_name = COALESCE(?, issuer_name),
            admin_notes = COALESCE(?, admin_notes),
            reviewed_by = ?,
            reviewed_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(issuer_name ? String(issuer_name).trim() : null, admin_notes ? String(admin_notes).trim() : null, req.user.id, cert.id);

      sendNotification(
        cert.student_id,
        'Certification Approved & Issued!',
        `Your certification for "${cert.course_title}" (${cert.certificate_code}) has been approved! View and download your official PDF certificate in your dashboard.`,
        'success',
        '#student-portal'
      );

      logAdminActivity(req, {
        module: 'certifications',
        action: 'approve_certificate',
        targetType: 'certificate',
        targetId: cert.id,
        details: `Approved and issued certificate ${cert.certificate_code} for ${cert.student_name}`
      });

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([cert.student_id], { type: 'certification_updated', student_id: Number(cert.student_id), action: 'approve' }, { includeAdminStaff: true });
      }
      res.json({ success: true, message: `Certificate ${cert.certificate_code} issued to ${cert.student_name}.` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to issue certificate.' });
    }
  });

  router.post('/api/admin/modules/certifications/:id/reject', authenticateToken, requireModuleAccess('certifications'), (req, res) => {
    try {
      const cert = db.prepare('SELECT * FROM student_certifications WHERE id = ?').get(req.params.id);
      if (!cert) return res.status(404).json({ error: 'Certificate record not found.' });
      const adminNotes = String(req.body?.admin_notes || '').trim();

      db.prepare(`
        UPDATE student_certifications
        SET status = 'rejected', admin_notes = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(adminNotes || 'Requirements not yet met.', req.user.id, cert.id);

      sendNotification(
        cert.student_id,
        'Certification Request Update',
        `Your certification request for "${cert.course_title}" (${cert.certificate_code}) was not approved.${adminNotes ? ' Reason: ' + adminNotes : ''}`,
        'warning',
        '#student-portal'
      );

      logAdminActivity(req, {
        module: 'certifications',
        action: 'reject_certificate',
        targetType: 'certificate',
        targetId: cert.id,
        details: `Rejected certificate request ${cert.certificate_code}`
      });

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([cert.student_id], { type: 'certification_updated', student_id: Number(cert.student_id), action: 'reject' }, { includeAdminStaff: true });
      }
      res.json({ success: true, message: 'Certification request rejected.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to reject certificate request.' });
    }
  });

  router.post('/api/admin/modules/certifications/:id/revoke', authenticateToken, requireModuleAccess('certifications'), (req, res) => {
    try {
      const cert = db.prepare('SELECT * FROM student_certifications WHERE id = ?').get(req.params.id);
      if (!cert) return res.status(404).json({ error: 'Certificate not found.' });
      const reason = String(req.body?.reason || '').trim();
      if (!reason) return res.status(400).json({ error: 'Please specify a reason for revoking this certificate.' });

      db.prepare(`
        UPDATE student_certifications
        SET status = 'revoked', revocation_reason = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(reason, req.user.id, cert.id);

      sendNotification(
        cert.student_id,
        'Certificate Status Revoked',
        `Certificate ${cert.certificate_code} ("${cert.course_title}") has been revoked by Administration. Reason: ${reason}`,
        'warning',
        '#student-portal'
      );

      logAdminActivity(req, {
        module: 'certifications',
        action: 'revoke_certificate',
        targetType: 'certificate',
        targetId: cert.id,
        details: `Revoked ${cert.certificate_code}: ${reason}`
      });

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([cert.student_id], { type: 'certification_updated', student_id: Number(cert.student_id), action: 'revoke' }, { includeAdminStaff: true });
      }
      res.json({ success: true, message: `Certificate ${cert.certificate_code} has been revoked.` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to revoke certificate.' });
    }
  });

  // ==========================================
  // MODULE 6: NOTIFICATIONS & SCHEDULED CAMPAIGNS
  // ==========================================
  router.get('/api/admin/modules/notifications', authenticateToken, requireModuleAccess('notifications'), async (req, res) => {
    try {
      const baseUrl = typeof getPublicAppBaseUrl === 'function' ? getPublicAppBaseUrl(req) : undefined;
      await dispatchDueScheduledAnnouncements(baseUrl);

      const campaigns = db.prepare(`
        SELECT a.*,
               (SELECT COUNT(*) FROM notifications n WHERE n.campaign_id = a.id) as linked_sent,
               (SELECT COUNT(*) FROM notifications n WHERE n.campaign_id = a.id AND n.is_read = 1) as read_count
        FROM admin_announcements a
        ORDER BY CASE a.status WHEN 'scheduled' THEN 0 WHEN 'sent' THEN 1 ELSE 2 END,
                 COALESCE(a.scheduled_for, a.sent_at, a.created_at) DESC, a.id DESC
      `).all();

      const recentNotifications = db.prepare(`
        SELECT n.*, u.name as recipient_name, u.email as recipient_email_account, u.role as recipient_role
        FROM notifications n
        JOIN users u ON n.user_id = u.id
        ORDER BY datetime(n.created_at) DESC, n.id DESC
        LIMIT 40
      `).all();

      res.json({ success: true, campaigns, recentNotifications });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load notification center.' });
    }
  });

  router.post('/api/admin/modules/notifications', authenticateToken, requireModuleAccess('notifications'), async (req, res) => {
    try {
      const {
        title,
        message,
        category = 'announcement',
        target_role = 'all',
        scheduled_for = null,
        link = '#home'
      } = req.body || {};

      if (!title || !String(title).trim() || !message || !String(message).trim()) {
        return res.status(400).json({ error: 'Notification title and description are required.' });
      }

      const cleanTitle = String(title).trim().slice(0, 160);
      const cleanMessage = String(message).trim().slice(0, 2500);
      const cleanCat = String(category || 'announcement').trim();
      const cleanTarget = String(target_role || 'all').toLowerCase().trim();
      const cleanLink = String(link || '#home').trim();
      const schedRaw = scheduled_for ? String(scheduled_for).trim() : '';
      const schedMs = schedRaw ? Date.parse(schedRaw) : NaN;
      const isFuture = schedRaw && !Number.isNaN(schedMs) && schedMs > Date.now() + 10000;

      const recipients = getRecipientsForRole(cleanTarget);
      const ins = db.prepare(`
        INSERT INTO admin_announcements (title, message, category, target_role, link, status, scheduled_for, target_count, delivered_count, created_by, created_by_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        cleanTitle,
        cleanMessage,
        cleanCat,
        cleanTarget,
        cleanLink,
        isFuture ? 'scheduled' : 'sent',
        isFuture ? new Date(schedMs).toISOString() : null,
        recipients.length,
        req.user.id,
        req.user.name
      );

      let resultInfo = { targeted: recipients.length, delivered: 0 };
      if (!isFuture) {
        const baseUrl = typeof getPublicAppBaseUrl === 'function' ? getPublicAppBaseUrl(req) : undefined;
        resultInfo = await dispatchAnnouncementCampaign(ins.lastInsertRowid, baseUrl);
      }

      logAdminActivity(req, {
        module: 'notifications',
        action: isFuture ? 'schedule_notification' : 'broadcast_notification',
        targetType: 'announcement',
        targetId: ins.lastInsertRowid,
        details: `${isFuture ? 'Scheduled' : 'Sent'} "${cleanTitle}" to ${cleanTarget} (${resultInfo.delivered}/${resultInfo.targeted})`
      });

      const created = db.prepare('SELECT * FROM admin_announcements WHERE id = ?').get(ins.lastInsertRowid);
      res.status(201).json({
        success: true,
        campaign: created,
        message: isFuture
          ? `Notification scheduled for ${new Date(schedMs).toLocaleString()} (${recipients.length} targeted recipients).`
          : `Notification delivered to ${resultInfo.delivered} active recipient(s).`
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to create notification campaign.' });
    }
  });

  router.put('/api/admin/modules/notifications/:id', authenticateToken, requireModuleAccess('notifications'), (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM admin_announcements WHERE id = ?').get(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Notification campaign not found.' });
      if (existing.status !== 'scheduled') {
        return res.status(400).json({ error: 'Only scheduled notifications can be edited before sending.' });
      }

      const { title, message, category, target_role, scheduled_for, link } = req.body || {};
      const nextSched = scheduled_for ? new Date(scheduled_for).toISOString() : existing.scheduled_for;
      const recipients = getRecipientsForRole(target_role || existing.target_role);

      db.prepare(`
        UPDATE admin_announcements
        SET title = COALESCE(?, title),
            message = COALESCE(?, message),
            category = COALESCE(?, category),
            target_role = COALESCE(?, target_role),
            scheduled_for = ?,
            link = COALESCE(?, link),
            target_count = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        title ? String(title).trim() : null,
        message ? String(message).trim() : null,
        category || null,
        target_role || null,
        nextSched,
        link || null,
        recipients.length,
        existing.id
      );

      logAdminActivity(req, {
        module: 'notifications',
        action: 'edit_scheduled_notification',
        targetType: 'announcement',
        targetId: existing.id,
        details: `Updated scheduled notification #${existing.id}`
      });

      const updated = db.prepare('SELECT * FROM admin_announcements WHERE id = ?').get(existing.id);
      res.json({ success: true, campaign: updated, message: 'Scheduled notification updated.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update scheduled notification.' });
    }
  });

  router.post('/api/admin/modules/notifications/:id/send-now', authenticateToken, requireModuleAccess('notifications'), async (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM admin_announcements WHERE id = ?').get(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Notification campaign not found.' });
      if (existing.status === 'sent') return res.status(400).json({ error: 'Notification was already dispatched.' });
      const baseUrl = typeof getPublicAppBaseUrl === 'function' ? getPublicAppBaseUrl(req) : undefined;
      const resultInfo = await dispatchAnnouncementCampaign(existing.id, baseUrl);
      logAdminActivity(req, {
        module: 'notifications',
        action: 'send_now_notification',
        targetType: 'announcement',
        targetId: existing.id,
        details: `Dispatched "${existing.title}" immediately (${resultInfo.delivered} recipients)`
      });
      res.json({ success: true, ...resultInfo, message: `Dispatched to ${resultInfo.delivered} recipient(s).` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to send scheduled notification.' });
    }
  });

  router.delete('/api/admin/modules/notifications/:id', authenticateToken, requireModuleAccess('notifications'), (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM admin_announcements WHERE id = ?').get(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Notification campaign not found.' });
      db.prepare('DELETE FROM admin_announcements WHERE id = ?').run(existing.id);
      logAdminActivity(req, {
        module: 'notifications',
        action: 'delete_notification_campaign',
        targetType: 'announcement',
        targetId: existing.id,
        details: `Removed notification campaign "${existing.title}"`
      });
      res.json({ success: true, message: 'Notification campaign deleted.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete notification campaign.' });
    }
  });

  // ==========================================
  // MODULE 7: ENHANCED INQUIRY MANAGEMENT
  // ==========================================
  function normalizeInquiryStatus(raw) {
    const s = String(raw || 'new').toLowerCase().trim();
    if (s === 'pending' || s === 'new') return 'new';
    if (s === 'responded' || s === 'resolved') return 'resolved';
    if (s === 'archived' || s === 'closed') return 'closed';
    if (s === 'in_progress') return 'in_progress';
    return 'new';
  }

  router.get('/api/admin/modules/inquiries', authenticateToken, requireModuleAccess('inquiries'), (req, res) => {
    try {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      const statusFilter = String(req.query.status || 'all').toLowerCase().trim();
      const categoryFilter = String(req.query.category || 'all').toLowerCase().trim();
      const priorityFilter = String(req.query.priority || 'all').toLowerCase().trim();
      const search = String(req.query.search || '').trim().toLowerCase();

      const rows = db.prepare(`
        SELECT i.*, u.name as responder_name
        FROM inquiries i
        LEFT JOIN users u ON i.responded_by = u.id
        ORDER BY CASE WHEN i.priority = 'urgent' THEN 0 ELSE 1 END,
                 CASE WHEN i.status IN ('pending', 'new', 'in_progress') THEN 0 ELSE 1 END,
                 datetime(i.created_at) DESC, i.id DESC
      `).all();

      const msgRows = db.prepare('SELECT * FROM inquiry_messages ORDER BY datetime(created_at) ASC, id ASC').all();
      const msgMap = new Map();
      for (const m of msgRows) {
        if (!msgMap.has(m.inquiry_id)) msgMap.set(m.inquiry_id, []);
        msgMap.get(m.inquiry_id).push(m);
      }

      let inquiries = rows.map(r => {
        const normStatus = normalizeInquiryStatus(r.status);
        const ageHours = r.created_at ? ((Date.now() - Date.parse(r.created_at)) / 3600000) : 0;
        const isUrgent = String(r.priority || '').toLowerCase() === 'urgent' || ((normStatus === 'new' || normStatus === 'in_progress') && ageHours >= 24);
        const history = msgMap.get(r.id) || [];
        return {
          ...r,
          category: r.category || 'General',
          priority: r.priority || 'normal',
          normalized_status: normStatus,
          is_urgent: isUrgent,
          thread_messages: history
        };
      });

      const counts = {
        all: inquiries.length,
        new: inquiries.filter(i => i.normalized_status === 'new').length,
        in_progress: inquiries.filter(i => i.normalized_status === 'in_progress').length,
        resolved: inquiries.filter(i => i.normalized_status === 'resolved').length,
        closed: inquiries.filter(i => i.normalized_status === 'closed').length,
        urgent: inquiries.filter(i => i.is_urgent && !['resolved', 'closed'].includes(i.normalized_status)).length
      };

      inquiries = inquiries.filter(i => {
        if (statusFilter !== 'all') {
          if (statusFilter === 'pending' && i.normalized_status !== 'new') return false;
          else if (statusFilter === 'responded' && i.normalized_status !== 'resolved') return false;
          else if (!['pending', 'responded'].includes(statusFilter) && i.normalized_status !== statusFilter) return false;
        }
        if (categoryFilter !== 'all' && String(i.category).toLowerCase() !== categoryFilter) return false;
        if (priorityFilter === 'urgent' && !i.is_urgent) return false;
        if (priorityFilter === 'normal' && i.is_urgent) return false;
        if (search) {
          const hit = (i.name || '').toLowerCase().includes(search)
            || (i.email || '').toLowerCase().includes(search)
            || (i.subject || '').toLowerCase().includes(search)
            || (i.message || '').toLowerCase().includes(search)
            || (i.category || '').toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      });

      res.json({ success: true, inquiries, counts });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load inquiries.' });
    }
  });

  router.patch('/api/admin/modules/inquiries/:id', authenticateToken, requireModuleAccess('inquiries'), (req, res) => {
    try {
      const inq = db.prepare('SELECT * FROM inquiries WHERE id = ?').get(req.params.id);
      if (!inq) return res.status(404).json({ error: 'Inquiry not found.' });
      const { category, status, priority, internal_notes } = req.body || {};

      const validStatuses = ['pending', 'new', 'in_progress', 'responded', 'resolved', 'closed', 'archived'];
      const nextStatus = status && validStatuses.includes(String(status).toLowerCase()) ? String(status).toLowerCase() : inq.status;

      db.prepare(`
        UPDATE inquiries
        SET category = COALESCE(?, category),
            status = ?,
            priority = COALESCE(?, priority),
            internal_notes = COALESCE(?, internal_notes),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        category ? String(category).trim() : null,
        nextStatus,
        priority ? String(priority).trim() : null,
        internal_notes !== undefined ? String(internal_notes).trim() : null,
        inq.id
      );

      logAdminActivity(req, {
        module: 'inquiries',
        action: 'update_inquiry_metadata',
        targetType: 'inquiry',
        targetId: inq.id,
        details: `Updated inquiry #${inq.id} (status=${nextStatus})`
      });

      res.json({ success: true, message: 'Inquiry metadata updated.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update inquiry.' });
    }
  });

  router.post('/api/admin/modules/inquiries/:id/reply', authenticateToken, requireModuleAccess('inquiries'), async (req, res) => {
    try {
      const inq = db.prepare('SELECT * FROM inquiries WHERE id = ?').get(req.params.id);
      if (!inq) return res.status(404).json({ error: 'Inquiry not found.' });

      const {
        response,
        is_internal = false,
        status = 'resolved',
        category,
        priority,
        internal_notes
      } = req.body || {};

      const cleanReply = String(response || '').trim();
      if (!cleanReply) {
        return res.status(400).json({ error: 'Reply or note message cannot be empty.' });
      }

      const validStatuses = ['new', 'in_progress', 'resolved', 'closed', 'pending', 'responded'];
      const targetStatus = validStatuses.includes(String(status).toLowerCase()) ? String(status).toLowerCase() : 'resolved';

      db.transaction(() => {
        db.prepare(`
          INSERT INTO inquiry_messages (inquiry_id, sender_role, sender_id, sender_name, message, is_internal)
          VALUES (?, 'admin', ?, ?, ?, ?)
        `).run(inq.id, req.user.id, req.user.name, cleanReply, is_internal ? 1 : 0);

        if (is_internal) {
          db.prepare(`
            UPDATE inquiries
            SET internal_notes = ?,
                category = COALESCE(?, category),
                priority = COALESCE(?, priority),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(internal_notes !== undefined ? String(internal_notes).trim() : cleanReply, category || null, priority || null, inq.id);
        } else {
          db.prepare(`
            UPDATE inquiries
            SET admin_response = ?,
                status = ?,
                category = COALESCE(?, category),
                priority = COALESCE(?, priority),
                internal_notes = COALESCE(?, internal_notes),
                responded_by = ?,
                responded_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(cleanReply, targetStatus, category || null, priority || null, internal_notes !== undefined ? String(internal_notes).trim() : null, req.user.id, inq.id);
        }
      })();

      if (!is_internal) {
        let regUser = db.prepare('SELECT id, name, email FROM users WHERE LOWER(email) = LOWER(?)').get(String(inq.email || '').trim());
        if (!regUser) {
          try {
            const linked = db.prepare('SELECT user_id FROM oauth_linked_accounts WHERE LOWER(email) = LOWER(?) LIMIT 1').get(String(inq.email || '').trim());
            if (linked?.user_id) regUser = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(linked.user_id);
          } catch (e) {}
        }
        const baseUrl = typeof getPublicAppBaseUrl === 'function' ? getPublicAppBaseUrl(req) : undefined;
        const notifTitle = `Inquiry Response: ${inq.subject || 'Aviora Support'}`;
        const notifMessage = `${req.user.name} responded to your inquiry ("${inq.subject || 'Support Inquiry'}"):\n\n${cleanReply}`;
        const notifLink = `#inquiry-response?id=${inq.id}`;
        if (regUser) {
          sendNotification(
            regUser.id,
            notifTitle,
            notifMessage,
            'inquiry',
            notifLink,
            { baseUrl, forceEmail: true, forceInApp: true }
          );
        }
        if (isVercel && typeof flushPendingEmails === 'function') {
          try { await flushPendingEmails(1500); } catch (e) {}
        }
      }

      logAdminActivity(req, {
        module: 'inquiries',
        action: is_internal ? 'add_internal_note' : 'reply_inquiry',
        targetType: 'inquiry',
        targetId: inq.id,
        details: `${is_internal ? 'Added internal note' : 'Replied'} on inquiry #${inq.id} (${inq.name})`
      });

      res.json({ success: true, message: is_internal ? 'Internal note saved.' : 'Reply recorded and status updated.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to submit inquiry reply.' });
    }
  });

  // ==========================================
  // MODULE 8: FINANCE & REVENUE ANALYTICS (STRICT REAL DB LEDGER)
  // ==========================================
  function collectRealFinanceLedger() {
    const rows = [];

    // 1. All submitted PayPal / GCash proof transactions joined to invoices
    const ppRows = db.prepare(`
      SELECT
        p.id as payment_id, p.transaction_code, p.invoice_id, p.invoice_number, p.student_id,
        p.payment_channel, p.amount, p.currency_code, p.currency_symbol, p.paypal_reference_number,
        p.payment_date, p.submitted_at, p.verified_at, p.verified_by_name, p.status, p.admin_notes,
        i.item_type, i.title as item_title, i.base_amount_usd,
        u.name as student_name, u.email as student_email
      FROM paypal_payments p
      JOIN invoices i ON p.invoice_id = i.id
      JOIN users u ON p.student_id = u.id
      ORDER BY datetime(p.submitted_at) DESC, p.id DESC
    `).all();

    for (const p of ppRows) {
      const normStatus = p.status === 'accepted' ? 'successful' : (p.status === 'not_received' ? 'failed' : 'pending');
      rows.push({
        ledger_id: `PP-${p.payment_id}`,
        source: 'paypal_payments',
        payment_id: p.payment_id,
        invoice_id: p.invoice_id,
        transaction_id: p.transaction_code || p.invoice_number,
        reference_number: p.paypal_reference_number || p.invoice_number,
        student_id: p.student_id,
        student_name: p.student_name,
        student_email: p.student_email,
        category: p.item_type || 'invoice',
        description: p.item_title || 'Aviora Service Invoice',
        payment_method: String(p.payment_channel || 'paypal').replace(/_/g, ' ').toUpperCase(),
        amount: Number(p.amount || 0),
        amount_usd: Number(p.base_amount_usd || p.amount || 0),
        currency_code: p.currency_code || 'USD',
        currency_symbol: p.currency_symbol || '$',
        status: normStatus,
        raw_status: p.status,
        transaction_date: p.verified_at || p.payment_date || p.submitted_at,
        verified_by_name: p.verified_by_name || null,
        notes: p.admin_notes || null
      });
    }

    // 2. Unsubmitted / directly-marked invoices with no paypal_payments row
    const standaloneInvoices = db.prepare(`
      SELECT i.*, u.name as student_name, u.email as student_email
      FROM invoices i
      JOIN users u ON i.student_id = u.id
      WHERE NOT EXISTS (SELECT 1 FROM paypal_payments pp WHERE pp.invoice_id = i.id)
      ORDER BY datetime(i.created_at) DESC, i.id DESC
    `).all();

    for (const inv of standaloneInvoices) {
      const normStatus = inv.status === 'accepted'
        ? 'successful'
        : (inv.status === 'cancelled' ? 'refunded' : (inv.status === 'not_received' ? 'failed' : 'pending'));
      rows.push({
        ledger_id: `INV-${inv.id}`,
        source: 'invoices',
        payment_id: null,
        invoice_id: inv.id,
        transaction_id: inv.invoice_number,
        reference_number: inv.invoice_number,
        student_id: inv.student_id,
        student_name: inv.student_name,
        student_email: inv.student_email,
        category: inv.item_type || 'invoice',
        description: inv.title || 'Student Invoice',
        payment_method: 'INVOICE CHECKOUT',
        amount: Number(inv.amount || 0),
        amount_usd: Number(inv.base_amount_usd || inv.amount || 0),
        currency_code: inv.currency_code || 'USD',
        currency_symbol: inv.currency_symbol || '$',
        status: normStatus,
        raw_status: inv.status,
        transaction_date: inv.updated_at || inv.created_at,
        verified_by_name: null,
        notes: inv.description || null
      });
    }

    // 3. Direct subscription transactions that do not duplicate an invoice
    const directSubs = db.prepare(`
      SELECT ss.*, u.name as student_name, u.email as student_email
      FROM student_subscriptions ss
      JOIN users u ON ss.user_id = u.id
      WHERE COALESCE(ss.price_paid, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM invoices iv
          WHERE iv.fulfilled_ref_id = ss.id AND iv.item_type = 'subscription_package'
        )
        AND COALESCE(ss.invoice_id, 0) = 0
      ORDER BY datetime(ss.purchase_date) DESC, ss.id DESC
    `).all();

    for (const s of directSubs) {
      const normStatus = s.status === 'cancelled' ? 'refunded' : (s.status === 'pending' ? 'pending' : 'successful');
      rows.push({
        ledger_id: `SUB-${s.id}`,
        source: 'student_subscriptions',
        payment_id: null,
        invoice_id: null,
        transaction_id: `SUB-${String(s.id).padStart(5, '0')}`,
        reference_number: `SUB-${String(s.id).padStart(5, '0')}`,
        student_id: s.user_id,
        student_name: s.student_name,
        student_email: s.student_email,
        category: 'subscription_package',
        description: `${s.plan_name} (${s.lessons_total} lessons)`,
        payment_method: 'DIRECT SUBSCRIPTION',
        amount: Number(s.price_paid || 0),
        amount_usd: Number(s.price_paid || 0),
        currency_code: 'USD',
        currency_symbol: '$',
        status: normStatus,
        raw_status: s.status,
        transaction_date: s.purchase_date || s.created_at,
        verified_by_name: 'Platform Checkout',
        notes: s.cancellation_reason || null
      });
    }

    // 4. Direct 1-on-1 lesson bookings not covered by subscription credit and not linked to an invoice
    const directLessons = db.prepare(`
      SELECT tr.*, u.name as student_name, u.email as student_email, t.name as tutor_name
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      JOIN users t ON tr.tutor_id = t.id
      WHERE COALESCE(tr.total_amount, 0) > 0
        AND LOWER(COALESCE(tr.payment_method, 'card')) != 'subscription'
        AND NOT EXISTS (
          SELECT 1 FROM invoices iv
          WHERE iv.fulfilled_ref_id = tr.id AND iv.item_type IN ('single_lesson', 'trial_lesson')
        )
      ORDER BY datetime(tr.created_at) DESC, tr.id DESC
    `).all();

    for (const l of directLessons) {
      let normStatus = 'pending';
      if (l.status === 'accepted' || l.status === 'completed') normStatus = 'successful';
      else if (l.status === 'cancelled' || l.wallet_refunded_at) normStatus = 'refunded';
      else if (l.status === 'declined') normStatus = 'failed';
      rows.push({
        ledger_id: `LES-${l.id}`,
        source: 'tutoring_requests',
        payment_id: null,
        invoice_id: null,
        transaction_id: `SES-${String(l.id).padStart(5, '0')}`,
        reference_number: `SES-${String(l.id).padStart(5, '0')}`,
        student_id: l.student_id,
        student_name: l.student_name,
        student_email: l.student_email,
        category: 'single_lesson',
        description: `${l.subject} 1-on-1 with ${l.tutor_name}`,
        payment_method: String(l.payment_method || 'card').toUpperCase(),
        amount: Number(l.total_amount || 0),
        amount_usd: Number(l.total_amount || 0),
        currency_code: 'USD',
        currency_symbol: '$',
        status: normStatus,
        raw_status: l.status,
        transaction_date: l.created_at,
        verified_by_name: null,
        notes: l.notes || null
      });
    }

    // 5. Direct Aviora Buddy bookings not linked to an invoice
    const directBuddy = db.prepare(`
      SELECT bs.*, u1.name as student_name, u1.email as student_email
      FROM buddy_sessions bs
      JOIN users u1 ON bs.student1_id = u1.id
      WHERE COALESCE(bs.fee_per_student, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM invoices iv
          WHERE iv.fulfilled_ref_id = bs.id AND iv.item_type = 'buddy_session'
        )
      ORDER BY datetime(bs.created_at) DESC, bs.id DESC
    `).all();

    for (const b of directBuddy) {
      let normStatus = 'pending';
      if (b.status === 'active' || b.status === 'completed') normStatus = 'successful';
      else if (b.status === 'cancelled') normStatus = Number(b.student1_refunded) === 1 ? 'refunded' : 'failed';
      rows.push({
        ledger_id: `BUD-${b.id}`,
        source: 'buddy_sessions',
        payment_id: null,
        invoice_id: null,
        transaction_id: b.session_code || `BUDDY-${String(b.id).padStart(4, '0')}`,
        reference_number: b.session_code || '',
        student_id: b.student1_id,
        student_name: b.student_name,
        student_email: b.student_email,
        category: 'buddy_session',
        description: `Aviora Buddy: ${b.subject}`,
        payment_method: 'BUDDY BOOKING',
        amount: Number(b.fee_per_student || 6),
        amount_usd: Number(b.fee_per_student || 6),
        currency_code: 'USD',
        currency_symbol: '$',
        status: normStatus,
        raw_status: b.status,
        transaction_date: b.created_at,
        verified_by_name: null,
        notes: b.cancellation_reason || null
      });
    }

    rows.sort((a, b) => String(b.transaction_date || '').localeCompare(String(a.transaction_date || '')));
    return rows;
  }

  router.get('/api/admin/modules/finance', authenticateToken, requireModuleAccess('finance'), (req, res) => {
    try {
      const search = String(req.query.search || '').trim().toLowerCase();
      const status = String(req.query.status || 'all').toLowerCase().trim();
      const dateFrom = String(req.query.date_from || '').trim();
      const dateTo = String(req.query.date_to || '').trim();

      const allTx = collectRealFinanceLedger();

      const filtered = allTx.filter(tx => {
        if (status !== 'all' && tx.status !== status) return false;
        const dStr = String(tx.transaction_date || '').slice(0, 10);
        if (dateFrom && dStr < dateFrom) return false;
        if (dateTo && dStr > dateTo) return false;
        if (search) {
          const hit = (tx.student_name || '').toLowerCase().includes(search)
            || (tx.student_email || '').toLowerCase().includes(search)
            || (tx.transaction_id || '').toLowerCase().includes(search)
            || (tx.reference_number || '').toLowerCase().includes(search)
            || (tx.description || '').toLowerCase().includes(search)
            || dStr.includes(search);
          if (!hit) return false;
        }
        return true;
      });

      const successfulTx = filtered.filter(t => t.status === 'successful');
      const pendingTx = filtered.filter(t => t.status === 'pending');
      const failedRefundedTx = filtered.filter(t => t.status === 'failed' || t.status === 'refunded');
      const subscriptionTx = filtered.filter(t => t.category === 'subscription_package');

      const totalRevenueUsd = successfulTx.reduce((s, t) => s + Number(t.amount_usd || 0), 0);
      const pendingAmountUsd = pendingTx.reduce((s, t) => s + Number(t.amount_usd || 0), 0);
      const subscriptionRevenueUsd = subscriptionTx.filter(t => t.status === 'successful').reduce((s, t) => s + Number(t.amount_usd || 0), 0);

      // Monthly trend purely from real DB transactions
      const monthMap = new Map();
      for (const tx of successfulTx) {
        const mKey = String(tx.transaction_date || '').slice(0, 7) || new Date().toISOString().slice(0, 7);
        if (!monthMap.has(mKey)) monthMap.set(mKey, { month: mKey, revenue_usd: 0, count: 0 });
        const entry = monthMap.get(mKey);
        entry.revenue_usd += Number(tx.amount_usd || 0);
        entry.count++;
      }
      const monthlySeries = Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)).slice(-8);

      const methodMap = new Map();
      for (const tx of filtered) {
        const m = tx.payment_method || 'OTHER';
        if (!methodMap.has(m)) methodMap.set(m, { method: m, count: 0, revenue_usd: 0 });
        const item = methodMap.get(m);
        item.count++;
        if (tx.status === 'successful') item.revenue_usd += Number(tx.amount_usd || 0);
      }

      res.json({
        success: true,
        summary: {
          total_verified_revenue_usd: Number(totalRevenueUsd.toFixed(2)),
          successful_count: successfulTx.length,
          pending_count: pendingTx.length,
          pending_amount_usd: Number(pendingAmountUsd.toFixed(2)),
          failed_refunded_count: failedRefundedTx.length,
          subscription_revenue_usd: Number(subscriptionRevenueUsd.toFixed(2)),
          total_records: filtered.length
        },
        charts: {
          monthly: monthlySeries,
          methods: Array.from(methodMap.values())
        },
        transactions: filtered,
        subscriptionPayments: subscriptionTx
      });
    } catch (err) {
      console.error('Admin finance error:', err);
      res.status(500).json({ error: 'Failed to calculate finance ledger.' });
    }
  });

  router.get('/api/admin/modules/finance/export/csv', authenticateToken, requireModuleAccess('finance'), (req, res) => {
    try {
      const txList = collectRealFinanceLedger();
      const header = ['Transaction ID', 'Student Name', 'Student Email', 'Category', 'Description', 'Method', 'Amount USD', 'Original Amount', 'Currency', 'Status', 'Date', 'Verified By'];
      const lines = [header.map(csvEscape).join(',')];
      for (const t of txList) {
        lines.push([
          t.transaction_id,
          t.student_name,
          t.student_email,
          t.category,
          t.description,
          t.payment_method,
          Number(t.amount_usd || 0).toFixed(2),
          Number(t.amount || 0).toFixed(2),
          t.currency_code,
          t.status,
          t.transaction_date || '',
          t.verified_by_name || ''
        ].map(csvEscape).join(','));
      }

      logAdminActivity(req, {
        module: 'finance',
        action: 'export_finance_csv',
        targetType: 'export',
        details: `Exported ${txList.length} verified/tracked financial transactions to CSV`
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="aviora-finance-report-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(lines.join('\r\n'));
    } catch (err) {
      res.status(500).json({ error: 'Failed to export finance CSV.' });
    }
  });

  // ==========================================
  // MODULE 9: STUDENTS ACHIEVEMENTS (FULL GOVERNANCE + CATEGORIES + DIRECT AWARD)
  // ==========================================
  router.get('/api/admin/modules/achievements', authenticateToken, requireModuleAccess('achievements'), (req, res) => {
    try {
      const status = String(req.query.status || 'all').toLowerCase().trim();
      const category = String(req.query.category || 'all').toLowerCase().trim();
      const search = String(req.query.search || '').trim().toLowerCase();

      const rows = db.prepare(`
        SELECT sa.*,
               tu.name as tutor_account_name,
               su.email as student_email,
               ru.name as reviewer_name
        FROM student_achievements sa
        LEFT JOIN users tu ON sa.tutor_id = tu.id
        LEFT JOIN users su ON sa.student_id = su.id
        LEFT JOIN users ru ON sa.reviewed_by = ru.id
        ORDER BY CASE sa.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
                 datetime(sa.created_at) DESC, sa.id DESC
      `).all();

      const categories = db.prepare('SELECT * FROM achievement_categories ORDER BY is_active DESC, id ASC').all();

      const rawStudentMilestones = db.prepare(`
        SELECT u.id, u.name, u.email, u.avatar_url, sp.grade_level,
               (SELECT COUNT(*) FROM tutoring_requests WHERE student_id = u.id AND status = 'completed') as completed_lessons,
               (SELECT COUNT(*) FROM tutor_tasks WHERE student_id = u.id AND status = 'graded') as completed_tasks,
               (SELECT COUNT(*) FROM student_achievements WHERE student_id = u.id AND status = 'approved') as earned_achievements,
               (SELECT COUNT(*) FROM student_certifications WHERE student_id = u.id AND status = 'issued') as earned_certificates
        FROM users u
        LEFT JOIN student_profiles sp ON sp.user_id = u.id
        WHERE u.role = 'student'
        ORDER BY completed_lessons DESC, completed_tasks DESC, u.name ASC
      `).all();
      const studentMilestones = applyAvatarOnRows(rawStudentMilestones, 'id', 'avatar_url');

      const counts = {
        all: rows.length,
        pending: rows.filter(r => r.status === 'pending').length,
        approved: rows.filter(r => r.status === 'approved').length,
        rejected: rows.filter(r => r.status === 'rejected').length,
        featured: rows.filter(r => Number(r.is_featured) === 1).length
      };

      const achievements = rows.filter(r => {
        if (status !== 'all' && r.status !== status) return false;
        if (category !== 'all' && String(r.category).toLowerCase() !== category) return false;
        if (search) {
          const hit = (r.title || '').toLowerCase().includes(search)
            || (r.student_name || '').toLowerCase().includes(search)
            || (r.award || '').toLowerCase().includes(search)
            || (r.category_label || '').toLowerCase().includes(search)
            || (r.mentor_name || '').toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      });

      res.json({ success: true, achievements, counts, categories, studentMilestones });
    } catch (err) {
      console.error('Admin module achievements error:', err);
      res.status(500).json({ error: 'Failed to load student achievements.' });
    }
  });

  router.post('/api/admin/modules/achievements/categories', authenticateToken, requireModuleAccess('achievements'), (req, res) => {
    try {
      const { id, name, slug, description = '', criteria = '', badge_icon = '🏆', is_active = true } = req.body || {};
      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'Category name is required.' });
      }
      const cleanSlug = (slug ? String(slug) : String(name)).toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (!cleanSlug) return res.status(400).json({ error: 'Invalid category slug.' });

      if (id) {
        db.prepare(`
          UPDATE achievement_categories
          SET name = ?, description = ?, criteria = ?, badge_icon = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(String(name).trim(), String(description).trim(), String(criteria).trim(), String(badge_icon || '🏆'), is_active ? 1 : 0, id);
      } else {
        db.prepare(`
          INSERT INTO achievement_categories (slug, name, description, criteria, badge_icon, is_active)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(slug) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            criteria = excluded.criteria,
            badge_icon = excluded.badge_icon,
            is_active = excluded.is_active,
            updated_at = CURRENT_TIMESTAMP
        `).run(cleanSlug, String(name).trim(), String(description).trim(), String(criteria).trim(), String(badge_icon || '🏆'), is_active ? 1 : 0);
      }

      logAdminActivity(req, {
        module: 'achievements',
        action: 'upsert_achievement_category',
        targetType: 'achievement_category',
        targetId: cleanSlug,
        details: `Saved achievement category "${name.trim()}"`
      });

      const categories = db.prepare('SELECT * FROM achievement_categories ORDER BY is_active DESC, id ASC').all();
      res.json({ success: true, categories, message: 'Achievement category saved.' });
    } catch (err) {
      res.status(500).json({ error: 'Failed to save achievement category.' });
    }
  });

  router.post('/api/admin/modules/achievements/award', authenticateToken, requireModuleAccess('achievements'), (req, res) => {
    try {
      const {
        student_id,
        title,
        category = 'academic_excellence',
        award = 'Aviora Distinction Honor',
        summary = '',
        criteria_met = '',
        image_data = '',
        supporting_doc_url = '',
        supporting_doc_name = '',
        is_featured = false
      } = req.body || {};

      const studentId = Number(student_id);
      if (!studentId || !title || !String(title).trim()) {
        return res.status(400).json({ error: 'Please select a student and enter the achievement title.' });
      }
      const student = db.prepare(`
        SELECT u.id, u.name, u.avatar_url, sp.grade_level
        FROM users u LEFT JOIN student_profiles sp ON sp.user_id = u.id
        WHERE u.id = ? AND u.role = 'student'
      `).get(studentId);
      if (!student) return res.status(404).json({ error: 'Student account not found.' });
      student.avatar_url = resolveAvatar(student) || student.avatar_url;

      const catRow = db.prepare('SELECT * FROM achievement_categories WHERE slug = ?').get(String(category).trim());
      const categoryLabel = catRow ? catRow.name : String(category || 'Academic Excellence');
      const initials = (student.name || 'ST').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

      const ins = db.prepare(`
        INSERT INTO student_achievements (
          tutor_id, student_id, title, category, category_label, award,
          student_name, student_grade, student_avatar, mentor_name, mentor_specialty,
          summary, reflection, materials, image_data, status, admin_notes,
          criteria_met, source_type, is_featured, supporting_doc_url, supporting_doc_name,
          reviewed_by, reviewed_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, 'admin_award', ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(
        req.user.id,
        student.id,
        String(title).trim(),
        String(category || 'academic_excellence').trim(),
        categoryLabel,
        String(award || 'Aviora Distinction Honor').trim(),
        student.name,
        student.grade_level || 'Student Scholar',
        initials,
        req.user.name,
        'Aviora Academic Administration',
        String(summary || `Recognized by Aviora Education Administration for "${title.trim()}".`).trim(),
        '',
        String(criteria_met || '').trim(),
        String(image_data || ''),
        'Directly awarded by Aviora Administrator',
        String(criteria_met || '').trim(),
        is_featured ? 1 : 0,
        supporting_doc_url ? String(supporting_doc_url).trim() : null,
        supporting_doc_name ? String(supporting_doc_name).trim() : null,
        req.user.id
      );

      sendNotification(
        student.id,
        `New Achievement Awarded: ${title.trim()}`,
        `Congratulations ${student.name}! You have received the "${award}" recognition for "${title.trim()}" (${categoryLabel}). It is now displayed on your Student Profile.`,
        'success',
        '#student-portal'
      );

      logAdminActivity(req, {
        module: 'achievements',
        action: 'award_student_achievement',
        targetType: 'achievement',
        targetId: ins.lastInsertRowid,
        details: `Awarded "${title.trim()}" (${categoryLabel}) to ${student.name}`
      });

      const created = db.prepare('SELECT * FROM student_achievements WHERE id = ?').get(ins.lastInsertRowid);
      res.status(201).json({ success: true, message: `Achievement awarded to ${student.name}.`, achievement: created });
    } catch (err) {
      console.error('Award achievement error:', err);
      res.status(500).json({ error: 'Failed to award achievement.' });
    }
  });

  // ==========================================
  // MODULE 10: SUBSCRIPTIONS MANAGEMENT (PLANS CRUD + SUBSCRIBER MONITORING)
  // ==========================================
  router.get('/api/admin/modules/subscriptions', authenticateToken, requireModuleAccess('subscriptions'), (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    try {
      const statusFilter = String(req.query.status || 'all').toLowerCase().trim();
      const planFilter = String(req.query.plan || 'all').toLowerCase().trim();
      const search = String(req.query.search || '').trim().toLowerCase();

      if (typeof reconcileStudentSubscriptions === 'function') {
        try {
          const usersToReconcile = db.prepare("SELECT DISTINCT user_id FROM student_subscriptions WHERE status IN ('active', 'exhausted')").all();
          for (const row of usersToReconcile) reconcileStudentSubscriptions(row.user_id);
        } catch (e) {}
      }

      const plans = db.prepare('SELECT * FROM subscription_plans ORDER BY sort_order ASC, id ASC').all().map(p => ({
        ...p,
        features: safeJsonParse(p.features_json, []),
        is_trial: Number(p.is_trial) === 1,
        is_popular: Number(p.is_popular) === 1,
        is_suggested: Number(p.is_suggested) === 1,
        is_active: Number(p.is_active) === 1
      }));

      const rawSubsQuery = db.prepare(`
        SELECT ss.*,
               u.name as student_name, u.email as student_email, u.avatar_url as student_avatar,
               inv.invoice_number, inv.status as invoice_status, inv.amount as invoice_amount,
               inv.currency_code as invoice_currency_code, inv.currency_symbol as invoice_currency_symbol,
               pp.id as payment_id, pp.transaction_code, pp.status as payment_status,
               pp.payment_channel, pp.amount as payment_amount, pp.submitted_at as payment_submitted_at,
               pp.proof_filename, pp.paypal_reference_number
        FROM student_subscriptions ss
        JOIN users u ON ss.user_id = u.id
        LEFT JOIN invoices inv ON (inv.id = ss.invoice_id OR (inv.fulfilled_ref_id = ss.id AND inv.item_type IN ('subscription_package', 'trial_lesson')))
        LEFT JOIN paypal_payments pp ON pp.id = COALESCE(
          ss.payment_id,
          (SELECT id FROM paypal_payments WHERE invoice_id = inv.id ORDER BY id DESC LIMIT 1)
        )
        ORDER BY
          CASE LOWER(COALESCE(ss.status, ''))
            WHEN 'pending_approval' THEN 0
            WHEN 'pending' THEN 0
            WHEN 'active' THEN 1
            WHEN 'rejected' THEN 2
            ELSE 3
          END,
          datetime(COALESCE(ss.updated_at, ss.created_at, ss.purchase_date)) DESC, ss.id DESC
      `).all();
      const rawSubs = applyAvatarOnRows(rawSubsQuery, 'user_id', 'student_avatar');

      let subscriptions = rawSubs.map(s => {
        const expMs = s.expires_at ? Date.parse(String(s.expires_at).replace(' ', 'T') + (String(s.expires_at).includes('T') ? '' : 'Z')) : NaN;
        let effectiveStatus = String(s.status || '').toLowerCase();
        if (effectiveStatus === 'pending') effectiveStatus = 'pending_approval';
        if (effectiveStatus === 'active' && !Number.isNaN(expMs) && expMs < Date.now()) {
          effectiveStatus = 'expired';
        }
        const totalL = Number(s.lessons_total) || 0;
        const durationDays = Number(s.duration_days) || ((!Number(s.is_trial) && (totalL === 4 || totalL === 8)) ? 30 : 60);
        return {
          ...s,
          duration_days: durationDays,
          effective_status: effectiveStatus,
          start_date: ['active', 'expired', 'exhausted', 'overdue', 'cancelled'].includes(effectiveStatus) ? (s.approved_at || s.purchase_date || null) : null,
          days_remaining: (effectiveStatus === 'active' && !Number.isNaN(expMs)) ? Math.max(0, Math.ceil((expMs - Date.now()) / 86400000)) : 0
        };
      });

      const counts = {
        all: subscriptions.length,
        pending_approval: subscriptions.filter(s => s.effective_status === 'pending_approval').length,
        active: subscriptions.filter(s => s.effective_status === 'active').length,
        rejected: subscriptions.filter(s => s.effective_status === 'rejected').length,
        expired: subscriptions.filter(s => s.effective_status === 'expired').length,
        exhausted: subscriptions.filter(s => s.effective_status === 'exhausted').length,
        pending: subscriptions.filter(s => s.effective_status === 'pending_approval').length,
        cancelled: subscriptions.filter(s => s.effective_status === 'cancelled').length,
        overdue: subscriptions.filter(s => s.effective_status === 'overdue').length
      };

      subscriptions = subscriptions.filter(s => {
        if (statusFilter !== 'all') {
          const normalizedFilter = statusFilter === 'pending' ? 'pending_approval' : statusFilter;
          if (s.effective_status !== normalizedFilter) return false;
        }
        if (planFilter !== 'all' && !String(s.plan_name || '').toLowerCase().includes(planFilter) && String(s.plan_key || '').toLowerCase() !== planFilter) return false;
        if (search) {
          const hit = (s.student_name || '').toLowerCase().includes(search)
            || (s.student_email || '').toLowerCase().includes(search)
            || (s.plan_name || '').toLowerCase().includes(search)
            || (s.transaction_code || '').toLowerCase().includes(search)
            || (s.invoice_number || '').toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      });

      res.json({ success: true, plans, subscriptions, counts });
    } catch (err) {
      console.error('Admin subscriptions error:', err);
      res.status(500).json({ error: 'Failed to load subscription management data.' });
    }
  });

  router.post('/api/admin/modules/subscriptions/plans', authenticateToken, requireModuleAccess('subscriptions'), (req, res) => {
    try {
      const {
        plan_key,
        name,
        tier_label = 'Custom Plan',
        description = '',
        lessons_count,
        duration_days = 30,
        duration_minutes = 50,
        price_usd = 0,
        features = [],
        is_popular = false,
        is_suggested = false,
        is_active = true
      } = req.body || {};

      if (!name || !String(name).trim() || !Number(lessons_count) || Number(lessons_count) < 1) {
        return res.status(400).json({ error: 'Plan name and valid lessons count (>= 1) are required.' });
      }

      const rawKey = (plan_key ? String(plan_key) : `${Number(lessons_count)}_lessons_${Date.now().toString(36).slice(-4)}`)
        .toLowerCase().trim().replace(/[^a-z0-9_]+/g, '_');

      const existingKey = db.prepare('SELECT id FROM subscription_plans WHERE plan_key = ?').get(rawKey);
      if (existingKey) {
        return res.status(409).json({ error: 'A subscription plan with that plan key already exists.' });
      }

      const featuresList = Array.isArray(features)
        ? features.map(s => String(s).trim()).filter(Boolean)
        : String(features || '').split('\n').map(s => s.trim()).filter(Boolean);

      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM subscription_plans').get()?.m || 0;

      const ins = db.prepare(`
        INSERT INTO subscription_plans
        (plan_key, name, tier_label, description, lessons_count, duration_days, duration_minutes, price_usd, features_json, is_trial, is_popular, is_suggested, is_active, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      `).run(
        rawKey,
        String(name).trim(),
        String(tier_label || '').trim(),
        String(description || '').trim(),
        Math.max(1, parseInt(lessons_count, 10)),
        Math.max(1, parseInt(duration_days, 10) || 30),
        Math.max(15, parseInt(duration_minutes, 10) || 50),
        Math.max(0, Number(price_usd) || 0),
        JSON.stringify(featuresList),
        is_popular ? 1 : 0,
        is_suggested ? 1 : 0,
        is_active !== false ? 1 : 0,
        maxOrder + 1
      );

      logAdminActivity(req, {
        module: 'subscriptions',
        action: 'create_subscription_plan',
        targetType: 'subscription_plan',
        targetId: ins.lastInsertRowid,
        details: `Created subscription plan "${name.trim()}" (${lessons_count} lessons, ${duration_days}d)`
      });

      const created = db.prepare('SELECT * FROM subscription_plans WHERE id = ?').get(ins.lastInsertRowid);
      res.status(201).json({
        success: true,
        message: 'Subscription plan created.',
        plan: { ...created, features: featuresList }
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to create subscription plan.' });
    }
  });

  router.put('/api/admin/modules/subscriptions/plans/:id', authenticateToken, requireModuleAccess('subscriptions'), (req, res) => {
    try {
      const plan = db.prepare('SELECT * FROM subscription_plans WHERE id = ?').get(req.params.id);
      if (!plan) return res.status(404).json({ error: 'Subscription plan not found.' });

      const { name, tier_label, description, lessons_count, duration_days, duration_minutes, price_usd, features, is_popular, is_suggested, is_active } = req.body || {};

      let featuresJson = plan.features_json;
      if (features !== undefined) {
        const list = Array.isArray(features)
          ? features.map(s => String(s).trim()).filter(Boolean)
          : String(features || '').split('\n').map(s => s.trim()).filter(Boolean);
        featuresJson = JSON.stringify(list);
      }

      db.prepare(`
        UPDATE subscription_plans
        SET name = COALESCE(?, name),
            tier_label = COALESCE(?, tier_label),
            description = COALESCE(?, description),
            lessons_count = COALESCE(?, lessons_count),
            duration_days = COALESCE(?, duration_days),
            duration_minutes = COALESCE(?, duration_minutes),
            price_usd = COALESCE(?, price_usd),
            features_json = ?,
            is_popular = COALESCE(?, is_popular),
            is_suggested = COALESCE(?, is_suggested),
            is_active = COALESCE(?, is_active),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        name ? String(name).trim() : null,
        tier_label !== undefined ? String(tier_label).trim() : null,
        description !== undefined ? String(description).trim() : null,
        lessons_count != null ? Math.max(1, parseInt(lessons_count, 10)) : null,
        duration_days != null ? Math.max(1, parseInt(duration_days, 10)) : null,
        duration_minutes != null ? Math.max(15, parseInt(duration_minutes, 10)) : null,
        price_usd != null ? Math.max(0, Number(price_usd)) : null,
        featuresJson,
        is_popular !== undefined ? (is_popular ? 1 : 0) : null,
        is_suggested !== undefined ? (is_suggested ? 1 : 0) : null,
        is_active !== undefined ? (is_active ? 1 : 0) : null,
        plan.id
      );

      logAdminActivity(req, {
        module: 'subscriptions',
        action: 'update_subscription_plan',
        targetType: 'subscription_plan',
        targetId: plan.id,
        details: `Updated subscription plan "${name || plan.name}" (existing subscriber histories preserved)`
      });

      const updated = db.prepare('SELECT * FROM subscription_plans WHERE id = ?').get(plan.id);
      res.json({
        success: true,
        message: 'Subscription plan updated (existing subscriber records preserved).',
        plan: { ...updated, features: safeJsonParse(updated.features_json, []) }
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update subscription plan.' });
    }
  });

  router.post('/api/admin/modules/subscriptions/student/:id/status', authenticateToken, requireModuleAccess('subscriptions'), async (req, res) => {
    try {
      const sub = db.prepare(`
        SELECT ss.*, u.name as student_name
        FROM student_subscriptions ss JOIN users u ON ss.user_id = u.id WHERE ss.id = ?
      `).get(req.params.id);
      if (!sub) return res.status(404).json({ error: 'Student subscription record not found.' });

      const { action, extend_days = 30, reason = '', admin_notes = '' } = req.body || {};
      if (!['approve', 'reject', 'cancel', 'renew', 'mark_overdue', 'mark_expired'].includes(action)) {
        return res.status(400).json({ error: 'Invalid subscription action.' });
      }

      if (action === 'approve') {
        if (typeof approveSubscriptionByAdmin !== 'function') {
          return res.status(500).json({ error: 'Subscription approval handler unavailable.' });
        }
        const approvalResult = approveSubscriptionByAdmin({
          subscriptionId: sub.id,
          adminUser: req.user,
          adminNotes: (admin_notes || reason || '').trim()
        });
        logAdminActivity(req, {
          module: 'subscriptions',
          action: 'subscription_approve',
          targetType: 'student_subscription',
          targetId: sub.id,
          details: `Approved and activated "${sub.plan_name}" for ${sub.student_name} starting ${approvalResult.subscription?.formatted_start_date || 'today'}`
        });
        return res.json({
          success: true,
          message: `Subscription "${sub.plan_name}" approved & activated! Start date: ${approvalResult.subscription?.formatted_start_date || 'today'} • Expires: ${approvalResult.subscription?.formatted_expires_at || ''}.`,
          subscription: approvalResult.subscription || null
        });
      }

      if (action === 'reject') {
        if (typeof rejectSubscriptionByAdmin !== 'function') {
          return res.status(500).json({ error: 'Subscription rejection handler unavailable.' });
        }
        const rejectResult = rejectSubscriptionByAdmin({
          subscriptionId: sub.id,
          adminUser: req.user,
          adminNotes: (reason || admin_notes || '').trim()
        });
        logAdminActivity(req, {
          module: 'subscriptions',
          action: 'subscription_reject',
          targetType: 'student_subscription',
          targetId: sub.id,
          details: `Rejected pending subscription "${sub.plan_name}" for ${sub.student_name}`
        });
        return res.json({
          success: true,
          message: `Subscription "${sub.plan_name}" rejected and student notified.`,
          subscription: rejectResult.subscription || null
        });
      }

      const baseUrl = typeof getPublicAppBaseUrl === 'function' ? getPublicAppBaseUrl(req) : undefined;

      if (action === 'cancel') {
        db.prepare(`
          UPDATE student_subscriptions
          SET status = 'cancelled',
              lessons_remaining = 0,
              cancelled_by = ?,
              cancellation_reason = ?,
              cancelled_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(req.user.id, reason || 'Cancelled by administrator', sub.id);

        sendNotification(
          sub.user_id,
          'Subscription Cancelled',
          `Your "${sub.plan_name}" subscription has been cancelled by Administration and your access to subscription-exclusive features has ended.${reason ? ' Reason: ' + reason : ''}`,
          'warning',
          '#student-subscriptions',
          { baseUrl, forceEmail: true, forceInApp: true }
        );
      } else if (action === 'renew') {
        if (['pending_approval', 'pending', 'rejected'].includes(String(sub.status || '').toLowerCase())) {
          return res.status(400).json({ error: 'Pending or rejected subscriptions cannot be renewed without payment verification and approval.' });
        }
        const addDays = Math.max(1, parseInt(extend_days, 10) || 30);
        const nowMs = Date.now();
        const prevExpMs = Date.parse(sub.expires_at) || 0;
        const wasExpiredOrInactive = String(sub.status || '').toLowerCase() !== 'active' || prevExpMs <= nowMs;
        const baseMs = Math.max(nowMs, prevExpMs);
        const nextExp = new Date(baseMs + addDays * 86400000).toISOString();
        const nextDurationDays = wasExpiredOrInactive
          ? addDays
          : ((parseInt(sub.duration_days, 10) || 30) + addDays);

        db.prepare(`
          UPDATE student_subscriptions
          SET status = 'active',
              start_date = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE COALESCE(start_date, CURRENT_TIMESTAMP) END,
              approved_at = COALESCE(approved_at, CURRENT_TIMESTAMP),
              duration_days = ?,
              expires_at = ?,
              expired_at = NULL,
              cancelled_at = NULL,
              cancelled_by = NULL,
              cancellation_reason = NULL,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(wasExpiredOrInactive ? 1 : 0, nextDurationDays, nextExp, sub.id);

        sendNotification(
          sub.user_id,
          'Subscription Renewed',
          `Your "${sub.plan_name}" subscription has been renewed and extended by ${addDays} day(s) until ${new Date(nextExp).toLocaleDateString()}.`,
          'success',
          '#student-subscriptions',
          { baseUrl, forceEmail: true, forceInApp: true }
        );
      } else if (action === 'mark_overdue') {
        db.prepare(`UPDATE student_subscriptions SET status = 'overdue', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(sub.id);
        sendNotification(
          sub.user_id,
          'Subscription Renewal Overdue',
          `Your "${sub.plan_name}" subscription is marked overdue.${reason ? ' Note: ' + reason : ''}`,
          'warning',
          '#student-subscriptions',
          { baseUrl, forceEmail: true, forceInApp: true }
        );
      } else if (action === 'mark_expired') {
        db.prepare(`UPDATE student_subscriptions SET status = 'expired', expired_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(sub.id);
        sendNotification(
          sub.user_id,
          'Subscription Expired',
          `Your "${sub.plan_name}" subscription is now marked expired.`,
          'info',
          '#student-subscriptions',
          { baseUrl, forceEmail: true, forceInApp: true }
        );
      }

      const updatedSub = db.prepare('SELECT * FROM student_subscriptions WHERE id = ?').get(sub.id);
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([sub.user_id], {
          type: 'subscription_updated',
          subscription_id: Number(sub.id),
          user_id: Number(sub.user_id),
          action,
          status: updatedSub?.status || action,
          expires_at: updatedSub?.expires_at || null,
          plan_name: sub.plan_name
        }, { includeAdminStaff: true });
      }

      if (isVercel && typeof flushPendingEmails === 'function') {
        try { await flushPendingEmails(1500); } catch (e) {}
      }

      logAdminActivity(req, {
        module: 'subscriptions',
        action: `subscription_${action}`,
        targetType: 'student_subscription',
        targetId: sub.id,
        details: `Performed ${action} on "${sub.plan_name}" for ${sub.student_name}`
      });

      res.json({
        success: true,
        message: action === 'renew'
          ? `Subscription "${sub.plan_name}" renewed for ${sub.student_name}!`
          : (action === 'cancel'
            ? `Subscription "${sub.plan_name}" cancelled for ${sub.student_name}.`
            : `Subscription ${action.replace('_', ' ')} applied.`),
        subscription: updatedSub
      });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update student subscription.' });
    }
  });

  router.get('/api/admin/modules/subscriptions/export/csv', authenticateToken, requireModuleAccess('subscriptions'), (req, res) => {
    try {
      const subs = db.prepare(`
        SELECT ss.*, u.name as student_name, u.email as student_email
        FROM student_subscriptions ss JOIN users u ON ss.user_id = u.id
        ORDER BY datetime(ss.purchase_date) DESC
      `).all();

      const header = ['Subscription ID', 'Student Name', 'Student Email', 'Plan Name', 'Lessons Total', 'Lessons Remaining', 'Price Paid USD', 'Status', 'Purchased At', 'Expires At'];
      const lines = [header.map(csvEscape).join(',')];
      for (const s of subs) {
        lines.push([
          `SUB-${String(s.id).padStart(5, '0')}`,
          s.student_name,
          s.student_email,
          s.plan_name,
          s.lessons_total,
          s.lessons_remaining,
          Number(s.price_paid || 0).toFixed(2),
          s.status,
          s.purchase_date || '',
          s.expires_at || ''
        ].map(csvEscape).join(','));
      }

      logAdminActivity(req, {
        module: 'subscriptions',
        action: 'export_subscriptions_csv',
        targetType: 'export',
        details: `Exported ${subs.length} subscription records to CSV`
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="aviora-subscriptions-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(lines.join('\r\n'));
    } catch (err) {
      res.status(500).json({ error: 'Failed to export subscriptions CSV.' });
    }
  });

  // ==========================================
  // VOUCHER CODES MANAGEMENT & MONITORING
  // ==========================================
  function computeVoucherEffectiveStatus(v) {
    const rawStatus = String(v.status || '').toLowerCase();
    if (rawStatus === 'disabled' || Number(v.is_active) === 0) return 'disabled';
    if (rawStatus === 'expired' || (v.expires_at && new Date(v.expires_at).getTime() <= Date.now())) return 'expired';
    return 'active';
  }

  function formatVoucherMoney(amount, currencyCode = 'PHP') {
    const num = Number(amount) || 0;
    const sym = currencyCode === 'USD' ? '$' : '₱';
    return `${sym}${num.toLocaleString('en-US', { minimumFractionDigits: num % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
  }

  function generateAutoVoucherCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return `AVIORA-${suffix}`;
  }

  router.get('/api/admin/vouchers', authenticateToken, requireModuleAccess('vouchers'), (req, res) => {
    try {
      const search = String(req.query.search || '').trim().toLowerCase();
      const statusFilter = String(req.query.status || 'all').trim().toLowerCase();
      const sort = String(req.query.sort || 'newest').trim().toLowerCase();

      try {
        db.prepare(`
          UPDATE vouchers
          SET status = 'expired', is_active = 0, updated_at = CURRENT_TIMESTAMP
          WHERE expires_at IS NOT NULL
            AND datetime(expires_at) <= datetime('now')
            AND COALESCE(status, 'active') = 'active'
        `).run();
      } catch (e) {}

      const rows = db.prepare(`
        SELECT v.*,
               u.name AS assigned_student_name,
               u.email AS assigned_student_email,
               (SELECT COUNT(*) FROM voucher_redemptions vr WHERE vr.voucher_id = v.id AND vr.status = 'completed') AS redemption_records_count,
               (SELECT COALESCE(SUM(vr.discount_amount), 0) FROM voucher_redemptions vr WHERE vr.voucher_id = v.id AND vr.status = 'completed') AS total_discount_given
        FROM vouchers v
        LEFT JOIN users u ON u.id = v.assigned_student_id
        ORDER BY v.id DESC
      `).all();

      const enriched = rows.map(r => {
        const effStatus = computeVoucherEffectiveStatus(r);
        const discType = (r.discount_type === 'percent' || (Number(r.discount_amount || 0) <= 0 && Number(r.discount_percent || 0) > 0)) ? 'percent' : 'fixed';
        return {
          ...r,
          discount_type: discType,
          discount_amount: Number(r.discount_amount) || 0,
          discount_percent: Number(r.discount_percent) || 0,
          currency_code: r.currency_code || 'PHP',
          effective_status: effStatus,
          used_count: Math.max(Number(r.used_count) || 0, Number(r.redemption_records_count) || 0),
          assigned_student_code: r.assigned_student_id ? `STU-${String(r.assigned_student_id).padStart(4, '0')}` : null
        };
      });

      const summary = {
        total_vouchers: enriched.length,
        active_vouchers: enriched.filter(v => v.effective_status === 'active').length,
        expired_vouchers: enriched.filter(v => v.effective_status === 'expired').length,
        disabled_vouchers: enriched.filter(v => v.effective_status === 'disabled').length,
        total_redemptions: 0,
        total_discount_given: 0
      };

      try {
        const redStats = db.prepare(`
          SELECT COUNT(*) AS cnt, COALESCE(SUM(discount_amount), 0) AS total_disc
          FROM voucher_redemptions
          WHERE status = 'completed'
        `).get();
        summary.total_redemptions = Number(redStats?.cnt) || 0;
        summary.total_discount_given = Math.round((Number(redStats?.total_disc) || 0) * 100) / 100;
      } catch (e) {}

      let filtered = enriched;
      if (statusFilter && statusFilter !== 'all') {
        filtered = filtered.filter(v => v.effective_status === statusFilter);
      }
      if (search) {
        filtered = filtered.filter(v =>
          String(v.code || '').toLowerCase().includes(search) ||
          String(v.description || '').toLowerCase().includes(search) ||
          String(v.assigned_student_name || '').toLowerCase().includes(search) ||
          String(v.assigned_student_email || '').toLowerCase().includes(search)
        );
      }

      if (sort === 'oldest') {
        filtered.sort((a, b) => a.id - b.id);
      } else if (sort === 'highest_discount') {
        filtered.sort((a, b) => (b.discount_amount || b.discount_percent) - (a.discount_amount || a.discount_percent));
      } else if (sort === 'most_used') {
        filtered.sort((a, b) => (b.used_count || 0) - (a.used_count || 0));
      } else if (sort === 'expiring_soon') {
        filtered.sort((a, b) => {
          const ta = a.expires_at ? new Date(a.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
          const tb = b.expires_at ? new Date(b.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
          return ta - tb;
        });
      }

      const students = db.prepare(`
        SELECT id, name, email
        FROM users
        WHERE role = 'student'
        ORDER BY name ASC
      `).all().map(s => ({
        ...s,
        student_code: `STU-${String(s.id).padStart(4, '0')}`
      }));

      res.json({ vouchers: filtered, summary, students });
    } catch (err) {
      console.error('Admin vouchers list error:', err);
      res.status(500).json({ error: 'Failed to load vouchers.' });
    }
  });

  router.get('/api/admin/vouchers/:id', authenticateToken, requireModuleAccess('vouchers'), (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid voucher ID.' });

      const voucher = db.prepare(`
        SELECT v.*, u.name AS assigned_student_name, u.email AS assigned_student_email
        FROM vouchers v
        LEFT JOIN users u ON u.id = v.assigned_student_id
        WHERE v.id = ?
      `).get(id);
      if (!voucher) return res.status(404).json({ error: 'Voucher not found.' });

      const redemptions = db.prepare(`
        SELECT vr.*,
               s.name AS student_name,
               s.email AS student_email,
               inv.invoice_number,
               inv.title AS invoice_title,
               inv.status AS invoice_status
        FROM voucher_redemptions vr
        LEFT JOIN users s ON s.id = vr.student_id
        LEFT JOIN invoices inv ON inv.id = vr.invoice_id
        WHERE vr.voucher_id = ?
        ORDER BY vr.id DESC
      `).all(id);

      res.json({
        voucher: {
          ...voucher,
          effective_status: computeVoucherEffectiveStatus(voucher),
          assigned_student_code: voucher.assigned_student_id ? `STU-${String(voucher.assigned_student_id).padStart(4, '0')}` : null
        },
        redemptions
      });
    } catch (err) {
      console.error('Admin voucher detail error:', err);
      res.status(500).json({ error: 'Failed to load voucher details.' });
    }
  });

  router.post('/api/admin/vouchers', authenticateToken, requireModuleAccess('vouchers'), (req, res) => {
    try {
      let {
        code,
        discount_amount,
        discount_type = 'fixed',
        currency_code = 'PHP',
        assigned_student_id = null,
        expires_at = null,
        max_uses = null,
        description = '',
        status = 'active',
        send_notification = false
      } = req.body || {};

      let cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (!cleanCode) {
        cleanCode = generateAutoVoucherCode();
      }
      if (cleanCode.length < 3 || cleanCode.length > 40) {
        return res.status(400).json({ error: 'Voucher code must be between 3 and 40 alphanumeric characters.' });
      }

      const existing = db.prepare('SELECT id FROM vouchers WHERE UPPER(code) = UPPER(?)').get(cleanCode);
      if (existing) {
        return res.status(409).json({ error: `Voucher code "${cleanCode}" already exists. Please use a unique code.` });
      }

      const cleanAmt = Number(discount_amount);
      if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
        return res.status(400).json({ error: 'Discount amount must be greater than 0.' });
      }

      const cleanType = discount_type === 'percent' ? 'percent' : 'fixed';
      if (cleanType === 'percent' && cleanAmt > 100) {
        return res.status(400).json({ error: 'Percentage discount cannot exceed 100%.' });
      }

      const studentId = assigned_student_id ? parseInt(assigned_student_id, 10) : null;
      if (studentId) {
        const studentRow = db.prepare("SELECT id, name, role FROM users WHERE id = ? AND role = 'student'").get(studentId);
        if (!studentRow) {
          return res.status(404).json({ error: 'Assigned student account not found.' });
        }
      }

      const cleanMaxUses = (max_uses !== null && max_uses !== undefined && String(max_uses).trim() !== '')
        ? parseInt(max_uses, 10)
        : null;
      if (cleanMaxUses !== null && (!Number.isFinite(cleanMaxUses) || cleanMaxUses < 1)) {
        return res.status(400).json({ error: 'Usage limit must be at least 1, or leave blank for unlimited.' });
      }

      let cleanExpires = expires_at && String(expires_at).trim() ? String(expires_at).trim() : null;
      if (cleanExpires && /^\d{4}-\d{2}-\d{2}$/.test(cleanExpires)) {
        cleanExpires = `${cleanExpires} 23:59:59`;
      }

      const cleanStatus = ['active', 'expired', 'disabled'].includes(String(status).toLowerCase())
        ? String(status).toLowerCase()
        : 'active';
      const isActive = cleanStatus === 'active' ? 1 : 0;
      const cleanCurrency = String(currency_code || 'PHP').toUpperCase() === 'USD' ? 'USD' : 'PHP';

      const ins = db.prepare(`
        INSERT INTO vouchers (
          code, discount_type, discount_amount, discount_percent, currency_code,
          description, is_active, status, max_uses, used_count, expires_at,
          assigned_student_id, created_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(
        cleanCode,
        cleanType,
        cleanType === 'fixed' ? cleanAmt : 0,
        cleanType === 'percent' ? cleanAmt : 0,
        cleanCurrency,
        String(description || '').trim() || null,
        isActive,
        cleanStatus,
        cleanMaxUses,
        cleanExpires,
        studentId,
        req.user.id
      );

      const createdId = ins.lastInsertRowid;

      if (send_notification && studentId && typeof sendNotification === 'function') {
        const amtLabel = cleanType === 'percent' ? `${cleanAmt}%` : formatVoucherMoney(cleanAmt, cleanCurrency);
        const expiryNote = cleanExpires ? ` (Valid until ${cleanExpires.slice(0, 10)})` : '';
        sendNotification(
          studentId,
          `You Received a ${amtLabel} Discount Voucher!`,
          `Congratulations! You've received a ${amtLabel} discount voucher from Aviora Education. Use code ${cleanCode} during your billing process to automatically deduct ${amtLabel} from your total payment. Don't forget to use it before its expiration date!${expiryNote}`,
          'voucher',
          `/#student-billing-voucher?code=${encodeURIComponent(cleanCode)}`
        );
        db.prepare('UPDATE vouchers SET notified_at = CURRENT_TIMESTAMP WHERE id = ?').run(createdId);
      }

      logAdminActivity(req, {
        module: 'vouchers',
        action: 'create_voucher',
        targetType: 'voucher',
        targetId: createdId,
        details: `Created voucher ${cleanCode} (${cleanType === 'percent' ? cleanAmt + '%' : formatVoucherMoney(cleanAmt, cleanCurrency)})`
      });

      const created = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(createdId);
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage(studentId ? [studentId] : [], { type: 'voucher_updated', voucher_id: Number(createdId), action: 'create' }, { includeAdminStaff: true, broadcastAll: !studentId });
      }
      res.status(201).json({ message: `Voucher "${cleanCode}" created successfully.`, voucher: created });
    } catch (err) {
      console.error('Create voucher error:', err);
      res.status(500).json({ error: 'Failed to create voucher.' });
    }
  });

  router.put('/api/admin/vouchers/:id', authenticateToken, requireModuleAccess('vouchers'), (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid voucher ID.' });

      const existing = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ error: 'Voucher not found.' });

      const {
        code,
        discount_amount,
        discount_type = existing.discount_type || 'fixed',
        currency_code = existing.currency_code || 'PHP',
        assigned_student_id,
        expires_at,
        max_uses,
        description,
        status
      } = req.body || {};

      const cleanCode = code !== undefined
        ? String(code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '')
        : existing.code;
      if (!cleanCode || cleanCode.length < 3) {
        return res.status(400).json({ error: 'Voucher code must be at least 3 characters.' });
      }
      const dup = db.prepare('SELECT id FROM vouchers WHERE UPPER(code) = UPPER(?) AND id != ?').get(cleanCode, id);
      if (dup) {
        return res.status(409).json({ error: `Voucher code "${cleanCode}" is already in use.` });
      }

      const cleanAmt = discount_amount !== undefined ? Number(discount_amount) : (existing.discount_type === 'percent' ? Number(existing.discount_percent) : Number(existing.discount_amount));
      if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
        return res.status(400).json({ error: 'Discount amount must be greater than 0.' });
      }

      const cleanType = discount_type === 'percent' ? 'percent' : 'fixed';
      const studentId = assigned_student_id !== undefined
        ? (assigned_student_id ? parseInt(assigned_student_id, 10) : null)
        : existing.assigned_student_id;

      const cleanMaxUses = max_uses !== undefined
        ? (max_uses !== null && String(max_uses).trim() !== '' ? parseInt(max_uses, 10) : null)
        : existing.max_uses;
      if (cleanMaxUses !== null && (!Number.isFinite(cleanMaxUses) || cleanMaxUses < (Number(existing.used_count) || 0))) {
        return res.status(400).json({ error: `Usage limit cannot be less than current redemptions (${existing.used_count || 0}).` });
      }

      let cleanExpires = expires_at !== undefined
        ? (expires_at && String(expires_at).trim() ? String(expires_at).trim() : null)
        : existing.expires_at;
      if (cleanExpires && /^\d{4}-\d{2}-\d{2}$/.test(cleanExpires)) {
        cleanExpires = `${cleanExpires} 23:59:59`;
      }

      const cleanStatus = status && ['active', 'expired', 'disabled'].includes(String(status).toLowerCase())
        ? String(status).toLowerCase()
        : (existing.status || 'active');
      const isActive = cleanStatus === 'active' ? 1 : 0;
      const cleanCurrency = String(currency_code || 'PHP').toUpperCase() === 'USD' ? 'USD' : 'PHP';

      db.prepare(`
        UPDATE vouchers
        SET code = ?,
            discount_type = ?,
            discount_amount = ?,
            discount_percent = ?,
            currency_code = ?,
            assigned_student_id = ?,
            expires_at = ?,
            max_uses = ?,
            description = ?,
            status = ?,
            is_active = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        cleanCode,
        cleanType,
        cleanType === 'fixed' ? cleanAmt : 0,
        cleanType === 'percent' ? cleanAmt : 0,
        cleanCurrency,
        studentId,
        cleanExpires,
        cleanMaxUses,
        description !== undefined ? (String(description).trim() || null) : existing.description,
        cleanStatus,
        isActive,
        id
      );

      logAdminActivity(req, {
        module: 'vouchers',
        action: 'update_voucher',
        targetType: 'voucher',
        targetId: id,
        details: `Updated voucher ${cleanCode}`
      });

      const updated = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(id);
      if (typeof emitRealtimeMessage === 'function') {
        const targetIds = [existing.assigned_student_id, updated?.assigned_student_id].filter(Boolean);
        emitRealtimeMessage(targetIds, { type: 'voucher_updated', voucher_id: Number(id), action: 'update' }, { includeAdminStaff: true, broadcastAll: !existing.assigned_student_id || !updated?.assigned_student_id });
      }
      res.json({ message: `Voucher "${cleanCode}" updated successfully.`, voucher: updated });
    } catch (err) {
      console.error('Update voucher error:', err);
      res.status(500).json({ error: 'Failed to update voucher.' });
    }
  });

  router.patch('/api/admin/vouchers/:id/status', authenticateToken, requireModuleAccess('vouchers'), (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const existing = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ error: 'Voucher not found.' });

      const nextStatus = String(req.body?.status || '').toLowerCase() === 'active' ? 'active' : 'disabled';
      const isActive = nextStatus === 'active' ? 1 : 0;

      db.prepare('UPDATE vouchers SET status = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nextStatus, isActive, id);
      logAdminActivity(req, {
        module: 'vouchers',
        action: 'toggle_voucher_status',
        targetType: 'voucher',
        targetId: id,
        details: `Set voucher ${existing.code} status to ${nextStatus}`
      });
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage(existing.assigned_student_id ? [existing.assigned_student_id] : [], { type: 'voucher_updated', voucher_id: Number(id), action: 'status' }, { includeAdminStaff: true, broadcastAll: !existing.assigned_student_id });
      }
      res.json({ message: `Voucher "${existing.code}" is now ${nextStatus}.`, status: nextStatus });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update voucher status.' });
    }
  });

  router.delete('/api/admin/vouchers/:id', authenticateToken, requireModuleAccess('vouchers'), (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const existing = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ error: 'Voucher not found.' });

      const redCount = db.prepare('SELECT COUNT(*) AS cnt FROM voucher_redemptions WHERE voucher_id = ?').get(id)?.cnt || 0;
      if (Number(existing.used_count || 0) > 0 || Number(redCount) > 0) {
        return res.status(409).json({
          error: 'This voucher has already been redeemed and cannot be deleted to preserve billing integrity. Please disable it instead.'
        });
      }

      db.prepare('DELETE FROM vouchers WHERE id = ?').run(id);
      logAdminActivity(req, {
        module: 'vouchers',
        action: 'delete_voucher',
        targetType: 'voucher',
        targetId: id,
        details: `Deleted unused voucher ${existing.code}`
      });
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage(existing.assigned_student_id ? [existing.assigned_student_id] : [], { type: 'voucher_updated', voucher_id: Number(id), action: 'delete' }, { includeAdminStaff: true, broadcastAll: !existing.assigned_student_id });
      }
      res.json({ message: `Voucher "${existing.code}" deleted.` });
    } catch (err) {
      console.error('Delete voucher error:', err);
      res.status(500).json({ error: 'Failed to delete voucher.' });
    }
  });

  router.post('/api/admin/vouchers/:id/send-notification', authenticateToken, requireModuleAccess('vouchers'), (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const voucher = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(id);
      if (!voucher) return res.status(404).json({ error: 'Voucher not found.' });

      const targetStudentId = req.body?.student_id ? parseInt(req.body.student_id, 10) : voucher.assigned_student_id;
      if (!targetStudentId) {
        return res.status(400).json({ error: 'Please select a student to send this voucher notification to.' });
      }

      const student = db.prepare("SELECT id, name, email, role FROM users WHERE id = ? AND role = 'student'").get(targetStudentId);
      if (!student) {
        return res.status(404).json({ error: 'Selected student account not found.' });
      }

      const effStatus = computeVoucherEffectiveStatus(voucher);
      if (effStatus !== 'active') {
        return res.status(400).json({ error: `Cannot send notification for a ${effStatus} voucher.` });
      }

      const isPct = voucher.discount_type === 'percent' || (Number(voucher.discount_amount || 0) <= 0 && Number(voucher.discount_percent || 0) > 0);
      const amtLabel = isPct
        ? `${Number(voucher.discount_percent || 0)}%`
        : formatVoucherMoney(voucher.discount_amount, voucher.currency_code || 'PHP');
      const expiryNote = voucher.expires_at ? ` Valid until ${String(voucher.expires_at).slice(0, 10)}.` : '';

      const title = `You Received a ${amtLabel} Discount Voucher!`;
      const message = `Congratulations! You've received a ${amtLabel} discount voucher from Aviora Education. Use code ${voucher.code} during your billing process to automatically deduct ${amtLabel} from your total payment. Don't forget to use it before its expiration date!${expiryNote}`;

      if (typeof sendNotification === 'function') {
        sendNotification(
          student.id,
          title,
          message,
          'voucher',
          `/#student-billing-voucher?code=${encodeURIComponent(voucher.code)}`
        );
      }

      db.prepare('UPDATE vouchers SET notified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
      logAdminActivity(req, {
        module: 'vouchers',
        action: 'send_voucher_notification',
        targetType: 'voucher',
        targetId: id,
        details: `Sent voucher ${voucher.code} notification to ${student.name} (${student.email})`
      });

      res.json({
        message: `Voucher "${voucher.code}" sent to ${student.name} via in-app notification.`,
        student: { id: student.id, name: student.name, email: student.email }
      });
    } catch (err) {
      console.error('Send voucher notification error:', err);
      res.status(500).json({ error: 'Failed to send voucher notification.' });
    }
  });

  return {
    router,
    dispatchDueScheduledAnnouncements,
    getSetupConfig,
    getEmployeeRecordForUser
  };
};
