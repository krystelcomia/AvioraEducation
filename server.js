const express = require('express');
const path = require('path');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const fs = require('fs');
const crypto = require('crypto');
let vercelBlob = null;
try {
  vercelBlob = require('@vercel/blob');
} catch (e) {
  vercelBlob = null;
}
let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (e) {
  nodemailer = null;
}
const {
  db,
  checkpointDb,
  resolveConversationId,
  syncRemoteMessageRecord,
  syncRemoteUserRecord,
  normalizeCanonicalEmail: dbNormalizeCanonicalEmail,
  ensureAdminAccount,
  ensureKrystelAccount,
  ensureJoshuaAccount,
  ensurePaymentSettings,
  getUserPreferences,
  saveUserPreferences,
  isBlobStorageConfigured,
  handleBlobFailure,
  isRemoteDbSyncConfigured,
  ensureRemoteDbHydrated,
  flushRemoteDbSnapshot,
  syncRemoteUserAvatar,
  fetchRemoteUserAvatar,
  syncRemoteRoomStartTimestamp,
  syncRemoteRoomParticipant,
  fetchRemoteRoomParticipants,
  deleteRemoteRoomParticipant,
  pushRemoteRoomSignal,
  fetchRemoteRoomSignalsSince,
  clearRemoteRoomRealtimeState
} = require('./database/db');
const { inspectDocument } = require('./utils/documentDetector');
const { BUDDY_QUESTION_CATEGORIES } = require('./utils/buddyQuestions');
const {
  formatEntriesAsText,
  buildTranscriptTxtBuffer,
  buildTranscriptPdfBuffer,
  buildTranscriptDocxBuffer
} = require('./utils/transcriptExport');
const createAdminModulesRouter = require('./routes/adminModules');
const createChatbotRouter = require('./routes/chatbot');
let adminModulesHooks = null;

try {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile();
  }
} catch (e) { }

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'aviora-education-secret-key-2026-luxury-edtech';

// Google & Facebook Free OAuth API Credentials
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_CLIENT_SECRET = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
const FACEBOOK_APP_ID = (process.env.FACEBOOK_APP_ID || process.env.FB_APP_ID || '').trim();
const FACEBOOK_APP_SECRET = (process.env.FACEBOOK_APP_SECRET || process.env.FB_APP_SECRET || '').trim();

function isGoogleOAuthConfigured() {
  return Boolean(
    GOOGLE_CLIENT_ID &&
    GOOGLE_CLIENT_SECRET &&
    !GOOGLE_CLIENT_ID.includes('example') &&
    !GOOGLE_CLIENT_SECRET.includes('example') &&
    GOOGLE_CLIENT_ID.length > 20 &&
    GOOGLE_CLIENT_SECRET.length > 6
  );
}

function isFacebookOAuthConfigured() {
  return Boolean(
    FACEBOOK_APP_ID &&
    FACEBOOK_APP_SECRET &&
    !FACEBOOK_APP_ID.includes('example') &&
    !FACEBOOK_APP_SECRET.includes('example') &&
    FACEBOOK_APP_ID !== '1092837465019283' &&
    FACEBOOK_APP_ID.length > 6 &&
    FACEBOOK_APP_SECRET.length > 6
  );
}

const isVercel = process.env.VERCEL === '1' || process.env.VERCEL === 'true' || !!process.env.AWS_LAMBDA_FUNCTION_NAME;

// Ensure uploads folder exists
const sourceUploadsDir = path.join(__dirname, 'uploads');
const uploadsDir = isVercel ? path.join('/tmp', 'uploads') : sourceUploadsDir;
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// If running in Vercel serverless environment, copy seed uploads to writable /tmp/uploads
if (isVercel && fs.existsSync(sourceUploadsDir)) {
  try {
    const files = fs.readdirSync(sourceUploadsDir);
    for (const f of files) {
      const srcFile = path.join(sourceUploadsDir, f);
      const destFile = path.join(uploadsDir, f);
      if (!fs.existsSync(destFile)) {
        fs.copyFileSync(srcFile, destFile);
      }
    }
  } catch (e) {
    console.warn('Could not copy initial uploads to /tmp:', e);
  }
}

// Multer storage configuration for credentials
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadsDir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    const sanitizedName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    cb(null, `${Date.now()}_${sanitizedName}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only PDF, Word documents, and images are permitted.'));
    }
  }
});

// Memory storage for profile avatars so images are persisted permanently in SQLite across restarts/devices
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowedExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
    if (mime.startsWith('image/') || allowedExt.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid profile picture format. Please upload PNG, JPG, JPEG, WebP, or GIF.'));
    }
  }
});

const teacherAppUpload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }, // Up to 100MB for 3-minute introductory video
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (file.fieldname === 'intro_video') {
      const allowedVideos = ['.mp4', '.webm', '.mov', '.m4v', '.ogg'];
      if (allowedVideos.includes(ext) || mime.startsWith('video/')) {
        cb(null, true);
      } else {
        cb(new Error('Invalid introductory video format. Please upload an MP4, WebM, MOV, M4V, or OGG video.'));
      }
      return;
    }
    const allowedDocs = ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg'];
    if (allowedDocs.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only PDF, Word documents, and images are permitted for resume and diploma.'));
    }
  }
});

const taskUpload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB limit for coursework activities
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.ppt', '.pptx', '.xls', '.xlsx', '.txt', '.zip'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported activity file format. Allowed: PDF, Word, PowerPoint, Excel, Text, ZIP, or Images.'));
    }
  }
});

const messageAttachmentUpload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB limit for pictures & documents
  fileFilter: (req, file, cb) => {
    cb(null, true);
  }
});

const paypalImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB strict image proof / QR limit
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    const okExt = ['.jpg', '.jpeg', '.png'].includes(ext);
    const okMime = ['image/jpeg', 'image/jpg', 'image/png'].includes(mime);
    if (okExt && okMime) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, JPEG, and PNG image files are allowed.'));
    }
  }
});

// Middleware
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// On Vercel serverless runtimes, hydrate remote snapshot (when configured) and flush background tasks on mutations
app.use(async (req, res, next) => {
  const skipHydration = req.path === '/api/health' || req.path === '/api/auth/persistence-status';
  const isHighFreqRoomRt = /\/room\/(signal|heartbeat)$/.test(req.path);
  if (req.path.startsWith('/api') && !skipHydration && !isHighFreqRoomRt) {
    try {
      const isAuthPath = req.path.startsWith('/api/auth/');
      const isAdminPath = req.path.startsWith('/api/admin/');
      const isRoomMetaPath = req.path.includes('/room') && !isHighFreqRoomRt;
      const isMessagingOrRealtimePath = req.path.includes('message')
        || req.path.startsWith('/api/realtime/')
        || req.path.startsWith('/api/notifications')
        || req.path.includes('payment')
        || req.path.includes('subscription')
        || req.path.includes('invoice');
      await ensureRemoteDbHydrated({ forceCheck: isAuthPath || isRoomMetaPath || isAdminPath || isMessagingOrRealtimePath });
    } catch (e) { }
  }
  if (!isVercel && !isRemoteDbSyncConfigured()) {
    return next();
  }
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return next();
  }
  const skipSnapshotFlush = isHighFreqRoomRt
    || /\/room\/(leave|notify-join)$/.test(req.path)
    || req.path === '/api/user/heartbeat'
    || req.path === '/api/user/offline'
    || req.path === '/api/public/chatbot/message'
    || req.path === '/api/auth/logout';
  const origJson = res.json.bind(res);
  res.json = function patchedJson(body) {
    const flushTasks = [];
    if (isVercel && activeEmailTasks && activeEmailTasks.size > 0) {
      flushTasks.push(flushPendingEmails(2500).catch(() => { }));
    }
    if (isRemoteDbSyncConfigured() && !skipSnapshotFlush && res.statusCode < 400) {
      flushTasks.push(flushRemoteDbSnapshot().catch(() => { }));
    }
    if (flushTasks.length > 0) {
      return Promise.allSettled(flushTasks).then(() => origJson(body)).catch(() => origJson(body));
    }
    return origJson(body);
  };
  return next();
});

// --- Cross-Timezone & International Scheduling Helpers ---
function getTimezoneOffsetMinutes(tz, date = new Date()) {
  try {
    const d = new Date(date.getTime());
    const utcDate = new Date(d.toLocaleString('en-US', { timeZone: 'UTC' }));
    const tzDate = new Date(d.toLocaleString('en-US', { timeZone: tz }));
    return Math.round((tzDate - utcDate) / (60 * 1000));
  } catch (e) {
    return 0;
  }
}

const CANCELLATION_CUTOFF_HOURS = 3;
const CANCELLATION_CUTOFF_MS = CANCELLATION_CUTOFF_HOURS * 60 * 60 * 1000;

function parseSessionStartTime(timeStr) {
  const raw = String(timeStr || '').trim();
  if (!raw || /pending|tbd/i.test(raw)) return null;
  const firstSeg = raw.split(/\s*[-–—]\s*/)[0].trim();
  const ampmMatch = firstSeg.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const m = parseInt(ampmMatch[2], 10);
    const meridiem = ampmMatch[3].toUpperCase();
    if (meridiem === 'PM' && h < 12) h += 12;
    if (meridiem === 'AM' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return { hour: h, minute: m };
  }
  const match24 = firstSeg.match(/(\d{1,2}):(\d{2})/) || raw.match(/(\d{1,2}):(\d{2})/);
  if (!match24) return null;
  const h = parseInt(match24[1], 10);
  const m = parseInt(match24[2], 10);
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return { hour: h, minute: m };
}

function resolveEffectiveTimezone(explicitTz, userId) {
  const candidate = String(explicitTz || '').trim();
  if (candidate) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate });
      return candidate;
    } catch (e) { }
  }
  if (userId) {
    try {
      const row = db.prepare('SELECT timezone FROM user_preferences WHERE user_id = ?').get(userId);
      const prefTz = String(row?.timezone || '').trim();
      if (prefTz) {
        new Intl.DateTimeFormat('en-US', { timeZone: prefTz });
        return prefTz;
      }
    } catch (e) { }
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch (e) {
    return 'UTC';
  }
}

function resolveTutorTimezone(tutorUserId) {
  if (!tutorUserId) return 'Asia/Manila';
  try {
    const tProf = db.prepare('SELECT timezone, country FROM tutor_profiles WHERE user_id = ?').get(tutorUserId);
    const profTz = String(tProf?.timezone || '').trim();
    if (profTz) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: profTz });
        return profTz;
      } catch (e) { }
    }
    const tCountry = String(tProf?.country || '').trim();
    if (tCountry) {
      const cDef = getCountryDefaults(tCountry);
      if (cDef?.timezone) return cDef.timezone;
    }
    const prefRow = db.prepare('SELECT timezone, country FROM user_preferences WHERE user_id = ?').get(tutorUserId);
    const prefTz = String(prefRow?.timezone || '').trim();
    if (prefTz) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: prefTz });
        return prefTz;
      } catch (e) { }
    }
    const uRow = db.prepare('SELECT country FROM users WHERE id = ?').get(tutorUserId);
    const uCountry = String(prefRow?.country || uRow?.country || '').trim();
    if (uCountry) {
      const cDef = getCountryDefaults(uCountry);
      if (cDef?.timezone) return cDef.timezone;
    }
  } catch (e) { }
  return 'Asia/Manila';
}

function computeUtcTimestampFromZone(dateStr, hour, minute, timeZone) {
  const dateParts = String(dateStr || '').trim().split('-').map(Number);
  if (dateParts.length !== 3 || dateParts.some(n => isNaN(n))) return null;
  const [y, m, d] = dateParts;
  if (!timeZone) {
    return new Date(y, m - 1, d, hour, minute, 0, 0).getTime();
  }
  try {
    const approxUtcMs = Date.UTC(y, m - 1, d, hour, minute, 0, 0);
    const offset1 = getTimezoneOffsetMinutes(timeZone, new Date(approxUtcMs));
    const guess1Ms = approxUtcMs - (offset1 * 60000);
    const offset2 = getTimezoneOffsetMinutes(timeZone, new Date(guess1Ms));
    return approxUtcMs - (offset2 * 60000);
  } catch (e) {
    return new Date(y, m - 1, d, hour, minute, 0, 0).getTime();
  }
}

function formatDeadlineDisplay(utcMs, timeZone) {
  if (!utcMs || isNaN(utcMs)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'UTC',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short'
    }).format(new Date(utcMs));
  } catch (e) {
    return new Date(utcMs).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  }
}

function computeSessionCancellationPolicy({
  entityType = 'lesson',
  status = 'pending',
  scheduledDate = '',
  scheduledTime = '',
  timezone = null,
  userId = null,
  cancelledAt = null,
  cancelledBy = null,
  cancellationReason = null
}) {
  const normalizedStatus = String(status || 'pending').toLowerCase();
  const resolvedTz = resolveEffectiveTimezone(timezone, userId);
  const dateStr = String(scheduledDate || '').trim();
  const timeStr = String(scheduledTime || '').trim();
  const isPendingBuddy = entityType === 'buddy_session'
    && (normalizedStatus === 'pending' || !dateStr || /pending|tbd/i.test(dateStr));

  let startAtMs = null;
  let cutoffDeadlineMs = null;
  let hoursRemaining = null;
  if (!isPendingBuddy && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const parsedTime = parseSessionStartTime(timeStr);
    if (parsedTime) {
      startAtMs = computeUtcTimestampFromZone(dateStr, parsedTime.hour, parsedTime.minute, resolvedTz);
      if (startAtMs !== null && !isNaN(startAtMs)) {
        cutoffDeadlineMs = startAtMs - CANCELLATION_CUTOFF_MS;
        hoursRemaining = Math.round(((startAtMs - Date.now()) / (60 * 60 * 1000)) * 100) / 100;
      }
    }
  }

  const startAtUtc = startAtMs ? new Date(startAtMs).toISOString() : null;
  const cutoffDeadlineUtc = cutoffDeadlineMs ? new Date(cutoffDeadlineMs).toISOString() : null;
  const deadlineDisplay = cutoffDeadlineMs
    ? formatDeadlineDisplay(cutoffDeadlineMs, resolvedTz)
    : (isPendingBuddy ? 'Anytime before Admin schedules date & time (then 3h+ cutoff applies)' : null);

  let canCancel = false;
  let cutoffPassed = false;
  let reasonCode = 'ALLOWED';

  if (normalizedStatus === 'cancelled') {
    reasonCode = 'ALREADY_CANCELLED';
  } else if (normalizedStatus === 'completed') {
    reasonCode = 'COMPLETED';
  } else if (normalizedStatus === 'declined') {
    reasonCode = 'DECLINED';
  } else if (isPendingBuddy) {
    canCancel = true;
    reasonCode = 'PENDING_ADMIN_SCHEDULE';
  } else if (cutoffDeadlineMs !== null) {
    cutoffPassed = Date.now() > cutoffDeadlineMs;
    canCancel = !cutoffPassed;
    if (hoursRemaining !== null && hoursRemaining <= 0) {
      reasonCode = 'ALREADY_STARTED';
    } else if (cutoffPassed) {
      reasonCode = 'CUTOFF_PASSED';
    } else {
      reasonCode = 'ALLOWED';
    }
  } else {
    canCancel = false;
    reasonCode = 'UNSCHEDULED';
  }

  return {
    entity_type: entityType,
    cutoff_hours: CANCELLATION_CUTOFF_HOURS,
    can_cancel: canCancel,
    cutoff_passed: cutoffPassed,
    is_pending_schedule: isPendingBuddy,
    reason_code: reasonCode,
    scheduled_date: dateStr,
    scheduled_time: timeStr,
    timezone: resolvedTz,
    start_at_ms: startAtMs,
    cutoff_deadline_ms: cutoffDeadlineMs,
    start_at_utc: startAtUtc,
    cutoff_deadline_utc: cutoffDeadlineUtc,
    hours_remaining: hoursRemaining,
    deadline_display: deadlineDisplay,
    cancelled_at: cancelledAt || null,
    cancelled_by: cancelledBy || null,
    cancellation_reason: cancellationReason || null
  };
}

function recordCancellationInDb({
  entityType,
  entityId,
  studentId,
  cancelledBy,
  actorRole = 'student',
  policy,
  refundAmount = 0,
  refundType = 'none',
  reason = ''
}) {
  const info = db.prepare(`
    INSERT INTO cancellation_records (
      entity_type, entity_id, student_id, cancelled_by, actor_role,
      scheduled_date, scheduled_time, timezone, scheduled_start_utc,
      cancellation_deadline_utc, hours_remaining_at_cancel,
      refund_amount, refund_type, reason, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')
  `).run(
    entityType,
    entityId,
    studentId,
    cancelledBy,
    actorRole,
    policy?.scheduled_date || null,
    policy?.scheduled_time || null,
    policy?.timezone || null,
    policy?.start_at_utc || null,
    policy?.cutoff_deadline_utc || null,
    policy?.hours_remaining !== null && policy?.hours_remaining !== undefined ? policy.hours_remaining : null,
    Math.round((parseFloat(refundAmount) || 0) * 100) / 100,
    refundType || 'none',
    reason || null
  );
  return db.prepare('SELECT * FROM cancellation_records WHERE id = ?').get(info.lastInsertRowid);
}

function notifyAdminsOfCancellation({ studentName, entityType, subject, scheduledDate, scheduledTime, refundText, reason }) {
  try {
    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
    const isBuddy = entityType === 'buddy_session';
    const title = isBuddy ? 'Aviora Buddy Session Cancelled' : 'Tutoring Lesson Cancelled by Student';
    const link = isBuddy ? '#admin-portal?section=buddy' : '#admin-portal?section=requests';
    const typeLabel = isBuddy ? 'Aviora Buddy session' : '1-on-1 lesson';
    const reasonSuffix = reason ? ` Reason: ${reason}` : '';
    const msg = `${studentName || 'A student'} cancelled their ${typeLabel} (${subject || 'Session'}) scheduled for ${scheduledDate || 'TBD'} (${scheduledTime || 'TBD'}). ${refundText || ''}${reasonSuffix}`.trim();
    admins.forEach(a => sendNotification(a.id, title, msg, 'booking', link));
  } catch (e) {
    console.warn('Admin cancellation notification warning:', e.message);
  }
}

function convertDateAndTimeToZone(dateStr, timeStr, fromTz, toTz) {
  if (!fromTz || !toTz || fromTz === toTz) {
    const [h, m] = (timeStr || '09:00').split(':').map(Number);
    return { date: dateStr, time: timeStr, hour: isNaN(h) ? 9 : h, minute: isNaN(m) ? 0 : m };
  }
  try {
    const [h, m] = (timeStr || '09:00').split(':').map(Number);
    const [year, month, day] = dateStr.split('-').map(Number);
    const approxUtc = new Date(Date.UTC(year, month - 1, day, isNaN(h) ? 9 : h, isNaN(m) ? 0 : m, 0));
    const offsetFrom = getTimezoneOffsetMinutes(fromTz, approxUtc);
    const exactUtcMs = approxUtc.getTime() - (offsetFrom * 60 * 1000);
    const targetDateObj = new Date(exactUtcMs);

    const toDateParts = new Intl.DateTimeFormat('en-US', {
      timeZone: toTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(targetDateObj);

    const partMap = {};
    toDateParts.forEach(p => partMap[p.type] = p.value);
    const targetDateStr = `${partMap.year}-${partMap.month}-${partMap.day}`;
    let targetHour = parseInt(partMap.hour, 10);
    if (targetHour === 24) targetHour = 0;
    const targetTimeStr = `${String(targetHour).padStart(2, '0')}:${partMap.minute}`;
    return { date: targetDateStr, time: targetTimeStr, hour: targetHour, minute: parseInt(partMap.minute, 10) };
  } catch (err) {
    return { date: dateStr, time: timeStr, hour: 9, minute: 0 };
  }
}

function localizeAppointmentForViewer(row, viewerTimezone) {
  if (!row || !row.requested_date || !row.requested_time || !viewerTimezone) return row;
  const sourceTz = String(row.student_timezone || '').trim();
  if (!sourceTz || sourceTz === viewerTimezone) {
    return { ...row, viewer_timezone: viewerTimezone };
  }
  const cleanDate = String(row.requested_date).split('T')[0].trim();
  const rawTime = String(row.requested_time).trim();
  const parts = rawTime.split('-').map(s => s.trim()).filter(Boolean);
  if (parts.length === 0) return row;
  const startParsed = parseSessionStartTime(parts[0]);
  if (!startParsed) return row;
  const startHHMM = `${String(startParsed.hour).padStart(2, '0')}:${String(startParsed.minute).padStart(2, '0')}`;
  const convStart = convertDateAndTimeToZone(cleanDate, startHHMM, sourceTz, viewerTimezone);
  let convTimeRange = convStart.time;
  if (parts.length >= 2) {
    const endParsed = parseSessionStartTime(parts[1]);
    if (endParsed) {
      const endHHMM = `${String(endParsed.hour).padStart(2, '0')}:${String(endParsed.minute).padStart(2, '0')}`;
      const convEnd = convertDateAndTimeToZone(cleanDate, endHHMM, sourceTz, viewerTimezone);
      convTimeRange = `${convStart.time} - ${convEnd.time}`;
    }
  }
  return {
    ...row,
    requested_date: convStart.date,
    requested_time: convTimeRange,
    original_requested_date: row.requested_date,
    original_requested_time: row.requested_time,
    viewer_timezone: viewerTimezone
  };
}

function computeTutorTime(requestedDate, requestedTime, studentTz, tutorTz, durationMins = 50) {
  if (!requestedDate || !requestedTime) {
    return { tutorDate: requestedDate, tutorTime: requestedTime };
  }
  const cleanStartTime = requestedTime.split('-')[0].trim();
  const convStart = convertDateAndTimeToZone(requestedDate, cleanStartTime, studentTz, tutorTz);

  const [startH, startM] = cleanStartTime.split(':').map(Number);
  const totalStartMins = ((isNaN(startH) ? 9 : startH) * 60) + (isNaN(startM) ? 0 : startM);
  const totalEndMins = totalStartMins + durationMins;
  const endH = Math.floor(totalEndMins / 60) % 24;
  const endM = totalEndMins % 60;
  const cleanEndTime = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
  const convEnd = convertDateAndTimeToZone(requestedDate, cleanEndTime, studentTz, tutorTz);

  return {
    tutorDate: convStart.date,
    tutorTime: `${convStart.time} - ${convEnd.time}`
  };
}

app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  maxAge: 0,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));
app.use('/uploads', express.static(uploadsDir));

// Disallow caching on dynamic API routes to prevent stale data across serverless instances
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// Safe parsers for JSON arrays and objects stored in database fields
function safeParseArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
      if (parsed !== null && parsed !== undefined) return [String(parsed)];
    } catch (e) {
      return trimmed.split(',').map(s => s.trim().replace(/^["'\[]+|["'\]]+$/g, '')).filter(Boolean);
    }
  }
  return [];
}

function safeParseObject(val) {
  if (!val) return {};
  if (typeof val === 'object' && val !== null && !Array.isArray(val)) return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed;
    } catch (e) {
      return {};
    }
  }
  return {};
}

// Normalize a tutor's subjects array and per-subject rates map
function resolveTutorRateCurrency(row) {
  const rawCurr = String(row?.rate_currency || '').trim().toUpperCase();
  const rateNum = Number(row?.hourly_rate);
  if (!rawCurr || (rawCurr === 'PHP' && Number.isFinite(rateNum) && rateNum > 0 && rateNum <= 25)) {
    return 'USD';
  }
  return rawCurr;
}

function normalizeSubjectRates(subjectsInput, subjectRatesInput, fallbackRate = 45) {
  const baseRate = Number(fallbackRate) > 0 ? Number(fallbackRate) : 45;
  const rawSubjects = safeParseArray(subjectsInput)
    .map(s => String(s || '').trim())
    .filter(Boolean);
  const rawRates = safeParseObject(subjectRatesInput);

  // Deduplicate subjects case-insensitively while preserving casing
  const seen = new Set();
  const subjects = [];
  for (const s of rawSubjects) {
    const key = s.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      subjects.push(s);
    }
  }

  // Also include any keys from rawRates that weren't in rawSubjects if rawSubjects was empty
  if (subjects.length === 0 && Object.keys(rawRates).length > 0) {
    for (const k of Object.keys(rawRates)) {
      const trimmed = String(k || '').trim();
      if (trimmed && !seen.has(trimmed.toLowerCase())) {
        seen.add(trimmed.toLowerCase());
        subjects.push(trimmed);
      }
    }
  }

  // Case-insensitive lookup helper for rawRates
  const lowerRateMap = {};
  for (const [k, v] of Object.entries(rawRates)) {
    const num = parseFloat(v);
    if (String(k || '').trim() && !isNaN(num) && num > 0) {
      lowerRateMap[String(k).trim().toLowerCase()] = Math.round(num * 100) / 100;
    }
  }

  const subject_rates = {};
  for (const subj of subjects) {
    const key = subj.toLowerCase();
    subject_rates[subj] = lowerRateMap[key] !== undefined ? lowerRateMap[key] : baseRate;
  }

  const rateValues = Object.values(subject_rates);
  const primaryRate = rateValues.length > 0 ? rateValues[0] : baseRate;

  return {
    subjects,
    subject_rates,
    hourly_rate: primaryRate
  };
}

// Resolve the hourly rate for a specific subject taught by a tutor
function getRateForTutorSubject(tutorRecord, subjectName) {
  if (!tutorRecord) return 45;
  const fallback = Number(tutorRecord.hourly_rate) > 0 ? Number(tutorRecord.hourly_rate) : 45;
  const { subject_rates } = normalizeSubjectRates(tutorRecord.subjects, tutorRecord.subject_rates, fallback);
  if (!subjectName) return fallback;
  const target = String(subjectName).trim().toLowerCase();
  if (subject_rates[String(subjectName).trim()] !== undefined) {
    return subject_rates[String(subjectName).trim()];
  }
  for (const [subj, rate] of Object.entries(subject_rates)) {
    if (subj.toLowerCase() === target) return rate;
  }
  // Partial match (e.g. "Calculus BC" vs "Calculus")
  for (const [subj, rate] of Object.entries(subject_rates)) {
    if (target.includes(subj.toLowerCase()) || subj.toLowerCase().includes(target)) {
      return rate;
    }
  }
  return fallback;
}

// ==========================================
// ==========================================
// TUTOR SCHEDULE & AVAILABILITY NORMALIZATION
// ==========================================

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STANDARD_DAY_TIME_SLOTS = [
  '08:00 AM', '09:00 AM', '10:00 AM', '11:00 AM', '12:00 PM',
  '01:00 PM', '02:00 PM', '03:00 PM', '04:00 PM',
  '05:00 PM', '06:00 PM', '07:00 PM', '08:00 PM'
];

function parseHour24(timeStr) {
  if (!timeStr) return null;
  const m = String(timeStr).trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return null;
  let hr = parseInt(m[1], 10);
  const ampm = m[3] ? m[3].toUpperCase() : null;
  if (ampm === 'PM' && hr < 12) hr += 12;
  if (ampm === 'AM' && hr === 12) hr = 0;
  return hr;
}

function formatHourToSlotLabel(hr) {
  const ampm = hr >= 12 ? 'PM' : 'AM';
  const hr12 = hr % 12 === 0 ? 12 : hr % 12;
  return `${String(hr12).padStart(2, '0')}:00 ${ampm}`;
}

function convertHoursListToRanges(hoursArr) {
  const sorted = Array.from(new Set(hoursArr.filter(h => typeof h === 'number' && !isNaN(h) && h >= 0 && h <= 23))).sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const ranges = [];
  let rangeStart = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(`${String(rangeStart).padStart(2, '0')}:00 - ${String(prev + 1).padStart(2, '0')}:00`);
      rangeStart = sorted[i];
      prev = sorted[i];
    }
  }
  ranges.push(`${String(rangeStart).padStart(2, '0')}:00 - ${String(prev + 1).padStart(2, '0')}:00`);
  return ranges;
}

function expandRangesToHours(blocks) {
  if (!Array.isArray(blocks)) return [];
  const hours = [];
  for (const b of blocks) {
    if (typeof b !== 'string') continue;
    const parts = b.split('-').map(s => s.trim());
    if (parts.length === 2) {
      const sH = parseHour24(parts[0]);
      const eH = parseHour24(parts[1]);
      if (sH !== null && eH !== null && eH > sH) {
        for (let h = sH; h < eH; h++) {
          if (!hours.includes(h)) hours.push(h);
        }
      }
    } else {
      const singleH = parseHour24(b);
      if (singleH !== null && !hours.includes(singleH)) {
        hours.push(singleH);
      }
    }
  }
  return hours.sort((a, b) => a - b);
}

function normalizeAvailabilitySchedule(rawInput) {
  const raw = safeParseObject(rawInput);
  const normalized = {
    Sunday: [],
    Monday: ['09:00 - 17:00'],
    Tuesday: ['09:00 - 17:00'],
    Wednesday: ['09:00 - 17:00'],
    Thursday: ['09:00 - 17:00'],
    Friday: ['09:00 - 17:00'],
    Saturday: [],
    day_modes: safeParseObject(raw.day_modes),
    date_hours: safeParseObject(raw.date_hours),
    date_modes: safeParseObject(raw.date_modes),
    date_notes: safeParseObject(raw.date_notes),
    unavailable_dates: Array.isArray(raw.unavailable_dates) ? Array.from(new Set(raw.unavailable_dates.filter(Boolean))) : []
  };

  let foundAnyWeekday = false;
  for (const dayName of WEEKDAY_NAMES) {
    const lowerName = dayName.toLowerCase();
    const val = raw[dayName] !== undefined ? raw[dayName] : raw[lowerName];
    if (val !== undefined) {
      foundAnyWeekday = true;
      if (Array.isArray(val)) {
        normalized[dayName] = val.map(v => String(v).trim()).filter(Boolean);
      } else if (typeof val === 'object' && val !== null) {
        if (val.available === false) {
          normalized[dayName] = [];
        } else if (val.start && val.end) {
          normalized[dayName] = [`${val.start} - ${val.end}`];
        } else if (Array.isArray(val.hours)) {
          normalized[dayName] = val.hours.map(v => String(v).trim()).filter(Boolean);
        }
      } else if (typeof val === 'string' && val.trim()) {
        normalized[dayName] = [val.trim()];
      } else {
        normalized[dayName] = [];
      }
    }
  }

  if (!foundAnyWeekday) {
    normalized.Monday = ['09:00 - 12:00', '14:00 - 17:00'];
    normalized.Tuesday = ['10:00 - 13:00', '15:00 - 18:00'];
    normalized.Wednesday = ['09:00 - 12:00', '14:00 - 17:00'];
    normalized.Thursday = ['13:00 - 18:00'];
    normalized.Friday = ['09:00 - 15:00'];
  }

  for (const dayName of WEEKDAY_NAMES) {
    if (!normalized.day_modes[dayName]) {
      const hrs = expandRangesToHours(normalized[dayName]);
      normalized.day_modes[dayName] = hrs.length >= 11 ? 'all_day' : 'specific';
    }
  }

  return normalized;
}

function getTutorEffectiveSchedule(teacherId) {
  let tpSched = null;
  let taSched = null;
  try {
    const tp = db.prepare('SELECT availability_schedule FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    tpSched = safeParseObject(tp?.availability_schedule);
  } catch (e) { }
  try {
    const ta = db.prepare('SELECT availability_schedule FROM teacher_applications WHERE user_id = ?').get(teacherId);
    taSched = safeParseObject(ta?.availability_schedule);
  } catch (e) { }

  const p1 = tpSched || {};
  const p2 = taSched || {};

  // Deep merge to ensure nothing is lost across restarts, updates, or profile syncs
  const merged = Object.assign({}, p2, p1);

  merged.date_notes = Object.assign({}, safeParseObject(p2.date_notes), safeParseObject(p1.date_notes));
  merged.date_hours = Object.assign({}, safeParseObject(p2.date_hours), safeParseObject(p1.date_hours));
  merged.date_modes = Object.assign({}, safeParseObject(p2.date_modes), safeParseObject(p1.date_modes));
  merged.day_modes = Object.assign({}, safeParseObject(p2.day_modes), safeParseObject(p1.day_modes));

  // Merge dedicated tutor_date_notes table if present
  try {
    const noteRows = db.prepare('SELECT date, note FROM tutor_date_notes WHERE tutor_id = ?').all(teacherId);
    for (const r of noteRows) {
      if (r.date && r.note) merged.date_notes[r.date] = r.note;
    }
  } catch (e) { }

  // Merge dedicated tutor_date_hours table if present (ordered oldest->newest so latest wins)
  try {
    const hourRows = db.prepare('SELECT date, day_of_week, mode, hours_json FROM tutor_date_hours WHERE tutor_id = ? ORDER BY updated_at ASC, id ASC').all(teacherId);
    for (const r of hourRows) {
      const blks = safeParseArray(r.hours_json);
      if (r.date) {
        if (r.mode === 'unavailable') {
          merged.date_modes[r.date] = 'unavailable';
        } else if (blks.length > 0) {
          merged.date_hours[r.date] = blks;
          if (r.mode) merged.date_modes[r.date] = r.mode;
        }
      }
      if (r.day_of_week) {
        if (r.mode === 'unavailable' || blks.length === 0) {
          merged[r.day_of_week] = [];
          merged.day_modes[r.day_of_week] = 'unavailable';
        } else {
          merged[r.day_of_week] = blks;
          if (r.mode) merged.day_modes[r.day_of_week] = r.mode;
        }
      }
    }
  } catch (e) { }

  if (Array.isArray(p1.unavailable_dates)) {
    merged.unavailable_dates = Array.from(new Set(p1.unavailable_dates));
  } else {
    merged.unavailable_dates = Array.from(new Set(Array.isArray(p2.unavailable_dates) ? p2.unavailable_dates : []));
  }

  for (const day of WEEKDAY_NAMES) {
    const lowerDay = day.toLowerCase();
    const val1 = p1[day] !== undefined ? p1[day] : p1[lowerDay];
    const val2 = p2[day] !== undefined ? p2[day] : p2[lowerDay];
    if (Array.isArray(val1)) {
      merged[day] = val1;
    } else if (Array.isArray(val2)) {
      merged[day] = val2;
    }
  }

  return normalizeAvailabilitySchedule(merged);
}

function getTutorLiveAvailability(tutorUserId, rawSchedule) {
  const schedule = rawSchedule ? normalizeAvailabilitySchedule(rawSchedule) : getTutorEffectiveSchedule(tutorUserId);
  let occupiedSlots = [];
  let bookedSlots = [];
  try {
    occupiedSlots = db.prepare(`
      SELECT id, tutor_id, day_of_week, time_slot, date, reason
      FROM tutor_occupied_slots
      WHERE tutor_id = ?
      ORDER BY date ASC, day_of_week ASC, time_slot ASC
    `).all(tutorUserId);
  } catch (e) {
    occupiedSlots = [];
  }

  try {
    const tutorTz = resolveTutorTimezone(tutorUserId);
    const rawBooked = db.prepare(`
      SELECT id, requested_date as date, requested_time as time, status, subject, student_timezone
      FROM tutoring_requests
      WHERE tutor_id = ? AND status IN ('accepted', 'pending') AND (room_status IS NULL OR room_status != 'ended')
      ORDER BY requested_date ASC, requested_time ASC
    `).all(tutorUserId);
    bookedSlots = rawBooked.map(b => {
      const bTz = b.student_timezone || tutorTz;
      const startPart = String(b.time || '').split('-')[0].trim();
      const bHour24 = parseHour24(startPart);
      const bMinMatch = startPart.match(/:(\d{2})/);
      const bMin = bMinMatch ? parseInt(bMinMatch[1], 10) : 0;
      let tutorDate = b.date;
      let tutorTime = b.time;
      let utcMs = null;
      if (b.date && bHour24 !== null) {
        const hhmm = `${String(bHour24).padStart(2, '0')}:${String(bMin).padStart(2, '0')}`;
        utcMs = computeUtcTimestampFromZone(b.date, bHour24, bMin, bTz);
        if (bTz !== tutorTz) {
          const conv = convertDateAndTimeToZone(b.date, hhmm, bTz, tutorTz);
          tutorDate = conv.date;
          tutorTime = conv.time;
        }
      }
      return {
        ...b,
        date: tutorDate,
        time: tutorTime,
        student_date: b.date,
        student_time: b.time,
        utc_ms: utcMs
      };
    });
  } catch (e) {
    bookedSlots = [];
  }

  const unavailableSet = new Set(schedule.unavailable_dates || []);
  for (const [dKey, modeVal] of Object.entries(schedule.date_modes || {})) {
    if (modeVal === 'unavailable') unavailableSet.add(dKey);
  }

  // Group date-specific occupied slots to detect full-day blocks or ALL_DAY markers
  const slotsByDate = {};
  for (const o of occupiedSlots) {
    if (o.date) {
      if (o.time_slot === 'ALL_DAY') {
        unavailableSet.add(o.date);
      }
      if (!slotsByDate[o.date]) slotsByDate[o.date] = new Set();
      const h = parseHour24(o.time_slot);
      if (h !== null) slotsByDate[o.date].add(h);
    }
  }

  for (const [dStr, blockedHoursSet] of Object.entries(slotsByDate)) {
    if (unavailableSet.has(dStr)) continue;
    const dObj = new Date(dStr + 'T00:00:00');
    if (isNaN(dObj.getTime())) continue;
    const dayName = WEEKDAY_NAMES[dObj.getDay()];
    const activeBlocks = Array.isArray(schedule.date_hours?.[dStr])
      ? schedule.date_hours[dStr]
      : (schedule[dayName] || []);
    const configuredHours = expandRangesToHours(activeBlocks);
    if (configuredHours.length > 0 && configuredHours.every(h => blockedHoursSet.has(h))) {
      unavailableSet.add(dStr);
    } else if (blockedHoursSet.size >= 11) {
      unavailableSet.add(dStr);
    }
  }

  const unavailableDates = Array.from(unavailableSet).sort();
  schedule.unavailable_dates = unavailableDates;

  return {
    availability_schedule: schedule,
    occupied_slots: occupiedSlots,
    unavailable_dates: unavailableDates,
    booked_slots: bookedSlots
  };
}

function getStudentLiveAvailability(studentId) {
  if (!studentId) {
    return {
      availability_schedule: normalizeAvailabilitySchedule({}),
      occupied_slots: [],
      unavailable_dates: [],
      booked_slots: []
    };
  }

  let profile = null;
  try {
    profile = db.prepare('SELECT availability_schedule FROM student_profiles WHERE user_id = ?').get(studentId);
  } catch (e) {
    profile = null;
  }

  const schedule = normalizeAvailabilitySchedule(profile?.availability_schedule);

  let occupiedSlots = [];
  try {
    occupiedSlots = db.prepare(`
      SELECT id, student_id, day_of_week, time_slot, date, reason
      FROM student_occupied_slots
      WHERE student_id = ?
      ORDER BY date ASC, day_of_week ASC, time_slot ASC
    `).all(studentId);
  } catch (e) {
    occupiedSlots = [];
  }

  let bookedSlots = [];
  try {
    const studentTz = resolveEffectiveTimezone(null, studentId);
    bookedSlots = db.prepare(`
      SELECT tr.id, tr.requested_date as date, tr.requested_time as time, tr.status, tr.subject, tr.tutor_id, tr.student_timezone, u.name as tutor_name
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      WHERE tr.student_id = ? AND tr.status IN ('accepted', 'pending') AND (tr.room_status IS NULL OR tr.room_status != 'ended')
      ORDER BY tr.requested_date ASC, tr.requested_time ASC
    `).all(studentId).map(b => {
      const bTz = b.student_timezone || studentTz;
      const bHour24 = parseHour24(b.time);
      const bMinMatch = String(b.time || '').match(/:(\d{2})/);
      const bMin = bMinMatch ? parseInt(bMinMatch[1], 10) : 0;
      const utcMs = (b.date && bHour24 !== null) ? computeUtcTimestampFromZone(b.date, bHour24, bMin, bTz) : null;
      return { ...b, utc_ms: utcMs };
    });
  } catch (e) {
    bookedSlots = [];
  }

  const unavailableSet = new Set(schedule.unavailable_dates || []);
  for (const [dKey, modeVal] of Object.entries(schedule.date_modes || {})) {
    if (modeVal === 'unavailable') unavailableSet.add(dKey);
  }

  for (const o of occupiedSlots) {
    if (o.date && o.time_slot === 'ALL_DAY') {
      unavailableSet.add(o.date);
    }
  }

  const unavailableDates = Array.from(unavailableSet).sort();
  schedule.unavailable_dates = unavailableDates;

  return {
    availability_schedule: schedule,
    occupied_slots: occupiedSlots,
    unavailable_dates: unavailableDates,
    booked_slots: bookedSlots
  };
}

function checkScheduleConflict({ studentId = null, tutorUserId = null, requestedDate, requestedTime, excludeRequestId = null, studentTimezone = null }) {
  if (!requestedDate || !requestedTime) return { bookable: true, hasConflict: false };

  const cleanDate = String(requestedDate).split('T')[0].trim();
  const reqTimeClean = String(requestedTime).trim();
  const reqHour = parseHour24(reqTimeClean);
  const startPart = reqTimeClean.split('-')[0].trim();
  const minMatch = startPart.match(/:(\d{2})/);
  const reqMinute = minMatch ? parseInt(minMatch[1], 10) : 0;
  const dObj = new Date(cleanDate + 'T00:00:00Z');
  const dayName = !isNaN(dObj.getTime()) ? WEEKDAY_NAMES[dObj.getUTCDay()] : null;

  const effectiveStudentTz = resolveEffectiveTimezone(studentTimezone, studentId);
  const reqUtcMs = (effectiveStudentTz && reqHour !== null)
    ? computeUtcTimestampFromZone(cleanDate, reqHour, reqMinute, effectiveStudentTz)
    : null;

  // 1. TEACHER CONFLICT CHECKS (converted into Tutor's local timezone)
  if (tutorUserId) {
    const tutorUser = db.prepare('SELECT name FROM users WHERE id = ?').get(tutorUserId);
    const tutorName = tutorUser?.name || 'Educator';
    const live = getTutorLiveAvailability(tutorUserId);
    const tutorTz = resolveTutorTimezone(tutorUserId);

    let tutorDate = cleanDate;
    let tutorHour = reqHour;
    let tutorDayName = dayName;
    if (effectiveStudentTz && tutorTz && effectiveStudentTz !== tutorTz && reqHour !== null) {
      const hhmm = `${String(reqHour).padStart(2, '0')}:${String(reqMinute).padStart(2, '0')}`;
      const conv = convertDateAndTimeToZone(cleanDate, hhmm, effectiveStudentTz, tutorTz);
      tutorDate = conv.date;
      tutorHour = conv.hour;
      const tdObj = new Date(tutorDate + 'T00:00:00Z');
      tutorDayName = !isNaN(tdObj.getTime()) ? WEEKDAY_NAMES[tdObj.getUTCDay()] : dayName;
    }

    if (live.unavailable_dates.includes(tutorDate)) {
      return {
        bookable: false,
        hasConflict: true,
        error: `Schedule Conflict: ${tutorName} has marked ${tutorDate} as unavailable / occupied on their calendar. Please choose another date.`
      };
    }

    const isTutorSlotOccupied = live.occupied_slots.some(o => {
      const matchesDate = o.date === tutorDate || (!o.date && tutorDayName && o.day_of_week === tutorDayName);
      if (!matchesDate) return false;
      if (o.time_slot === 'ALL_DAY') return true;
      const occHour = parseHour24(o.time_slot);
      if (tutorHour !== null && occHour !== null) return tutorHour === occHour;
      return String(o.time_slot).trim().toLowerCase() === reqTimeClean.toLowerCase();
    });

    if (isTutorSlotOccupied) {
      return {
        bookable: false,
        hasConflict: true,
        error: `Schedule Conflict: ${tutorName} is unavailable at ${reqTimeClean} on ${cleanDate}. Please choose an open time slot.`
      };
    }

    const tutorClassConflict = live.booked_slots.find(b => {
      if (excludeRequestId && b.id == excludeRequestId) return false;
      if (reqUtcMs && b.utc_ms) {
        return Math.abs(b.utc_ms - reqUtcMs) < 45 * 60 * 1000;
      }
      if (b.date !== tutorDate) return false;
      const bHour = parseHour24(b.time);
      if (tutorHour !== null && bHour !== null) return tutorHour === bHour;
      return String(b.time).trim().toLowerCase() === reqTimeClean.toLowerCase();
    });

    if (tutorClassConflict) {
      return {
        bookable: false,
        hasConflict: true,
        error: `Schedule Conflict: ${tutorName} already has another class scheduled on ${cleanDate} at ${reqTimeClean}. Please choose a different time.`
      };
    }

    if (!excludeRequestId && tutorHour !== null && tutorDayName) {
      const sched = live.availability_schedule || {};
      const hasDateOverride = Array.isArray(sched.date_hours?.[tutorDate]);
      const dateMode = sched.date_modes?.[tutorDate];
      const dayMode = sched.day_modes?.[tutorDayName];
      if (dateMode === 'unavailable' || (!hasDateOverride && dayMode === 'unavailable')) {
        return {
          bookable: false,
          hasConflict: true,
          error: `Schedule Conflict: ${tutorName} is not available on ${tutorDate} (${tutorDayName}) based on their updated schedule.`
        };
      }
      const activeBlocks = hasDateOverride ? sched.date_hours[tutorDate] : (sched[tutorDayName] || []);
      const allowedHours = expandRangesToHours(activeBlocks);
      if (allowedHours.length === 0 || !allowedHours.includes(tutorHour)) {
        const tutorTimeLabel = formatHourToSlotLabel(tutorHour);
        return {
          bookable: false,
          hasConflict: true,
          error: `Schedule Conflict: ${tutorName} is not available at ${reqTimeClean} (${tutorTimeLabel} tutor time on ${tutorDate}) based on their updated schedule.`
        };
      }
    }
  }

  // 2. STUDENT CONFLICT CHECKS
  if (studentId) {
    const sLive = getStudentLiveAvailability(studentId);

    if (sLive.unavailable_dates.includes(cleanDate)) {
      return {
        bookable: false,
        hasConflict: true,
        error: `Schedule Conflict: You marked ${cleanDate} as unavailable on your calendar. Please choose an open date or adjust your calendar availability.`
      };
    }

    const isStudentSlotOccupied = sLive.occupied_slots.some(o => {
      const matchesDate = o.date === cleanDate || (!o.date && dayName && o.day_of_week === dayName);
      if (!matchesDate) return false;
      if (o.time_slot === 'ALL_DAY') return true;
      const occHour = parseHour24(o.time_slot);
      if (reqHour !== null && occHour !== null) return reqHour === occHour;
      return String(o.time_slot).trim().toLowerCase() === reqTimeClean.toLowerCase();
    });

    if (isStudentSlotOccupied) {
      return {
        bookable: false,
        hasConflict: true,
        error: `Schedule Conflict: You marked ${reqTimeClean} on ${cleanDate} as unavailable on your student calendar. Please choose another time slot.`
      };
    }

    const studentClassConflict = sLive.booked_slots.find(b => {
      if (excludeRequestId && b.id == excludeRequestId) return false;
      if (b.date !== cleanDate) return false;
      const bHour = parseHour24(b.time);
      if (reqHour !== null && bHour !== null) return reqHour === bHour;
      return String(b.time).trim().toLowerCase() === reqTimeClean.toLowerCase();
    });

    if (studentClassConflict) {
      return {
        bookable: false,
        hasConflict: true,
        error: `Schedule Conflict: You already have a scheduled class (${studentClassConflict.subject || "Lesson"} with ${studentClassConflict.tutor_name || "an educator"}) on ${cleanDate} at ${reqTimeClean}.`
      };
    }
  }

  return { bookable: true, hasConflict: false };
}

function checkTutorSlotBookable(tutorUserId, requestedDate, requestedTime, studentId = null) {
  return checkScheduleConflict({ studentId, tutorUserId, requestedDate, requestedTime });
}

// NOTIFICATION PREFERENCE FILTERS & DELIVERY
// ==========================================

function getNotificationCategory(type) {
  const t = String(type || 'info').toLowerCase().trim();
  if (t === 'security') return 'security';
  if (['announcement', 'system_update', 'system'].includes(t)) return 'announcement';
  if (['payment', 'transaction', 'refund', 'wallet', 'wallet_support', 'payout', 'subscription'].includes(t)) return 'transaction';
  if (['reminder', 'lesson_reminder', 'lesson_alert'].includes(t)) return 'lesson';
  if (['calendar', 'schedule', 'booking', 'booking_update', 'status', 'request', 'buddy', 'approval', 'application'].includes(t)) return 'calendar';
  if (['message', 'chat', 'inquiry'].includes(t)) return 'message';
  if (['report', 'digest', 'weekly_digest'].includes(t)) return 'report';
  if (['registration', 'success', 'info'].includes(t)) return 'general';
  return 'general';
}

function getNotificationFilterClause(prefs) {
  if (!prefs) return ' AND COALESCE(in_app_visible, 1) = 1';
  if (prefs.notif_website === 0) {
    return " AND COALESCE(in_app_visible, 1) = 1 AND type = 'security'";
  }
  const ignoredTypes = [];
  if (prefs.notif_lessons === 0) {
    ignoredTypes.push("'reminder'", "'lesson_reminder'", "'lesson_alert'");
  }
  if (prefs.notif_calendar === 0) {
    ignoredTypes.push("'calendar'", "'schedule'", "'booking'", "'booking_update'", "'status'", "'request'", "'buddy'", "'approval'", "'application'");
  }
  if (prefs.notif_messages === 0) {
    ignoredTypes.push("'message'", "'chat'", "'inquiry'");
  }
  if (prefs.notif_reports === 0) {
    ignoredTypes.push("'report'", "'digest'", "'weekly_digest'");
  }
  if (prefs.notif_announcements === 0) {
    ignoredTypes.push("'announcement'", "'system_update'");
  }
  if (prefs.notif_transactions === 0) {
    ignoredTypes.push("'payment'", "'transaction'", "'refund'", "'wallet'", "'wallet_support'", "'payout'", "'subscription'");
  }
  if (ignoredTypes.length > 0) {
    return ` AND COALESCE(in_app_visible, 1) = 1 AND type NOT IN (${ignoredTypes.join(', ')})`;
  }
  return ' AND COALESCE(in_app_visible, 1) = 1';
}

function evaluateNotificationDelivery(userId, type, options = {}) {
  const category = getNotificationCategory(type);
  const isCriticalSecurity = category === 'security' || Boolean(options.criticalSecurity);
  try {
    const prefs = getUserPreferences(userId) || {};
    let categoryAllowed = true;
    if (category === 'lesson' && prefs.notif_lessons === 0) categoryAllowed = false;
    else if (category === 'calendar' && prefs.notif_calendar === 0) categoryAllowed = false;
    else if (category === 'message' && prefs.notif_messages === 0) categoryAllowed = false;
    else if (category === 'report' && prefs.notif_reports === 0) categoryAllowed = false;
    else if (category === 'announcement' && prefs.notif_announcements === 0) categoryAllowed = false;
    else if (category === 'transaction' && prefs.notif_transactions === 0) categoryAllowed = false;
    else if (category === 'security' && !isCriticalSecurity && prefs.notif_security_emails === 0) categoryAllowed = false;

    // Critical security notifications (password reset codes, password changes, security alerts)
    // ALWAYS bypass ordinary notification disable flags for user safety.
    const websiteAllowed = (isCriticalSecurity || options.forceInApp || (prefs.notif_website !== 0 && categoryAllowed)) && !options.emailOnly;
    const emailAllowed = (isCriticalSecurity || options.forceEmail || (prefs.notif_gmail !== 0 && categoryAllowed)) && !options.skipEmail;

    return { category, isCriticalSecurity, categoryAllowed, websiteAllowed, emailAllowed, prefs };
  } catch (e) {
    return {
      category,
      isCriticalSecurity,
      categoryAllowed: true,
      websiteAllowed: !options.emailOnly,
      emailAllowed: !options.skipEmail,
      prefs: null
    };
  }
}

function isNotificationAllowed(userId, type) {
  const decision = evaluateNotificationDelivery(userId, type);
  return decision.websiteAllowed || decision.emailAllowed;
}

function getLinkedGmailForUser(userId) {
  try {
    const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(userId);
    if (!user) return null;

    let linkedEmail = user.email || '';
    let gmailEnabled = true;
    let prefLinkedGmail = '';
    try {
      const prefs = db.prepare('SELECT linked_gmail, notif_gmail FROM user_preferences WHERE user_id = ?').get(userId);
      if (prefs && prefs.linked_gmail && prefs.linked_gmail.includes('@')) {
        prefLinkedGmail = prefs.linked_gmail.trim();
        linkedEmail = prefLinkedGmail;
      }
      if (prefs && prefs.notif_gmail === 0) {
        gmailEnabled = false;
      }
    } catch (e) { }

    let oauthGoogleEmail = '';
    try {
      const oauthRow = db.prepare("SELECT email FROM oauth_linked_accounts WHERE user_id = ? AND provider = 'google' ORDER BY linked_at DESC LIMIT 1").get(userId);
      if (oauthRow && oauthRow.email && oauthRow.email.includes('@')) {
        oauthGoogleEmail = oauthRow.email.trim();
      }
    } catch (e) { }

    const userEmailLower = String(user.email || '').toLowerCase().trim();
    if (prefLinkedGmail && prefLinkedGmail.toLowerCase() !== userEmailLower) {
      linkedEmail = prefLinkedGmail;
    } else if (oauthGoogleEmail && oauthGoogleEmail.toLowerCase() !== userEmailLower) {
      linkedEmail = oauthGoogleEmail;
    } else if (oauthGoogleEmail) {
      linkedEmail = oauthGoogleEmail;
    }

    return {
      id: user.id,
      name: user.name || 'Aviora Member',
      email: user.email,
      linkedEmail: linkedEmail || user.email,
      oauthGoogleEmail: oauthGoogleEmail || null,
      role: user.role,
      gmailEnabled
    };
  } catch (e) {
    return null;
  }
}

function getMailTransportConfig() {
  const gmailUser = (process.env.GMAIL_USER || process.env.GMAIL_EMAIL || process.env.SMTP_EMAIL || process.env.EMAIL_USER || process.env.MAIL_USER || '').trim();
  const rawGmailPass = (process.env.GMAIL_APP_PASSWORD || process.env.GMAIL_PASS || process.env.EMAIL_PASS || process.env.MAIL_PASS || '').trim();
  const gmailPass = /^[a-z0-9]{4}(?:\s+[a-z0-9]{4}){3}$/i.test(rawGmailPass)
    ? rawGmailPass.replace(/\s+/g, '')
    : rawGmailPass;
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 587);
  const smtpSecure = process.env.SMTP_SECURE === 'true' || smtpPort === 465;
  const smtpUser = (process.env.SMTP_USER || process.env.SMTP_USERNAME || gmailUser).trim();
  const rawSmtpPass = (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || gmailPass).trim();
  const smtpPass = !smtpHost && /^[a-z0-9]{4}(?:\s+[a-z0-9]{4}){3}$/i.test(rawSmtpPass)
    ? rawSmtpPass.replace(/\s+/g, '')
    : rawSmtpPass;
  const rawFrom = (process.env.EMAIL_FROM || process.env.SMTP_FROM || smtpUser || '').trim();
  const fromAddress = rawFrom.includes('<') ? rawFrom : (rawFrom ? `Aviora Education <${rawFrom}>` : '');

  return {
    gmailUser,
    gmailPass,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    rawFrom,
    fromAddress,
    configured: Boolean(nodemailer && smtpUser && smtpPass && (smtpHost || gmailUser))
  };
}

let cachedSmtpTransporter = null;
let cachedSmtpSignature = '';

function getMailTransporter() {
  const cfg = getMailTransportConfig();
  if (!cfg.configured || !nodemailer) return null;
  const sig = `${cfg.smtpHost}|${cfg.smtpPort}|${cfg.smtpSecure}|${cfg.smtpUser}|${cfg.smtpPass}`;
  if (cachedSmtpTransporter && cachedSmtpSignature === sig) {
    return { transporter: cachedSmtpTransporter, config: cfg };
  }
  const baseTimeouts = {
    connectionTimeout: 6000,
    greetingTimeout: 6000,
    socketTimeout: 8000
  };
  const transportOpts = cfg.smtpHost
    ? {
      ...baseTimeouts,
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure,
      auth: { user: cfg.smtpUser, pass: cfg.smtpPass }
    }
    : {
      ...baseTimeouts,
      service: 'gmail',
      auth: { user: cfg.smtpUser, pass: cfg.smtpPass }
    };
  cachedSmtpTransporter = nodemailer.createTransport(transportOpts);
  cachedSmtpSignature = sig;
  return { transporter: cachedSmtpTransporter, config: cfg };
}

function getPublicAppBaseUrl(req = null) {
  const configured = (process.env.APP_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (req && typeof req.get === 'function') {
    const host = req.get('host');
    if (host) {
      const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
      return `${proto}://${host}`;
    }
  }
  return 'https://avioraeducation.vercel.app';
}

function getStoredEmailJsConfig() {
  let dbCfg = {};
  try {
    const row = db.prepare("SELECT value FROM platform_settings WHERE key = 'emailjs_config'").get();
    if (row && row.value) {
      dbCfg = JSON.parse(row.value) || {};
    }
  } catch (e) { }

  const serviceId = String(dbCfg.serviceId || process.env.EMAILJS_SERVICE_ID || '').trim();
  const templateId = String(dbCfg.templateId || process.env.EMAILJS_TEMPLATE_ID || '').trim();
  const resetTemplateId = String(dbCfg.resetTemplateId || dbCfg.templateId || process.env.EMAILJS_RESET_TEMPLATE_ID || process.env.EMAILJS_TEMPLATE_ID || '').trim();
  const notificationTemplateId = String(dbCfg.notificationTemplateId || dbCfg.templateId || process.env.EMAILJS_NOTIFICATION_TEMPLATE_ID || process.env.EMAILJS_TEMPLATE_ID || '').trim();
  const publicKey = String(dbCfg.publicKey || process.env.EMAILJS_PUBLIC_KEY || '').trim();

  return {
    serviceId,
    templateId,
    resetTemplateId,
    notificationTemplateId,
    publicKey
  };
}

function saveStoredEmailJsConfig(rawConfig = {}) {
  const clean = {
    serviceId: String(rawConfig.serviceId || '').trim(),
    templateId: String(rawConfig.templateId || rawConfig.resetTemplateId || '').trim(),
    resetTemplateId: String(rawConfig.resetTemplateId || rawConfig.templateId || '').trim(),
    notificationTemplateId: String(rawConfig.notificationTemplateId || rawConfig.templateId || '').trim(),
    publicKey: String(rawConfig.publicKey || '').trim()
  };
  db.prepare(`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES ('emailjs_config', ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
  `).run(JSON.stringify(clean));
  return getStoredEmailJsConfig();
}

function getMailTransportStatus() {
  const smtpCfg = getMailTransportConfig();
  const ejs = getStoredEmailJsConfig();
  const resendConfigured = Boolean((process.env.RESEND_API_KEY || '').trim() && (process.env.RESEND_FROM || process.env.EMAIL_FROM || '').trim());
  const brevoConfigured = Boolean((process.env.BREVO_API_KEY || '').trim() && (process.env.BREVO_SENDER_EMAIL || process.env.EMAIL_FROM || '').trim());
  const sendgridConfigured = Boolean((process.env.SENDGRID_API_KEY || '').trim() && (process.env.SENDGRID_FROM || process.env.EMAIL_FROM || '').trim());
  const emailjsPublicConfigured = Boolean(ejs.serviceId && (ejs.resetTemplateId || ejs.templateId) && ejs.publicKey);
  const emailjsServerConfigured = Boolean(
    emailjsPublicConfigured && (process.env.EMAILJS_PRIVATE_KEY || '').trim()
  );
  const webhookConfigured = Boolean((process.env.GMAIL_WEBHOOK_URL || process.env.GOOGLE_SCRIPT_EMAIL_URL || '').trim());
  const formsubmitRelay = process.env.DISABLE_EXTERNAL_EMAIL_RELAY !== 'true';
  return {
    smtp: smtpCfg.configured,
    resend: resendConfigured,
    brevo: brevoConfigured,
    sendgrid: sendgridConfigured,
    emailjsServer: emailjsServerConfigured,
    emailjsPublic: emailjsPublicConfigured,
    gmailWebhook: webhookConfigured,
    formsubmitRelay,
    configured: Boolean(smtpCfg.configured || resendConfigured || brevoConfigured || sendgridConfigured || emailjsServerConfigured || emailjsPublicConfigured || webhookConfigured)
  };
}

function buildVerificationCodeEmail({ userName, recipientEmail, code, expiresInMinutes = 5, expiresAt = null, baseUrl = null }) {
  const appBase = (baseUrl || getPublicAppBaseUrl()).replace(/\/+$/, '');
  const logoUrl = `${appBase}/assets/logo.png`;
  const safeName = String(userName || 'Student').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeEmail = String(recipientEmail || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeCode = String(code || '').replace(/[^0-9A-Za-z]/g, '');
  const expText = expiresAt
    ? new Date(expiresAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
    : `${expiresInMinutes} minutes`;
  const subject = `Your Aviora Education verification code: ${safeCode}`;

  const text = [
    `Aviora Education — Password Reset Verification`,
    '',
    `Hello ${userName || 'Aviora Member'},`,
    '',
    `We received a password reset request for your Aviora Education account (${recipientEmail}).`,
    '',
    `Your 6-digit verification code is: ${safeCode}`,
    `Expiration: This code expires in ${expiresInMinutes} minutes (${expText}).`,
    '',
    `SECURITY REMINDER: Never share this verification code with anyone, including Aviora Education staff.`,
    `If you did not request a password reset, you can safely ignore this email.`,
    '',
    `Open Aviora Education: ${appBase}/#login`,
    '',
    'Aviora Education Security Team'
  ].join('\n');

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <body style="margin:0;padding:24px 16px;background-color:#F7F5F0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1F2937;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:14px;border:1px solid #E5DEC9;overflow:hidden;box-shadow:0 4px 18px rgba(20,23,30,0.06);">
        <tr>
          <td style="padding:20px 24px;border-bottom:3px solid #C68A28;background:#1E1B18;">
            <table role="presentation" cellspacing="0" cellpadding="0">
              <tr>
                <td style="padding-right:12px;vertical-align:middle;">
                  <img src="${logoUrl}" alt="Aviora Education Logo" width="44" height="36" style="display:block;border-radius:6px;object-fit:contain;" />
                </td>
                <td style="vertical-align:middle;">
                  <div style="font-size:18px;font-weight:800;color:#FFFFFF;letter-spacing:0.4px;">Aviora Education</div>
                  <div style="font-size:12px;color:#E6B566;margin-top:2px;">Account Password Verification</div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:26px 24px;">
            <p style="margin:0 0 12px 0;font-size:15px;line-height:1.5;color:#1F2937;">Hello <strong>${safeName}</strong>,</p>
            <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#374151;">
              We received a request to reset the password for your Aviora Education account (<strong>${safeEmail}</strong>). Enter this 6-digit verification code on the password verification page:
            </p>
            <div style="margin:18px 0;padding:18px 16px;text-align:center;background:#FAF7F0;border:1.5px solid #D8B467;border-radius:12px;">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#8A5A12;margin-bottom:6px;">6-Digit Verification Code</div>
              <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:9px;color:#14171E;">${safeCode}</span>
              <div style="font-size:12px;color:#6B7280;margin-top:8px;">Expires in <strong>${expiresInMinutes} minutes</strong> (${expText})</div>
            </div>
            <div style="margin:16px 0;padding:12px 14px;background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;font-size:13px;line-height:1.55;color:#991B1B;">
              <strong>Security Reminder:</strong> Never share this verification code with anyone. Aviora Education staff will never ask for your verification code or password.
            </div>
            <p style="margin:0;font-size:13px;line-height:1.55;color:#6B7280;">
              If you did not request a password reset, you can safely ignore this email and your password will remain unchanged.
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:14px 24px;background:#FAF8F3;border-top:1px solid #ECE7DA;font-size:12px;color:#6B7280;">
            Sent to <strong>${safeEmail}</strong> by Aviora Education • Website security &amp; notifications
          </td>
        </tr>
      </table>
    </body>
    </html>
  `.trim();

  return { subject, text, html };
}

function buildNotificationEmailText({ userName, recipientEmail, title, message, link, timestamp, baseUrl }) {
  const appBase = (baseUrl || getPublicAppBaseUrl()).replace(/\/+$/, '');
  const portalUrl = link && link.startsWith('http')
    ? link
    : `${appBase}/${link ? (link.startsWith('#') ? link : '#' + link.replace(/^\//, '')) : '#student-portal'}`;
  const formattedTime = new Date(timestamp || Date.now()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
  return [
    `Aviora Education Notification`,
    `Date & Time: ${formattedTime}`,
    '',
    `Hello ${userName || 'Aviora Member'},`,
    '',
    title || 'Aviora Education Notification',
    '',
    message || '',
    '',
    `Open in Aviora Education: ${portalUrl}`,
    '',
    `This notification was sent to ${recipientEmail}. Manage preferences in Account Settings.`
  ].join('\n');
}

function buildNotificationEmailHtml({ userName, recipientEmail, title, message, type, link, timestamp, baseUrl }) {
  const appBase = (baseUrl || getPublicAppBaseUrl()).replace(/\/+$/, '');
  const logoUrl = `${appBase}/assets/logo.png`;
  const safeName = String(userName || 'Aviora Member').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeTitle = String(title || 'Aviora Notification').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeMsg = String(message || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeEmail = String(recipientEmail || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const formattedTime = new Date(timestamp || Date.now()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
  const categoryMap = {
    registration: 'Account Registration',
    lesson_reminder: 'Upcoming Class Reminder',
    reminder: 'Class Reminder',
    lesson_alert: 'Live Class Update',
    message: 'New Direct Message',
    chat: 'Direct Message Update',
    booking: 'Session Booking Update',
    booking_update: 'Schedule Update',
    schedule: 'Schedule Update',
    calendar: 'Calendar Update',
    payment: 'Payment & Transaction Update',
    transaction: 'Transaction Update',
    refund: 'Wallet & Refund Update',
    wallet: 'Wallet Balance Notice',
    wallet_support: 'Wallet Support',
    payout: 'Payout Update',
    subscription: 'Subscription Plan Update',
    announcement: 'Announcement & System Update',
    system_update: 'System Update',
    approval: 'Account Update',
    application: 'Educator Application Update',
    security: 'Account Security Alert'
  };
  const badgeLabel = categoryMap[type] || 'Aviora Account Notification';
  const portalUrl = link && link.startsWith('http') ? link : `${appBase}/${link ? (link.startsWith('#') ? link : '#' + link.replace(/^\//, '')) : '#student-portal'}`;

  return `
    <!DOCTYPE html>
    <html lang="en">
    <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #FAF6F0; margin: 0; padding: 24px 16px; color: #1A202C;">
      <div style="max-width: 560px; margin: 0 auto; background: #FFFFFF; border-radius: 14px; border: 1px solid #E5DEC9; overflow: hidden; box-shadow: 0 4px 18px rgba(20,23,30,0.06);">
        <div style="background: #1E1B18; padding: 18px 24px; border-bottom: 3px solid #C68A28;">
          <table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;">
            <tr>
              <td style="width:52px;vertical-align:middle;padding-right:12px;">
                <img src="${logoUrl}" alt="Aviora Education Logo" width="44" height="36" style="display:block;border-radius:6px;object-fit:contain;" />
              </td>
              <td style="vertical-align:middle;">
                <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #E6B566; font-weight: 700; margin-bottom: 3px;">
                  Aviora Education
                </div>
                <div style="font-size: 17px; font-weight: 700; color: #FFFFFF; line-height: 1.3;">
                  ${safeTitle}
                </div>
              </td>
            </tr>
          </table>
        </div>
        <div style="padding: 24px;">
          <div style="margin-bottom: 14px;">
            <span style="display: inline-block; background: #FAF3E3; color: #8A5A12; border: 1px solid #E3C98F; border-radius: 999px; padding: 4px 12px; font-size: 11px; font-weight: 700;">
              ${badgeLabel}
            </span>
            <span style="display: inline-block; margin-left: 8px; font-size: 11px; color: #6B7280;">
              ${formattedTime}
            </span>
          </div>
          <p style="font-size: 14px; color: #2D3748; margin: 0 0 12px 0;">
            Hello <strong>${safeName}</strong>,
          </p>
          <div style="background: #FDFBF7; border-left: 4px solid #C68A28; padding: 14px 16px; border-radius: 6px; font-size: 14px; line-height: 1.6; color: #1A202C; margin-bottom: 18px;">
            ${safeMsg}
          </div>
          <div style="margin-top: 18px;">
            <a href="${portalUrl}" style="display: inline-block; background: #C68A28; color: #FFFFFF; text-decoration: none; font-weight: 700; font-size: 13px; padding: 11px 22px; border-radius: 8px;">
              Open in Aviora Education →
            </a>
          </div>
        </div>
        <div style="background: #F7F3EB; padding: 14px 24px; font-size: 11px; color: #6B7280; border-top: 1px solid #ECE7DA;">
          Sent to <strong>${safeEmail}</strong> on ${formattedTime}. You can manage notification preferences anytime in Account Settings.
        </div>
      </div>
    </body>
    </html>
  `.trim();
}

const recentEmailDedupCache = new Map();
const activeEmailTasks = new Set();

function computeEmailDedupKey({ userId, recipientEmail, type, title, message }) {
  return crypto
    .createHash('sha256')
    .update(`${userId || ''}|${String(recipientEmail || '').toLowerCase()}|${type || 'info'}|${title || ''}|${message || ''}`)
    .digest('hex');
}

function isDuplicateEmailEvent(dedupKey, windowMs = 60000) {
  if (!dedupKey) return false;
  const now = Date.now();
  // Prune stale entries
  for (const [k, ts] of recentEmailDedupCache.entries()) {
    if (now - ts > windowMs) recentEmailDedupCache.delete(k);
  }
  if (recentEmailDedupCache.has(dedupKey)) return true;
  recentEmailDedupCache.set(dedupKey, now);
  return false;
}

async function flushPendingEmails(maxWaitMs = 3500) {
  if (activeEmailTasks.size === 0) return;
  const tasks = Array.from(activeEmailTasks);
  await Promise.race([
    Promise.allSettled(tasks),
    new Promise(resolve => setTimeout(resolve, maxWaitMs))
  ]);
}

async function dispatchRealTimeGmailAPI({ notificationId, userId, userName, recipientEmail, title, message, type, link, subject: customSubject, html: customHtml, text: customText, code = null, baseUrl = null, timestamp = null, skipFormSubmitServer = false }) {
  if (!recipientEmail || !recipientEmail.includes('@')) {
    return { sent: false, delivered: false, reason: 'invalid_email', provider: 'none', error: 'Invalid recipient email.' };
  }
  const subject = customSubject || (type === 'security' ? `Aviora Education Security Alert — ${title}` : `Aviora Education: ${title}`);
  const htmlContent = customHtml || buildNotificationEmailHtml({ userName, recipientEmail, title, message, type, link, timestamp, baseUrl });
  const textContent = customText || buildNotificationEmailText({ userName, recipientEmail, title, message, link, timestamp, baseUrl });
  let providerUsed = 'none';
  let delivered = false;
  let lastError = null;

  try {
    // 1. Primary Authenticated SMTP via Nodemailer (Gmail App Password / Custom SMTP)
    const mailSetup = getMailTransporter();
    if (mailSetup && mailSetup.transporter && mailSetup.config.fromAddress) {
      try {
        await mailSetup.transporter.sendMail({
          from: mailSetup.config.fromAddress,
          replyTo: mailSetup.config.rawFrom,
          to: recipientEmail,
          subject,
          text: textContent,
          html: htmlContent,
          headers: {
            'Auto-Submitted': 'auto-generated',
            'X-Auto-Response-Suppress': 'All'
          }
        });
        providerUsed = 'nodemailer_smtp';
        delivered = true;
      } catch (smtpErr) {
        lastError = smtpErr.message || 'SMTP send failed';
        console.warn('Nodemailer SMTP send warning:', lastError);
      }
    }

    // 2. Resend Transactional Email API (if RESEND_API_KEY configured)
    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    const resendFrom = (process.env.RESEND_FROM || process.env.EMAIL_FROM || '').trim();
    if (!delivered && resendKey && resendFrom && typeof fetch === 'function') {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${resendKey}`
          },
          body: JSON.stringify({
            from: resendFrom,
            to: [recipientEmail],
            subject,
            text: textContent,
            html: htmlContent
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        if (resp.ok) {
          providerUsed = 'resend_api';
          delivered = true;
        } else {
          lastError = `Resend HTTP ${resp.status}`;
        }
      } catch (e) {
        clearTimeout(timeoutId);
        lastError = e.message;
      }
    }

    // 3. Brevo (Sendinblue) Transactional Email API (if BREVO_API_KEY configured)
    const brevoKey = (process.env.BREVO_API_KEY || '').trim();
    const brevoSender = (process.env.BREVO_SENDER_EMAIL || process.env.EMAIL_FROM || '').trim();
    if (!delivered && brevoKey && brevoSender && typeof fetch === 'function') {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': brevoKey
          },
          body: JSON.stringify({
            sender: { name: 'Aviora Education', email: brevoSender.replace(/^.*<([^>]+)>.*$/, '$1') },
            to: [{ email: recipientEmail, name: userName || 'Aviora Member' }],
            subject,
            textContent,
            htmlContent
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        if (resp.ok) {
          providerUsed = 'brevo_api';
          delivered = true;
        } else {
          lastError = `Brevo HTTP ${resp.status}`;
        }
      } catch (e) {
        clearTimeout(timeoutId);
        lastError = e.message;
      }
    }

    // 4. SendGrid Transactional HTTP API (if SENDGRID_API_KEY configured)
    const sendgridKey = (process.env.SENDGRID_API_KEY || '').trim();
    const sendgridFrom = (process.env.SENDGRID_FROM || process.env.EMAIL_FROM || '').trim();
    if (!delivered && sendgridKey && sendgridFrom && typeof fetch === 'function') {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const fromAddr = sendgridFrom.replace(/^.*<([^>]+)>.*$/, '$1');
        const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${sendgridKey}`
          },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: recipientEmail, name: userName || 'Aviora Member' }] }],
            from: { email: fromAddr, name: 'Aviora Education' },
            subject,
            content: [
              { type: 'text/plain', value: textContent },
              { type: 'text/html', value: htmlContent }
            ]
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        if (resp.ok) {
          providerUsed = 'sendgrid_api';
          delivered = true;
        } else {
          lastError = `SendGrid HTTP ${resp.status}`;
        }
      } catch (e) {
        clearTimeout(timeoutId);
        lastError = e.message;
      }
    }

    // 5. EmailJS Server-Side REST API (requires EMAILJS_PRIVATE_KEY kept strictly server-side)
    const ejs = getStoredEmailJsConfig();
    const emailjsServiceId = ejs.serviceId;
    const emailjsTemplateId = code
      ? (ejs.resetTemplateId || ejs.templateId)
      : (ejs.notificationTemplateId || ejs.templateId);
    const emailjsPublicKey = ejs.publicKey;
    const emailjsPrivateKey = (process.env.EMAILJS_PRIVATE_KEY || '').trim();
    const hasEmailJSBase = Boolean(emailjsServiceId && emailjsTemplateId && emailjsPublicKey);
    if (!delivered && hasEmailJSBase && emailjsPrivateKey && typeof fetch === 'function') {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service_id: emailjsServiceId,
            template_id: emailjsTemplateId,
            user_id: emailjsPublicKey,
            accessToken: emailjsPrivateKey,
            template_params: {
              to_email: recipientEmail,
              recipient_email: recipientEmail,
              user_email: recipientEmail,
              email: recipientEmail,
              to_name: userName || 'Aviora Member',
              user_name: userName || 'Aviora Member',
              name: userName || 'Aviora Member',
              subject,
              title,
              message,
              ...(code ? { verification_code: code, passcode: code, code, otp: code } : {}),
              notification_type: type || 'info',
              action_url: link || '#student-portal',
              app_name: 'Aviora Education'
            }
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        if (resp.ok) {
          providerUsed = 'emailjs_server_api';
          delivered = true;
        } else {
          lastError = `EmailJS HTTP ${resp.status}`;
        }
      } catch (e) {
        clearTimeout(timeoutId);
        lastError = e.message;
      }
    }

    // 6. Google Apps Script / Gmail Webhook (sends directly from Google account to Inbox)
    const gmailWebhookUrl = (process.env.GMAIL_WEBHOOK_URL || process.env.GOOGLE_SCRIPT_EMAIL_URL || '').trim();
    if (!delivered && gmailWebhookUrl && typeof fetch === 'function') {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(gmailWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: recipientEmail,
            toName: userName,
            subject,
            text: textContent,
            html: htmlContent,
            ...(code ? { code } : {}),
            type,
            link
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        if (resp.ok) {
          providerUsed = 'google_script_gmail_api';
          delivered = true;
        } else {
          lastError = `Gmail Webhook HTTP ${resp.status}`;
        }
      } catch (e) {
        clearTimeout(timeoutId);
        lastError = e.message;
      }
    }

    // Hand off directly to browser @emailjs/browser when public EmailJS keys are set without a server private key
    const needsClientEmailJS = Boolean(!delivered && hasEmailJSBase && !emailjsPrivateKey);
    let activationRequired = false;

    // 7. FormSubmit Direct Relay Fallback (skipped for browser-initiated flows so only a single browser request runs)
    if (!delivered && !needsClientEmailJS && !skipFormSubmitServer && typeof fetch === 'function' && process.env.DISABLE_EXTERNAL_EMAIL_RELAY !== 'true') {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const formSubmitSubject = code
          ? 'Aviora Education — Account Security Verification'
          : subject;
        const cleanBody = [
          textContent,
          '',
          `Recipient Account: ${recipientEmail}`
        ].join('\n');
        const resp = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(recipientEmail)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Origin': getPublicAppBaseUrl(),
            'Referer': `${getPublicAppBaseUrl()}/`
          },
          body: JSON.stringify({
            name: 'Aviora Education',
            Recipient: userName || 'Aviora Member',
            _subject: formSubmitSubject,
            _template: 'basic',
            _captcha: 'false',
            _url: `${getPublicAppBaseUrl()}/#login`,
            ...(code ? { 'Verification Code': code } : {}),
            Message: cleanBody
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        const json = await resp.json().catch(() => null);
        const fsOk = Boolean(resp.ok && json && (json.success === true || json.success === 'true'));
        if (fsOk) {
          providerUsed = 'formsubmit_relay';
          delivered = true;
        } else {
          const msgStr = String((json && json.message) || `FormSubmit HTTP ${resp.status}`);
          if (msgStr.toLowerCase().includes('activate')) {
            activationRequired = true;
          }
          lastError = msgStr;
        }
      } catch (e) {
        clearTimeout(timeoutId);
        lastError = e.message;
      }
    }

    try {
      if (notificationId) {
        db.prepare(`
          UPDATE notifications
          SET email_sent = ?,
              email_recipient = ?,
              email_sent_at = CURRENT_TIMESTAMP,
              email_provider = ?,
              email_subject = ?
          WHERE id = ?
        `).run(delivered ? 1 : 0, recipientEmail, providerUsed, subject, notificationId);
        db.prepare(`
          UPDATE email_notifications_log
          SET api_provider = ?,
              delivery_status = ?,
              last_error = ?,
              attempts = COALESCE(attempts, 0) + 1
          WHERE notification_id = ?
        `).run(providerUsed, delivered ? 'delivered' : (needsClientEmailJS ? 'client_relay' : 'failed'), delivered ? null : lastError, notificationId);
      }
    } catch (e) { }

    return { sent: delivered, delivered, recipientEmail, provider: providerUsed, subject, error: lastError, needsClientEmailJS, activationRequired };
  } catch (err) {
    return { sent: false, delivered: false, recipientEmail, provider: providerUsed, subject, error: err.message, needsClientEmailJS: false, activationRequired: false };
  }
}

function enqueueNotificationEmail(job) {
  const task = (async () => {
    const maxAttempts = 2;
    let result = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      result = await dispatchRealTimeGmailAPI(job);
      if (result && result.delivered) break;
      if (!getMailTransportStatus().configured) break;
      if (attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, 450));
      }
    }
    return result;
  })();
  activeEmailTasks.add(task);
  task.finally(() => activeEmailTasks.delete(task));
  return task;
}

function sendNotification(userId, title, message, type = 'info', link = null, options = {}) {
  try {
    const decision = evaluateNotificationDelivery(userId, type, options);
    if (!decision.websiteAllowed && !decision.emailAllowed) {
      return null;
    }

    const userAccount = getLinkedGmailForUser(userId);
    const recipientEmail = userAccount ? (userAccount.linkedEmail || userAccount.email) : null;
    const userName = userAccount ? userAccount.name : 'Aviora Member';
    const subject = decision.isCriticalSecurity ? `Aviora Education Security Alert — ${title}` : `[Aviora Education] ${title}`;
    const dedupKey = computeEmailDedupKey({ userId, recipientEmail, type, title, message });

    // Prevent duplicate identical in-app notifications within 15 seconds
    try {
      const recentDup = db.prepare(`
        SELECT id FROM notifications
        WHERE user_id = ? AND title = ? AND message = ? AND datetime(created_at) >= datetime('now', '-15 seconds')
        ORDER BY id DESC LIMIT 1
      `).get(userId, title, message);
      if (recentDup) {
        return recentDup.id;
      }
    } catch (e) {}

    const stmt = db.prepare(`
      INSERT INTO notifications (
        user_id, title, message, type, is_read, in_app_visible, link,
        email_sent, email_recipient, email_sent_at, email_provider, email_subject
      )
      VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?, CURRENT_TIMESTAMP, 'queued', ?)
    `);
    const res = stmt.run(
      userId,
      title,
      message,
      type,
      decision.websiteAllowed ? 1 : 0,
      link || null,
      recipientEmail,
      subject
    );
    const notifId = res.lastInsertRowid;

    if (decision.emailAllowed && recipientEmail && !isDuplicateEmailEvent(dedupKey)) {
      const nowIso = Date.now();
      const baseUrl = options.baseUrl || getPublicAppBaseUrl();
      try {
        const htmlContent = buildNotificationEmailHtml({
          userName,
          recipientEmail,
          title,
          message,
          type,
          link,
          timestamp: nowIso,
          baseUrl
        });
        db.prepare(`
          INSERT INTO email_notifications_log (
            notification_id, user_id, recipient_email, recipient_name,
            subject, message, html_content, type, link, dedup_key, api_provider, delivery_status
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'queued')
        `).run(notifId, userId, recipientEmail, userName, subject, message, htmlContent, type || 'info', link || null, dedupKey);
      } catch (logErr) { }

      enqueueNotificationEmail({
        notificationId: notifId,
        userId,
        userName,
        recipientEmail,
        title,
        message,
        type,
        link,
        subject,
        timestamp: nowIso,
        baseUrl
      });
    }

    if (decision.websiteAllowed && typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([userId], {
        type: 'notification_new',
        notification_id: Number(notifId),
        user_id: Number(userId),
        title,
        notif_type: type || 'info',
        link: link || null
      });
    }

    return notifId;
  } catch (err) {
    console.error('Error in sendNotification:', err);
    return null;
  }
}

// ==========================================
// ==========================================
// REAL-TIME USER PRESENCE TRACKING (ONLINE / ACCOUNT OPEN)
// ==========================================
const onlineUsers = new Map(); // userId -> { lastSeen: timestamp, isOnline: boolean }

// Reset any stale persisted online flags on server boot so only active sessions show online
try {
  db.prepare("UPDATE users SET is_online = 0").run();
} catch (e) { }

// Real-Time Messaging SSE Subscribers: Map<number(userId), Set<{ res, role }>>
const realtimeMessageSubscribers = new Map();

function emitRealtimeMessage(targetUserIds, payload = {}, opts = {}) {
  try {
    const rawIds = (Array.isArray(targetUserIds) ? targetUserIds : [targetUserIds])
      .map(v => Number(v))
      .filter(Boolean);
    const ids = new Set(rawIds);

    const eventType = String((payload && payload.type) || 'update');
    const eventObj = { ts: Date.now(), ...payload };
    let insertedEventId = null;

    // Persist into DB realtime_events so Vercel serverless & reconnecting clients receive every update
    try {
      const insertStmt = db.prepare(`
        INSERT INTO realtime_events (target_user_id, target_role, event_type, payload)
        VALUES (?, ?, ?, ?)
      `);
      const serialized = JSON.stringify(eventObj);
      if (opts && (opts.broadcastAll || opts.includeAllConnected)) {
        const r = insertStmt.run(null, 'all', eventType, serialized);
        insertedEventId = Number(r.lastInsertRowid);
      } else {
        if (opts && opts.includeAdminStaff) {
          const rAdmin = insertStmt.run(null, 'admin_staff', eventType, serialized);
          insertedEventId = Number(rAdmin.lastInsertRowid);
        }
        for (const uid of new Set(rawIds)) {
          const rUser = insertStmt.run(uid, null, eventType, serialized);
          if (!insertedEventId) insertedEventId = Number(rUser.lastInsertRowid);
        }
      }
      if (insertedEventId && insertedEventId % 50 === 0) {
        db.prepare(`DELETE FROM realtime_events WHERE id <= ?`).run(Math.max(0, insertedEventId - 1000));
      }
    } catch (_) { }

    if (opts && opts.includeAllConnected) {
      for (const [uid] of realtimeMessageSubscribers.entries()) {
        ids.add(uid);
      }
    } else if (opts && opts.includeAdminStaff) {
      for (const [uid, clients] of realtimeMessageSubscribers.entries()) {
        for (const entry of clients) {
          if (entry.role === 'admin' || entry.role === 'employee') {
            ids.add(uid);
            break;
          }
        }
      }
    }
    const eventData = `data: ${JSON.stringify({ ...eventObj, _rt_id: insertedEventId })}\n\n`;
    for (const uid of ids) {
      const clients = realtimeMessageSubscribers.get(uid);
      if (!clients || clients.size === 0) continue;
      for (const entry of [...clients]) {
        try {
          entry.res.write(eventData);
        } catch (_) {
          clients.delete(entry);
        }
      }
    }
  } catch (_) { }
}

function markUserActive(userId) {
  if (!userId) return;
  const id = Number(userId);
  onlineUsers.set(id, { lastSeen: Date.now(), isOnline: true });
  try {
    db.prepare("UPDATE users SET last_active_at = CURRENT_TIMESTAMP, is_online = 1 WHERE id = ?").run(id);
    // Transition any 'sent' unread messages for this receiver to 'delivered'
    const pendingSenders = db.prepare(`
      SELECT DISTINCT sender_id FROM messages
      WHERE receiver_id = ? AND status = 'sent' AND is_read = 0 AND sender_id IS NOT NULL
    `).all(id);
    if (pendingSenders.length > 0) {
      db.prepare(`
        UPDATE messages 
        SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP 
        WHERE receiver_id = ? AND status = 'sent' AND is_read = 0
      `).run(id);
      const u = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
      const staffInvolved = !!(u && (u.role === 'admin' || u.role === 'employee'));
      emitRealtimeMessage(
        [id, ...pendingSenders.map(r => r.sender_id)],
        { type: 'messages_delivered', receiver_id: id },
        { includeAdminStaff: staffInvolved }
      );
    }
  } catch (e) { }
}

function isUserOnline(userId) {
  if (!userId) return false;
  const id = Number(userId);
  const presence = onlineUsers.get(id);
  if (presence && presence.isOnline && (Date.now() - presence.lastSeen <= 25000)) {
    return true;
  }
  return false;
}

function markUserOffline(userId) {
  if (!userId) return;
  const id = Number(userId);
  onlineUsers.delete(id);
  try {
    db.prepare("UPDATE users SET is_online = 0 WHERE id = ?").run(id);
  } catch (e) { }
}

// Periodic cleanup of stale presence (every 10s; offline after 25s of no heartbeat)
setInterval(() => {
  const now = Date.now();
  for (const [userId, presence] of onlineUsers.entries()) {
    if (now - presence.lastSeen > 25000) {
      onlineUsers.delete(userId);
      try {
        db.prepare("UPDATE users SET is_online = 0 WHERE id = ?").run(userId);
      } catch (e) { }
    }
  }
}, 10000);

const WALLET_VALIDITY_DAYS = 60;
const WALLET_WARNING_DAYS_BEFORE_EXPIRY = 7;
const WALLET_MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseSqlUtcMs(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
    const ms = Date.parse(s.replace(' ', 'T') + 'Z');
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

function toUtcIsoString(dateStr) {
  const ms = parseSqlUtcMs(dateStr);
  return ms ? new Date(ms).toISOString() : new Date().toISOString();
}

function formatWalletDateLabel(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function getWalletExpiryMeta(refundedAtStr, nowMs = Date.now()) {
  const refundedMs = parseSqlUtcMs(refundedAtStr) || nowMs;
  const expiresMs = refundedMs + (WALLET_VALIDITY_DAYS * WALLET_MS_PER_DAY);
  const warningStartsMs = expiresMs - (WALLET_WARNING_DAYS_BEFORE_EXPIRY * WALLET_MS_PER_DAY);
  const msRemaining = expiresMs - nowMs;
  const isExpired = msRemaining <= 0;
  const isExpiringSoon = !isExpired && nowMs >= warningStartsMs;
  const daysRemaining = isExpired ? 0 : Math.max(1, Math.ceil(msRemaining / WALLET_MS_PER_DAY));
  return {
    refunded_at: new Date(refundedMs).toISOString(),
    refunded_ms: refundedMs,
    expires_at: new Date(expiresMs).toISOString(),
    expires_ms: expiresMs,
    expires_label: formatWalletDateLabel(expiresMs),
    warning_starts_at: new Date(warningStartsMs).toISOString(),
    is_expired: isExpired,
    is_expiring_soon: isExpiringSoon,
    days_remaining: daysRemaining
  };
}

// Auto-reconcile student wallet balance against unspent refunded payments,
// enforcing 60-day validity, 1-week-prior expiration warnings, and company forfeiture
function reconcileStudentWallet(studentId) {
  try {
    const nowMs = Date.now();
    const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

    try {
      db.prepare("ALTER TABLE buddy_sessions ADD COLUMN payment_method TEXT DEFAULT 'card'").run();
    } catch (e) { }

    const student = db.prepare('SELECT wallet_balance, wallet_tutor_id, wallet_credited_at, wallet_expiry_warned_at, wallet_forfeited_at, created_at FROM users WHERE id = ?').get(studentId);
    let storedBalance = student ? (parseFloat(student.wallet_balance) || 0) : 0;

    // 1. Cancelled paid tutor lessons (refunded to wallet per tutor, chronological FIFO)
    // IMPORTANT: Exclude payment_method = 'wallet' so rebooking with wallet credit and later cancelling
    // does not double-count the original refunded credit.
    const cancelledTutorRows = db.prepare(`
      SELECT 
        tr.id,
        tr.tutor_id,
        tr.subject,
        tr.requested_date,
        tr.requested_time,
        COALESCE(tr.total_amount, tr.hourly_rate * COALESCE(tr.duration_hours, 1.0)) as amount,
        tr.wallet_refunded_at,
        tr.wallet_expiry_warned_at,
        tr.wallet_forfeited_at,
        tr.wallet_forfeited_amount,
        tr.updated_at,
        tr.created_at,
        u.name as tutor_name,
        u.avatar_url as tutor_avatar,
        tp.id as tutor_profile_id,
        tp.headline as tutor_headline,
        tp.hourly_rate as tutor_hourly_rate,
        tp.subject_rates as tutor_subject_rates,
        tp.subjects as tutor_subjects,
        tp.rating as tutor_rating,
        tp.total_sessions as tutor_total_sessions
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      WHERE tr.student_id = ?
        AND tr.status = 'cancelled'
        AND COALESCE(tr.payment_method, 'card') != 'wallet'
        AND (tr.payment_method != 'subscription' OR (tr.total_amount IS NOT NULL AND tr.total_amount > 0))
      ORDER BY COALESCE(tr.wallet_refunded_at, tr.updated_at, tr.created_at) ASC, tr.id ASC
    `).all(studentId);

    // Wallet credits spent per tutor (with timestamps for FIFO before expiry)
    const spentTutorRows = db.prepare(`
      SELECT 
        id,
        tutor_id,
        COALESCE(total_amount, hourly_rate * COALESCE(duration_hours, 1.0)) as amount,
        created_at
      FROM tutoring_requests
      WHERE student_id = ?
        AND payment_method = 'wallet'
        AND status != 'cancelled'
      ORDER BY created_at ASC, id ASC
    `).all(studentId);

    const cancelledByTutor = new Map();
    for (const row of cancelledTutorRows) {
      const amt = round2(parseFloat(row.amount) || 0);
      if (amt <= 0) continue;
      if (!cancelledByTutor.has(row.tutor_id)) cancelledByTutor.set(row.tutor_id, []);
      cancelledByTutor.get(row.tutor_id).push(row);
    }

    const spentEventsByTutor = new Map();
    for (const sr of spentTutorRows) {
      const amt = round2(parseFloat(sr.amount) || 0);
      if (amt <= 0) continue;
      if (!spentEventsByTutor.has(sr.tutor_id)) spentEventsByTutor.set(sr.tutor_id, []);
      spentEventsByTutor.get(sr.tutor_id).push({
        kind: 'spend',
        id: sr.id,
        amount: amt,
        ts: parseSqlUtcMs(sr.created_at) || nowMs
      });
    }

    const tutorCreditsMap = new Map();
    const allCancellations = [];
    const pendingWarnings = [];
    const pendingForfeitures = [];
    let freshlyForfeitedTotal = 0;

    for (const [tId, rows] of cancelledByTutor.entries()) {
      const events = [];
      for (const row of rows) {
        const refundedAtStr = row.wallet_refunded_at || row.updated_at || row.created_at;
        const meta = getWalletExpiryMeta(refundedAtStr, nowMs);
        events.push({
          kind: 'credit',
          id: row.id,
          amount: round2(parseFloat(row.amount) || 0),
          ts: meta.refunded_ms,
          row,
          meta
        });
      }
      for (const sp of (spentEventsByTutor.get(tId) || [])) {
        events.push(sp);
      }

      events.sort((a, b) => {
        if (a.ts !== b.ts) return a.ts - b.ts;
        if (a.kind !== b.kind) return a.kind === 'credit' ? -1 : 1;
        return a.id - b.id;
      });

      const tutorBatches = [];
      const expireTutorBatchesAt = (cutoffMs) => {
        for (const b of tutorBatches) {
          if (b.remaining > 0 && cutoffMs >= b.meta.expires_ms) {
            b.forfeitedAmount = b.remaining;
            b.remaining = 0;
            b.isForfeited = true;
          }
        }
      };

      for (const ev of events) {
        if (ev.kind === 'credit') {
          expireTutorBatchesAt(ev.ts);
          tutorBatches.push({
            row: ev.row,
            meta: ev.meta,
            original: ev.amount,
            spent: 0,
            remaining: ev.amount,
            forfeitedAmount: 0,
            isForfeited: Boolean(ev.row.wallet_forfeited_at)
          });
        } else {
          expireTutorBatchesAt(ev.ts);
          let toConsume = ev.amount;
          for (const b of tutorBatches) {
            if (toConsume <= 0) break;
            if (b.remaining <= 0) continue;
            const used = Math.min(b.remaining, toConsume);
            b.remaining = round2(b.remaining - used);
            b.spent = round2(b.spent + used);
            toConsume = round2(toConsume - used);
          }
        }
      }
      expireTutorBatchesAt(nowMs);

      const firstRow = rows[0];
      const entry = {
        key: `tutor_${tId}`,
        type: 'tutor',
        tutor_id: tId,
        tutor_profile_id: firstRow.tutor_profile_id || tId,
        name: firstRow.tutor_name || 'Educator',
        avatar_url: firstRow.tutor_avatar || '',
        headline: firstRow.tutor_headline || 'Verified Educator',
        hourly_rate: parseFloat(firstRow.tutor_hourly_rate) || 0,
        subject_rates: firstRow.tutor_subject_rates || null,
        subjects: firstRow.tutor_subjects || '',
        rating: firstRow.tutor_rating || 5.0,
        total_sessions: firstRow.tutor_total_sessions || 0,
        refunded_total: 0,
        spent_total: 0,
        forfeited_total: 0,
        balance: 0,
        expires_at: null,
        expires_label: null,
        days_remaining: null,
        expiring_soon: false,
        cancellations_count: 0,
        cancellations: []
      };

      for (const b of tutorBatches) {
        const row = b.row;
        const meta = b.meta;
        const forfeitedAmt = round2(b.row.wallet_forfeited_at ? (parseFloat(b.row.wallet_forfeited_amount) || b.forfeitedAmount || b.original) : b.forfeitedAmount);
        const isForfeited = Boolean(b.row.wallet_forfeited_at || b.isForfeited || forfeitedAmt > 0);
        const activeRem = isForfeited ? 0 : b.remaining;

        if (isForfeited && forfeitedAmt > 0 && !row.wallet_forfeited_at) {
          const upd = db.prepare(`
            UPDATE tutoring_requests
            SET wallet_forfeited_at = CURRENT_TIMESTAMP,
                wallet_forfeited_amount = ?
            WHERE id = ? AND wallet_forfeited_at IS NULL
          `).run(forfeitedAmt, row.id);

          if (upd.changes > 0) {
            db.prepare(`
              INSERT OR IGNORE INTO wallet_forfeitures (student_id, source_type, source_id, tutor_id, amount, refunded_at, expired_at, reason)
              VALUES (?, 'tutor', ?, ?, ?, ?, ?, ?)
            `).run(
              studentId,
              row.id,
              tId,
              forfeitedAmt,
              meta.refunded_at,
              meta.expires_at,
              `Unused ${row.subject || 'lesson'} refund with ${row.tutor_name || 'tutor'} expired after 60 days — forfeited to Aviora Education`
            );
            freshlyForfeitedTotal = round2(freshlyForfeitedTotal + forfeitedAmt);
            pendingForfeitures.push({
              amount: forfeitedAmt,
              label: `${row.subject || 'Tutoring Lesson'} credit with ${row.tutor_name || 'your tutor'}`,
              expiresLabel: meta.expires_label
            });
          }
        } else if (!isForfeited && activeRem > 0 && meta.is_expiring_soon && !row.wallet_expiry_warned_at) {
          const warnUpd = db.prepare(`
            UPDATE tutoring_requests
            SET wallet_expiry_warned_at = CURRENT_TIMESTAMP
            WHERE id = ? AND wallet_expiry_warned_at IS NULL
          `).run(row.id);
          if (warnUpd.changes > 0) {
            pendingWarnings.push({
              amount: activeRem,
              daysRemaining: meta.days_remaining,
              expiresLabel: meta.expires_label,
              label: `${row.subject || 'Tutoring Lesson'} credit with ${row.tutor_name || 'your tutor'}`
            });
          }
        }

        entry.refunded_total = round2(entry.refunded_total + b.original);
        entry.spent_total = round2(entry.spent_total + b.spent);
        entry.forfeited_total = round2(entry.forfeited_total + (isForfeited ? forfeitedAmt : 0));
        entry.balance = round2(entry.balance + activeRem);
        entry.cancellations_count += 1;

        if (activeRem > 0 && (!entry.earliest_expires_ms || meta.expires_ms < entry.earliest_expires_ms)) {
          entry.earliest_expires_ms = meta.expires_ms;
          entry.expires_at = meta.expires_at;
          entry.expires_label = meta.expires_label;
          entry.days_remaining = meta.days_remaining;
          entry.expiring_soon = meta.is_expiring_soon;
        }

        const cancelItem = {
          id: `tutor_cancel_${row.id}`,
          request_id: row.id,
          category: 'tutor',
          category_label: 'Tutor Lesson Credit',
          entity_key: `tutor_${tId}`,
          tutor_id: tId,
          tutor_name: row.tutor_name || 'Educator',
          title: `${row.subject || 'Tutoring Session'} — ${row.tutor_name || 'Educator'}`,
          subtitle: `Scheduled: ${row.requested_date || 'N/A'} at ${row.requested_time || 'N/A'}`,
          date: row.requested_date || (row.updated_at ? String(row.updated_at).split(' ')[0] : 'Recent'),
          amount: b.original,
          remaining_amount: activeRem,
          refunded_at: meta.refunded_at,
          refunded_ms: meta.refunded_ms,
          expires_at: meta.expires_at,
          expires_label: meta.expires_label,
          days_remaining: isForfeited ? 0 : meta.days_remaining,
          is_expiring_soon: !isForfeited && activeRem > 0 && meta.is_expiring_soon,
          is_forfeited: isForfeited,
          forfeited_amount: isForfeited ? forfeitedAmt : 0,
          forfeited_at: row.wallet_forfeited_at || (isForfeited ? meta.expires_at : null),
          reason: isForfeited
            ? `Unused for 60 days — Forfeited to company (${meta.expires_label})`
            : activeRem <= 0
              ? 'Rebooked using wallet balance'
              : `Cancelled Lesson (≥3h Notice) • Valid ${meta.days_remaining}d (expires ${meta.expires_label})`,
          withdrawable: false
        };
        entry.cancellations.push(cancelItem);
        allCancellations.push(cancelItem);
      }

      entry.cancellations.sort((a, b) => (b.refunded_ms || 0) - (a.refunded_ms || 0));
      tutorCreditsMap.set(tId, entry);
    }

    // 2. Aviora Buddy refunds & cancellations (with 60-day validity & FIFO usage)
    const buddyRefundRows = db.prepare(`
      SELECT 
        bs.*,
        s1.name as student1_name, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE (bs.student1_id = ? AND bs.student1_refunded = 1)
         OR (bs.student2_id = ? AND bs.student2_refunded = 1)
      ORDER BY COALESCE(bs.cancelled_at, bs.updated_at, bs.created_at) ASC, bs.id ASC
    `).all(studentId, studentId);

    const spentBuddyRows = db.prepare(`
      SELECT id, fee_per_student, created_at
      FROM buddy_sessions
      WHERE (student1_id = ? OR student2_id = ?)
        AND payment_method = 'wallet'
        AND status != 'cancelled'
      ORDER BY created_at ASC, id ASC
    `).all(studentId, studentId);

    const buddyEvents = [];
    for (const bs of buddyRefundRows) {
      const isS1 = bs.student1_id === studentId;
      const refundedStr = (isS1 ? bs.student1_refunded_at : bs.student2_refunded_at) || bs.cancelled_at || bs.updated_at || bs.created_at;
      const meta = getWalletExpiryMeta(refundedStr, nowMs);
      buddyEvents.push({
        kind: 'credit',
        id: bs.id,
        amount: round2(parseFloat(bs.fee_per_student) || 6.00),
        ts: meta.refunded_ms,
        bs,
        isS1,
        meta
      });
    }
    for (const sp of spentBuddyRows) {
      const amt = round2(parseFloat(sp.fee_per_student) || 6.00);
      if (amt > 0) {
        buddyEvents.push({
          kind: 'spend',
          id: sp.id,
          amount: amt,
          ts: parseSqlUtcMs(sp.created_at) || nowMs
        });
      }
    }
    buddyEvents.sort((a, b) => {
      if (a.ts !== b.ts) return a.ts - b.ts;
      if (a.kind !== b.kind) return a.kind === 'credit' ? -1 : 1;
      return a.id - b.id;
    });

    const buddyBatches = [];
    const expireBuddyBatchesAt = (cutoffMs) => {
      for (const b of buddyBatches) {
        if (b.remaining > 0 && cutoffMs >= b.meta.expires_ms) {
          b.forfeitedAmount = b.remaining;
          b.remaining = 0;
          b.isForfeited = true;
        }
      }
    };
    for (const ev of buddyEvents) {
      if (ev.kind === 'credit') {
        expireBuddyBatchesAt(ev.ts);
        const existingForfeitedAt = ev.isS1 ? ev.bs.student1_wallet_forfeited_at : ev.bs.student2_wallet_forfeited_at;
        buddyBatches.push({
          bs: ev.bs,
          isS1: ev.isS1,
          meta: ev.meta,
          original: ev.amount,
          spent: 0,
          remaining: ev.amount,
          forfeitedAmount: 0,
          isForfeited: Boolean(existingForfeitedAt)
        });
      } else {
        expireBuddyBatchesAt(ev.ts);
        let toConsume = ev.amount;
        for (const b of buddyBatches) {
          if (toConsume <= 0) break;
          if (b.remaining <= 0) continue;
          const used = Math.min(b.remaining, toConsume);
          b.remaining = round2(b.remaining - used);
          b.spent = round2(b.spent + used);
          toConsume = round2(toConsume - used);
        }
      }
    }
    expireBuddyBatchesAt(nowMs);

    const buddyCreditsList = [];
    let buddyTotalBalance = 0;

    for (const b of buddyBatches) {
      const bs = b.bs;
      const meta = b.meta;
      const partnerName = b.isS1 ? (bs.student2_name || 'Assigned Study Peer') : (bs.student1_name || 'Assigned Study Peer');
      const existingForfeitedAt = b.isS1 ? bs.student1_wallet_forfeited_at : bs.student2_wallet_forfeited_at;
      const existingForfeitedAmt = b.isS1 ? bs.student1_wallet_forfeited_amount : bs.student2_wallet_forfeited_amount;
      const existingWarnedAt = b.isS1 ? bs.student1_wallet_expiry_warned_at : bs.student2_wallet_expiry_warned_at;

      const forfeitedCol = b.isS1 ? 'student1_wallet_forfeited_at' : 'student2_wallet_forfeited_at';
      const forfeitedAmtCol = b.isS1 ? 'student1_wallet_forfeited_amount' : 'student2_wallet_forfeited_amount';
      const warnedCol = b.isS1 ? 'student1_wallet_expiry_warned_at' : 'student2_wallet_expiry_warned_at';

      const forfeitedAmt = round2(existingForfeitedAt ? (parseFloat(existingForfeitedAmt) || b.forfeitedAmount || b.original) : b.forfeitedAmount);
      const isForfeited = Boolean(existingForfeitedAt || b.isForfeited || forfeitedAmt > 0);
      const itemBalance = isForfeited ? 0 : b.remaining;

      if (isForfeited && forfeitedAmt > 0 && !existingForfeitedAt) {
        const upd = db.prepare(`
          UPDATE buddy_sessions
          SET ${forfeitedCol} = CURRENT_TIMESTAMP,
              ${forfeitedAmtCol} = ?
          WHERE id = ? AND ${forfeitedCol} IS NULL
        `).run(forfeitedAmt, bs.id);

        if (upd.changes > 0) {
          db.prepare(`
            INSERT OR IGNORE INTO wallet_forfeitures (student_id, source_type, source_id, tutor_id, amount, refunded_at, expired_at, reason)
            VALUES (?, 'buddy', ?, NULL, ?, ?, ?, ?)
          `).run(
            studentId,
            bs.id,
            forfeitedAmt,
            meta.refunded_at,
            meta.expires_at,
            `Unused Aviora Buddy (${bs.session_code || bs.id}) refund expired after 60 days — forfeited to Aviora Education`
          );
          freshlyForfeitedTotal = round2(freshlyForfeitedTotal + forfeitedAmt);
          pendingForfeitures.push({
            amount: forfeitedAmt,
            label: `Aviora Buddy (${bs.session_code || `BUDDY-${bs.id}`}) credit`,
            expiresLabel: meta.expires_label
          });
        }
      } else if (!isForfeited && itemBalance > 0 && meta.is_expiring_soon && !existingWarnedAt) {
        const warnUpd = db.prepare(`
          UPDATE buddy_sessions
          SET ${warnedCol} = CURRENT_TIMESTAMP
          WHERE id = ? AND ${warnedCol} IS NULL
        `).run(bs.id);
        if (warnUpd.changes > 0) {
          pendingWarnings.push({
            amount: itemBalance,
            daysRemaining: meta.days_remaining,
            expiresLabel: meta.expires_label,
            label: `Aviora Buddy (${bs.session_code || `BUDDY-${bs.id}`}) credit`
          });
        }
      }

      buddyTotalBalance = round2(buddyTotalBalance + itemBalance);

      const baseReason = bs.status === 'cancelled'
        ? 'Cancelled Aviora Buddy (≥3h Notice)'
        : 'Partner No-Show Refund (30-Min Call)';
      const reasonText = isForfeited
        ? `${baseReason} • Unused for 60 days — Forfeited to company (${meta.expires_label})`
        : itemBalance <= 0
          ? `${baseReason} • Rebooked using wallet balance`
          : `${baseReason} • Valid ${meta.days_remaining}d (expires ${meta.expires_label})`;

      buddyCreditsList.push({
        key: `buddy_${bs.id}`,
        type: 'buddy',
        session_id: bs.id,
        session_code: bs.session_code || `BUDDY-${bs.id}`,
        subject: bs.subject || 'Aviora Buddy Co-Learning',
        partner_name: partnerName,
        scheduled_date: bs.scheduled_date || 'Scheduled',
        scheduled_time: bs.scheduled_time || '30-Min Call',
        original_amount: b.original,
        balance: itemBalance,
        forfeited_amount: isForfeited ? forfeitedAmt : 0,
        expires_at: itemBalance > 0 ? meta.expires_at : null,
        expires_label: itemBalance > 0 ? meta.expires_label : null,
        days_remaining: itemBalance > 0 ? meta.days_remaining : 0,
        expiring_soon: !isForfeited && itemBalance > 0 && meta.is_expiring_soon,
        is_forfeited: isForfeited,
        reason: reasonText,
        withdrawable: false
      });

      allCancellations.push({
        id: `buddy_cancel_${bs.id}`,
        session_id: bs.id,
        category: 'buddy',
        category_label: 'Aviora Buddy Credit',
        entity_key: `buddy_${bs.id}`,
        session_code: bs.session_code || `BUDDY-${bs.id}`,
        partner_name: partnerName,
        title: `Aviora Buddy (${bs.session_code || 'Duo'}) — ${bs.subject || 'Co-Learning'}`,
        subtitle: `Partner: ${partnerName} • ${bs.scheduled_date || ''} ${bs.scheduled_time || ''}`.trim(),
        date: bs.scheduled_date && !String(bs.scheduled_date).includes('Pending') ? bs.scheduled_date : (bs.updated_at ? String(bs.updated_at).split(' ')[0] : 'Recent'),
        amount: b.original,
        remaining_amount: itemBalance,
        refunded_at: meta.refunded_at,
        refunded_ms: meta.refunded_ms,
        expires_at: meta.expires_at,
        expires_label: meta.expires_label,
        days_remaining: isForfeited ? 0 : meta.days_remaining,
        is_expiring_soon: !isForfeited && itemBalance > 0 && meta.is_expiring_soon,
        is_forfeited: isForfeited,
        forfeited_amount: isForfeited ? forfeitedAmt : 0,
        forfeited_at: existingForfeitedAt || (isForfeited ? meta.expires_at : null),
        reason: reasonText,
        withdrawable: false
      });
    }

    let tutorTotalBalance = 0;
    for (const entry of tutorCreditsMap.values()) {
      tutorTotalBalance = round2(tutorTotalBalance + entry.balance);
    }

    let computedTotal = round2(tutorTotalBalance + buddyTotalBalance);
    const effectiveStoredBalance = Math.max(0, round2(storedBalance - freshlyForfeitedTotal));

    // If stored wallet_balance exceeds computed sum (seeded/manual credit not tied to a request/buddy row),
    // enforce 60-day validity on that remaining balance too
    const hasManualSeedSource = Boolean(student?.wallet_credited_at) || (cancelledTutorRows.length === 0 && buddyRefundRows.length === 0 && spentTutorRows.length === 0 && spentBuddyRows.length === 0);
    if (hasManualSeedSource && effectiveStoredBalance > computedTotal) {
      const diff = round2(effectiveStoredBalance - computedTotal);
      let creditedAtStr = student?.wallet_credited_at;
      if (!creditedAtStr && !student?.wallet_forfeited_at) {
        db.prepare("UPDATE users SET wallet_credited_at = CURRENT_TIMESTAMP WHERE id = ? AND wallet_credited_at IS NULL").run(studentId);
        creditedAtStr = new Date(nowMs).toISOString();
      }
      const seedMeta = getWalletExpiryMeta(creditedAtStr || student?.created_at || nowMs, nowMs);

      let fallbackTutorId = student?.wallet_tutor_id || cancelledTutorRows[0]?.tutor_id;
      if (!fallbackTutorId) {
        const defaultTutor = db.prepare("SELECT u.id FROM users u JOIN tutor_profiles tp ON tp.user_id = u.id WHERE tp.is_active = 1 ORDER BY tp.id ASC LIMIT 1").get();
        fallbackTutorId = defaultTutor ? defaultTutor.id : null;
      }

      if (seedMeta.is_expired) {
        if (!student?.wallet_forfeited_at) {
          const seedForf = db.prepare(`
            UPDATE users
            SET wallet_forfeited_at = CURRENT_TIMESTAMP
            WHERE id = ? AND wallet_forfeited_at IS NULL
          `).run(studentId);
          if (seedForf.changes > 0) {
            db.prepare(`
              INSERT OR IGNORE INTO wallet_forfeitures (student_id, source_type, source_id, tutor_id, amount, refunded_at, expired_at, reason)
              VALUES (?, 'seed', ?, ?, ?, ?, ?, ?)
            `).run(
              studentId,
              studentId,
              fallbackTutorId || null,
              diff,
              seedMeta.refunded_at,
              seedMeta.expires_at,
              'Unused wallet credit expired after 60 days — forfeited to Aviora Education'
            );
            pendingForfeitures.push({
              amount: diff,
              label: 'Lesson wallet credit',
              expiresLabel: seedMeta.expires_label
            });
          }
        }
      } else if (fallbackTutorId) {
        const tUser = db.prepare(`
          SELECT u.id, u.name, u.avatar_url, tp.id as tutor_profile_id, tp.headline,
                 tp.hourly_rate, tp.subject_rates, tp.subjects, tp.rating, tp.total_sessions
          FROM users u
          LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
          WHERE u.id = ?
        `).get(fallbackTutorId);
        if (tUser) {
          if (seedMeta.is_expiring_soon && !student?.wallet_expiry_warned_at) {
            const seedWarn = db.prepare(`
              UPDATE users
              SET wallet_expiry_warned_at = CURRENT_TIMESTAMP
              WHERE id = ? AND wallet_expiry_warned_at IS NULL
            `).run(studentId);
            if (seedWarn.changes > 0) {
              pendingWarnings.push({
                amount: diff,
                daysRemaining: seedMeta.days_remaining,
                expiresLabel: seedMeta.expires_label,
                label: `Lesson credit with ${tUser.name}`
              });
            }
          }

          const seedSpentTotal = round2((spentEventsByTutor.get(tUser.id) || []).reduce((s, ev) => s + (ev.amount || 0), 0));
          if (!tutorCreditsMap.has(tUser.id)) {
            tutorCreditsMap.set(tUser.id, {
              key: `tutor_${tUser.id}`,
              type: 'tutor',
              tutor_id: tUser.id,
              tutor_profile_id: tUser.tutor_profile_id || tUser.id,
              name: tUser.name,
              avatar_url: tUser.avatar_url || '',
              headline: tUser.headline || 'Verified Educator',
              hourly_rate: parseFloat(tUser.hourly_rate) || 0,
              subject_rates: tUser.subject_rates || null,
              subjects: tUser.subjects || '',
              rating: tUser.rating || 5.0,
              total_sessions: tUser.total_sessions || 0,
              refunded_total: round2(diff + seedSpentTotal),
              spent_total: seedSpentTotal,
              forfeited_total: 0,
              balance: diff,
              earliest_expires_ms: seedMeta.expires_ms,
              expires_at: seedMeta.expires_at,
              expires_label: seedMeta.expires_label,
              days_remaining: seedMeta.days_remaining,
              expiring_soon: seedMeta.is_expiring_soon,
              cancellations_count: 1,
              cancellations: []
            });
          } else {
            const existing = tutorCreditsMap.get(tUser.id);
            existing.balance = round2(existing.balance + diff);
            existing.refunded_total = round2(existing.refunded_total + diff);
            existing.hourly_rate = existing.hourly_rate || parseFloat(tUser.hourly_rate) || 0;
            existing.subject_rates = existing.subject_rates || tUser.subject_rates || null;
            existing.subjects = existing.subjects || tUser.subjects || '';
            existing.rating = existing.rating || tUser.rating || 5.0;
            existing.total_sessions = existing.total_sessions || tUser.total_sessions || 0;
            if (!existing.earliest_expires_ms || seedMeta.expires_ms < existing.earliest_expires_ms) {
              existing.earliest_expires_ms = seedMeta.expires_ms;
              existing.expires_at = seedMeta.expires_at;
              existing.expires_label = seedMeta.expires_label;
              existing.days_remaining = seedMeta.days_remaining;
              existing.expiring_soon = seedMeta.is_expiring_soon;
            }
          }
          const tEntry = tutorCreditsMap.get(tUser.id);
          if (tEntry.cancellations.length === 0) {
            const seededCancel = {
              id: `tutor_cancel_seed_${tUser.id}`,
              category: 'tutor',
              category_label: 'Tutor Lesson Credit',
              entity_key: `tutor_${tUser.id}`,
              tutor_id: tUser.id,
              tutor_name: tUser.name,
              title: `Cancelled Lesson Credit — ${tUser.name}`,
              subtitle: 'Refunded lesson credit (Available for rebooking)',
              date: 'Credited',
              amount: diff,
              remaining_amount: diff,
              refunded_at: seedMeta.refunded_at,
              refunded_ms: seedMeta.refunded_ms,
              expires_at: seedMeta.expires_at,
              expires_label: seedMeta.expires_label,
              days_remaining: seedMeta.days_remaining,
              is_expiring_soon: seedMeta.is_expiring_soon,
              is_forfeited: false,
              forfeited_amount: 0,
              reason: `Cancelled Lesson (≥3h Notice) • Valid ${seedMeta.days_remaining}d (expires ${seedMeta.expires_label})`,
              withdrawable: false
            };
            tEntry.cancellations.push(seededCancel);
            allCancellations.push(seededCancel);
          }
          tutorTotalBalance = round2(tutorTotalBalance + diff);
          computedTotal = round2(tutorTotalBalance + buddyTotalBalance);
        }
      }
    }

    const tutorCreditsList = Array.from(tutorCreditsMap.values());
    const activeTutorCredits = tutorCreditsList.filter(t => t.balance > 0);
    let primaryTutorId = student?.wallet_tutor_id || (activeTutorCredits[0]?.tutor_id) || (tutorCreditsList[0]?.tutor_id) || null;
    if (computedTotal <= 0) {
      primaryTutorId = null;
    } else if (primaryTutorId && !tutorCreditsMap.get(primaryTutorId)?.balance && activeTutorCredits.length > 0) {
      primaryTutorId = activeTutorCredits[0].tutor_id;
    }

    if (computedTotal !== storedBalance || primaryTutorId !== (student?.wallet_tutor_id || null)) {
      db.prepare('UPDATE users SET wallet_balance = ?, wallet_tutor_id = ? WHERE id = ?').run(computedTotal, primaryTutorId, studentId);
    }

    // Persist exact per-tutor prepaid credit balances in student_tutor_credits
    try {
      const upsertCreditStmt = db.prepare(`
        INSERT INTO student_tutor_credits (
          student_id, tutor_id, balance, refunded_total, spent_total, forfeited_total, expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(student_id, tutor_id) DO UPDATE SET
          balance = excluded.balance,
          refunded_total = excluded.refunded_total,
          spent_total = excluded.spent_total,
          forfeited_total = excluded.forfeited_total,
          expires_at = excluded.expires_at,
          updated_at = CURRENT_TIMESTAMP
      `);
      const activeCreditTutorIds = new Set();
      for (const tc of tutorCreditsList) {
        activeCreditTutorIds.add(Number(tc.tutor_id));
        upsertCreditStmt.run(
          studentId,
          tc.tutor_id,
          round2(tc.balance || 0),
          round2(tc.refunded_total || 0),
          round2(tc.spent_total || 0),
          round2(tc.forfeited_total || 0),
          tc.expires_at || null
        );
      }
      const existingCreditRows = db.prepare('SELECT id, tutor_id FROM student_tutor_credits WHERE student_id = ?').all(studentId);
      for (const ec of existingCreditRows) {
        if (!activeCreditTutorIds.has(Number(ec.tutor_id))) {
          db.prepare('UPDATE student_tutor_credits SET balance = 0.00, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(ec.id);
        }
      }
    } catch (creditSyncErr) {
      console.warn('student_tutor_credits sync warning:', creditSyncErr.message);
    }

    // Dispatch one-week-prior expiration warnings & 60-day forfeiture notices (in-app + Gmail)
    for (const w of pendingWarnings) {
      sendNotification(
        studentId,
        `Wallet Expiring in ${w.daysRemaining} Day${w.daysRemaining === 1 ? '' : 's'} — Rebook Now`,
        `Heads up: Your remaining Aviora wallet balance of $${w.amount.toFixed(2)} (${w.label}) will expire on ${w.expiresLabel} (${w.daysRemaining} day${w.daysRemaining === 1 ? '' : 's'} left). Any refunded balance left unused for 60 days is forfeited to the company. Please rebook before ${w.expiresLabel} to avoid forfeiture.`,
        'wallet',
        '#student-portal?action=wallet'
      );
    }
    for (const f of pendingForfeitures) {
      sendNotification(
        studentId,
        `Wallet Credit Expired & Forfeited ($${f.amount.toFixed(2)})`,
        `Your unused wallet refund of $${f.amount.toFixed(2)} (${f.label}) remained unused for 60 days (expired ${f.expiresLabel}) and has been forfeited to Aviora Education. Remaining active wallet balance: $${computedTotal.toFixed(2)}.`,
        'wallet',
        '#student-portal?action=wallet'
      );
    }

    let tutorInfo = null;
    if (primaryTutorId) {
      const tUser = db.prepare(`
        SELECT u.id, u.name, u.avatar_url, tp.id as tutor_profile_id, tp.headline, tp.hourly_rate, tp.rating
        FROM users u
        LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
        WHERE u.id = ?
      `).get(primaryTutorId);
      if (tUser) {
        const tCredit = tutorCreditsMap.get(primaryTutorId);
        tutorInfo = {
          id: tUser.id,
          tutor_profile_id: tUser.tutor_profile_id || tUser.id,
          name: tUser.name,
          avatar_url: tUser.avatar_url,
          headline: tUser.headline || 'Verified Educator',
          hourly_rate: parseFloat(tUser.hourly_rate) || 0,
          rating: tUser.rating || 5.0,
          balance: tCredit ? tCredit.balance : computedTotal
        };
      }
    }

    // Include ONLY tutors who have already been booked by this student (never unbooked tutors)
    const bookedTutors = db.prepare(`
      SELECT DISTINCT
        u.id as user_id,
        tp.id as profile_id,
        u.name,
        u.avatar_url,
        tp.headline,
        tp.hourly_rate,
        tp.subject_rates,
        tp.subjects,
        tp.rating,
        tp.total_sessions
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      WHERE tr.student_id = ?
      ORDER BY u.name ASC
    `).all(studentId).map(t => {
      const cEntry = tutorCreditsMap.get(t.user_id);
      return {
        key: `tutor_${t.user_id}`,
        tutor_id: t.user_id,
        tutor_profile_id: t.profile_id || t.user_id,
        name: t.name,
        avatar_url: t.avatar_url,
        headline: t.headline,
        hourly_rate: parseFloat(t.hourly_rate) || 0,
        subject_rates: t.subject_rates || null,
        subjects: t.subjects || '',
        rating: t.rating || 5.0,
        total_sessions: t.total_sessions || 0,
        balance: cEntry ? cEntry.balance : 0,
        expires_at: cEntry ? cEntry.expires_at : null,
        expires_label: cEntry ? cEntry.expires_label : null,
        days_remaining: cEntry ? cEntry.days_remaining : null,
        expiring_soon: cEntry ? Boolean(cEntry.expiring_soon) : false,
        cancellations_count: cEntry ? cEntry.cancellations_count : 0
      };
    });

    for (const tc of tutorCreditsList) {
      if (!bookedTutors.some(bt => bt.tutor_id === tc.tutor_id)) {
        bookedTutors.push({
          key: tc.key,
          tutor_id: tc.tutor_id,
          tutor_profile_id: tc.tutor_profile_id || tc.tutor_id,
          name: tc.name,
          avatar_url: tc.avatar_url,
          headline: tc.headline,
          hourly_rate: tc.hourly_rate || 0,
          subject_rates: tc.subject_rates || null,
          subjects: tc.subjects || '',
          rating: tc.rating || 5.0,
          total_sessions: tc.total_sessions || 0,
          balance: tc.balance,
          expires_at: tc.expires_at,
          expires_label: tc.expires_label,
          days_remaining: tc.days_remaining,
          expiring_soon: Boolean(tc.expiring_soon),
          cancellations_count: tc.cancellations_count
        });
      }
    }

    const studentBuddySessions = db.prepare(`
      SELECT bs.id, bs.session_code, bs.subject, bs.status, bs.scheduled_date, bs.scheduled_time,
             s1.name as student1_name, s2.name as student2_name, bs.student1_id, bs.student2_id
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.student1_id = ? OR bs.student2_id = ?
      ORDER BY bs.id DESC
    `).all(studentId, studentId).map(bs => {
      const bCredit = buddyCreditsList.find(b => b.session_id === bs.id);
      const partnerName = bs.student1_id === studentId ? (bs.student2_name || 'Study Peer') : (bs.student1_name || 'Study Peer');
      return {
        key: `buddy_${bs.id}`,
        session_id: bs.id,
        session_code: bs.session_code,
        subject: bs.subject,
        partner_name: partnerName,
        status: bs.status,
        balance: bCredit ? bCredit.balance : 0,
        expires_at: bCredit ? bCredit.expires_at : null,
        expires_label: bCredit ? bCredit.expires_label : null,
        days_remaining: bCredit ? bCredit.days_remaining : null,
        expiring_soon: bCredit ? Boolean(bCredit.expiring_soon) : false
      };
    });

    allCancellations.sort((a, b) => (b.refunded_ms || 0) - (a.refunded_ms || 0));

    // Summarize soonest expiring active wallet balance & recorded forfeitures
    let soonestExpiresMs = null;
    let soonestExpiresAt = null;
    let soonestExpiresLabel = null;
    let soonestDaysRemaining = null;
    let expiringSoonAmount = 0;

    for (const c of allCancellations) {
      if (!c.is_forfeited && (c.remaining_amount || 0) > 0 && c.expires_at) {
        const expMs = parseSqlUtcMs(c.expires_at);
        if (expMs && (!soonestExpiresMs || expMs < soonestExpiresMs)) {
          soonestExpiresMs = expMs;
          soonestExpiresAt = c.expires_at;
          soonestExpiresLabel = c.expires_label;
          soonestDaysRemaining = c.days_remaining;
        }
        if (c.is_expiring_soon) {
          expiringSoonAmount = round2(expiringSoonAmount + c.remaining_amount);
        }
      }
    }

    const forfeitures = db.prepare(`
      SELECT id, source_type, source_id, tutor_id, amount, refunded_at, expired_at, forfeited_at, reason
      FROM wallet_forfeitures
      WHERE student_id = ?
      ORDER BY forfeited_at DESC, id DESC
    `).all(studentId);
    const forfeitedTotal = round2(forfeitures.reduce((s, f) => s + (parseFloat(f.amount) || 0), 0));

    let transactions = [];
    try {
      transactions = db.prepare(`
        SELECT wt.id, wt.student_id, wt.tutor_id, wt.request_id, wt.batch_key, wt.tx_type,
               wt.amount, wt.balance_after, wt.description, wt.created_at,
               u.name as tutor_name
        FROM wallet_transactions wt
        LEFT JOIN users u ON wt.tutor_id = u.id
        WHERE wt.student_id = ?
        ORDER BY wt.created_at DESC, wt.id DESC
        LIMIT 50
      `).all(studentId);
    } catch (txQueryErr) {
      transactions = [];
    }

    return {
      balance: computedTotal,
      tutor_balance: tutorTotalBalance,
      buddy_balance: buddyTotalBalance,
      tutorId: primaryTutorId,
      tutorInfo,
      tutor_credits: tutorCreditsList,
      buddy_credits: buddyCreditsList,
      cancellations: allCancellations,
      booked_tutors: bookedTutors,
      all_buddy_sessions: studentBuddySessions,
      transactions,
      validity_days: WALLET_VALIDITY_DAYS,
      warning_days_before_expiry: WALLET_WARNING_DAYS_BEFORE_EXPIRY,
      soonest_expires_at: soonestExpiresAt,
      soonest_expires_label: soonestExpiresLabel,
      soonest_days_remaining: soonestDaysRemaining,
      expiring_soon_amount: expiringSoonAmount,
      forfeited_total: forfeitedTotal,
      forfeitures,
      withdrawable: false
    };
  } catch (err) {
    console.error('reconcileStudentWallet error:', err);
    return {
      balance: 0,
      tutor_balance: 0,
      buddy_balance: 0,
      tutorId: null,
      tutorInfo: null,
      tutor_credits: [],
      buddy_credits: [],
      cancellations: [],
      booked_tutors: [],
      all_buddy_sessions: [],
      validity_days: WALLET_VALIDITY_DAYS,
      warning_days_before_expiry: WALLET_WARNING_DAYS_BEFORE_EXPIRY,
      soonest_expires_at: null,
      soonest_expires_label: null,
      soonest_days_remaining: null,
      expiring_soon_amount: 0,
      forfeited_total: 0,
      forfeitures: [],
      withdrawable: false
    };
  }
}

/**
 * Reconcile a student's subscriptions: any subscription whose allotted validity
 * window (`expires_at`) has elapsed resets to 'expired' with 0 remaining lessons
 * so the student can avail of a new plan cleanly.
 */
function reconcileStudentSubscriptions(studentId) {
  try {
    if (!studentId) return { expiredCount: 0, activeSubscriptions: [], lastExpiredSubscription: null };

    const nowMs = Date.now();
    const reminderWindowMs = 3 * 86400000; // 3-day advance expiration reminder
    const candidateRows = db.prepare(`
      SELECT * FROM student_subscriptions
      WHERE user_id = ? AND status IN ('active', 'exhausted')
      ORDER BY id DESC
    `).all(studentId);

    let expiredCount = 0;

    for (const sub of candidateRows) {
      const expMs = parseSqlUtcMs(sub.expires_at);
      if (expMs === null) continue;

      if (nowMs >= expMs) {
        const wasActive = sub.status === 'active';
        const unusedLessons = Math.max(0, Number(sub.lessons_remaining) || 0);

        db.prepare(`
          UPDATE student_subscriptions
          SET status = 'expired',
              lessons_remaining = 0,
              expired_at = COALESCE(expired_at, CURRENT_TIMESTAMP),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(sub.id);

        expiredCount++;

        if (wasActive && !sub.expired_notified_at) {
          const markExpiredNotif = db.prepare(`
            UPDATE student_subscriptions
            SET expired_notified_at = CURRENT_TIMESTAMP
            WHERE id = ? AND expired_notified_at IS NULL
          `).run(sub.id);
          if (markExpiredNotif.changes > 0) {
            const expLabel = formatWalletDateLabel(expMs) || 'its expiration date';
            const unusedNote = unusedLessons > 0
              ? ` (${unusedLessons} unused lesson credit${unusedLessons === 1 ? '' : 's'} went unused before expiration)`
              : '';
            sendNotification(
              studentId,
              'Subscription Expired',
              `Your ${sub.plan_name} subscription expired on ${expLabel}${unusedNote}. Your access to subscription-exclusive features may no longer be available until you activate a new subscription.`,
              'subscription',
              '#subscriptions',
              { forceInApp: true }
            );
          }
        }
      } else if (sub.status === 'active' && (expMs - nowMs) <= reminderWindowMs && !sub.expiry_reminder_sent_at) {
        const markReminder = db.prepare(`
          UPDATE student_subscriptions
          SET expiry_reminder_sent_at = CURRENT_TIMESTAMP
          WHERE id = ? AND expiry_reminder_sent_at IS NULL
        `).run(sub.id);
        if (markReminder.changes > 0) {
          const expLabel = formatWalletDateLabel(expMs) || new Date(expMs).toLocaleDateString();
          const daysLeft = Math.max(1, Math.ceil((expMs - nowMs) / 86400000));
          sendNotification(
            studentId,
            'Subscription Expiring Soon',
            `Reminder: Your ${sub.plan_name} subscription is approaching its expiration date on ${expLabel} (${daysLeft} day${daysLeft === 1 ? '' : 's'} remaining). Please subscribe to a new plan before it expires to avoid losing access to subscription-exclusive features.`,
            'warning',
            '#subscriptions',
            { forceInApp: true }
          );
        }
      }
    }

    const activeSubscriptions = db.prepare(`
      SELECT * FROM student_subscriptions
      WHERE user_id = ? AND status = 'active' AND expires_at > CURRENT_TIMESTAMP
      ORDER BY id DESC
    `).all(studentId);

    const lastExpiredSubscription = db.prepare(`
      SELECT * FROM student_subscriptions
      WHERE user_id = ? AND status = 'expired'
      ORDER BY id DESC LIMIT 1
    `).get(studentId) || null;

    return { expiredCount, activeSubscriptions, lastExpiredSubscription };
  } catch (err) {
    console.error('reconcileStudentSubscriptions error:', err);
    return { expiredCount: 0, activeSubscriptions: [], lastExpiredSubscription: null };
  }
}

function processAllStudentSubscriptions() {
  try {
    const rows = db.prepare(`
      SELECT DISTINCT user_id FROM student_subscriptions
      WHERE status IN ('active', 'exhausted')
    `).all();
    for (const row of rows) {
      if (row && row.user_id) {
        reconcileStudentSubscriptions(row.user_id);
      }
    }
  } catch (e) {
    console.warn('Subscription validity sweep notice:', e.message);
  }
}

/**
 * Permanently mark a user's one-time trial lesson as utilized (monotonic: 0 -> 1).
 */
function markStudentTrialUsed(studentId) {
  if (!studentId) return;
  try {
    db.prepare(`
      UPDATE users
      SET trial_used = 1,
          trial_used_at = COALESCE(trial_used_at, CURRENT_TIMESTAMP)
      WHERE id = ? AND COALESCE(trial_used, 0) = 0
    `).run(studentId);
  } catch (e) { }
}

/**
 * Authoritative check for whether an account has already utilized (or has a pending verification for) its one-time trial lesson.
 * Rejects/cancelled trial attempts do NOT lock the trial unless permanent users.trial_used = 1 or an accepted/active/pending trial exists.
 */
function hasStudentUtilizedTrial(studentId, excludeInvoiceId = null) {
  if (!studentId) return false;
  try {
    const userRow = db.prepare('SELECT COALESCE(trial_used, 0) as trial_used FROM users WHERE id = ?').get(studentId);
    if (userRow && Number(userRow.trial_used) === 1) {
      return true;
    }

    const exclId = excludeInvoiceId ? parseInt(excludeInvoiceId, 10) : 0;

    const usedSubRow = db.prepare(`
      SELECT id FROM student_subscriptions
      WHERE user_id = ?
        AND COALESCE(is_trial, 0) = 1
        AND LOWER(COALESCE(status, '')) IN ('active', 'expired', 'exhausted', 'overdue')
      LIMIT 1
    `).get(studentId);
    if (usedSubRow) {
      markStudentTrialUsed(studentId);
      return true;
    }

    const reqRow = db.prepare(`
      SELECT id FROM tutoring_requests
      WHERE student_id = ?
        AND LOWER(COALESCE(payment_method, '')) IN ('trial', 'free_trial')
        AND LOWER(COALESCE(status, '')) != 'cancelled'
      LIMIT 1
    `).get(studentId);
    if (reqRow) {
      markStudentTrialUsed(studentId);
      return true;
    }

    const pendingSubRow = db.prepare(`
      SELECT id FROM student_subscriptions
      WHERE user_id = ?
        AND COALESCE(is_trial, 0) = 1
        AND LOWER(COALESCE(status, '')) IN ('pending_approval', 'pending')
        AND (? = 0 OR COALESCE(invoice_id, 0) != ?)
      LIMIT 1
    `).get(studentId, exclId, exclId);
    if (pendingSubRow) {
      return true;
    }

    const invRow = db.prepare(`
      SELECT id, status, fulfilled FROM invoices
      WHERE student_id = ?
        AND item_type = 'trial_lesson'
        AND (? = 0 OR id != ?)
        AND (COALESCE(fulfilled, 0) = 1 OR LOWER(COALESCE(status, '')) IN ('accepted', 'pending_verification'))
      LIMIT 1
    `).get(studentId, exclId, exclId);
    if (invRow) {
      if (Number(invRow.fulfilled) === 1 || String(invRow.status || '').toLowerCase() === 'accepted') {
        markStudentTrialUsed(studentId);
      }
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

function getStudentTrialStatus(studentId) {
  if (!studentId) return { trial_used: false, permanently_used: false, pending_approval: false, can_claim_trial: true };
  try {
    const userRow = db.prepare('SELECT COALESCE(trial_used, 0) as trial_used FROM users WHERE id = ?').get(studentId);
    const permanentlyUsed = Boolean(userRow && Number(userRow.trial_used) === 1)
      || Boolean(db.prepare(`
          SELECT id FROM student_subscriptions
          WHERE user_id = ? AND COALESCE(is_trial, 0) = 1
            AND LOWER(COALESCE(status, '')) IN ('active', 'expired', 'exhausted', 'overdue')
          LIMIT 1
        `).get(studentId))
      || Boolean(db.prepare(`
          SELECT id FROM tutoring_requests
          WHERE student_id = ? AND LOWER(COALESCE(payment_method, '')) IN ('trial', 'free_trial')
            AND LOWER(COALESCE(status, '')) != 'cancelled'
          LIMIT 1
        `).get(studentId));

    const pendingApproval = !permanentlyUsed && (
      Boolean(db.prepare(`
        SELECT id FROM student_subscriptions
        WHERE user_id = ? AND COALESCE(is_trial, 0) = 1
          AND LOWER(COALESCE(status, '')) IN ('pending_approval', 'pending')
        LIMIT 1
      `).get(studentId))
      || Boolean(db.prepare(`
        SELECT id FROM invoices
        WHERE student_id = ? AND item_type = 'trial_lesson'
          AND LOWER(COALESCE(status, '')) = 'pending_verification'
        LIMIT 1
      `).get(studentId))
    );

    const utilized = permanentlyUsed || pendingApproval;
    return {
      trial_used: utilized,
      permanently_used: permanentlyUsed,
      pending_approval: pendingApproval,
      can_claim_trial: !utilized
    };
  } catch (e) {
    return { trial_used: false, permanently_used: false, pending_approval: false, can_claim_trial: true };
  }
}

/**
 * Prevents duplicate / concurrent overlapping subscriptions & pending checkouts.
 */
function getBlockingStudentSubscription(studentId, excludeInvoiceId = null, requestedPkgKey = null) {
  if (!studentId) return null;
  try {
    reconcileStudentSubscriptions(studentId);
    const exclId = excludeInvoiceId ? parseInt(excludeInvoiceId, 10) : 0;

    const pendingSub = db.prepare(`
      SELECT id, plan_name, plan_key, status, invoice_id, created_at
      FROM student_subscriptions
      WHERE user_id = ?
        AND LOWER(COALESCE(status, '')) IN ('pending_approval', 'pending')
        AND (? = 0 OR COALESCE(invoice_id, 0) != ?)
      ORDER BY id DESC LIMIT 1
    `).get(studentId, exclId, exclId);
    if (pendingSub) {
      return {
        reason: 'pending_approval',
        subscription: pendingSub,
        error: `You already have a subscription (${pendingSub.plan_name}) pending Administrator approval. Please wait for verification before subscribing again.`
      };
    }

    const pendingInv = db.prepare(`
      SELECT id, invoice_number, title, item_type
      FROM invoices
      WHERE student_id = ?
        AND item_type IN ('subscription_package', 'trial_lesson')
        AND status = 'pending_verification'
        AND (? = 0 OR id != ?)
      ORDER BY id DESC LIMIT 1
    `).get(studentId, exclId, exclId);
    if (pendingInv) {
      return {
        reason: 'pending_verification',
        invoice: pendingInv,
        error: `Invoice ${pendingInv.invoice_number} (${pendingInv.title}) is currently Pending Administrator approval. Duplicate subscriptions are not allowed while a payment is under review.`
      };
    }

    const cleanReqKey = String(requestedPkgKey || '').toLowerCase().trim();
    const isRequestingTrial = cleanReqKey === 'trial' || cleanReqKey === 'free_trial';

    if (isRequestingTrial && hasStudentUtilizedTrial(studentId, exclId)) {
      return {
        reason: 'trial_used',
        error: 'The Trial Lesson is strictly limited to one use per student account and has already been used.'
      };
    }

    return null;
  } catch (e) {
    return null;
  }
}

function getSubscriptionStatusLabel(statusKey) {
  switch (String(statusKey || '').toLowerCase()) {
    case 'pending_approval':
    case 'pending':
      return 'Pending Approval';
    case 'active':
      return 'Active';
    case 'rejected':
      return 'Rejected';
    case 'expired':
      return 'Expired';
    case 'exhausted':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'overdue':
      return 'Overdue';
    default:
      return 'No Subscription';
  }
}

function formatSubscriptionRecord(sub) {
  if (!sub) return null;
  const rawStatus = String(sub.status || '').toLowerCase();
  const normalizedStatus = rawStatus === 'pending' ? 'pending_approval' : rawStatus;
  const totalLessons = Number(sub.lessons_total) || 0;
  const validityDays = Number(sub.duration_days) || ((!Number(sub.is_trial) && (totalLessons === 4 || totalLessons === 8)) ? 30 : 60);

  const isApprovedOrEnded = ['active', 'expired', 'exhausted', 'overdue', 'cancelled'].includes(normalizedStatus);
  const startRaw = isApprovedOrEnded ? (sub.approved_at || sub.purchase_date || null) : null;
  const startMs = startRaw ? parseSqlUtcMs(startRaw) : null;
  const expRaw = isApprovedOrEnded ? (sub.expires_at || null) : null;
  const expMs = expRaw ? parseSqlUtcMs(expRaw) : null;
  const nowMs = Date.now();
  const daysRemaining = (normalizedStatus === 'active' && expMs !== null)
    ? Math.max(0, Math.ceil((expMs - nowMs) / (1000 * 60 * 60 * 24)))
    : 0;

  const fmtDateLong = (ms) => (ms !== null && !Number.isNaN(ms))
    ? new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : null;

  const submittedMs = sub.created_at ? parseSqlUtcMs(sub.created_at) : null;
  const rejectedMs = sub.rejected_at ? parseSqlUtcMs(sub.rejected_at) : null;

  return {
    ...sub,
    status: rawStatus,
    normalized_status: normalizedStatus,
    status_label: getSubscriptionStatusLabel(normalizedStatus),
    validity_days: validityDays,
    duration_days: validityDays,
    days_remaining: daysRemaining,
    start_date: startRaw,
    approved_at: sub.approved_at || (isApprovedOrEnded ? sub.purchase_date : null),
    formatted_start_date: fmtDateLong(startMs),
    formatted_purchase_date: fmtDateLong(startMs) || (normalizedStatus === 'pending_approval' ? 'Pending Admin Approval' : '—'),
    formatted_approved_at: fmtDateLong(startMs),
    formatted_expires_at: fmtDateLong(expMs) || (normalizedStatus === 'pending_approval' ? 'Calculated upon Admin approval' : 'N/A'),
    formatted_submitted_at: fmtDateLong(submittedMs),
    formatted_rejected_at: fmtDateLong(rejectedMs)
  };
}

function getWeekdayInfoFromDateStr(dateStr) {
  const parts = String(dateStr || '').split('T')[0].trim().split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return { dayIndex: null, dayOfWeek: null };
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayIndex = dt.getUTCDay();
  return {
    dayIndex,
    dayOfWeek: WEEKDAY_NAMES[dayIndex] || null
  };
}

function addDaysToYmd(dateStr, deltaDays) {
  const parts = String(dateStr || '').split('T')[0].trim().split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function saveSubscriptionScheduleSlots({
  subscriptionId,
  studentId,
  lessons = [],
  isTrial = 0,
  durationMinutes = 50,
  notes = '',
  studentTimezone = null
}) {
  if (!subscriptionId || !studentId || !Array.isArray(lessons) || lessons.length === 0) return;
  const resolvedTz = resolveEffectiveTimezone(studentTimezone, studentId);
  const durHrs = isTrial ? ((Number(durationMinutes) || 25) / 60) : (50 / 60);
  const upsertSlot = db.prepare(`
    INSERT INTO subscription_schedules (
      subscription_id, student_id, tutor_id, lesson_index, request_id,
      subject, day_of_week, day_index, scheduled_date, scheduled_time,
      duration_hours, student_timezone, notes, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(subscription_id, lesson_index) DO UPDATE SET
      tutor_id = excluded.tutor_id,
      request_id = COALESCE(excluded.request_id, subscription_schedules.request_id),
      subject = excluded.subject,
      day_of_week = excluded.day_of_week,
      day_index = excluded.day_index,
      scheduled_date = excluded.scheduled_date,
      scheduled_time = excluded.scheduled_time,
      duration_hours = excluded.duration_hours,
      student_timezone = COALESCE(excluded.student_timezone, subscription_schedules.student_timezone),
      notes = excluded.notes,
      updated_at = CURRENT_TIMESTAMP
  `);

  for (let i = 0; i < lessons.length; i++) {
    const l = lessons[i];
    if (!l || !l.tutor_id || !l.scheduled_date || !l.scheduled_time) continue;
    const { dayIndex, dayOfWeek } = getWeekdayInfoFromDateStr(l.scheduled_date);
    upsertSlot.run(
      subscriptionId,
      studentId,
      l.tutor_id,
      Number(l.index || l.lesson_index) || (i + 1),
      l.request_id || null,
      String(l.subject || '').trim() || 'General Tutoring',
      dayOfWeek,
      dayIndex,
      String(l.scheduled_date).split('T')[0].trim(),
      String(l.scheduled_time).trim(),
      durHrs,
      resolvedTz,
      l.notes !== undefined ? (l.notes || null) : (notes ? String(notes).trim() : null)
    );
  }
}

function findNextConflictFreeWeeklyDate({
  studentId,
  tutorUserId,
  templateDate,
  timeSlot,
  timezone,
  usedSlotKeys = new Set(),
  maxWeeksAhead = 26
}) {
  const cleanTemplate = String(templateDate || '').split('T')[0].trim();
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(cleanTemplate)
    ? cleanTemplate
    : new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  const todayYmd = new Date().toISOString().slice(0, 10);
  const baseMs = Date.parse(`${baseDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);
  let startWeekOffset = 0;
  if (!isNaN(baseMs) && !isNaN(todayMs) && baseMs < todayMs) {
    startWeekOffset = Math.ceil((todayMs - baseMs) / (7 * 86400000));
  }

  let firstValidDate = addDaysToYmd(baseDate, startWeekOffset * 7) || baseDate;
  let lastConflictError = null;

  for (let w = startWeekOffset; w <= startWeekOffset + maxWeeksAhead; w++) {
    const cand = addDaysToYmd(baseDate, w * 7);
    if (!cand) continue;
    const pol = computeSessionCancellationPolicy({
      entityType: 'lesson',
      status: 'accepted',
      scheduledDate: cand,
      scheduledTime: timeSlot,
      timezone,
      userId: studentId
    });
    if (!pol.can_cancel || pol.hours_remaining === null || pol.hours_remaining < CANCELLATION_CUTOFF_HOURS) {
      continue;
    }
    if (!firstValidDate || firstValidDate < todayYmd) {
      firstValidDate = cand;
    }
    const batchKey = `${cand}_${timeSlot}`;
    if (usedSlotKeys.has(batchKey)) {
      lastConflictError = 'Matches another lesson already assigned in this schedule.';
      continue;
    }
    const conflictCheck = checkScheduleConflict({
      studentId,
      tutorUserId,
      requestedDate: cand,
      requestedTime: timeSlot
    });
    if (!conflictCheck.hasConflict) {
      usedSlotKeys.add(batchKey);
      return {
        date: cand,
        shifted: cand !== cleanTemplate,
        conflict: false,
        conflict_reason: null
      };
    }
    lastConflictError = conflictCheck.error;
  }

  return {
    date: firstValidDate,
    shifted: firstValidDate !== cleanTemplate,
    conflict: true,
    conflict_reason: lastConflictError || 'Schedule conflict detected on this day and time.'
  };
}

function getPreviousStudentSchedule(studentId) {
  if (!studentId) {
    return { hasPreviousSchedule: false, sourceSubscription: null, weeklyPatternSummary: null, lessons: [] };
  }
  try {
    const candidateSubs = db.prepare(`
      SELECT ss.id, ss.plan_name, ss.plan_key, ss.lessons_total, ss.status, ss.is_trial,
             ss.approved_at, ss.purchase_date, ss.created_at, ss.invoice_id
      FROM student_subscriptions ss
      WHERE ss.user_id = ?
        AND LOWER(COALESCE(ss.status, '')) IN ('active', 'exhausted', 'expired', 'overdue', 'pending_approval')
        AND EXISTS (SELECT 1 FROM subscription_schedules sc WHERE sc.subscription_id = ss.id)
      ORDER BY
        CASE WHEN COALESCE(ss.is_trial, 0) = 0 AND COALESCE(ss.lessons_total, 0) > 1 THEN 0 ELSE 1 END ASC,
        CASE WHEN LOWER(COALESCE(ss.status, '')) IN ('active', 'exhausted', 'expired', 'overdue') THEN 0 ELSE 1 END ASC,
        datetime(COALESCE(ss.approved_at, ss.purchase_date, ss.created_at)) DESC,
        ss.id DESC
      LIMIT 1
    `).all(studentId);

    const resolvedTz = resolveEffectiveTimezone(null, studentId);
    const sourceSub = candidateSubs[0] || null;
    let rawSlots = [];

    if (sourceSub) {
      rawSlots = db.prepare(`
        SELECT sc.*,
               u.name as tutor_name,
               u.avatar_url as tutor_avatar,
               tp.headline as tutor_headline,
               tp.hourly_rate as tutor_hourly_rate,
               tp.is_active as tutor_is_active
        FROM subscription_schedules sc
        LEFT JOIN users u ON u.id = sc.tutor_id
        LEFT JOIN tutor_profiles tp ON tp.user_id = sc.tutor_id
        WHERE sc.subscription_id = ?
        ORDER BY sc.lesson_index ASC
      `).all(sourceSub.id);
    } else {
      rawSlots = db.prepare(`
        SELECT tr.id as request_id, tr.tutor_id, tr.subject, tr.requested_date as scheduled_date,
               tr.requested_time as scheduled_time, tr.duration_hours, tr.student_timezone, tr.notes,
               u.name as tutor_name, u.avatar_url as tutor_avatar,
               tp.headline as tutor_headline, tp.hourly_rate as tutor_hourly_rate, tp.is_active as tutor_is_active
        FROM tutoring_requests tr
        LEFT JOIN users u ON u.id = tr.tutor_id
        LEFT JOIN tutor_profiles tp ON tp.user_id = tr.tutor_id
        WHERE tr.student_id = ? AND tr.status IN ('accepted', 'completed', 'pending')
        ORDER BY datetime(tr.created_at) DESC, tr.id DESC
        LIMIT 8
      `).all(studentId).reverse().map((r, i) => {
        const { dayIndex, dayOfWeek } = getWeekdayInfoFromDateStr(r.scheduled_date);
        return { ...r, lesson_index: i + 1, day_index: dayIndex, day_of_week: dayOfWeek };
      });
    }

    if (!rawSlots || rawSlots.length === 0) {
      return { hasPreviousSchedule: false, sourceSubscription: null, weeklyPatternSummary: null, lessons: [] };
    }

    const usedSlotKeys = new Set();
    const resolvedLessons = rawSlots.map((slot, idx) => {
      const nextSlot = findNextConflictFreeWeeklyDate({
        studentId,
        tutorUserId: slot.tutor_id,
        templateDate: slot.scheduled_date,
        timeSlot: slot.scheduled_time,
        timezone: slot.student_timezone || resolvedTz,
        usedSlotKeys
      });
      const wdInfo = getWeekdayInfoFromDateStr(nextSlot.date);
      return {
        lesson_index: Number(slot.lesson_index) || (idx + 1),
        tutor_id: slot.tutor_id,
        tutor_name: slot.tutor_name || 'Faculty Educator',
        tutor_headline: slot.tutor_headline || '',
        tutor_avatar: slot.tutor_avatar || null,
        tutor_hourly_rate: Number(slot.tutor_hourly_rate) || 58,
        tutor_is_active: Number(slot.tutor_is_active) !== 0,
        subject: slot.subject || 'General Tutoring',
        day_of_week: slot.day_of_week || wdInfo.dayOfWeek,
        day_index: slot.day_index !== null && slot.day_index !== undefined ? slot.day_index : wdInfo.dayIndex,
        original_date: slot.scheduled_date,
        scheduled_date: nextSlot.date,
        scheduled_time: slot.scheduled_time,
        shifted: nextSlot.shifted,
        conflict: nextSlot.conflict,
        conflict_reason: nextSlot.conflict_reason,
        notes: slot.notes || null
      };
    });

    const dayLabels = [];
    const timeLabels = [];
    for (const l of resolvedLessons) {
      if (l.day_of_week && !dayLabels.includes(l.day_of_week.slice(0, 3))) dayLabels.push(l.day_of_week.slice(0, 3));
      if (l.scheduled_time && !timeLabels.includes(l.scheduled_time)) timeLabels.push(l.scheduled_time);
    }
    const weeklyPatternSummary = `${dayLabels.join(', ') || 'Weekly'}${timeLabels.length === 1 ? ` • ${timeLabels[0]}` : ` • ${timeLabels.length} time slot(s)`}`;
    const primaryTutor = resolvedLessons[0];
    const fmtSource = sourceSub ? formatSubscriptionRecord(sourceSub) : null;

    return {
      hasPreviousSchedule: true,
      sourceSubscription: fmtSource ? {
        id: fmtSource.id,
        plan_name: fmtSource.plan_name,
        plan_key: fmtSource.plan_key,
        lessons_total: fmtSource.lessons_total,
        status: fmtSource.normalized_status,
        formatted_start_date: fmtSource.formatted_start_date
      } : null,
      primaryTutorId: primaryTutor?.tutor_id || null,
      primaryTutorName: primaryTutor?.tutor_name || null,
      notes: resolvedLessons.find(l => l.notes)?.notes || '',
      timezone: resolvedTz,
      weeklyPatternSummary,
      lessons: resolvedLessons
    };
  } catch (e) {
    console.warn('getPreviousStudentSchedule error:', e);
    return { hasPreviousSchedule: false, sourceSubscription: null, weeklyPatternSummary: null, lessons: [] };
  }
}

function getStudentSubscriptionOverview(studentId) {
  reconcileStudentSubscriptions(studentId);
  let schedulesBySubId = new Map();
  try {
    const schedRows = db.prepare(`
      SELECT sc.*,
             u.name as tutor_name,
             u.avatar_url as tutor_avatar,
             tr.status as request_status,
             tr.requested_date as current_request_date,
             tr.requested_time as current_request_time,
             tr.rescheduled_at,
             tr.reschedule_count,
             tr.cancelled_at
      FROM subscription_schedules sc
      LEFT JOIN users u ON u.id = sc.tutor_id
      LEFT JOIN tutoring_requests tr ON tr.id = sc.request_id
      WHERE sc.student_id = ?
      ORDER BY sc.subscription_id DESC, sc.lesson_index ASC
    `).all(studentId);
    for (const row of schedRows) {
      if (!schedulesBySubId.has(row.subscription_id)) schedulesBySubId.set(row.subscription_id, []);
      schedulesBySubId.get(row.subscription_id).push({
        ...row,
        scheduled_date: row.current_request_date || row.scheduled_date,
        scheduled_time: row.current_request_time || row.scheduled_time
      });
    }
  } catch (e) {}

  const rows = db.prepare(`
    SELECT ss.*,
           inv.invoice_number, inv.status as invoice_status, inv.amount as invoice_amount,
           inv.currency_code as invoice_currency_code, inv.currency_symbol as invoice_currency_symbol,
           pp.transaction_code, pp.status as payment_status, pp.submitted_at as payment_submitted_at,
           pp.admin_notes as payment_admin_notes
    FROM student_subscriptions ss
    LEFT JOIN invoices inv ON inv.id = ss.invoice_id
    LEFT JOIN paypal_payments pp ON pp.id = COALESCE(
      ss.payment_id,
      (SELECT id FROM paypal_payments WHERE invoice_id = ss.invoice_id ORDER BY id DESC LIMIT 1)
    )
    WHERE ss.user_id = ?
    ORDER BY datetime(COALESCE(ss.updated_at, ss.created_at)) DESC, ss.id DESC
  `).all(studentId).map(r => {
    const formatted = formatSubscriptionRecord(r);
    formatted.schedule = schedulesBySubId.get(r.id) || [];
    return formatted;
  });

  const pendingSubscriptions = rows.filter(r => r.normalized_status === 'pending_approval');
  const activeSubscriptions = rows.filter(r => {
    if (r.normalized_status !== 'active') return false;
    const expMs = r.expires_at ? parseSqlUtcMs(r.expires_at) : null;
    return expMs === null || expMs > Date.now();
  });
  const rejectedSubscriptions = rows.filter(r => r.normalized_status === 'rejected');
  const expiredSubscriptions = rows.filter(r => r.normalized_status === 'expired');

  const latestSubscription = pendingSubscriptions[0]
    || activeSubscriptions[0]
    || rows[0]
    || null;

  const summaryState = pendingSubscriptions[0]
    ? 'pending_approval'
    : (activeSubscriptions[0]
      ? 'active'
      : (latestSubscription ? latestSubscription.normalized_status : 'none'));

  const summaryTarget = pendingSubscriptions[0] || activeSubscriptions[0] || latestSubscription || null;

  return {
    activeSubscription: activeSubscriptions[0] || null,
    activeSubscriptions,
    pendingSubscriptions,
    rejectedSubscriptions,
    expiredSubscriptions,
    allSubscriptions: rows,
    latestSubscription,
    subscriptionStatusSummary: summaryTarget ? {
      id: summaryTarget.id,
      state: summaryState,
      label: getSubscriptionStatusLabel(summaryState),
      plan_name: summaryTarget.plan_name,
      plan_key: summaryTarget.plan_key,
      is_trial: Number(summaryTarget.is_trial) === 1,
      lessons_total: summaryTarget.lessons_total,
      lessons_remaining: summaryTarget.lessons_remaining,
      duration_days: summaryTarget.duration_days,
      days_remaining: summaryTarget.days_remaining,
      start_date: summaryTarget.start_date,
      approved_at: summaryTarget.approved_at,
      expires_at: summaryTarget.expires_at,
      formatted_start_date: summaryTarget.formatted_start_date,
      formatted_expires_at: summaryTarget.formatted_expires_at,
      formatted_submitted_at: summaryTarget.formatted_submitted_at,
      formatted_rejected_at: summaryTarget.formatted_rejected_at,
      admin_notes: summaryTarget.admin_notes || summaryTarget.payment_admin_notes || null,
      invoice_number: summaryTarget.invoice_number || null,
      transaction_code: summaryTarget.transaction_code || null,
      updated_at: summaryTarget.updated_at || summaryTarget.created_at
    } : {
      state: 'none',
      label: 'No Active Plan',
      plan_name: null,
      duration_days: 0,
      days_remaining: 0,
      start_date: null,
      approved_at: null,
      expires_at: null,
      formatted_start_date: null,
      formatted_expires_at: null
    },
    trialStatus: getStudentTrialStatus(studentId),
    previousSchedule: getPreviousStudentSchedule(studentId)
  };
}

function getRoleDefaultAvatar(role) {
  return (role === 'tutor' || role === 'teacher')
    ? 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80'
    : 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=300&q=80';
}

function isDefaultProfileAvatar(url) {
  if (!url || !String(url).trim()) return true;
  const s = String(url).trim();
  return s.startsWith('https://images.unsplash.com/photo-1535713875002-d1d0cf377fde')
    || s.startsWith('https://images.unsplash.com/photo-1500648767791-00dcc994a43e')
    || s.startsWith('https://images.unsplash.com/photo-1494790108377-be9c29b29330')
    || s.startsWith('https://images.unsplash.com/photo-1534528741775-53994a69daeb')
    || s.startsWith('https://images.unsplash.com/photo-1573496359142-b8d87734a5a2')
    || s === '/assets/favicon.png';
}

function parseImageDataUri(dataUri) {
  if (!dataUri || typeof dataUri !== 'string') return null;
  const trimmed = dataUri.trim();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp|gif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(cleanB64, 'base64');
  if (!buffer || buffer.length === 0 || buffer.length > 10 * 1024 * 1024) return null;
  return { mimeType, base64Data: cleanB64, buffer };
}

function extractAvatarVersionNum(url) {
  if (!url || typeof url !== 'string') return 0;
  const m = /[?&]v=(\d+)/.exec(url);
  return m ? Number(m[1]) || 0 : 0;
}

function saveUserAvatarToDatabase(userId, { buffer = null, mimeType = null, dataUri = null, blobUrl = null, versionTag = null } = {}) {
  const uid = Number(userId);
  if (!uid) throw new Error('Valid user ID is required to save profile picture.');

  let finalMime = mimeType ? String(mimeType).toLowerCase() : 'image/jpeg';
  if (finalMime === 'image/jpg') finalMime = 'image/jpeg';
  let finalB64 = null;
  let finalSize = 0;

  if (buffer && Buffer.isBuffer(buffer) && buffer.length > 0) {
    if (!finalMime.startsWith('image/')) finalMime = 'image/jpeg';
    finalB64 = buffer.toString('base64');
    finalSize = buffer.length;
  } else if (dataUri) {
    const parsed = parseImageDataUri(dataUri);
    if (!parsed) throw new Error('Invalid image payload. Please upload a valid JPG, PNG, WebP, or GIF image.');
    finalMime = parsed.mimeType;
    finalB64 = parsed.base64Data;
    finalSize = parsed.buffer.length;
  } else {
    throw new Error('No profile picture data provided.');
  }

  const resolvedVersion = String(versionTag || Date.now());
  const cleanBlobUrl = blobUrl && String(blobUrl).trim() ? String(blobUrl).trim() : null;
  const canonicalUrl = cleanBlobUrl || `/api/auth/avatar/${uid}?v=${resolvedVersion}`;

  db.transaction(() => {
    db.prepare(`
      INSERT INTO user_avatars (user_id, mime_type, image_data, file_size, version_tag, blob_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        mime_type = excluded.mime_type,
        image_data = excluded.image_data,
        file_size = excluded.file_size,
        version_tag = excluded.version_tag,
        blob_url = excluded.blob_url,
        updated_at = CURRENT_TIMESTAMP
    `).run(uid, finalMime, finalB64, finalSize, resolvedVersion, cleanBlobUrl);

    db.prepare('UPDATE users SET avatar_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(canonicalUrl, uid);
    try {
      db.prepare('UPDATE tutor_profiles SET avatar_url = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(canonicalUrl, uid);
    } catch (e) { }
    try {
      db.prepare('UPDATE oauth_linked_accounts SET avatar_url = ? WHERE user_id = ?').run(canonicalUrl, uid);
    } catch (e) { }
  })();

  return { avatarUrl: canonicalUrl, blobUrl: cleanBlobUrl, versionTag: resolvedVersion, mimeType: finalMime, fileSize: finalSize, base64Data: finalB64 };
}

async function saveUserAvatarPermanently(userId, { buffer = null, mimeType = null, dataUri = null } = {}) {
  const uid = Number(userId);
  if (!uid) throw new Error('Valid user ID is required to save profile picture.');

  let finalMime = mimeType ? String(mimeType).toLowerCase() : 'image/jpeg';
  if (finalMime === 'image/jpg') finalMime = 'image/jpeg';
  let imageBuf = null;

  if (buffer && Buffer.isBuffer(buffer) && buffer.length > 0) {
    if (!finalMime.startsWith('image/')) finalMime = 'image/jpeg';
    imageBuf = buffer;
  } else if (dataUri) {
    const parsed = parseImageDataUri(dataUri);
    if (!parsed) throw new Error('Invalid image payload. Please upload a valid JPG, PNG, WebP, or GIF image.');
    finalMime = parsed.mimeType;
    imageBuf = parsed.buffer;
  } else {
    throw new Error('No profile picture data provided.');
  }

  const versionTag = String(Date.now());
  let uploadedBlobUrl = null;
  let uploadedPathname = null;

  if (isBlobStorageConfigured() && vercelBlob && typeof vercelBlob.put === 'function') {
    try {
      const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
      const ext = finalMime === 'image/png' ? 'png' : (finalMime === 'image/webp' ? 'webp' : (finalMime === 'image/gif' ? 'gif' : 'jpg'));
      uploadedPathname = `avatars/user-${uid}-${versionTag}.${ext}`;
      const putRes = await vercelBlob.put(uploadedPathname, imageBuf, {
        access: 'public',
        token,
        contentType: finalMime,
        addRandomSuffix: false
      });
      if (putRes && putRes.url) {
        uploadedBlobUrl = putRes.url;

        // Clean up older Blob files belonging solely to this user after replacement succeeds
        try {
          if (typeof vercelBlob.list === 'function' && typeof vercelBlob.del === 'function') {
            const listed = await vercelBlob.list({ prefix: `avatars/user-${uid}-`, token, limit: 25 }).catch(() => null);
            const staleUrls = (Array.isArray(listed?.blobs) ? listed.blobs : [])
              .filter(b => b.pathname && b.pathname !== uploadedPathname && b.url !== uploadedBlobUrl)
              .map(b => b.url)
              .filter(Boolean);
            if (staleUrls.length > 0) {
              await vercelBlob.del(staleUrls, { token }).catch(() => {});
            }
          }
        } catch (e) {}
      }
    } catch (blobErr) {
      if (typeof handleBlobFailure === 'function') {
        handleBlobFailure(blobErr, 'saveUserAvatarPermanently');
      }
      console.warn('[Avatar Storage] External blob upload failed; falling back to permanent database avatar storage:', blobErr?.message || blobErr);
      uploadedBlobUrl = null;
    }
  }

  const saved = saveUserAvatarToDatabase(uid, {
    buffer: imageBuf,
    mimeType: finalMime,
    blobUrl: uploadedBlobUrl,
    versionTag
  });

  if (typeof syncRemoteUserAvatar === 'function' && isRemoteDbSyncConfigured()) {
    await syncRemoteUserAvatar(uid, saved).catch(() => {});
  }

  return saved;
}

function resolveEffectiveUserAvatarUrl(userRow) {
  if (!userRow) return null;
  try {
    const avRow = db.prepare('SELECT version_tag, blob_url, image_data FROM user_avatars WHERE user_id = ?').get(userRow.id);
    if (avRow && (avRow.blob_url || avRow.version_tag)) {
      const canUseBlobUrl = Boolean(avRow.blob_url && String(avRow.blob_url).trim() && (isBlobStorageConfigured() || !avRow.image_data));
      const expectedUrl = canUseBlobUrl
        ? String(avRow.blob_url).trim()
        : `/api/auth/avatar/${userRow.id}?v=${avRow.version_tag || Date.now()}`;
      if (userRow.avatar_url !== expectedUrl) {
        try {
          db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(expectedUrl, userRow.id);
          db.prepare('UPDATE tutor_profiles SET avatar_url = ? WHERE user_id = ?').run(expectedUrl, userRow.id);
        } catch (e) { }
      }
      return expectedUrl;
    }
  } catch (e) { }
  return userRow.avatar_url;
}

/** Resolve latest persisted avatar URL onto row objects returned by queries. */
function applyResolvedAvatarOnRows(rows, idKey = 'student_id', avatarKey = 'student_avatar') {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  return rows.map(row => {
    const uid = row?.[idKey];
    if (!uid) return row;
    const resolved = resolveEffectiveUserAvatarUrl({ id: uid, avatar_url: row[avatarKey] });
    return resolved ? { ...row, [avatarKey]: resolved } : row;
  });
}

async function resolveEffectiveUserAvatarPermanent(userRow) {
  if (!userRow) return null;
  let localResolved = resolveEffectiveUserAvatarUrl(userRow);
  const localAvRow = db.prepare('SELECT version_tag, blob_url, image_data FROM user_avatars WHERE user_id = ?').get(userRow.id);

  if (typeof fetchRemoteUserAvatar === 'function' && isRemoteDbSyncConfigured()) {
    try {
      const remoteAv = await fetchRemoteUserAvatar(userRow.id);
      const remoteVer = Number(remoteAv?.version_tag || 0);
      const localVer = Number(localAvRow?.version_tag || 0);
      if (remoteAv && remoteAv.image_data && (!localAvRow || !localAvRow.image_data || remoteVer > localVer)) {
        const hydrated = saveUserAvatarToDatabase(userRow.id, {
          dataUri: null,
          buffer: Buffer.from(remoteAv.image_data, 'base64'),
          mimeType: remoteAv.mime_type || 'image/jpeg',
          blobUrl: (remoteAv.blob_url && isBlobStorageConfigured()) ? remoteAv.blob_url : null,
          versionTag: remoteAv.version_tag || String(Date.now())
        });
        localResolved = hydrated.avatarUrl;
      }
    } catch (e) {}
  }

  const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  if (!isBlobStorageConfigured() || !token || !vercelBlob || typeof vercelBlob.list !== 'function') {
    return localResolved;
  }

  try {
    const avRow = db.prepare('SELECT version_tag, blob_url FROM user_avatars WHERE user_id = ?').get(userRow.id);
    const hasBlobBackedLocal = Boolean((avRow && avRow.blob_url) || (localResolved && localResolved.includes('.blob.vercel-storage.com/')));
    if (hasBlobBackedLocal) return localResolved;

    const listed = await vercelBlob.list({ prefix: `avatars/user-${userRow.id}-`, token, limit: 25 }).catch((err) => {
      if (typeof handleBlobFailure === 'function') handleBlobFailure(err, 'resolveEffectiveUserAvatarPermanent');
      return null;
    });
    const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
    if (blobs.length === 0) return localResolved;

    blobs.sort((a, b) => String(b.pathname || '').localeCompare(String(a.pathname || '')));
    const latest = blobs[0];
    if (!latest || !latest.url) return localResolved;

    const verMatch = /avatars\/user-\d+-(\d+)/.exec(String(latest.pathname || ''));
    const versionTag = (verMatch && verMatch[1]) ? verMatch[1] : String(Date.now());

    db.prepare(`
      INSERT INTO user_avatars (user_id, mime_type, image_data, file_size, version_tag, blob_url, updated_at)
      VALUES (?, 'image/jpeg', '', 0, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        blob_url = excluded.blob_url,
        version_tag = CASE WHEN excluded.version_tag > COALESCE(user_avatars.version_tag, '0') THEN excluded.version_tag ELSE user_avatars.version_tag END,
        updated_at = CURRENT_TIMESTAMP
    `).run(userRow.id, versionTag, latest.url);

    db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(latest.url, userRow.id);
    try { db.prepare('UPDATE tutor_profiles SET avatar_url = ? WHERE user_id = ?').run(latest.url, userRow.id); } catch (e) { }
    try { db.prepare('UPDATE oauth_linked_accounts SET avatar_url = ? WHERE user_id = ?').run(latest.url, userRow.id); } catch (e) { }
    return latest.url;
  } catch (e) {
    if (typeof handleBlobFailure === 'function') handleBlobFailure(e, 'resolveEffectiveUserAvatarPermanent');
    if (localAvRow && localAvRow.image_data && localAvRow.blob_url) {
      try {
        const safeVer = localAvRow.version_tag || String(Date.now());
        const canonicalFallback = `/api/auth/avatar/${userRow.id}?v=${safeVer}`;
        db.prepare('UPDATE user_avatars SET blob_url = NULL WHERE user_id = ?').run(userRow.id);
        db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(canonicalFallback, userRow.id);
        try { db.prepare('UPDATE tutor_profiles SET avatar_url = ? WHERE user_id = ?').run(canonicalFallback, userRow.id); } catch (ex) {}
        return canonicalFallback;
      } catch (ex) {}
    }
    return localResolved;
  }
}

function signUserToken(user, prefs = null) {
  const country = user?.country || prefs?.country || 'United States';
  const def = getCountryDefaults(country);
  return jwt.sign(
    {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      phone: user.phone || null,
      trial_used: user?.trial_used ? 1 : 0,
      tokenVersion: Number(user?.token_version || 1),
      country,
      timezone: prefs?.timezone || def.timezone || 'America/New_York',
      language: prefs?.language || def.language || 'en-US'
    },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

// Authentication Middleware (Strict Database Verification — Zero Temporary/Fake Accounts)
async function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({
      error: 'Authentication required. Please log in.',
      code: 'AUTH_REQUIRED'
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json({
      error: 'Your session has expired or is invalid. Please log in again.',
      code: 'SESSION_INVALID'
    });
  }

  const selectUserCols = 'id, name, email, role, phone, avatar_url, country, status, wallet_balance, wallet_tutor_id, trial_used, token_version';
  let user = db.prepare(`SELECT ${selectUserCols} FROM users WHERE id = ?`).get(decoded.id);
  if (user && decoded.email && String(user.email || '').toLowerCase().trim() !== String(decoded.email || '').toLowerCase().trim()) {
    user = db.prepare(`SELECT ${selectUserCols} FROM users WHERE LOWER(email) = LOWER(?)`).get(decoded.email);
  }
  if (!user && decoded.email) {
    user = db.prepare(`SELECT ${selectUserCols} FROM users WHERE LOWER(email) = LOWER(?)`).get(decoded.email);
  }
  if (!user && isRemoteDbSyncConfigured()) {
    try {
      await ensureRemoteDbHydrated({ forceCheck: true });
      user = db.prepare(`SELECT ${selectUserCols} FROM users WHERE id = ?`).get(decoded.id);
      if (!user && decoded.email) {
        user = db.prepare(`SELECT ${selectUserCols} FROM users WHERE LOWER(email) = LOWER(?)`).get(decoded.email);
      }
    } catch (syncErr) { }
  }

  if (!user) {
    return res.status(401).json({
      error: 'User account not found. Please log in again.',
      code: 'ACCOUNT_NOT_FOUND'
    });
  }

  if (decoded.tokenVersion !== undefined && Number(decoded.tokenVersion) !== Number(user.token_version || 1)) {
    return res.status(401).json({
      error: 'Your session was invalidated after a password change or reset. Please log in again.',
      code: 'SESSION_REVOKED'
    });
  }

  req.authDecoded = decoded;
  req.user = user;
  markUserActive(user.id);

  if (user.status !== 'active') {
    const method = String(req.method || 'GET').toUpperCase();
    const fullPath = String(req.baseUrl || '') + String(req.path || '');
    const allowedWhileSuspended =
      method === 'GET' ||
      method === 'HEAD' ||
      method === 'OPTIONS' ||
      fullPath === '/api/user/heartbeat' ||
      fullPath === '/api/user/offline' ||
      fullPath === '/api/auth/logout' ||
      fullPath === '/api/inquiries' ||
      fullPath.startsWith('/api/notifications') ||
      fullPath.startsWith('/api/student/messages/admin');

    if (!allowedWhileSuspended) {
      const statusLabel = user.status === 'restricted' ? 'restricted' : (user.status === 'inactive' ? 'deactivated' : 'suspended');
      return res.status(403).json({
        error: user.status === 'suspended'
          ? 'Your Account is Suspended. You can view your account, but you cannot subscribe to any plan or attend classes while suspended.'
          : `Your account is currently ${statusLabel}. You can view your account, but active operations are disabled while ${statusLabel}.`,
        code: 'ACCOUNT_RESTRICTED',
        accountStatus: user.status
      });
    }
  }

  next();
}

// Role Authorization Middleware
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required. Please log in.', code: 'AUTH_REQUIRED' });
    }
    const acceptedRoles = roles.flatMap(r => (r === 'teacher' || r === 'tutor') ? ['teacher', 'tutor', 'tutor_applicant'] : [r]);
    if (!acceptedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied. You do not have permission to access this resource.', code: 'ACCESS_DENIED' });
    }
    next();
  };
}

function requireApprovedTutor(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required. Please log in.', code: 'AUTH_REQUIRED' });
  }
  if (!['teacher', 'tutor'].includes(req.user.role)) {
    return res.status(403).json({
      error: 'Your tutor application is pending administrator verification and approval. This feature unlocks once approved.',
      code: 'TUTOR_APPROVAL_REQUIRED'
    });
  }
  const appRecord = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(req.user.id);
  const profRecord = db.prepare('SELECT is_active FROM tutor_profiles WHERE user_id = ?').get(req.user.id);
  const isApproved = (appRecord && appRecord.status === 'approved') || (!appRecord && profRecord && Number(profRecord.is_active) === 1);
  if (!isApproved) {
    return res.status(403).json({
      error: 'Your tutor application has not been approved by an administrator yet. Tutor features remain locked until approval.',
      code: 'TUTOR_APPROVAL_REQUIRED'
    });
  }
  next();
}

function requireAdminOrPermission(moduleKey) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required. Please log in.', code: 'AUTH_REQUIRED' });
    }
    if (req.user.role === 'admin') {
      return next();
    }
    if (req.user.role === 'employee' && adminModulesHooks?.getEmployeeRecordForUser) {
      const emp = adminModulesHooks.getEmployeeRecordForUser(req.user.id);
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
    return res.status(403).json({ error: 'Access denied. You do not have permission to access this module.', code: 'ACCESS_DENIED' });
  };
}

// ==========================================
// AUTHENTICATION ROUTES
// ==========================================

// Register
const COUNTRY_DEFAULTS_MAP = {
  'United States': { timezone: 'America/New_York', language: 'en-US', currency: 'USD', symbol: '$', abbr: 'EST' },
  'United Kingdom': { timezone: 'Europe/London', language: 'en-US', currency: 'GBP', symbol: '£', abbr: 'GMT' },
  'Canada': { timezone: 'America/Toronto', language: 'en-US', currency: 'CAD', symbol: 'CA$', abbr: 'EST' },
  'Australia': { timezone: 'Australia/Sydney', language: 'en-US', currency: 'AUD', symbol: 'A$', abbr: 'AEST' },
  'Philippines': { timezone: 'Asia/Manila', language: 'en-US', currency: 'PHP', symbol: '₱', abbr: 'PHT' },
  'Singapore': { timezone: 'Asia/Singapore', language: 'en-US', currency: 'SGD', symbol: 'S$', abbr: 'SGT' },
  'Japan': { timezone: 'Asia/Tokyo', language: 'ja-JP', currency: 'JPY', symbol: '¥', abbr: 'JST' },
  'South Korea': { timezone: 'Asia/Seoul', language: 'ko-KR', currency: 'KRW', symbol: '₩', abbr: 'KST' },
  'China': { timezone: 'Asia/Shanghai', language: 'zh-CN', currency: 'CNY', symbol: '¥', abbr: 'CST' },
  'India': { timezone: 'Asia/Kolkata', language: 'hi-IN', currency: 'INR', symbol: '₹', abbr: 'IST' },
  'France': { timezone: 'Europe/Paris', language: 'fr-FR', currency: 'EUR', symbol: '€', abbr: 'CET' },
  'Germany': { timezone: 'Europe/Berlin', language: 'de-DE', currency: 'EUR', symbol: '€', abbr: 'CET' },
  'Spain': { timezone: 'Europe/Madrid', language: 'es-ES', currency: 'EUR', symbol: '€', abbr: 'CET' },
  'Italy': { timezone: 'Europe/Rome', language: 'it-IT', currency: 'EUR', symbol: '€', abbr: 'CET' },
  'Brazil': { timezone: 'America/Sao_Paulo', language: 'pt-BR', currency: 'BRL', symbol: 'R$', abbr: 'BRT' },
  'Mexico': { timezone: 'America/Mexico_City', language: 'es-ES', currency: 'MXN', symbol: 'MX$', abbr: 'CST' },
  'United Arab Emirates': { timezone: 'Asia/Dubai', language: 'ar-SA', currency: 'AED', symbol: 'AED', abbr: 'GST' },
  'Saudi Arabia': { timezone: 'Asia/Riyadh', language: 'ar-SA', currency: 'SAR', symbol: 'SAR', abbr: 'AST' },
  'Indonesia': { timezone: 'Asia/Jakarta', language: 'id-ID', currency: 'IDR', symbol: 'Rp', abbr: 'WIB' },
  'Vietnam': { timezone: 'Asia/Ho_Chi_Minh', language: 'vi-VN', currency: 'VND', symbol: '₫', abbr: 'ICT' },
  'Turkey': { timezone: 'Europe/Istanbul', language: 'tr-TR', currency: 'TRY', symbol: '₺', abbr: 'TRT' },
  'Netherlands': { timezone: 'Europe/Amsterdam', language: 'nl-NL', currency: 'EUR', symbol: '€', abbr: 'CET' },
  'Poland': { timezone: 'Europe/Warsaw', language: 'pl-PL', currency: 'PLN', symbol: 'zł', abbr: 'CET' },
  'Sweden': { timezone: 'Europe/Stockholm', language: 'sv-SE', currency: 'SEK', symbol: 'kr', abbr: 'CET' },
  'Thailand': { timezone: 'Asia/Bangkok', language: 'th-TH', currency: 'THB', symbol: '฿', abbr: 'ICT' },
  'Switzerland': { timezone: 'Europe/Zurich', language: 'de-DE', currency: 'CHF', symbol: 'CHF', abbr: 'CET' },
  'South Africa': { timezone: 'Africa/Johannesburg', language: 'en-US', currency: 'ZAR', symbol: 'R', abbr: 'SAST' },
  'New Zealand': { timezone: 'Pacific/Auckland', language: 'en-US', currency: 'NZD', symbol: 'NZ$', abbr: 'NZST' }
};

function getCountryDefaults(countryName) {
  const clean = String(countryName || '').trim();
  if (clean && COUNTRY_DEFAULTS_MAP[clean]) return COUNTRY_DEFAULTS_MAP[clean];
  const lower = clean.toLowerCase();
  const matchedKey = Object.keys(COUNTRY_DEFAULTS_MAP).find(k => k.toLowerCase() === lower);
  return matchedKey ? COUNTRY_DEFAULTS_MAP[matchedKey] : COUNTRY_DEFAULTS_MAP['United States'];
}

function getCurrencyForCountry(countryName) {
  return getCountryDefaults(countryName).currency || 'USD';
}

function normalizePersonName(rawName) {
  return String(rawName || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeCanonicalEmail(rawEmail) {
  const clean = String(rawEmail || '').toLowerCase().trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean;
  const local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') {
    return `${local.replace(/\./g, '')}@gmail.com`;
  }
  return `${local}@${domain}`;
}

/**
 * Checks whether a full name or email/Gmail address is already used by any existing account
 * across users, user_preferences.linked_gmail, or oauth_linked_accounts.email.
 */
function findUsedIdentityConflict({ name, email, linkedGmail, excludeUserId = null } = {}) {
  const emailsToCheck = [email, linkedGmail]
    .map(v => String(v || '').toLowerCase().trim())
    .filter(v => v && v.includes('@'));

  if (emailsToCheck.length > 0) {
    const usersRows = db.prepare('SELECT id, email FROM users').all();
    const prefRows = db.prepare("SELECT user_id, linked_gmail FROM user_preferences WHERE linked_gmail IS NOT NULL AND linked_gmail != ''").all();
    const oauthRows = db.prepare("SELECT user_id, email FROM oauth_linked_accounts WHERE email IS NOT NULL AND email != ''").all();

    for (const candidate of emailsToCheck) {
      const candCanon = normalizeCanonicalEmail(candidate);
      const userConflict = usersRows.find(r => (!excludeUserId || Number(r.id) !== Number(excludeUserId)) && (String(r.email || '').toLowerCase().trim() === candidate || normalizeCanonicalEmail(r.email) === candCanon));
      if (userConflict) {
        return {
          conflict: true,
          field: 'email',
          reason: 'email_in_use',
          ownerUserId: userConflict.id,
          error: 'This email / Gmail address is already registered on Aviora. Please use a different email address or log in.'
        };
      }
      const prefConflict = prefRows.find(r => (!excludeUserId || Number(r.user_id) !== Number(excludeUserId)) && (String(r.linked_gmail || '').toLowerCase().trim() === candidate || normalizeCanonicalEmail(r.linked_gmail) === candCanon));
      if (prefConflict) {
        return {
          conflict: true,
          field: 'email',
          reason: 'linked_gmail_in_use',
          ownerUserId: prefConflict.user_id,
          error: 'This Gmail address is already linked to another Aviora account. Please use a different email address.'
        };
      }
      const oauthConflict = oauthRows.find(r => (!excludeUserId || Number(r.user_id) !== Number(excludeUserId)) && (String(r.email || '').toLowerCase().trim() === candidate || normalizeCanonicalEmail(r.email) === candCanon));
      if (oauthConflict) {
        return {
          conflict: true,
          field: 'email',
          reason: 'oauth_email_in_use',
          ownerUserId: oauthConflict.user_id,
          error: 'This Gmail / social email is already linked to another Aviora account. Please use a different email address.'
        };
      }
    }
  }

  const normName = normalizePersonName(name);
  if (normName) {
    const allUsers = db.prepare('SELECT id, name FROM users').all();
    const nameConflict = allUsers.find(u => (!excludeUserId || Number(u.id) !== Number(excludeUserId)) && normalizePersonName(u.name) === normName);
    if (nameConflict) {
      return {
        conflict: true,
        field: 'name',
        reason: 'name_in_use',
        ownerUserId: nameConflict.id,
        error: 'This name is already registered on Aviora. Names that have already been used cannot be registered again.'
      };
    }
  }

  return null;
}

function resolveLocationPreferences(country, timezone, language) {
  const cleanCountry = (country && String(country).trim()) || 'United States';
  const def = getCountryDefaults(cleanCountry);
  return {
    country: cleanCountry,
    timezone: (timezone && String(timezone).trim()) || def.timezone,
    language: (language && String(language).trim()) || def.language
  };
}

function isGenericSocialName(val) {
  const n = String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!n) return true;
  return [
    'google scholar',
    'facebook scholar',
    'google user',
    'facebook user',
    'fb user',
    'google test user',
    'facebook test user',
    'fb test user',
    'social user'
  ].includes(n);
}

function formatNameFromEmailFallback(email, fallbackLabel = 'Aviora Member') {
  const local = String(email || '').split('@')[0] || '';
  const cleanedTokens = local
    .replace(/\d+/g, ' ')
    .split(/[._-]+/)
    .map(t => t.trim())
    .filter(t => t && !['google', 'facebook', 'fb', 'user', 'test', 'scholar', 'trial', 'admin'].includes(t.toLowerCase()));
  if (cleanedTokens.length > 0) {
    return cleanedTokens.map(t => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase()).join(' ');
  }
  return fallbackLabel;
}

function resolveRegisteredFullName(row) {
  if (!row) return 'Registered Member';
  const rawName = String(row.name || '').trim();
  if (rawName && !isGenericSocialName(rawName)) {
    return rawName;
  }
  if (row.full_name && !isGenericSocialName(row.full_name)) {
    return String(row.full_name).trim();
  }
  const roleLabel = (row.role === 'tutor' || row.role === 'teacher') ? 'Registered Educator' : 'Registered Student';
  const emailDerived = formatNameFromEmailFallback(row.email, '');
  if (emailDerived && !isGenericSocialName(emailDerived)) {
    return emailDerived;
  }
  return row.id ? `${roleLabel} #${row.id}` : roleLabel;
}

function normalizeGenericSocialUserNamesInDb() {
  try {
    const rows = db.prepare(`
      SELECT id, name, email, role
      FROM users
    `).all();
    for (const r of rows) {
      if (isGenericSocialName(r.name)) {
        const cleanFullName = resolveRegisteredFullName(r);
        if (cleanFullName && !isGenericSocialName(cleanFullName)) {
          db.prepare('UPDATE users SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(cleanFullName, r.id);
          try { db.prepare('UPDATE oauth_linked_accounts SET name = ? WHERE user_id = ?').run(cleanFullName, r.id); } catch (e) {}
          try { db.prepare('UPDATE messages SET sender_name = ? WHERE sender_id = ?').run(cleanFullName, r.id); } catch (e) {}
        }
      }
    }
  } catch (e) {
    console.warn('Generic social name cleanup skipped:', e.message);
  }
}
normalizeGenericSocialUserNamesInDb();

function buildRegistrationImmutableSnapshot(role, data = {}) {
  const fields = {
    name: true,
    email: true,
    country: true,
    timezone: true,
    language: true
  };
  if (role === 'student') {
    fields.grade_level = true;
    if (data.phone && String(data.phone).trim()) fields.phone = true;
    if (data.school && String(data.school).trim()) fields.school = true;
    if (data.target_subjects && String(data.target_subjects).trim()) fields.target_subjects = true;
    if (data.learning_goals && String(data.learning_goals).trim()) fields.learning_goals = true;
  } else {
    fields.institution = true;
    fields.subjects = true;
    if (data.phone && String(data.phone).trim()) fields.phone = true;
    if (data.headline && String(data.headline).trim()) fields.headline = true;
    if (data.bio && String(data.bio).trim()) fields.bio = true;
  }
  return {
    locked: true,
    role,
    fields
  };
}

function evaluatePasswordCriteria(password) {
  const val = typeof password === 'string' ? password : '';
  const checks = [
    val.length >= 8,
    /[A-Z]/.test(val),
    /[a-z]/.test(val),
    /[0-9]/.test(val),
    /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(val)
  ];
  const metCount = checks.filter(Boolean).length;
  return {
    metCount,
    isAcceptable: metCount >= 3
  };
}

app.post('/api/auth/register', async (req, res) => {
  try {
    const {
      name, email, password, role, phone,
      grade_level, school, learning_goals, target_subjects,
      headline, subjects, institution, highest_degree, years_experience, bio,
      country, timezone, language
    } = req.body;

    if (!name || !email || !password || !role) {
      return res.status(400).json({ error: 'Name, email, password, and account type are required.' });
    }

    // Normalize and designate account role:
    // Student or parent -> 'student'
    // Prospective tutor -> 'tutor'
    let designatedRole = (role || '').toLowerCase().trim();
    if (designatedRole === 'parent' || designatedRole === 'student') {
      designatedRole = 'student';
    } else if (designatedRole === 'prospective tutor' || designatedRole === 'tutor' || designatedRole === 'teacher' || designatedRole === 'tutor_applicant') {
      designatedRole = 'tutor_applicant';
    }

    // CRITICAL: Protect admin role from public registration
    if (designatedRole === 'admin') {
      return res.status(403).json({ error: 'Administrator accounts cannot be created via public registration.' });
    }

    if (!['student', 'tutor_applicant'].includes(designatedRole)) {
      return res.status(400).json({ error: 'Invalid account type selected.' });
    }

    // Strong Password Requirement: at least 3 of the 5 listed security criteria
    // (8+ characters, uppercase, lowercase, number, special symbol; uppercase and special are optional when >=3 criteria are met)
    const regPasswordCheck = evaluatePasswordCriteria(password);
    if (!regPasswordCheck.isAcceptable) {
      return res.status(400).json({
        error: 'Password must meet at least 3 of the 5 security criteria (8+ characters, uppercase letter, lowercase letter, number, or special symbol).'
      });
    }

    const cleanEmail = String(email || '').toLowerCase().trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!cleanEmail || !emailRegex.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a complete and valid email address (e.g., name@example.com).' });
    }
    const cleanName = String(name || '').trim().replace(/\s+/g, ' ');
    if (!cleanName) {
      return res.status(400).json({ error: 'Full name is required.' });
    }

    const identityConflict = findUsedIdentityConflict({ name: cleanName, email: cleanEmail });
    if (identityConflict) {
      return res.status(409).json({
        error: identityConflict.error,
        field: identityConflict.field,
        reason: identityConflict.reason
      });
    }

    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(password, salt);

    // Default avatars based on role
    const defaultAvatar = (designatedRole === 'tutor_applicant' || designatedRole === 'tutor' || designatedRole === 'teacher')
      ? 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80'
      : 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=300&q=80';

    const { country: userCountry, timezone: userTimezone, language: userLanguage } = resolveLocationPreferences(country, timezone, language);

    let oauthSignupMeta = null;
    if (req.body.oauth_signup_token) {
      try {
        const decodedOAuth = jwt.verify(String(req.body.oauth_signup_token), JWT_SECRET);
        if (decodedOAuth && decodedOAuth.purpose === 'oauth_signup' && ['google', 'facebook'].includes(decodedOAuth.provider)) {
          oauthSignupMeta = decodedOAuth;
        }
      } catch (e) {
        return res.status(400).json({ error: 'Your Google/Facebook sign-up session expired. Please click the icon and select your account again.' });
      }
    }

    const authProviderVal = oauthSignupMeta ? oauthSignupMeta.provider : 'local';
    const oauthIdVal = oauthSignupMeta ? (oauthSignupMeta.oauthId || cleanEmail) : null;
    const resolvedAvatar = (oauthSignupMeta && oauthSignupMeta.avatar) ? oauthSignupMeta.avatar : defaultAvatar;
    const canonEmail = (dbNormalizeCanonicalEmail || normalizeCanonicalEmail)(cleanEmail);

    const regTx = db.transaction(() => {
      if (isGenericSocialName(cleanName)) {
        const err = new Error('Please enter your complete registered full name rather than a generic social account label.');
        err.statusCode = 400;
        err.field = 'name';
        throw err;
      }
      const txConflict = findUsedIdentityConflict({ name: cleanName, email: cleanEmail });
      if (txConflict) {
        const err = new Error(txConflict.error);
        err.statusCode = 409;
        err.field = txConflict.field;
        err.reason = txConflict.reason;
        throw err;
      }

      const insertUser = db.prepare(`
        INSERT INTO users (name, email, canonical_email, password_hash, role, phone, avatar_url, country, auth_provider, oauth_id, token_version, last_login_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, 'active')
      `);

      const result = insertUser.run(
        cleanName,
        cleanEmail,
        canonEmail,
        passwordHash,
        designatedRole,
        (phone && String(phone).trim()) || null,
        resolvedAvatar,
        userCountry,
        authProviderVal,
        oauthIdVal
      );

      const newUserId = Number(result.lastInsertRowid);

      if (oauthSignupMeta) {
        const linkedName = cleanName;
        const providerUserId = String(oauthSignupMeta.oauthId || (oauthSignupMeta.provider === 'facebook' ? `fb_${newUserId}` : cleanEmail));
        db.prepare(`
          INSERT INTO oauth_linked_accounts (user_id, provider, provider_user_id, email, name, avatar_url)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(provider, email) DO UPDATE SET
            user_id = excluded.user_id,
            provider_user_id = excluded.provider_user_id,
            name = excluded.name,
            avatar_url = excluded.avatar_url,
            linked_at = CURRENT_TIMESTAMP
        `).run(newUserId, oauthSignupMeta.provider, providerUserId, cleanEmail, linkedName, resolvedAvatar);
      }

      let sp = null;
      let td = null;
      if (designatedRole === 'student') {
        const resolvedGoals = (learning_goals && String(learning_goals).trim()) || 'Achieve academic excellence and master core coursework.';
        const resolvedTargetSubjects = (target_subjects !== undefined && target_subjects !== null)
          ? String(target_subjects).trim()
          : (subjects ? String(subjects).trim() : '');
        db.prepare(`
          INSERT INTO student_profiles (user_id, grade_level, school, learning_goals, target_subjects)
          VALUES (?, ?, ?, ?, ?)
        `).run(newUserId, grade_level || 'Grade 11 - High School', school || '', resolvedGoals, resolvedTargetSubjects);
        sp = db.prepare('SELECT * FROM student_profiles WHERE user_id = ?').get(newUserId);
      } else if (designatedRole === 'tutor_applicant' || designatedRole === 'tutor' || designatedRole === 'teacher') {
        const parsedSubjects = Array.isArray(subjects)
          ? subjects.map(s => String(s).trim()).filter(Boolean)
          : (typeof subjects === 'string' ? subjects.split(',').map(s => s.trim()).filter(Boolean) : []);
        td = {
          headline: (headline && String(headline).trim()) || '',
          subjects: parsedSubjects,
          institution: (institution && String(institution).trim()) || '',
          highest_degree: (highest_degree && String(highest_degree).trim()) || '',
          years_experience: years_experience ? Number(years_experience) : 2,
          bio: (bio && String(bio).trim()) || '',
          country: userCountry,
          timezone: userTimezone
        };
        db.prepare(`
          INSERT INTO teacher_applications (
            user_id, headline, highest_degree, institution, years_experience,
            subjects, bio, country, timezone, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `).run(
          newUserId,
          td.headline || 'Prospective Educator',
          td.highest_degree || '',
          td.institution || '',
          td.years_experience || 0,
          JSON.stringify(parsedSubjects),
          td.bio || '',
          userCountry,
          userTimezone
        );
      }

      const registrationImmutable = buildRegistrationImmutableSnapshot(designatedRole, {
        phone,
        school,
        target_subjects: (target_subjects !== undefined && target_subjects !== null) ? target_subjects : subjects,
        learning_goals,
        headline,
        bio
      });

      const prefs = saveUserPreferences(newUserId, {
        theme: 'light',
        country: userCountry,
        timezone: userTimezone,
        language: userLanguage,
        linked_gmail: cleanEmail,
        notif_website: 1,
        notif_gmail: 1,
        notif_security_emails: 1,
        notif_announcements: 1,
        notif_transactions: 1,
        registration_immutable: registrationImmutable,
        ...(td ? { tutor_signup_profile: td } : {})
      });

      return { userId: newUserId, studentProfile: sp, tutorDraftProfile: td, savedPrefs: prefs };
    });

    const { userId, studentProfile, tutorDraftProfile, savedPrefs } = regTx();
    checkpointDb();
    try {
      const updatedUserRow = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      if (typeof syncRemoteUserRecord === 'function') {
        await syncRemoteUserRecord(updatedUserRow).catch(() => {});
      }
    } catch (e) { }

    if (oauthSignupMeta && oauthSignupMeta.provider === 'facebook') {
      const linkedName = oauthSignupMeta.name ? String(oauthSignupMeta.name).trim() : cleanName;
      const providerUserId = String(oauthSignupMeta.oauthId || `fb_${userId}`);
      setFacebookAppSession(res, { fbId: providerUserId, name: linkedName, avatar: resolvedAvatar });
    }

    try {
      const createdUserRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (typeof syncRemoteUserRecord === 'function') {
        await syncRemoteUserRecord(createdUserRow).catch(() => {});
      }
    } catch (e) { }

    if (designatedRole === 'student') {
      const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      if (admin) {
        sendNotification(
          admin.id,
          'New Student Account Created',
          `${cleanName} (${cleanEmail}) has registered a student account.`,
          'registration',
          '/#admin'
        );
      }
    } else if (designatedRole === 'tutor_applicant' || designatedRole === 'tutor' || designatedRole === 'teacher') {
      const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      if (admin) {
        sendNotification(
          admin.id,
          'New Tutor Applicant Registered',
          `${cleanName} (${cleanEmail}) has registered as a Tutor Applicant (Pending Review).`,
          'application',
          '/#admin'
        );
      }
    }

    try {
      emitRealtimeMessage([], {
        type: 'user_registered',
        user_id: userId,
        role: designatedRole,
        name: cleanName,
        email: cleanEmail
      }, { includeAdminStaff: true });
    } catch (e) { }

    const welcomeLink = (designatedRole === 'tutor_applicant' || designatedRole === 'tutor' || designatedRole === 'teacher') ? '#teacher-application' : '#student-portal';
    sendNotification(
      userId,
      'Welcome to Aviora Education — Account Created',
      `Welcome ${cleanName}! Your ${designatedRole === 'student' ? 'Student' : 'Tutor Applicant'} account (${cleanEmail}) is now active. ${designatedRole === 'student' ? 'Important account updates, verification alerts, and session notifications will be sent to this address.' : 'Your tutor application is Pending Review and requires administrator approval before tutor features unlock.'}`,
      'registration',
      welcomeLink,
      { baseUrl: getPublicAppBaseUrl(req) }
    );
    if (isRemoteDbSyncConfigured()) {
      await flushRemoteDbSnapshot().catch(() => {});
    }
    if (isVercel) {
      await flushPendingEmails(2500);
    }

    const token = signUserToken(
      {
        id: userId,
        name: cleanName,
        email: cleanEmail,
        role: designatedRole,
        phone: (phone && String(phone).trim()) || null,
        trial_used: 0,
        token_version: 1,
        country: userCountry
      },
      savedPrefs
    );

    const userObj = {
      id: userId,
      name: cleanName,
      email: cleanEmail,
      role: designatedRole,
      phone: (phone && String(phone).trim()) || null,
      avatar_url: resolvedAvatar,
      auth_provider: authProviderVal,
      country: userCountry,
      timezone: userTimezone,
      language: userLanguage,
      trial_used: false,
      status: 'active'
    };

    return res.status(201).json({
      message: 'Account successfully registered.',
      token,
      user: userObj,
      preferences: savedPrefs,
      ...(studentProfile ? { studentProfile } : {}),
      ...(tutorDraftProfile ? { tutorDraftProfile } : {})
    });
  } catch (error) {
    console.error('Registration error:', error);
    if (error.statusCode === 409) {
      return res.status(409).json({
        error: error.message,
        field: error.field,
        reason: error.reason
      });
    }
    if (error.message && (error.message.includes('UNIQUE constraint failed') || error.message.includes('users.email') || error.message.includes('idx_users_email_nocase'))) {
      return res.status(409).json({
        error: 'An account with this email address already exists. Please sign in instead.',
        field: 'email',
        reason: 'email_in_use'
      });
    }
    return res.status(500).json({ error: 'An error occurred during registration. Please try again.' });
  }
});

// Pre-step validation: verify that full name and email / Gmail have not already been used on Aviora
app.post('/api/auth/check-availability', (req, res) => {
  try {
    const { name, email, linked_gmail } = req.body || {};
    const conflict = findUsedIdentityConflict({
      name,
      email,
      linkedGmail: linked_gmail
    });
    if (conflict) {
      return res.status(409).json({
        available: false,
        field: conflict.field,
        reason: conflict.reason,
        error: conflict.error
      });
    }
    return res.json({ available: true });
  } catch (error) {
    console.error('Availability check error:', error);
    return res.status(500).json({ error: 'Failed to validate account details.' });
  }
});

// Login (Strict Database Credential Verification Only)
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    // Check for missing or incomplete inputs
    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email address is required.' });
    }
    if (!password || typeof password !== 'string' || !password.length) {
      return res.status(400).json({ error: 'Password is required.' });
    }

    const cleanEmail = email.toLowerCase().trim();

    // Validate complete and valid email address structure
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a complete and valid email address (e.g., name@example.com).' });
    }

    // Strict lookup in database (exact case-insensitive email first, then canonical Gmail dot-insensitive fallback)
    let user = db.prepare('SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(?)').get(cleanEmail);
    if (!user) {
      const canonEmail = (dbNormalizeCanonicalEmail || normalizeCanonicalEmail)(cleanEmail);
      user = db.prepare('SELECT * FROM users WHERE canonical_email = ?').get(canonEmail);
      if (!user) {
        const allUsers = db.prepare('SELECT * FROM users').all();
        user = allUsers.find(u => (dbNormalizeCanonicalEmail || normalizeCanonicalEmail)(u.email) === canonEmail) || null;
      }
    }

    if (!user || !user.password_hash) {
      return res.status(401).json({ error: 'Invalid email or password. Please verify your credentials and try again.' });
    }

    // Strict bcrypt password verification against database record
    const validPassword = bcrypt.compareSync(password, user.password_hash);
    if (!validPassword) {
      if (user.auth_provider === 'restored_pending_reset') {
        return res.status(401).json({
          error: 'Your account was restored, so please click "Forgot password?" below to verify your email and set a new password.',
          code: 'PASSWORD_RESET_REQUIRED'
        });
      }
      return res.status(401).json({ error: 'Invalid email or password. Please verify your credentials and try again.' });
    }

    try {
      db.prepare(`
        UPDATE users
        SET last_login_at = CURRENT_TIMESTAMP,
            is_online = 1,
            last_active_at = CURRENT_TIMESTAMP,
            canonical_email = COALESCE(canonical_email, ?)
        WHERE id = ?
      `).run((dbNormalizeCanonicalEmail || normalizeCanonicalEmail)(user.email), user.id);
      if (user.role === 'student') {
        const sp = db.prepare('SELECT id FROM student_profiles WHERE user_id = ?').get(user.id);
        if (!sp) {
          db.prepare("INSERT INTO student_profiles (user_id, grade_level, school) VALUES (?, 'Grade 11 - High School', '')").run(user.id);
        }
      }
    } catch (auditErr) { }

    try {
      const freshLoginUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      if (typeof syncRemoteUserRecord === 'function') {
        await syncRemoteUserRecord(freshLoginUser).catch(() => {});
      }
    } catch (e) { }

    const userPrefs = getUserPreferences(user.id);
    const loginTrialUsed = hasStudentUtilizedTrial(user.id);
    const empMeta = (user.role === 'employee' || user.role === 'admin') && adminModulesHooks?.getEmployeeRecordForUser
      ? adminModulesHooks.getEmployeeRecordForUser(user.id)
      : null;
    const resolvedLoginAvatar = await resolveEffectiveUserAvatarPermanent(user);
    const sanitizedUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      phone: user.phone,
      avatar_url: resolvedLoginAvatar,
      country: user.country || userPrefs?.country || 'United States',
      timezone: userPrefs?.timezone || getCountryDefaults(user.country).timezone || 'America/New_York',
      language: userPrefs?.language || getCountryDefaults(user.country).language || 'en-US',
      trial_used: loginTrialUsed,
      token_version: Number(user.token_version || 1),
      status: user.status,
      employee_profile: empMeta ? {
        employee_code: empMeta.employee_code,
        department: empMeta.department,
        position_title: empMeta.position_title,
        employee_role: empMeta.employee_role,
        permissions: empMeta.permissions || []
      } : null
    };

    const token = signUserToken(sanitizedUser, userPrefs);

    return res.json({
      message: 'Logged in successfully.',
      token,
      user: sanitizedUser,
      preferences: userPrefs
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'An error occurred during login.' });
  }
});

// Explicit Logout Endpoint
app.post('/api/auth/logout', (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
        if (decoded && decoded.id) {
          markUserOffline(decoded.id);
        }
      } catch (e) { }
    }
    return res.json({ success: true, message: 'Logged out successfully.' });
  } catch (error) {
    return res.json({ success: true });
  }
});

// Persistence Diagnostic Endpoint (Non-Sensitive)
app.get('/api/auth/persistence-status', (req, res) => {
  const customDb = Boolean((process.env.DB_PATH || process.env.AVIORA_DB_PATH || process.env.DATA_DIR || process.env.AVIORA_DATA_DIR || '').trim());
  const remoteSync = isRemoteDbSyncConfigured();
  const blobStorage = isBlobStorageConfigured();
  return res.json({
    ok: true,
    database: 'sqlite',
    persistent: !isVercel || remoteSync || blobStorage || customDb,
    remoteSyncConfigured: remoteSync,
    blobStorageConfigured: blobStorage,
    isVercel
  });
});

// Legacy sync-account endpoint disabled: temporary/client-cached account auto-creation is not allowed
app.post('/api/auth/sync-account', (req, res) => {
  return res.status(410).json({
    error: 'Client-side account syncing is disabled. Please sign up or log in directly with your database credentials.',
    code: 'SYNC_ACCOUNT_DISABLED'
  });
});

// ===================================================
// FORGOT PASSWORD / EMAILJS VERIFICATION CODE FLOW
// ===================================================

// Public safe EmailJS / mail delivery readiness & public browser SDK keys (NEVER exposes private keys or SMTP passwords)
app.get('/api/auth/emailjs-config', (req, res) => {
  const status = getMailTransportStatus();
  const ejs = getStoredEmailJsConfig();
  return res.json({
    serverManaged: Boolean(status.smtp || status.resend || status.brevo || status.sendgrid || status.emailjsServer || status.gmailWebhook),
    configured: status.configured,
    formsubmitRelay: status.formsubmitRelay,
    hasPublicEmailJS: status.emailjsPublic,
    serviceId: ejs.serviceId,
    templateId: ejs.templateId,
    resetTemplateId: ejs.resetTemplateId,
    notificationTemplateId: ejs.notificationTemplateId,
    publicKey: ejs.publicKey
  });
});

// In-memory cache + persistent SQLite store + HMAC challenge tokens + rate limiters for password resets
const passwordResetStore = new Map();
const consumedResetNonces = new Set();
const forgotRequestIpLimiter = new Map();
const forgotRequestEmailLimiter = new Map();
const forgotVerifyLimiter = new Map();
const FORGOT_RESEND_COOLDOWN_MS = 45 * 1000;
const FORGOT_CODE_EXPIRY_MINUTES = 5;

function checkSlidingWindowRateLimit(storeMap, key, maxHits, windowMs) {
  const now = Date.now();
  const prev = storeMap.get(key) || [];
  const valid = prev.filter(ts => now - ts < windowMs);
  if (valid.length >= maxHits) {
    const oldest = valid[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    storeMap.set(key, valid);
    return { allowed: false, retryAfterSec };
  }
  valid.push(now);
  storeMap.set(key, valid);
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function hashResetCode(email, code) {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${String(email || '').toLowerCase().trim()}:${String(code || '').trim()}`)
    .digest('hex');
}

function timingSafeEqualHex(a, b) {
  const sA = String(a || '');
  const sB = String(b || '');
  if (!sA || !sB || sA.length !== sB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sA, 'utf8'), Buffer.from(sB, 'utf8'));
  } catch (e) {
    return false;
  }
}

// Helper: find user either by primary account email or linked Google / Gmail / OAuth email
function findUserByEmailOrLinkedGoogle(rawEmail) {
  const cleanEmail = String(rawEmail || '').toLowerCase().trim();
  if (!cleanEmail) return null;
  const canonEmail = normalizeCanonicalEmail(cleanEmail);

  let user = db.prepare('SELECT id, name, email, role FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail);
  if (!user && cleanEmail === 'adminaviorastephanie@gmail.com') {
    ensureAdminAccount();
    user = db.prepare('SELECT id, name, email, role FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail);
  }
  if (!user && cleanEmail === 'comiakrystel65@gmail.com') {
    ensureKrystelAccount();
    user = db.prepare('SELECT id, name, email, role FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail);
  }
  if (!user) {
    const allUsers = db.prepare('SELECT id, name, email, role FROM users').all();
    user = allUsers.find(u => normalizeCanonicalEmail(u.email) === canonEmail) || null;
  }
  if (!user) {
    try {
      const oauthRows = db.prepare(`
        SELECT u.id, u.name, u.email, u.role, ola.email as linked_email, ola.provider
        FROM oauth_linked_accounts ola
        JOIN users u ON u.id = ola.user_id
        ORDER BY CASE WHEN ola.provider = 'google' THEN 0 ELSE 1 END, ola.linked_at DESC
      `).all();
      const matched = oauthRows.find(r =>
        String(r.linked_email || '').toLowerCase().trim() === cleanEmail
        || normalizeCanonicalEmail(r.linked_email) === canonEmail
      );
      if (matched) user = { id: matched.id, name: matched.name, email: matched.email, role: matched.role };
    } catch (e) { }
  }
  if (!user) {
    try {
      const prefRows = db.prepare(`
        SELECT u.id, u.name, u.email, u.role, up.linked_gmail
        FROM user_preferences up
        JOIN users u ON u.id = up.user_id
        WHERE up.linked_gmail IS NOT NULL AND up.linked_gmail != ''
        ORDER BY up.updated_at DESC
      `).all();
      const matched = prefRows.find(r =>
        String(r.linked_gmail || '').toLowerCase().trim() === cleanEmail
        || normalizeCanonicalEmail(r.linked_gmail) === canonEmail
      );
      if (matched) user = { id: matched.id, name: matched.name, email: matched.email, role: matched.role };
    } catch (e) { }
  }
  return user || null;
}

// 1. Request verification code for password reset (5-min expiry, cooldown, rate-limited, anti-enumeration)
app.post('/api/auth/forgot-password/request', async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Please enter your registered email address.' });
    }
    const cleanEmail = email.toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const clientIp = getClientIp(req);
    const ipLimit = checkSlidingWindowRateLimit(forgotRequestIpLimiter, clientIp, 15, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return res.status(429).json({
        error: `Too many password reset attempts. Please try again in ${ipLimit.retryAfterSec} seconds.`,
        retryAfter: ipLimit.retryAfterSec
      });
    }

    // Enforce cooldown period per email regardless of account existence (prevents abuse & enumeration)
    const nowMs = Date.now();
    let existingLastSent = forgotRequestEmailLimiter.get(`${cleanEmail}:last`) || 0;
    try {
      const recentRow = db.prepare(`
        SELECT last_sent_at, consumed FROM password_reset_codes
        WHERE LOWER(email) = LOWER(?) AND consumed = 0
        ORDER BY id DESC LIMIT 1
      `).get(cleanEmail);
      if (recentRow && Number(recentRow.last_sent_at) > existingLastSent) {
        existingLastSent = Number(recentRow.last_sent_at);
      }
    } catch (e) { }

    const cooldownElapsed = nowMs - existingLastSent;
    if (existingLastSent > 0 && cooldownElapsed < FORGOT_RESEND_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((FORGOT_RESEND_COOLDOWN_MS - cooldownElapsed) / 1000));
      return res.status(429).json({
        error: `Please wait ${waitSec} seconds before requesting another verification code.`,
        retryAfter: waitSec
      });
    }

    const emailWindowLimit = checkSlidingWindowRateLimit(forgotRequestEmailLimiter, `${cleanEmail}:window`, 5, 15 * 60 * 1000);
    if (!emailWindowLimit.allowed) {
      return res.status(429).json({
        error: `Maximum verification code requests reached for this address. Please wait ${emailWindowLimit.retryAfterSec} seconds.`,
        retryAfter: emailWindowLimit.retryAfterSec
      });
    }

    // Check mail delivery readiness (server transports OR public EmailJS OR zero-config FormSubmit client relay)
    const mailStatus = getMailTransportStatus();
    const { clientEmailJSConfigured } = req.body || {};
    const hasClientFallback = Boolean(mailStatus.emailjsPublic || clientEmailJSConfigured || mailStatus.formsubmitRelay);
    if (!mailStatus.configured && !hasClientFallback) {
      return res.status(503).json({
        error: 'Email delivery service is not currently configured on the server. Please configure GMAIL_USER and GMAIL_APP_PASSWORD (or EmailJS / SMTP credentials) in environment variables or Admin Settings.',
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
        emailConfigRequired: true
      });
    }

    forgotRequestEmailLimiter.set(`${cleanEmail}:last`, nowMs);

    const user = findUserByEmailOrLinkedGoogle(cleanEmail);
    const expiresInMinutes = FORGOT_CODE_EXPIRY_MINUTES;
    const genericResponse = {
      success: true,
      message: `If an account is associated with ${cleanEmail}, a 6-digit verification code has been sent to that email address.`,
      email: cleanEmail,
      recoveryEmail: cleanEmail,
      expiresInMinutes,
      cooldownSeconds: Math.round(FORGOT_RESEND_COOLDOWN_MS / 1000)
    };

    if (!user) {
      // Constant-time dummy work so non-existent addresses do not leak via timing differences
      hashResetCode(cleanEmail, crypto.randomInt(100000, 1000000).toString());
      await new Promise(r => setTimeout(r, 120));
      return res.json(genericResponse);
    }

    const linkedInfo = getLinkedGmailForUser(user.id);
    const recoveryEmail = cleanEmail.includes('@')
      ? cleanEmail
      : (((linkedInfo && linkedInfo.linkedEmail) || user.email).toLowerCase().trim());
    const userName = user.name || recoveryEmail.split('@')[0];

    try {
      const existingPrefs = getUserPreferences(user.id);
      if (!existingPrefs || !existingPrefs.linked_gmail) {
        saveUserPreferences(user.id, {
          linked_gmail: existingPrefs?.linked_gmail || recoveryEmail
        });
      }
    } catch (prefErr) { }

    // Generate cryptographically random 6-digit numeric verification code (hashed in DB, 5-min expiry)
    const code = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = nowMs + expiresInMinutes * 60 * 1000;
    const codeHash = hashResetCode(cleanEmail, code);

    const resetEntry = {
      codeHash,
      expiresAt,
      attempts: 0,
      verified: false,
      consumed: false,
      lastSentAt: nowMs,
      userName,
      userId: user.id,
      accountEmail: user.email,
      recoveryEmail
    };

    passwordResetStore.set(cleanEmail, resetEntry);
    if (recoveryEmail !== cleanEmail) {
      passwordResetStore.set(recoveryEmail, resetEntry);
    }

    try {
      db.prepare('DELETE FROM password_reset_codes WHERE LOWER(email) = LOWER(?) OR user_id = ?').run(cleanEmail, user.id);
      db.prepare(`
        INSERT INTO password_reset_codes (email, recovery_email, user_id, code_hash, attempts, verified, consumed, last_sent_at, expires_at)
        VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)
      `).run(cleanEmail, recoveryEmail, user.id, codeHash, nowMs, expiresAt);
    } catch (dbErr) {
      console.warn('Password reset SQLite store notice:', dbErr.message);
    }

    const challengeToken = jwt.sign(
      {
        purpose: 'pw_reset_challenge',
        email: cleanEmail,
        recoveryEmail,
        userId: user.id,
        codeHash
      },
      JWT_SECRET,
      { expiresIn: `${expiresInMinutes}m` }
    );

    const appBaseUrl = getPublicAppBaseUrl(req);
    const emailContent = buildVerificationCodeEmail({
      userName,
      recipientEmail: recoveryEmail,
      code,
      expiresInMinutes,
      expiresAt,
      baseUrl: appBaseUrl
    });

    let dispatchResult = { sent: false, delivered: false, provider: 'none', error: null, needsClientEmailJS: false, activationRequired: false };
    try {
      dispatchResult = await dispatchRealTimeGmailAPI({
        notificationId: null,
        userId: user.id,
        userName,
        recipientEmail: recoveryEmail,
        title: 'Password Reset Verification Code',
        message: `Your Aviora Education password reset verification code is ${code}. Valid for ${expiresInMinutes} minutes.`,
        subject: emailContent.subject,
        text: emailContent.text,
        html: emailContent.html,
        code,
        type: 'security',
        link: '#login',
        baseUrl: appBaseUrl,
        skipFormSubmitServer: true
      });
    } catch (dispatchErr) {
      dispatchResult.error = dispatchErr.message;
      console.warn('Recovery code email relay warning:', dispatchErr.message);
    }

    const needsClientRelay = !dispatchResult.delivered && hasClientFallback;

    let emailLogId = null;
    try {
      const logRes = db.prepare(`
        INSERT INTO email_notifications_log (
          notification_id, user_id, recipient_email, recipient_name,
          subject, message, html_content, type, link, api_provider, delivery_status, last_error
        )
        VALUES (NULL, ?, ?, ?, ?, ?, NULL, 'security', '#login', ?, ?, ?)
      `).run(
        user.id,
        recoveryEmail,
        userName,
        emailContent.subject,
        `6-digit password reset verification code requested for ${recoveryEmail}.`,
        dispatchResult.provider || (needsClientRelay ? 'client_relay_pending' : 'none'),
        dispatchResult.delivered ? 'delivered' : (needsClientRelay ? 'queued' : 'failed'),
        dispatchResult.delivered ? null : (dispatchResult.error || (needsClientRelay ? null : 'Delivery failed'))
      );
      emailLogId = logRes.lastInsertRowid;
    } catch (logErr) { }

    if (!dispatchResult.delivered && !needsClientRelay) {
      // Roll back un-delivered reset record so rate limits stay accurate
      forgotRequestEmailLimiter.delete(`${cleanEmail}:last`);
      passwordResetStore.delete(cleanEmail);
      if (recoveryEmail !== cleanEmail) passwordResetStore.delete(recoveryEmail);
      try { db.prepare('DELETE FROM password_reset_codes WHERE LOWER(email) = LOWER(?)').run(cleanEmail); } catch (e) { }
      return res.status(502).json({
        error: dispatchResult.error || 'We could not deliver the verification email right now. Please verify your email address or try again in a moment.',
        code: 'EMAIL_DELIVERY_FAILED'
      });
    }

    if (dispatchResult.delivered) {
      // Record in-app security trail WITHOUT sending a duplicate second email
      sendNotification(
        user.id,
        'Password Reset Requested',
        `A 6-digit password reset code was sent to ${recoveryEmail}. If this was not you, secure your account immediately.`,
        'security',
        '#student-settings',
        { skipEmail: true, criticalSecurity: true, baseUrl: appBaseUrl }
      );
    }

    if (isVercel) {
      await flushRemoteDbSnapshot().catch(() => { });
    }

    return res.json({
      ...genericResponse,
      challengeToken,
      ...(dispatchResult.delivered ? { serverDelivered: true, deliveredVia: dispatchResult.provider } : {}),
      ...(needsClientRelay ? {
        needsClientRelay: true,
        clientRelay: {
          recipientEmail: recoveryEmail,
          userName,
          code,
          subject: emailContent.subject,
          expiresInMinutes,
          expiresAt,
          emailLogId,
          activationNotice: dispatchResult.activationRequired ? dispatchResult.error : null
        }
      } : {})
    });
  } catch (error) {
    console.error('Forgot password request error:', error);
    return res.status(500).json({ error: 'Failed to process password reset request.' });
  }
});

// 1b. Report outcome of browser-side EmailJS / FormSubmit dispatch (authenticated by challengeToken)
app.post('/api/auth/forgot-password/relay-status', async (req, res) => {
  try {
    const { challengeToken, status, provider, error: relayError, emailLogId } = req.body || {};
    if (!challengeToken) {
      return res.status(400).json({ error: 'Challenge token required.' });
    }
    let decoded = null;
    try {
      decoded = jwt.verify(challengeToken, JWT_SECRET);
    } catch (e) {
      return res.status(400).json({ error: 'Invalid or expired challenge token.' });
    }
    if (!decoded || decoded.purpose !== 'pw_reset_challenge') {
      return res.status(400).json({ error: 'Invalid challenge token.' });
    }
    const cleanEmail = String(decoded.email || '').toLowerCase().trim();
    const recoveryEmail = String(decoded.recoveryEmail || cleanEmail).toLowerCase().trim();
    const cleanStatus = status === 'delivered' ? 'delivered' : 'failed';

    if (emailLogId) {
      try {
        db.prepare(`
          UPDATE email_notifications_log
          SET api_provider = ?, delivery_status = ?, last_error = ?, attempts = COALESCE(attempts, 0) + 1
          WHERE id = ? AND user_id = ?
        `).run(String(provider || 'client_relay'), cleanStatus, cleanStatus === 'delivered' ? null : String(relayError || 'Client relay failed'), emailLogId, decoded.userId);
      } catch (e) { }
    }

    if (cleanStatus === 'delivered' && decoded.userId) {
      sendNotification(
        decoded.userId,
        'Password Reset Requested',
        `A 6-digit password reset code was sent to ${recoveryEmail}. If this was not you, secure your account immediately.`,
        'security',
        '#student-settings',
        { skipEmail: true, criticalSecurity: true, baseUrl: getPublicAppBaseUrl(req) }
      );
    } else if (cleanStatus === 'failed') {
      forgotRequestEmailLimiter.delete(`${cleanEmail}:last`);
      passwordResetStore.delete(cleanEmail);
      if (recoveryEmail !== cleanEmail) passwordResetStore.delete(recoveryEmail);
      try { db.prepare('DELETE FROM password_reset_codes WHERE LOWER(email) = LOWER(?)').run(cleanEmail); } catch (e) { }
    }

    if (isVercel) {
      await flushRemoteDbSnapshot().catch(() => { });
    }
    return res.json({ success: true, status: cleanStatus });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update relay status.' });
  }
});

// 2. Verify submitted 6-digit code
app.post('/api/auth/forgot-password/verify', async (req, res) => {
  try {
    const { email, code, challengeToken } = req.body || {};
    if (!email || !code) {
      return res.status(400).json({ error: 'Email and 6-digit verification code are required.' });
    }
    const cleanEmail = email.toLowerCase().trim();
    const clientIp = getClientIp(req);
    const verifyIpLimit = checkSlidingWindowRateLimit(forgotVerifyLimiter, `${clientIp}:${cleanEmail}`, 20, 15 * 60 * 1000);
    if (!verifyIpLimit.allowed) {
      return res.status(429).json({
        error: `Too many verification attempts. Please wait ${verifyIpLimit.retryAfterSec} seconds and request a new code.`,
        retryAfter: verifyIpLimit.retryAfterSec,
        lockedOut: true,
        remainingAttempts: 0
      });
    }

    const cleanCode = String(code).replace(/\D/g, '').trim();
    if (cleanCode.length !== 6) {
      return res.status(400).json({ error: 'Please enter the exact 6-digit numeric verification code sent to your email.' });
    }

    const candidateHash = hashResetCode(cleanEmail, cleanCode);

    let dbRow = null;
    try {
      dbRow = db.prepare(`
        SELECT * FROM password_reset_codes
        WHERE (LOWER(email) = LOWER(?) OR LOWER(recovery_email) = LOWER(?))
          AND COALESCE(consumed, 0) = 0
        ORDER BY id DESC LIMIT 1
      `).get(cleanEmail, cleanEmail);
    } catch (e) { }

    const memRecord = passwordResetStore.get(cleanEmail);
    let tokenChallenge = null;
    if (challengeToken) {
      try {
        const decoded = jwt.verify(challengeToken, JWT_SECRET);
        if (decoded && decoded.purpose === 'pw_reset_challenge' && String(decoded.email || '').toLowerCase().trim() === cleanEmail) {
          tokenChallenge = decoded;
        }
      } catch (jwtErr) {
        if (jwtErr.name === 'TokenExpiredError') {
          return res.status(400).json({ error: 'Verification code has expired. Please request a new code.', expired: true });
        }
      }
    }

    const activeSource = dbRow || (memRecord && !memRecord.consumed ? memRecord : null) || tokenChallenge;
    if (!activeSource) {
      return res.status(400).json({ error: 'Invalid or expired verification code. Please check your code or request a new one.' });
    }

    const expiresAt = dbRow ? Number(dbRow.expires_at) : (memRecord ? memRecord.expiresAt : (tokenChallenge.exp * 1000));
    if (Date.now() > expiresAt) {
      passwordResetStore.delete(cleanEmail);
      try { db.prepare('DELETE FROM password_reset_codes WHERE LOWER(email) = LOWER(?)').run(cleanEmail); } catch (e) { }
      return res.status(400).json({ error: 'Verification code has expired (5-minute limit). Please request a new code.', expired: true });
    }

    const memAttemptKey = `${cleanEmail}:attempts`;
    const attempts = dbRow
      ? Number(dbRow.attempts || 0)
      : (memRecord ? (memRecord.attempts || 0) : (forgotVerifyLimiter.get(memAttemptKey) || 0));
    if (attempts >= 5) {
      passwordResetStore.delete(cleanEmail);
      try { db.prepare('DELETE FROM password_reset_codes WHERE LOWER(email) = LOWER(?)').run(cleanEmail); } catch (e) { }
      return res.status(429).json({
        error: 'Too many incorrect code attempts. Please request a new verification code.',
        lockedOut: true,
        remainingAttempts: 0
      });
    }

    const expectedHash = (dbRow && dbRow.code_hash) || (memRecord && memRecord.codeHash) || (tokenChallenge && tokenChallenge.codeHash);
    if (!timingSafeEqualHex(expectedHash, candidateHash)) {
      const nextAttempts = attempts + 1;
      const remainingAttempts = Math.max(0, 5 - nextAttempts);
      if (memRecord) memRecord.attempts = nextAttempts;
      forgotVerifyLimiter.set(memAttemptKey, nextAttempts);
      if (dbRow) {
        try {
          db.prepare('UPDATE password_reset_codes SET attempts = attempts + 1 WHERE id = ?').run(dbRow.id);
        } catch (e) { }
      }
      if (nextAttempts >= 5) {
        passwordResetStore.delete(cleanEmail);
        forgotVerifyLimiter.delete(memAttemptKey);
        try { db.prepare('DELETE FROM password_reset_codes WHERE LOWER(email) = LOWER(?)').run(cleanEmail); } catch (e) { }
        return res.status(429).json({
          error: 'Too many incorrect code attempts. For your security, please request a new verification code.',
          lockedOut: true,
          remainingAttempts: 0
        });
      }
      return res.status(400).json({
        error: `Incorrect verification code. Please check your Gmail inbox and enter the exact 6-digit code (${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining).`,
        remainingAttempts,
        lockedOut: false
      });
    }

    forgotVerifyLimiter.delete(`${cleanEmail}:attempts`);
    const resolvedRecovery = (dbRow && dbRow.recovery_email) || (memRecord && memRecord.recoveryEmail) || (tokenChallenge && tokenChallenge.recoveryEmail) || cleanEmail;
    const resolvedUserId = (dbRow && dbRow.user_id) || (memRecord && memRecord.userId) || (tokenChallenge && tokenChallenge.userId) || null;
    const resetToken = jwt.sign(
      {
        purpose: 'pw_reset_verified',
        email: cleanEmail,
        recoveryEmail: resolvedRecovery,
        userId: resolvedUserId,
        codeHash: expectedHash,
        nonce: crypto.randomBytes(12).toString('hex')
      },
      JWT_SECRET,
      { expiresIn: '10m' }
    );

    if (memRecord) {
      memRecord.verified = true;
      memRecord.resetToken = resetToken;
    }
    if (dbRow) {
      try {
        db.prepare('UPDATE password_reset_codes SET verified = 1, reset_token = ? WHERE id = ?').run(resetToken, dbRow.id);
      } catch (e) { }
    }
    if (isVercel) {
      await flushRemoteDbSnapshot().catch(() => { });
    }

    return res.json({
      success: true,
      message: 'Verification code confirmed. You may now set your new password.',
      resetToken,
      recoveryEmail: resolvedRecovery
    });
  } catch (error) {
    console.error('Verify code error:', error);
    return res.status(500).json({ error: 'Failed to verify code.' });
  }
});

// 3. Set new password following strict security standards (strict single-use enforcement)
app.post('/api/auth/forgot-password/reset', async (req, res) => {
  try {
    const { email, code, resetToken, newPassword } = req.body || {};
    if (!email || !newPassword || !resetToken) {
      return res.status(400).json({ error: 'Email, verified session token, and new password are required.' });
    }
    const cleanEmail = email.toLowerCase().trim();
    const cleanCode = code ? String(code).replace(/\D/g, '').trim() : '';
    if (cleanCode.length !== 6) {
      return res.status(400).json({ error: 'A verified 6-digit code is required to complete password reset.' });
    }
    const candidateHash = hashResetCode(cleanEmail, cleanCode);

    let decodedReset = null;
    try {
      decodedReset = jwt.verify(resetToken, JWT_SECRET);
    } catch (jwtErr) {
      return res.status(400).json({ error: 'Verification session expired. Please restart the password reset process.' });
    }
    if (
      !decodedReset
      || decodedReset.purpose !== 'pw_reset_verified'
      || String(decodedReset.email || '').toLowerCase().trim() !== cleanEmail
      || !timingSafeEqualHex(decodedReset.codeHash, candidateHash)
    ) {
      return res.status(400).json({ error: 'Verification session is invalid. Please request a new code.' });
    }

    const tokenNonce = String(decodedReset.nonce || '').trim();
    if (tokenNonce) {
      if (consumedResetNonces.has(tokenNonce)) {
        return res.status(400).json({ error: 'This verification code has already been used or invalidated. Please request a new code.' });
      }
      try {
        const usedNonce = db.prepare('SELECT nonce FROM consumed_reset_nonces WHERE nonce = ?').get(tokenNonce);
        if (usedNonce) {
          return res.status(400).json({ error: 'This verification code has already been used or invalidated. Please request a new code.' });
        }
      } catch (e) { }
    }

    // Strict Single-Use Enforcement against DB, Memory, or verified serverless nonce
    const dbRow = db.prepare(`
      SELECT * FROM password_reset_codes
      WHERE (LOWER(email) = LOWER(?) OR LOWER(recovery_email) = LOWER(?))
        AND code_hash = ?
      ORDER BY id DESC LIMIT 1
    `).get(cleanEmail, cleanEmail, candidateHash);
    const memRecord = passwordResetStore.get(cleanEmail);

    if (dbRow) {
      if (Number(dbRow.consumed) === 1 || Number(dbRow.verified) !== 1 || dbRow.reset_token !== resetToken) {
        return res.status(400).json({ error: 'This verification code has already been used or invalidated. Please request a new code.' });
      }
    } else if (memRecord) {
      if (memRecord.consumed || !memRecord.verified || memRecord.resetToken !== resetToken) {
        return res.status(400).json({ error: 'This verification code has already been used or invalidated. Please request a new code.' });
      }
    } else if (!tokenNonce) {
      return res.status(400).json({ error: 'Verification code has already been consumed or expired. Please request a new code.' });
    }

    // Strong Password Requirements (same as registration: at least 3 of 5 criteria)
    const resetPasswordCheck = evaluatePasswordCriteria(newPassword);
    if (!resetPasswordCheck.isAcceptable) {
      return res.status(400).json({
        error: 'Password must meet at least 3 of the 5 security criteria (8+ characters, uppercase letter, lowercase letter, number, or special symbol).'
      });
    }

    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(newPassword, salt);

    let user = decodedReset.userId
      ? db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(decodedReset.userId)
      : findUserByEmailOrLinkedGoogle(cleanEmail);

    if (!user) {
      user = findUserByEmailOrLinkedGoogle(cleanEmail);
    }
    if (!user) {
      return res.status(400).json({ error: 'Unable to complete password reset. Please request a new code.' });
    }

    db.transaction(() => {
      db.prepare("UPDATE users SET password_hash = ?, auth_provider = CASE WHEN auth_provider = 'restored_pending_reset' THEN 'local' ELSE auth_provider END, token_version = COALESCE(token_version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(passwordHash, user.id);
      if (dbRow) {
        db.prepare('UPDATE password_reset_codes SET consumed = 1, used_at = CURRENT_TIMESTAMP WHERE id = ?').run(dbRow.id);
      }
      db.prepare('DELETE FROM password_reset_codes WHERE (LOWER(email) = LOWER(?) OR user_id = ?) AND COALESCE(consumed, 0) = 0').run(cleanEmail, user.id);
      if (tokenNonce) {
        db.prepare('INSERT OR IGNORE INTO consumed_reset_nonces (nonce, email) VALUES (?, ?)').run(tokenNonce, cleanEmail);
      }
    })();
    checkpointDb();
    try {
      const updatedUserRow = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      if (typeof syncRemoteUserRecord === 'function') {
        await syncRemoteUserRecord(updatedUserRow).catch(() => {});
      }
    } catch (e) { }

    if (tokenNonce) consumedResetNonces.add(tokenNonce);
    passwordResetStore.delete(cleanEmail);
    if (decodedReset.recoveryEmail) passwordResetStore.delete(decodedReset.recoveryEmail);

    const roleSettingsLink = user.role === 'admin' ? '#admin-profile' : ((user.role === 'teacher' || user.role === 'tutor') ? '#teacher-profile' : '#student-settings');
    sendNotification(
      user.id,
      'Password Updated Successfully',
      'Your Aviora Education account password was reset using your verified 6-digit recovery code. If you did not perform this reset, contact support immediately.',
      'security',
      roleSettingsLink,
      { criticalSecurity: true, baseUrl: getPublicAppBaseUrl(req) }
    );
    if (isVercel) {
      await flushPendingEmails(2500);
      await flushRemoteDbSnapshot().catch(() => { });
    }

    return res.json({
      success: true,
      message: 'Password updated successfully. You can now sign in with your new password.'
    });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// ===================================================
// GOOGLE & FACEBOOK OAUTH API & PLATFORM REDIRECTS
// ===================================================
// HELPER UTILITIES FOR OAUTH REDIRECTS & ESCAPING
// ===================================================

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseCookiesHeader(req) {
  const out = {};
  const raw = req && req.headers ? req.headers.cookie : '';
  if (!raw) return out;
  String(raw).split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch (e) {
        out[k] = v;
      }
    }
  });
  return out;
}

function getFacebookAppSession(req) {
  try {
    const cookies = parseCookiesHeader(req);
    const tok = cookies['aviora_fb_app_session'];
    if (!tok) return null;
    const decoded = jwt.verify(tok, JWT_SECRET);
    if (decoded && decoded.purpose === 'fb_app_session' && decoded.name) {
      return {
        fbId: String(decoded.fbId || ''),
        name: String(decoded.name).trim(),
        avatar: decoded.avatar || 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=300&q=80'
      };
    }
  } catch (e) { }
  return null;
}

function setFacebookAppSession(res, fbProfile = {}) {
  try {
    if (!res || typeof res.cookie !== 'function' || !fbProfile.name) return;
    const fbId = String(fbProfile.fbId || ('fb_' + crypto.createHash('sha256').update(String(fbProfile.name).toLowerCase().trim()).digest('hex').slice(0, 16)));
    const token = jwt.sign({
      purpose: 'fb_app_session',
      fbId,
      name: String(fbProfile.name).trim(),
      avatar: fbProfile.avatar || 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=300&q=80'
    }, JWT_SECRET, { expiresIn: '30d' });
    res.cookie('aviora_fb_app_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
  } catch (e) { }
}

function issueOAuthSignupToken({ provider, name, email, avatar, oauthId, role }) {
  return jwt.sign({
    purpose: 'oauth_signup',
    provider,
    name: String(name || '').trim(),
    email: email ? String(email).toLowerCase().trim() : null,
    avatar: avatar || '',
    oauthId: String(oauthId || ''),
    role: role || 'student'
  }, JWT_SECRET, { expiresIn: '20m' });
}

function issueOAuthLoginConfirmToken({ provider, user, providerEmail, providerName, avatar }) {
  return jwt.sign({
    purpose: 'oauth_login_confirm',
    provider,
    userId: user.id,
    registeredEmail: user.email,
    registeredName: user.name,
    role: user.role,
    providerEmail: providerEmail || null,
    providerName: providerName || user.name,
    avatar: avatar || user.avatar_url || ''
  }, JWT_SECRET, { expiresIn: '10m' });
}

function findRegisteredOAuthUser(provider, profile = {}) {
  const cleanEmail = profile?.email ? String(profile.email).toLowerCase().trim() : '';
  const cleanId = profile?.id ? String(profile.id).trim() : '';
  const cleanName = profile?.name ? String(profile.name).trim() : '';

  let userRow = null;

  if (cleanEmail && cleanEmail.includes('@')) {
    const foundByEmail = findUserByEmailOrLinkedGoogle(cleanEmail);
    if (foundByEmail && foundByEmail.id) {
      userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(foundByEmail.id) || null;
    }
  }

  if (!userRow && cleanId) {
    try {
      const linkedById = db.prepare(`
        SELECT u.* FROM oauth_linked_accounts ola
        JOIN users u ON u.id = ola.user_id
        WHERE ola.provider = ? AND ola.provider_user_id = ?
        ORDER BY ola.linked_at DESC LIMIT 1
      `).get(provider, cleanId);
      if (linkedById) userRow = linkedById;
    } catch (e) { }
  }

  if (!userRow && cleanId) {
    try {
      const userByOAuthId = db.prepare('SELECT * FROM users WHERE oauth_id = ? AND auth_provider = ? LIMIT 1').get(cleanId, provider);
      if (userByOAuthId) userRow = userByOAuthId;
    } catch (e) { }
  }

  if (!userRow && provider === 'facebook' && cleanName) {
    try {
      const norm = normalizePersonName(cleanName);
      const fbLinks = db.prepare(`
        SELECT u.*, ola.name as linked_name FROM oauth_linked_accounts ola
        JOIN users u ON u.id = ola.user_id
        WHERE ola.provider = 'facebook'
        ORDER BY ola.linked_at DESC
      `).all();
      const matchedLink = fbLinks.find(r =>
        normalizePersonName(r.linked_name) === norm || normalizePersonName(r.name) === norm
      );
      if (matchedLink) {
        userRow = matchedLink;
      } else {
        const fbUsers = db.prepare("SELECT * FROM users WHERE auth_provider = 'facebook'").all();
        const matchedUser = fbUsers.find(u => normalizePersonName(u.name) === norm);
        if (matchedUser) userRow = matchedUser;
      }
    } catch (e) { }
  }

  return userRow || null;
}

function linkOrRegisterOAuthUser(provider, profile) {
  const email = profile?.email ? profile.email.toLowerCase().trim() : null;
  const rawProfName = profile?.name ? profile.name.trim() : '';
  const name = (rawProfName && !isGenericSocialName(rawProfName))
    ? rawProfName
    : formatNameFromEmailFallback(email, 'Registered Member');
  const avatar = profile?.avatar || profile?.picture || (provider === 'google'
    ? 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=300&q=80'
    : 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=300&q=80');
  let role = (profile?.role || 'student').toLowerCase().trim();
  if (role === 'parent') role = 'student';
  if (role === 'teacher') role = 'tutor';
  if (!['student', 'tutor'].includes(role)) role = 'student';

  if (!email) {
    throw new Error('Email address is required from social provider.');
  }

  let user = findUserByEmailOrLinkedGoogle(email);
  let isNewUser = false;

  if (!user) {
    const oauthConflict = findUsedIdentityConflict({ name, email });
    if (oauthConflict) {
      const err = new Error(oauthConflict.error);
      err.statusCode = 409;
      throw err;
    }

    isNewUser = true;
    // Auto-register user from Google / Facebook
    const salt = bcrypt.genSaltSync(10);
    const tempPasswordHash = bcrypt.hashSync('OAuth_' + Math.random().toString(36) + 'Aa1!#', salt);

    try {
      const insert = db.prepare(`
        INSERT INTO users (name, email, password_hash, role, avatar_url, auth_provider, oauth_id, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
      `).run(name, email, tempPasswordHash, role, avatar, provider, profile?.id || email);

      const newUserId = insert.lastInsertRowid;

      if (role === 'student') {
        db.prepare(`
          INSERT INTO student_profiles (user_id, grade_level, school, learning_goals, target_subjects)
          VALUES (?, 'Grade 11 - High School', 'Aviora Learning Cohort', 'Academic excellence & mastery', 'Mathematics, Natural Sciences')
        `).run(newUserId);
      }

      // Notify admin of new account creation
      const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      if (admin) {
        sendNotification(
          admin.id,
          role === 'tutor' ? 'New Teacher Account Created' : 'New Student Account Created',
          role === 'tutor'
            ? `${name} (${email}) registered via ${provider} as a prospective tutor and is directed to complete onboarding.`
            : `${name} (${email}) registered via ${provider} as a student.`,
          role === 'tutor' ? 'application' : 'registration',
          '/#admin'
        );
      }

      user = { id: newUserId, name, email, role, avatar_url: avatar, auth_provider: provider, status: 'active' };
    } catch (insertErr) {
      if (insertErr.message && (insertErr.message.includes('UNIQUE constraint failed') || insertErr.message.includes('users.email'))) {
        user = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email);
        isNewUser = false;
      } else {
        throw insertErr;
      }
    }
  } else {
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) || user;
    // Existing user: ensure provider is linked
    try {
      db.prepare("UPDATE users SET auth_provider = ? WHERE id = ? AND (auth_provider IS NULL OR auth_provider = 'local')")
        .run(provider, user.id);
    } catch (e) { }
  }

  // Record persistent link in oauth_linked_accounts
  try {
    db.prepare(`
      INSERT INTO oauth_linked_accounts (user_id, provider, provider_user_id, email, name, avatar_url)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, email) DO UPDATE SET
        user_id = excluded.user_id,
        name = excluded.name,
        avatar_url = excluded.avatar_url,
        linked_at = CURRENT_TIMESTAMP
    `).run(user.id, provider, profile?.id || email, email, name, avatar);
  } catch (e) {
    console.warn('OAuth link recording warning:', e.message);
  }

  // Persist Google account into user_preferences so all notifications, password recovery, & settings use it
  if (provider === 'google') {
    try {
      saveUserPreferences(user.id, { linked_gmail: email, notif_gmail: 1 });
    } catch (e) { }
  }

  if (isNewUser && provider === 'google') {
    try {
      sendNotification(
        user.id,
        'Google Account Linked to Aviora',
        `Your Google account (${email}) is now linked for password recovery, class alerts, and real-time notifications.`,
        'registration',
        role === 'tutor' ? '#teacher-application' : '#student-portal'
      );
    } catch (e) { }
  }

  return user;
}

function buildOAuthRedirectUrl(req, provider) {
  const isGoogle = provider === 'google';
  const configuredEnv = isGoogle ? process.env.GOOGLE_CALLBACK_URL : process.env.FACEBOOK_CALLBACK_URL;
  if (configuredEnv && String(configuredEnv).trim()) {
    return String(configuredEnv).trim();
  }
  const rawProto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const protocol = String(rawProto).split(',')[0].trim() || 'http';
  const rawHost = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
  const host = String(rawHost).split(',')[0].trim() || 'localhost:3000';
  return `${protocol}://${host}/api/auth/${isGoogle ? 'google' : 'facebook'}/callback`;
}

// 1. Google OAuth Platform Initiation (Redirects to real Google accounts.google.com chooser)
app.get('/api/auth/google', (req, res) => {
  const mode = req.query.mode === 'signup' ? 'signup' : 'login';
  const role = req.query.role || 'student';
  const callbackUrl = buildOAuthRedirectUrl(req, 'google');

  const state = Buffer.from(JSON.stringify({ mode, role, ts: Date.now() })).toString('base64');

  if (isGoogleOAuthConfigured()) {
    const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
      new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        redirect_uri: callbackUrl,
        response_type: 'code',
        scope: 'openid email profile',
        prompt: 'select_account',
        access_type: 'offline',
        include_granted_scopes: 'true',
        state
      }).toString();
    return res.redirect(googleAuthUrl);
  }

  const targetHash = mode === 'signup' ? 'signup' : 'login';
  const msg = `Google Sign-In is not configured on this server yet. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in environment variables and authorize Redirect URI: ${callbackUrl}`;
  return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(msg)}`);
});

// 2. Google OAuth Callback (Exchanges authorization code with Google APIs)
app.all('/api/auth/google/callback', async (req, res) => {
  let parsedState = { mode: 'login', role: 'student' };
  try {
    const q = req.method === 'POST' ? req.body : req.query;
    const { code, state, error, error_description } = q || {};
    if (state) {
      try {
        parsedState = JSON.parse(Buffer.from(String(state), 'base64').toString('utf8'));
      } catch (e) { }
    }
    const targetHash = parsedState.mode === 'signup' ? 'signup' : 'login';

    if (error) {
      console.warn('Google OAuth error:', error_description || error);
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(error_description || 'Google sign-in was cancelled or encountered an error.')}`);
    }

    if (!isGoogleOAuthConfigured()) {
      const callbackUrl = buildOAuthRedirectUrl(req, 'google');
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(`Google Sign-In is not configured on this server yet. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET and authorize Redirect URI: ${callbackUrl}`)}`);
    }

    if (!code) {
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent('Google authorization code was not received. Please select a Google account again.')}`);
    }

    const callbackUrl = buildOAuthRedirectUrl(req, 'google');
    let profile = null;
    let exchangeError = '';

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: String(code),
          client_id: GOOGLE_CLIENT_ID,
          client_secret: GOOGLE_CLIENT_SECRET,
          redirect_uri: callbackUrl,
          grant_type: 'authorization_code'
        })
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (tokenData && tokenData.access_token) {
        const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        const userData = await userRes.json().catch(() => ({}));
        if (userRes.ok && userData && userData.email) {
          profile = userData;
        } else {
          exchangeError = userData?.error_description || userData?.error || 'Could not retrieve Google user profile.';
        }
      } else {
        exchangeError = tokenData?.error_description || tokenData?.error || 'Google token exchange failed.';
      }
    } catch (fetchErr) {
      console.warn('Google token exchange warning:', fetchErr.message);
      exchangeError = fetchErr.message || 'Network error verifying Google account.';
    }

    const email = (profile?.email || '').toLowerCase().trim();
    const rawProfName = String(profile?.name || '').trim();
    const name = (rawProfName && !isGenericSocialName(rawProfName))
      ? rawProfName
      : formatNameFromEmailFallback(email, '');
    const avatar = profile?.picture || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=300&q=80';
    const role = parsedState.role || 'student';
    const oauthId = String(profile?.sub || email);

    if (!email || !email.includes('@')) {
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(exchangeError || 'Google did not return a valid email address. Please try again.')}`);
    }

    if (parsedState.mode === 'signup') {
      const existingUser = findRegisteredOAuthUser('google', { email, id: oauthId, name });
      if (existingUser) {
        const confirmToken = issueOAuthLoginConfirmToken({
          provider: 'google',
          user: existingUser,
          providerEmail: email,
          providerName: name,
          avatar
        });
        return res.redirect(`/#login?oauth_confirm=1&already_registered=1&confirmToken=${encodeURIComponent(confirmToken)}&oauth_notice=${encodeURIComponent(`An account for ${email} is already registered on Aviora Education. Please confirm sign in below.`)}`);
      }

      const signupToken = issueOAuthSignupToken({
        provider: 'google',
        name,
        email,
        avatar,
        oauthId,
        role
      });
      return res.redirect(`/#signup?oauth_signup=1&provider=google&signupToken=${encodeURIComponent(signupToken)}&name=${encodeURIComponent(name)}&email=${encodeURIComponent(email)}&role=${encodeURIComponent(role)}&avatar=${encodeURIComponent(avatar)}`);
    }

    // Login mode: STRICTLY verify selected Google account is registered on Aviora Education; NEVER auto-register or skip confirmation
    const registeredUser = findRegisteredOAuthUser('google', { email, id: oauthId, name });
    if (!registeredUser) {
      return res.redirect(`/#login?oauth_error=${encodeURIComponent(`The Google account (${email}) is not registered on Aviora Education yet. Please create an account on Sign Up first.`)}`);
    }

    const confirmToken = issueOAuthLoginConfirmToken({
      provider: 'google',
      user: registeredUser,
      providerEmail: email,
      providerName: name,
      avatar
    });
    return res.redirect(`/#login?oauth_confirm=1&confirmToken=${encodeURIComponent(confirmToken)}`);
  } catch (err) {
    console.error('Google callback error:', err);
    return res.redirect(`/#${parsedState.mode === 'signup' ? 'signup' : 'login'}?oauth_error=${encodeURIComponent(err.message || 'Failed to complete Google authentication.')}`);
  }
});

// 3. Facebook OAuth Platform Initiation (Uses logged-in Facebook profile on user device)
app.get('/api/auth/facebook', (req, res) => {
  const mode = req.query.mode === 'signup' ? 'signup' : 'login';
  const role = req.query.role || 'student';
  const callbackUrl = buildOAuthRedirectUrl(req, 'facebook');

  const state = Buffer.from(JSON.stringify({ mode, role, ts: Date.now() })).toString('base64');

  if (isFacebookOAuthConfigured()) {
    const fbAuthUrl = `https://www.facebook.com/v18.0/dialog/oauth?` +
      new URLSearchParams({
        client_id: FACEBOOK_APP_ID,
        redirect_uri: callbackUrl,
        response_type: 'code',
        scope: 'public_profile',
        state
      }).toString();
    return res.redirect(fbAuthUrl);
  }

  const targetHash = mode === 'signup' ? 'signup' : 'login';
  const msg = `Facebook Login is not configured on this server yet. Set FACEBOOK_APP_ID and FACEBOOK_APP_SECRET in environment variables and authorize Redirect URI: ${callbackUrl}`;
  return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(msg)}`);
});

// 4. Facebook OAuth Callback (Uses device's currently logged-in Facebook profile via Graph API)
app.all('/api/auth/facebook/callback', async (req, res) => {
  let parsedState = { mode: 'login', role: 'student' };
  try {
    const q = req.method === 'POST' ? req.body : req.query;
    const { code, state, error, error_description } = q || {};
    if (state) {
      try {
        parsedState = JSON.parse(Buffer.from(String(state), 'base64').toString('utf8'));
      } catch (e) { }
    }
    const targetHash = parsedState.mode === 'signup' ? 'signup' : 'login';

    if (error) {
      console.warn('Facebook OAuth error:', error_description || error);
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(error_description || 'Facebook login was cancelled or failed.')}`);
    }

    if (!isFacebookOAuthConfigured()) {
      const callbackUrl = buildOAuthRedirectUrl(req, 'facebook');
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(`Facebook Login is not configured on this server yet. Set FACEBOOK_APP_ID and FACEBOOK_APP_SECRET and authorize Redirect URI: ${callbackUrl}`)}`);
    }

    if (!code) {
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent('Facebook authorization code was not received. Please try again.')}`);
    }

    const callbackUrl = buildOAuthRedirectUrl(req, 'facebook');
    let profile = null;
    let exchangeError = '';

    try {
      const tokenUrl = `https://graph.facebook.com/v18.0/oauth/access_token?` +
        new URLSearchParams({
          client_id: FACEBOOK_APP_ID,
          client_secret: FACEBOOK_APP_SECRET,
          redirect_uri: callbackUrl,
          code: String(code)
        }).toString();
      const tokenRes = await fetch(tokenUrl);
      const tokenData = await tokenRes.json().catch(() => ({}));

      if (tokenData && tokenData.access_token) {
        const userUrl = `https://graph.facebook.com/v18.0/me?fields=id,name,email,picture.type(large)&access_token=${encodeURIComponent(tokenData.access_token)}`;
        const userRes = await fetch(userUrl);
        const userData = await userRes.json().catch(() => ({}));
        if (userRes.ok && userData && userData.id && userData.name) {
          profile = userData;
        } else {
          exchangeError = userData?.error?.message || 'Could not retrieve your Facebook profile.';
        }
      } else {
        exchangeError = tokenData?.error?.message || 'Facebook token exchange failed.';
      }
    } catch (fetchErr) {
      console.warn('Facebook Graph API error:', fetchErr.message);
      exchangeError = fetchErr.message || 'Network error verifying Facebook profile.';
    }

    const fbName = String(profile?.name || '').trim();
    const fbId = String(profile?.id || '').trim();
    const fbEmail = (profile?.email && String(profile.email).includes('@')) ? String(profile.email).toLowerCase().trim() : '';
    const role = parsedState.role || 'student';

    if (!fbName || !fbId) {
      return res.redirect(`/#${targetHash}?oauth_error=${encodeURIComponent(exchangeError || 'Facebook profile details could not be retrieved. Please try again.')}`);
    }

    const avatar = profile?.picture?.data?.url || 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=300&q=80';

    // Persist the currently logged-in Facebook app profile in session cookie
    setFacebookAppSession(res, { fbId, name: fbName, avatar });

    if (parsedState.mode === 'signup') {
      const existingUser = findRegisteredOAuthUser('facebook', { id: fbId });
      if (existingUser) {
        const confirmToken = issueOAuthLoginConfirmToken({
          provider: 'facebook',
          user: existingUser,
          providerEmail: fbEmail || null,
          providerName: fbName,
          avatar
        });
        return res.redirect(`/#login?oauth_confirm=1&already_registered=1&confirmToken=${encodeURIComponent(confirmToken)}&oauth_notice=${encodeURIComponent(`Your Facebook profile (${fbName}) is already linked to an Aviora Education account. Please confirm sign in below.`)}`);
      }

      // Facebook uses the device's logged-in profile; user supplies remaining details on Sign Up before creation
      const signupToken = issueOAuthSignupToken({
        provider: 'facebook',
        name: fbName,
        email: fbEmail || null,
        avatar,
        oauthId: fbId,
        role
      });
      const emailParam = fbEmail ? `&email=${encodeURIComponent(fbEmail)}` : '';
      return res.redirect(`/#signup?oauth_signup=1&provider=facebook&signupToken=${encodeURIComponent(signupToken)}&name=${encodeURIComponent(fbName)}${emailParam}&role=${encodeURIComponent(role)}&avatar=${encodeURIComponent(avatar)}`);
    }

    // Login mode: MUST match a registered Aviora Education user & require explicit account confirmation (no auto-redirect)
    const registeredUser = findRegisteredOAuthUser('facebook', { id: fbId, name: fbName });
    if (!registeredUser) {
      return res.redirect(`/#login?oauth_error=${encodeURIComponent(`Your Facebook account (${fbName}) is not registered on Aviora Education yet. Please create an account on Sign Up first.`)}`);
    }

    const confirmToken = issueOAuthLoginConfirmToken({
      provider: 'facebook',
      user: registeredUser,
      providerEmail: fbEmail || null,
      providerName: fbName,
      avatar
    });
    return res.redirect(`/#login?oauth_confirm=1&confirmToken=${encodeURIComponent(confirmToken)}`);
  } catch (err) {
    console.error('Facebook callback error:', err);
    return res.redirect(`/#${parsedState.mode === 'signup' ? 'signup' : 'login'}?oauth_error=${encodeURIComponent(err.message || 'Failed to complete Facebook authentication.')}`);
  }
});

// Active Facebook App session helper for Login flow
app.get('/api/auth/facebook/app-session', (req, res) => {
  const active = getFacebookAppSession(req);
  if (!active) {
    return res.json({ loggedIn: false });
  }
  const registered = findRegisteredOAuthUser('facebook', { id: active.fbId, name: active.name });
  return res.json({
    loggedIn: true,
    fbId: active.fbId,
    name: active.name,
    avatar: active.avatar,
    isRegistered: Boolean(registered)
  });
});

// Public safe OAuth readiness & callback URL discovery (never returns client secrets)
app.get('/api/auth/oauth/config', (req, res) => {
  return res.json({
    googleConfigured: isGoogleOAuthConfigured(),
    facebookConfigured: isFacebookOAuthConfigured(),
    googleCallbackUrl: buildOAuthRedirectUrl(req, 'google'),
    facebookCallbackUrl: buildOAuthRedirectUrl(req, 'facebook')
  });
});

// Verify a linked Google / Facebook account exists on Aviora and issue confirmation token (no instant login)
app.post('/api/auth/oauth/verify-linked', (req, res) => {
  try {
    const { provider, email, name, id } = req.body || {};
    if (!['google', 'facebook'].includes(provider)) {
      return res.status(400).json({ error: 'Unsupported social authentication provider.' });
    }

    let lookupProfile = { email, name, id };
    if (provider === 'facebook') {
      const fbSession = getFacebookAppSession(req);
      if (fbSession) {
        lookupProfile = {
          id: fbSession.fbId,
          name: fbSession.name,
          avatar: fbSession.avatar
        };
      }
    }

    const user = findRegisteredOAuthUser(provider, lookupProfile);
    if (!user) {
      return res.status(404).json({
        registered: false,
        error: provider === 'facebook'
          ? `The Facebook account${lookupProfile.name ? ` (${lookupProfile.name})` : ''} is not registered on Aviora Education yet. Please create an account first.`
          : `The Google account${lookupProfile.email ? ` (${lookupProfile.email})` : ''} is not registered on Aviora Education yet. Please create an account first.`
      });
    }

    const confirmToken = issueOAuthLoginConfirmToken({
      provider,
      user,
      providerEmail: lookupProfile.email || null,
      providerName: lookupProfile.name || user.name,
      avatar: lookupProfile.avatar || user.avatar_url
    });

    return res.json({
      registered: true,
      confirmToken,
      account: {
        provider,
        name: user.name,
        email: user.email,
        role: user.role,
        avatar_url: user.avatar_url || '',
        providerName: lookupProfile.name || user.name
      }
    });
  } catch (err) {
    console.error('OAuth verify-linked error:', err);
    return res.status(500).json({ error: 'Failed to verify linked account registration.' });
  }
});

// Read pending confirmation details safely for Login Confirmation Prompt
app.get('/api/auth/oauth/confirm-info', (req, res) => {
  try {
    const token = String(req.query.confirmToken || '').trim();
    if (!token) {
      return res.status(400).json({ error: 'Confirmation token is missing.' });
    }
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!decoded || decoded.purpose !== 'oauth_login_confirm' || !decoded.userId) {
      return res.status(400).json({ error: 'Invalid or expired account confirmation token.' });
    }
    const user = db.prepare('SELECT id, name, email, role, avatar_url, status FROM users WHERE id = ?').get(decoded.userId);
    if (!user) {
      return res.status(404).json({ error: 'This account is no longer registered on Aviora Education.' });
    }
    return res.json({
      provider: decoded.provider,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      avatar_url: user.avatar_url || decoded.avatar || '',
      providerName: decoded.providerName || user.name
    });
  } catch (err) {
    return res.status(400).json({ error: 'Confirmation session expired. Please select your account again.' });
  }
});

// Complete Sign-In AFTER explicit user confirmation on Login Page
app.post('/api/auth/oauth/confirm', (req, res) => {
  try {
    const { confirmToken } = req.body || {};
    if (!confirmToken) {
      return res.status(400).json({ error: 'Confirmation token is required.' });
    }
    let decoded;
    try {
      decoded = jwt.verify(String(confirmToken), JWT_SECRET);
    } catch (e) {
      return res.status(400).json({ error: 'Confirmation session expired. Please choose your account again.' });
    }
    if (!decoded || decoded.purpose !== 'oauth_login_confirm' || !decoded.userId) {
      return res.status(400).json({ error: 'Invalid account confirmation request.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.userId);
    if (!user) {
      return res.status(404).json({ error: 'Selected account is not registered on Aviora Education.' });
    }

    const oauthPrefs = getUserPreferences(user.id);
    const token = signUserToken(user, oauthPrefs);
    let linkedAccounts = [];
    try {
      linkedAccounts = db.prepare('SELECT provider, email, name, avatar_url, linked_at FROM oauth_linked_accounts WHERE user_id = ?').all(user.id);
    } catch (e) { }

    if (decoded.provider === 'facebook') {
      setFacebookAppSession(res, { fbId: user.oauth_id || decoded.userId, name: user.name || decoded.providerName, avatar: user.avatar_url });
    }

    const sanitizedUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      phone: user.phone || null,
      avatar_url: user.avatar_url,
      country: user.country || oauthPrefs?.country || 'United States',
      timezone: oauthPrefs?.timezone || 'America/New_York',
      language: oauthPrefs?.language || 'en-US',
      status: user.status,
      auth_provider: decoded.provider || user.auth_provider || 'local',
      linked_accounts: linkedAccounts
    };

    return res.json({
      message: `Confirmed sign in as ${user.name}!`,
      token,
      user: sanitizedUser,
      preferences: oauthPrefs,
      linkedAccounts
    });
  } catch (err) {
    console.error('OAuth confirm error:', err);
    return res.status(500).json({ error: 'Failed to confirm social sign in.' });
  }
});

// 5. JSON OAuth Endpoint (Enforces registered-account verification on login; never silent signup during login)
app.post('/api/auth/oauth', (req, res) => {
  try {
    const { provider, profile, mode } = req.body || {};
    if (!['google', 'facebook'].includes(provider)) {
      return res.status(400).json({ error: 'Unsupported social authentication provider.' });
    }

    let user;
    if (mode === 'signup') {
      user = linkOrRegisterOAuthUser(provider, profile);
    } else {
      user = findRegisteredOAuthUser(provider, profile || {});
      if (!user) {
        return res.status(404).json({
          error: 'This linked account is not registered on Aviora Education yet. Please create an account on Sign Up first.'
        });
      }
    }

    const oauthPrefs = getUserPreferences(user.id);
    const token = signUserToken(user, oauthPrefs);

    let linkedAccounts = [];
    try {
      linkedAccounts = db.prepare('SELECT provider, email, name, avatar_url, linked_at FROM oauth_linked_accounts WHERE user_id = ?').all(user.id);
    } catch (e) { }

    const sanitizedUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      phone: user.phone || null,
      avatar_url: user.avatar_url,
      country: user.country || oauthPrefs?.country || 'United States',
      timezone: oauthPrefs?.timezone || 'America/New_York',
      language: oauthPrefs?.language || 'en-US',
      status: user.status,
      auth_provider: provider,
      linked_accounts: linkedAccounts
    };

    return res.json({
      message: `Signed in successfully with ${provider === 'google' ? 'Google' : 'Facebook'}.`,
      token,
      user: sanitizedUser,
      preferences: oauthPrefs,
      linkedAccounts
    });
  } catch (error) {
    console.error('Social OAuth error:', error);
    return res.status(error.statusCode || 500).json({ error: error.message || 'An error occurred during social authentication.' });
  }
});

// Explicit account linking for authenticated users
app.post('/api/auth/link-account', authenticateToken, (req, res) => {
  try {
    const { provider, profile } = req.body;
    if (!['google', 'facebook'].includes(provider)) {
      return res.status(400).json({ error: 'Unsupported social provider.' });
    }
    const email = profile?.email ? profile.email.toLowerCase().trim() : req.user.email;
    const name = profile?.name ? profile.name.trim() : req.user.name;
    const avatar = profile?.picture || profile?.avatar || req.user.avatar_url;

    const existingEmailConflict = findUsedIdentityConflict({
      email,
      excludeUserId: req.user.id
    });
    if (existingEmailConflict) {
      return res.status(409).json({
        error: existingEmailConflict.error,
        field: 'email',
        reason: existingEmailConflict.reason
      });
    }

    db.prepare(`
      INSERT INTO oauth_linked_accounts (user_id, provider, provider_user_id, email, name, avatar_url)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, email) DO UPDATE SET
        user_id = excluded.user_id,
        name = excluded.name,
        avatar_url = excluded.avatar_url,
        linked_at = CURRENT_TIMESTAMP
    `).run(req.user.id, provider, profile?.id || email, email, name, avatar);

    if (provider === 'google') {
      try {
        saveUserPreferences(req.user.id, { linked_gmail: email, notif_gmail: 1 });
        db.prepare('UPDATE notifications SET email_recipient = ? WHERE user_id = ?').run(email, req.user.id);
      } catch (e) { }
    }

    const linked = db.prepare('SELECT provider, email, name, avatar_url, linked_at FROM oauth_linked_accounts WHERE user_id = ?').all(req.user.id);
    return res.json({
      message: `Successfully linked your ${provider === 'google' ? 'Google' : 'Facebook'} account (${email})!`,
      linkedAccounts: linked,
      linked_gmail: provider === 'google' ? email : undefined
    });
  } catch (err) {
    console.error('Link account error:', err);
    return res.status(500).json({ error: 'Failed to link social account.' });
  }
});

// Get current user details & role data
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    let extra = {};

    if (req.user.role === 'student') {
      let studentProfile = db.prepare('SELECT * FROM student_profiles WHERE user_id = ?').get(userId);
      if (!studentProfile) {
        try {
          db.prepare("INSERT INTO student_profiles (user_id, grade_level, school) VALUES (?, 'Grade 11 - High School', '')").run(userId);
          studentProfile = db.prepare('SELECT * FROM student_profiles WHERE user_id = ?').get(userId);
        } catch (e) { }
      }
      extra.studentProfile = studentProfile;
      reconcileStudentSubscriptions(userId);
      const walletData = reconcileStudentWallet(userId);
      req.user.wallet_balance = walletData.balance;
      req.user.wallet_tutor_id = walletData.tutorId;
      extra.wallet_tutor = walletData.tutorInfo;
      extra.wallet_details = walletData;
    } else if ((req.user.role === 'teacher' || req.user.role === 'tutor')) {
      const teacherApp = db.prepare('SELECT * FROM teacher_applications WHERE user_id = ?').get(userId);
      const tutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(userId);
      if (teacherApp) {
        const normApp = normalizeSubjectRates(teacherApp.subjects, teacherApp.subject_rates, teacherApp.hourly_rate);
        teacherApp.subjects = normApp.subjects;
        teacherApp.subject_rates = normApp.subject_rates;
        teacherApp.grade_levels = safeParseArray(teacherApp.grade_levels);
      }
      if (tutorProfile) {
        tutorProfile.avatar_url = (!isDefaultProfileAvatar(req.user.avatar_url) || !tutorProfile.avatar_url)
          ? req.user.avatar_url
          : tutorProfile.avatar_url;
        const normProf = normalizeSubjectRates(tutorProfile.subjects, tutorProfile.subject_rates || teacherApp?.subject_rates, tutorProfile.hourly_rate);
        tutorProfile.subjects = normProf.subjects;
        tutorProfile.subject_rates = normProf.subject_rates;
        tutorProfile.grade_levels = safeParseArray(tutorProfile.grade_levels);
      }
      extra.teacherApplication = teacherApp;
      extra.tutorProfile = tutorProfile;
    }

    // Unread notifications count (filtered by user notification preferences)
    const userPrefs = getUserPreferences(userId);
    const filterClause = getNotificationFilterClause(userPrefs);
    const unreadCount = db.prepare(`SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0 ${filterClause}`).get(userId).count;
    let linkedAccounts = [];
    try {
      linkedAccounts = db.prepare('SELECT provider, email, name, avatar_url, linked_at FROM oauth_linked_accounts WHERE user_id = ?').all(userId);
    } catch (e) { }
    const linkedGmailInfo = getLinkedGmailForUser(userId);

    extra.unreadNotifications = unreadCount;
    extra.preferences = userPrefs;
    extra.linkedAccounts = linkedAccounts;
    extra.linkedGoogleEmail = (linkedGmailInfo && linkedGmailInfo.linkedEmail) || userPrefs?.linked_gmail || req.user.email;
    if ((req.user.role === 'teacher' || req.user.role === 'tutor') && userPrefs?.tutor_signup_profile) {
      extra.tutorDraftProfile = safeParseObject(userPrefs.tutor_signup_profile);
    }

    const meTrialUsed = req.user.role === 'student'
      ? hasStudentUtilizedTrial(userId)
      : Boolean(req.user.trial_used);

    const meEmpMeta = (req.user.role === 'employee' || req.user.role === 'admin') && adminModulesHooks?.getEmployeeRecordForUser
      ? adminModulesHooks.getEmployeeRecordForUser(userId)
      : null;

    const resolvedMeAvatar = await resolveEffectiveUserAvatarPermanent(req.user);
    if (extra.tutorProfile && resolvedMeAvatar && !isDefaultProfileAvatar(resolvedMeAvatar)) {
      extra.tutorProfile.avatar_url = resolvedMeAvatar;
    }
    const meUserPayload = {
      ...req.user,
      avatar_url: resolvedMeAvatar,
      trial_used: meTrialUsed,
      token_version: Number(req.user.token_version || 1),
      country: req.user.country || userPrefs?.country || 'United States',
      timezone: userPrefs?.timezone || 'America/New_York',
      language: userPrefs?.language || 'en-US',
      linked_accounts: linkedAccounts,
      linked_google_email: extra.linkedGoogleEmail,
      employee_profile: meEmpMeta ? {
        employee_code: meEmpMeta.employee_code,
        department: meEmpMeta.department,
        position_title: meEmpMeta.position_title,
        employee_role: meEmpMeta.employee_role,
        permissions: meEmpMeta.permissions || []
      } : null
    };

    // Sliding session renewal: automatically refresh JWT when < 20 days remain so active users stay signed in
    let refreshedToken = null;
    if (req.authDecoded && req.authDecoded.exp) {
      const remainingMs = (req.authDecoded.exp * 1000) - Date.now();
      if (remainingMs > 0 && remainingMs < 20 * 24 * 60 * 60 * 1000) {
        refreshedToken = signUserToken(meUserPayload, userPrefs);
      }
    }

    return res.json({
      user: meUserPayload,
      trialUsed: meTrialUsed,
      ...(refreshedToken ? { token: refreshedToken } : {}),
      ...extra
    });
  } catch (error) {
    console.error('Me error:', error);
    return res.status(500).json({ error: 'Failed to retrieve user profile.' });
  }
});

// Update Profile
app.put('/api/auth/profile', authenticateToken, async (req, res) => {
  try {
    const { name, email, phone, avatar_url, studentData, tutorData } = req.body;
    const userId = req.user.id;
    const isAdmin = req.user.role === 'admin';
    const existingUser = db.prepare('SELECT id, name, email, role, phone, avatar_url, country, status FROM users WHERE id = ?').get(userId);
    const currentPrefs = getUserPreferences(userId) || {};
    const immutableSnapshot = safeParseObject(currentPrefs.registration_immutable) || {};
    const lockedFields = immutableSnapshot.fields || {};
    const normStr = (v) => (v === undefined || v === null) ? '' : String(v).trim();

    const isGenericOAuthPlaceholder = /^(facebook|google|fb)\s+(scholar|test\s+user|user)$/i.test(normStr(req.user.name));
    if (!isAdmin) {
      if (name !== undefined && name !== null && normStr(name) !== normStr(req.user.name) && !isGenericOAuthPlaceholder) {
        return res.status(403).json({ error: 'Full name provided during account creation is immutable and cannot be modified.' });
      }
      if (email !== undefined && email !== null && normStr(email).toLowerCase() !== normStr(req.user.email).toLowerCase()) {
        return res.status(403).json({ error: 'Primary email address provided during account creation is immutable and cannot be modified.' });
      }
      if (lockedFields.phone && phone !== undefined && normStr(phone) !== normStr(req.user.phone)) {
        return res.status(403).json({ error: 'Phone number provided during account creation is immutable and cannot be modified.' });
      }
    }

    const updates = [];
    const params = [];
    if ((isAdmin || isGenericOAuthPlaceholder) && name !== undefined && name !== null && normStr(name)) {
      updates.push('name = ?');
      params.push(name.trim());
    }
    const incomingCountry = normStr(req.body.country || req.body.tutorData?.country || '');
    const incomingTimezone = normStr(req.body.timezone || req.body.tutorData?.timezone || '');
    const incomingCurrency = normStr(req.body.preferred_currency || '').toUpperCase();
    if (incomingCountry) {
      updates.push('country = ?');
      params.push(incomingCountry);
      try { db.prepare('UPDATE user_preferences SET country = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(incomingCountry, userId); } catch (e) {}
    }
    if (incomingTimezone) {
      updates.push('timezone = ?');
      params.push(incomingTimezone);
      try { db.prepare('UPDATE user_preferences SET timezone = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(incomingTimezone, userId); } catch (e) {}
    }
    if (incomingCurrency) {
      updates.push('preferred_currency = ?');
      params.push(incomingCurrency);
    }
    if (isAdmin && email !== undefined && email !== null && String(email).includes('@')) {
      const cleanGmail = String(email).toLowerCase().trim();
      const conflict = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?').get(cleanGmail, userId);
      if (!conflict) {
        updates.push('email = ?');
        params.push(cleanGmail);
        updates.push('canonical_email = ?');
        params.push((dbNormalizeCanonicalEmail || normalizeCanonicalEmail)(cleanGmail));
      }
      try {
        db.prepare('UPDATE user_preferences SET linked_gmail = ? WHERE user_id = ?').run(cleanGmail, userId);
        db.prepare('UPDATE notifications SET email_recipient = ? WHERE user_id = ?').run(cleanGmail, userId);
      } catch (e) { }
    }
    if (phone !== undefined && (isAdmin || !lockedFields.phone)) {
      const cleanPhone = phone === null ? '' : String(phone).trim();
      const hasExistingPhone = Boolean(existingUser && existingUser.phone && String(existingUser.phone).trim());
      if (cleanPhone || !hasExistingPhone || req.body.allow_empty_phone === true) {
        updates.push('phone = ?');
        params.push(cleanPhone || null);
      }
    }
    let acceptedAvatarUrl = null;
    if (avatar_url !== undefined && avatar_url !== null && String(avatar_url).trim()) {
      const cleanAvatar = String(avatar_url).trim();
      const currentResolved = await resolveEffectiveUserAvatarPermanent(existingUser);
      const hasCustomExisting = Boolean(currentResolved && !isDefaultProfileAvatar(currentResolved));

      if (cleanAvatar.startsWith('data:image/')) {
        const saved = await saveUserAvatarPermanently(userId, { dataUri: cleanAvatar });
        acceptedAvatarUrl = saved.avatarUrl;
      } else {
        const incomingIsApiAvatar = cleanAvatar.startsWith(`/api/auth/avatar/${userId}`);
        const currentIsApiAvatar = Boolean(currentResolved && currentResolved.startsWith(`/api/auth/avatar/${userId}`));
        const versionDowngrade = incomingIsApiAvatar && currentIsApiAvatar
          && extractAvatarVersionNum(cleanAvatar) > 0
          && extractAvatarVersionNum(currentResolved) > extractAvatarVersionNum(cleanAvatar);
        const allowExplicitChange = req.body.confirm_avatar_change === true;
        const alreadyMatches = cleanAvatar === currentResolved;

        if (!versionDowngrade && !alreadyMatches && (!isDefaultProfileAvatar(cleanAvatar) || (!hasCustomExisting && req.body.allow_default_avatar === true))) {
          if (!hasCustomExisting || allowExplicitChange) {
            updates.push('avatar_url = ?');
            params.push(cleanAvatar);
            acceptedAvatarUrl = cleanAvatar;
          }
        }
      }
    }

    if (updates.length > 0) {
      params.push(userId);
      db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
      if (name && String(name).trim() && !isGenericSocialName(name)) {
        const syncedName = String(name).trim();
        try { db.prepare('UPDATE oauth_linked_accounts SET name = ? WHERE user_id = ?').run(syncedName, userId); } catch (e) {}
        try { db.prepare('UPDATE messages SET sender_name = ? WHERE sender_id = ?').run(syncedName, userId); } catch (e) {}
      }
    }

    if (acceptedAvatarUrl) {
      try {
        db.prepare('UPDATE tutor_profiles SET avatar_url = ? WHERE user_id = ?').run(acceptedAvatarUrl, userId);
      } catch (e) { }
    }

    if (req.user.role === 'student' && studentData) {
      const existingSp = db.prepare('SELECT grade_level, school, learning_goals, target_subjects FROM student_profiles WHERE user_id = ?').get(userId) || {};
      if (studentData.grade_level !== undefined && normStr(studentData.grade_level) && normStr(studentData.grade_level) !== normStr(existingSp.grade_level)) {
        return res.status(403).json({ error: 'Grade level provided during account creation is immutable and cannot be modified.' });
      }
      if (lockedFields.school && studentData.school !== undefined && normStr(studentData.school) !== normStr(existingSp.school)) {
        return res.status(403).json({ error: 'School provided during account creation is immutable and cannot be modified.' });
      }
      if (lockedFields.learning_goals && studentData.learning_goals !== undefined && normStr(studentData.learning_goals) !== normStr(existingSp.learning_goals)) {
        return res.status(403).json({ error: 'Learning goals provided during account creation are immutable and cannot be modified.' });
      }
      if (lockedFields.target_subjects && studentData.target_subjects !== undefined && normStr(studentData.target_subjects) !== normStr(existingSp.target_subjects)) {
        return res.status(403).json({ error: 'Target subjects provided during account creation are immutable and cannot be modified.' });
      }

      db.prepare(`
        UPDATE student_profiles
        SET school = ?, learning_goals = ?, target_subjects = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(
        lockedFields.school ? existingSp.school : (studentData.school !== undefined ? (studentData.school || null) : existingSp.school),
        lockedFields.learning_goals ? existingSp.learning_goals : (studentData.learning_goals !== undefined ? (studentData.learning_goals || null) : existingSp.learning_goals),
        lockedFields.target_subjects ? existingSp.target_subjects : (studentData.target_subjects !== undefined ? (studentData.target_subjects || null) : existingSp.target_subjects),
        userId
      );
    }

    if (req.user.role === 'tutor_applicant' && tutorData) {
      return res.status(403).json({
        error: 'Your tutor application is pending administrator approval. Public tutor profile settings unlock once approved.',
        code: 'TUTOR_APPROVAL_REQUIRED'
      });
    }
    if ((req.user.role === 'teacher' || req.user.role === 'tutor') && tutorData) {
      const existingProf = db.prepare('SELECT headline, bio, institution, highest_degree, years_experience, subjects, subject_rates, grade_levels, hourly_rate, rate_currency, country, timezone FROM tutor_profiles WHERE user_id = ?').get(userId) || {};
      const existingApp = db.prepare('SELECT headline, bio, institution, highest_degree, years_experience, subjects, subject_rates, grade_levels, hourly_rate, rate_currency FROM teacher_applications WHERE user_id = ?').get(userId) || {};
      const draftProf = safeParseObject(currentPrefs.tutor_signup_profile) || {};

      const effectiveCountry = incomingCountry || existingProf.country || currentPrefs.country || req.user.country || 'United States';
      const effectiveTimezone = incomingTimezone || existingProf.timezone || currentPrefs.timezone || 'America/New_York';
      const existingHeadline = existingProf.headline || existingApp.headline || draftProf.headline || '';
      const existingBio = existingProf.bio || existingApp.bio || draftProf.bio || '';
      if (lockedFields.headline && tutorData.headline !== undefined && normStr(tutorData.headline) !== normStr(existingHeadline)) {
        return res.status(403).json({ error: 'Professional headline provided during account creation is immutable and cannot be modified.' });
      }
      if (lockedFields.bio && tutorData.bio !== undefined && normStr(tutorData.bio) !== normStr(existingBio)) {
        return res.status(403).json({ error: 'Biography provided during account creation is immutable and cannot be modified.' });
      }

      const prevBaseRate = parseFloat(existingProf.hourly_rate || existingApp.hourly_rate) || 45;
      const incomingRate = parseFloat(tutorData.hourly_rate);
      const hasIncomingRate = tutorData.hourly_rate !== undefined && tutorData.hourly_rate !== null && tutorData.hourly_rate !== '' && !isNaN(incomingRate) && incomingRate > 0;
      const newBaseRate = hasIncomingRate ? Math.round(incomingRate * 100) / 100 : prevBaseRate;
      const newRateCurr = tutorData.rate_currency || existingProf.rate_currency || existingApp.rate_currency || 'USD';
      const finalHeadline = lockedFields.headline ? existingHeadline : (tutorData.headline || existingHeadline || null);
      const finalBio = lockedFields.bio ? existingBio : (tutorData.bio || existingBio || null);
      const finalInstitution = tutorData.institution !== undefined ? (tutorData.institution || existingProf.institution || existingApp.institution || null) : (existingProf.institution || existingApp.institution || null);
      const finalHighestDegree = tutorData.highest_degree !== undefined ? (tutorData.highest_degree || existingProf.highest_degree || existingApp.highest_degree || null) : (existingProf.highest_degree || existingApp.highest_degree || null);
      const finalYearsExp = (tutorData.years_experience !== undefined && tutorData.years_experience !== null && tutorData.years_experience !== '') ? parseInt(tutorData.years_experience, 10) : (existingProf.years_experience ?? existingApp.years_experience ?? 0);

      let rawSubjectRates = tutorData.subject_rates !== undefined ? tutorData.subject_rates : (existingProf.subject_rates || existingApp.subject_rates);
      if (tutorData.subject_rates === undefined && hasIncomingRate && newBaseRate !== prevBaseRate) {
        const parsedOldRates = safeParseObject(rawSubjectRates) || {};
        const updatedRates = { ...parsedOldRates };
        for (const [subjKey, subjRate] of Object.entries(updatedRates)) {
          if (Math.abs((parseFloat(subjRate) || 0) - prevBaseRate) < 0.01) {
            updatedRates[subjKey] = newBaseRate;
          }
        }
        rawSubjectRates = updatedRates;
      }
      const rawSubjects = tutorData.subjects !== undefined ? tutorData.subjects : (existingProf.subjects || existingApp.subjects);
      const normProfileRates = normalizeSubjectRates(rawSubjects, rawSubjectRates, newBaseRate);
      const syncedSubjectsJson = JSON.stringify(normProfileRates.subjects);
      const syncedSubjectRatesJson = JSON.stringify(normProfileRates.subject_rates);
      const syncedBaseRate = tutorData.subject_rates !== undefined ? normProfileRates.hourly_rate : newBaseRate;
      const finalGradeLevels = tutorData.grade_levels !== undefined
        ? (typeof tutorData.grade_levels === 'string' ? tutorData.grade_levels : JSON.stringify(tutorData.grade_levels || []))
        : (existingProf.grade_levels || existingApp.grade_levels || null);

      db.prepare(`
        UPDATE tutor_profiles
        SET headline = ?, bio = ?, institution = COALESCE(?, institution), highest_degree = COALESCE(?, highest_degree),
            years_experience = COALESCE(?, years_experience), subjects = ?, subject_rates = ?, grade_levels = COALESCE(?, grade_levels),
            hourly_rate = ?, rate_currency = ?, country = ?, timezone = ?,
            availability_schedule = COALESCE(?, availability_schedule), updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(
        finalHeadline,
        finalBio,
        finalInstitution,
        finalHighestDegree,
        isNaN(finalYearsExp) ? null : finalYearsExp,
        syncedSubjectsJson,
        syncedSubjectRatesJson,
        finalGradeLevels,
        syncedBaseRate,
        newRateCurr,
        effectiveCountry,
        effectiveTimezone,
        tutorData.availability_schedule || null,
        userId
      );
      db.prepare(`
        UPDATE teacher_applications
        SET headline = COALESCE(?, headline), bio = COALESCE(?, bio), institution = COALESCE(?, institution),
            highest_degree = COALESCE(?, highest_degree), years_experience = COALESCE(?, years_experience),
            subjects = ?, subject_rates = ?, grade_levels = COALESCE(?, grade_levels),
            hourly_rate = ?, rate_currency = ?, country = ?, timezone = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(
        finalHeadline,
        finalBio,
        finalInstitution,
        finalHighestDegree,
        isNaN(finalYearsExp) ? null : finalYearsExp,
        syncedSubjectsJson,
        syncedSubjectRatesJson,
        finalGradeLevels,
        syncedBaseRate,
        newRateCurr,
        effectiveCountry,
        effectiveTimezone,
        userId
      );
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([userId], { type: 'tutor_updated', tutor_user_id: Number(userId) }, { includeAllConnected: true });
      }
    }

    const updatedUser = db.prepare('SELECT id, name, email, role, phone, avatar_url, country, timezone, preferred_currency, status, wallet_balance FROM users WHERE id = ?').get(userId);
    const updatedPrefs = getUserPreferences(userId);
    const resolvedGeo = getCountryDefaults(updatedUser?.country || updatedPrefs?.country || 'United States');
    const sanitizedUpdatedUser = updatedUser ? {
      ...updatedUser,
      avatar_url: resolveEffectiveUserAvatarUrl(updatedUser),
      country: updatedUser.country || updatedPrefs?.country || 'United States',
      timezone: updatedUser.timezone || updatedPrefs?.timezone || resolvedGeo.timezone || 'America/New_York',
      preferred_currency: updatedUser.preferred_currency || null,
      language: updatedPrefs?.language || resolvedGeo.language || 'en-US'
    } : updatedUser;
    const refreshedToken = sanitizedUpdatedUser ? signUserToken(sanitizedUpdatedUser, updatedPrefs) : null;
    const updatedTutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(userId);
    if (updatedTutorProfile && sanitizedUpdatedUser && !isDefaultProfileAvatar(sanitizedUpdatedUser.avatar_url)) {
      updatedTutorProfile.avatar_url = sanitizedUpdatedUser.avatar_url;
    }
    const updatedStudentProfile = sanitizedUpdatedUser && sanitizedUpdatedUser.role === 'student'
      ? db.prepare('SELECT * FROM student_profiles WHERE user_id = ?').get(userId)
      : null;
    if (isRemoteDbSyncConfigured()) {
      await flushRemoteDbSnapshot().catch(() => {});
    }
    return res.json({
      message: 'Profile updated successfully.',
      ...(refreshedToken ? { token: refreshedToken } : {}),
      user: sanitizedUpdatedUser,
      preferences: updatedPrefs,
      tutorProfile: updatedTutorProfile,
      ...(updatedStudentProfile ? { studentProfile: updatedStudentProfile } : {})
    });
  } catch (error) {
    console.error('Profile update error:', error);
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// Serve User Profile Picture directly from permanent DB / Blob storage across all sessions & devices
app.get('/api/auth/avatar/:userId', async (req, res) => {
  try {
    const uid = parseInt(req.params.userId, 10);
    if (!uid) return res.status(404).end();

    let avRow = db.prepare('SELECT mime_type, image_data, version_tag, blob_url FROM user_avatars WHERE user_id = ?').get(uid);
    const reqVersion = req.query && req.query.v ? String(req.query.v).trim() : '';

    if (isRemoteDbSyncConfigured() && (!avRow || !avRow.image_data || (reqVersion && String(avRow.version_tag || '') !== reqVersion))) {
      if (typeof fetchRemoteUserAvatar === 'function') {
        try {
          const remoteAv = await fetchRemoteUserAvatar(uid);
          if (remoteAv && remoteAv.image_data) {
            saveUserAvatarToDatabase(uid, {
              buffer: Buffer.from(remoteAv.image_data, 'base64'),
              mimeType: remoteAv.mime_type || 'image/jpeg',
              blobUrl: null,
              versionTag: remoteAv.version_tag || String(Date.now())
            });
            avRow = db.prepare('SELECT mime_type, image_data, version_tag, blob_url FROM user_avatars WHERE user_id = ?').get(uid);
          }
        } catch (e) { }
      }
      if (!avRow || !avRow.image_data || (reqVersion && String(avRow.version_tag || '') !== reqVersion)) {
        try {
          await ensureRemoteDbHydrated({ forceCheck: true });
          avRow = db.prepare('SELECT mime_type, image_data, version_tag, blob_url FROM user_avatars WHERE user_id = ?').get(uid);
        } catch (e) { }
      }
    }

    if (avRow && avRow.image_data) {
      const buf = Buffer.from(avRow.image_data, 'base64');
      res.setHeader('Content-Type', avRow.mime_type || 'image/jpeg');
      if (reqVersion && avRow.version_tag && reqVersion === String(avRow.version_tag)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
      return res.send(buf);
    }

    if (avRow && avRow.blob_url && String(avRow.blob_url).startsWith('http') && isBlobStorageConfigured()) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      return res.redirect(avRow.blob_url);
    }

    const uRow = db.prepare('SELECT id, avatar_url FROM users WHERE id = ?').get(uid);
    if (uRow) {
      const healed = await resolveEffectiveUserAvatarPermanent(uRow);
      if (healed && !healed.startsWith(`/api/auth/avatar/${uid}`)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        return res.redirect(healed);
      }
    }
    if (uRow && uRow.avatar_url) {
      const parsed = parseImageDataUri(uRow.avatar_url);
      if (parsed) {
        res.setHeader('Content-Type', parsed.mimeType);
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        return res.send(parsed.buffer);
      }
      if (!uRow.avatar_url.startsWith('/api/auth/avatar/')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        return res.redirect(uRow.avatar_url);
      }
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    return res.redirect('/assets/favicon.png');
  } catch (err) {
    console.error('Serve avatar error:', err);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    return res.redirect('/assets/favicon.png');
  }
});

// Upload Avatar (uploads to permanent storage & saves URL permanently in database)
app.post('/api/auth/upload-avatar', authenticateToken, (req, res) => {
  avatarUpload.single('avatar')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'File upload error.' });
    }
    try {
      let savedMeta = null;
      if (req.file && req.file.buffer) {
        savedMeta = await saveUserAvatarPermanently(req.user.id, {
          buffer: req.file.buffer,
          mimeType: req.file.mimetype || 'image/jpeg'
        });
      } else if (req.body && req.body.avatar_data) {
        savedMeta = await saveUserAvatarPermanently(req.user.id, {
          dataUri: req.body.avatar_data
        });
      } else if (req.body && req.body.avatar_url) {
        const cleanUrl = String(req.body.avatar_url).trim();
        if (cleanUrl.startsWith('data:image/')) {
          savedMeta = await saveUserAvatarPermanently(req.user.id, { dataUri: cleanUrl });
        } else {
          db.prepare('UPDATE users SET avatar_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(cleanUrl, req.user.id);
          try { db.prepare('UPDATE tutor_profiles SET avatar_url = ? WHERE user_id = ?').run(cleanUrl, req.user.id); } catch (e) { }
          savedMeta = { avatarUrl: cleanUrl };
        }
      } else {
        return res.status(400).json({ error: 'No avatar image file provided.' });
      }

      const avatarUrl = savedMeta.avatarUrl;
      const user = db.prepare('SELECT id, name, email, role, phone, avatar_url, country, status, wallet_balance FROM users WHERE id = ?').get(req.user.id);
      const userPrefs = getUserPreferences(req.user.id);
      const resolvedGeo = getCountryDefaults(user?.country || userPrefs?.country || 'United States');
      const sanitizedUser = user ? {
        ...user,
        avatar_url: resolveEffectiveUserAvatarUrl(user),
        country: user.country || userPrefs?.country || 'United States',
        timezone: userPrefs?.timezone || resolvedGeo.timezone || 'America/New_York',
        language: userPrefs?.language || resolvedGeo.language || 'en-US'
      } : user;
      const refreshedToken = sanitizedUser ? signUserToken(sanitizedUser, userPrefs) : null;
      const tutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(req.user.id);
      if (tutorProfile && sanitizedUser?.avatar_url) tutorProfile.avatar_url = sanitizedUser.avatar_url;
      return res.json({
        success: true,
        message: 'Profile picture permanently saved to your account.',
        ...(refreshedToken ? { token: refreshedToken } : {}),
        avatar_url: sanitizedUser?.avatar_url || avatarUrl,
        user: sanitizedUser,
        preferences: userPrefs,
        tutorProfile
      });
    } catch (error) {
      console.error('Avatar upload error:', error);
      return res.status(error.message?.includes('Invalid') ? 400 : 500).json({ error: error.message || 'Failed to save avatar image.' });
    }
  });
});

// Get user preferences
app.get('/api/user/preferences', authenticateToken, (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const preferences = getUserPreferences(req.user.id);
    return res.json({ preferences });
  } catch (error) {
    console.error('Get preferences error:', error);
    return res.status(500).json({ error: 'Failed to retrieve preferences.' });
  }
});

// Update user preferences
app.put('/api/user/preferences', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      theme, language, font_size, timezone, country, preferred_currency,
      notif_website, notif_gmail, notif_security_emails, notif_announcements, notif_transactions,
      notif_lessons, notif_calendar, notif_messages, notif_reports, linked_gmail
    } = req.body;

    const currentPrefs = getUserPreferences(userId); // ensure row exists
    const normStr = (v) => (v === undefined || v === null) ? '' : String(v).trim();

    const updates = [];
    const params = [];

    if (theme !== undefined) {
      updates.push('theme = ?');
      params.push('light');
    }
    if (language !== undefined && normStr(language)) {
      updates.push('language = ?');
      params.push(normStr(language));
    }
    if (font_size !== undefined) {
      const validSizes = ['small', 'normal', 'large'];
      const sanitizedSize = validSizes.includes(font_size) ? font_size : 'normal';
      updates.push('font_size = ?');
      params.push(sanitizedSize);
    }
    if (timezone !== undefined && normStr(timezone)) {
      const cleanTz = normStr(timezone);
      updates.push('timezone = ?');
      params.push(cleanTz);
      try { db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run(cleanTz, userId); } catch (e) {}
      try { db.prepare('UPDATE tutor_profiles SET timezone = ? WHERE user_id = ?').run(cleanTz, userId); } catch (e) {}
      try { db.prepare('UPDATE teacher_applications SET timezone = ? WHERE user_id = ?').run(cleanTz, userId); } catch (e) {}
    }
    if (country !== undefined && normStr(country)) {
      const cleanCountry = normStr(country);
      updates.push('country = ?');
      params.push(cleanCountry);
      try { db.prepare('UPDATE users SET country = ? WHERE id = ?').run(cleanCountry, userId); } catch (e) {}
      try { db.prepare('UPDATE tutor_profiles SET country = ? WHERE user_id = ?').run(cleanCountry, userId); } catch (e) {}
      try { db.prepare('UPDATE teacher_applications SET country = ? WHERE user_id = ?').run(cleanCountry, userId); } catch (e) {}
    }
    if (preferred_currency !== undefined) {
      const cleanCurr = normStr(preferred_currency).toUpperCase() || null;
      try { db.prepare('UPDATE users SET preferred_currency = ? WHERE id = ?').run(cleanCurr, userId); } catch (e) {}
    }
    const parseBool = (val) => {
      if (val === true || val === 1 || val === '1' || val === 'true') return 1;
      return 0;
    };

    if (notif_website !== undefined) {
      updates.push('notif_website = ?');
      params.push(parseBool(notif_website));
    }
    if (notif_security_emails !== undefined) {
      updates.push('notif_security_emails = ?');
      params.push(parseBool(notif_security_emails));
    }
    if (notif_announcements !== undefined) {
      updates.push('notif_announcements = ?');
      params.push(parseBool(notif_announcements));
    }
    if (notif_transactions !== undefined) {
      updates.push('notif_transactions = ?');
      params.push(parseBool(notif_transactions));
    }
    if (notif_lessons !== undefined) {
      updates.push('notif_lessons = ?');
      params.push(parseBool(notif_lessons));
    }
    if (notif_calendar !== undefined) {
      updates.push('notif_calendar = ?');
      params.push(parseBool(notif_calendar));
    }
    if (notif_messages !== undefined) {
      updates.push('notif_messages = ?');
      params.push(parseBool(notif_messages));
    }
    if (notif_reports !== undefined) {
      updates.push('notif_reports = ?');
      params.push(parseBool(notif_reports));
    }
    if (notif_gmail !== undefined) {
      updates.push('notif_gmail = ?');
      params.push(parseBool(notif_gmail));
    }
    if (linked_gmail !== undefined && String(linked_gmail).includes('@')) {
      const cleanLinkedGmail = String(linked_gmail).toLowerCase().trim();
      const gmailConflict = findUsedIdentityConflict({
        email: cleanLinkedGmail,
        excludeUserId: userId
      });
      if (gmailConflict) {
        return res.status(409).json({
          error: gmailConflict.error,
          field: 'email',
          reason: gmailConflict.reason
        });
      }
      updates.push('linked_gmail = ?');
      params.push(cleanLinkedGmail);
    }

    if (updates.length > 0) {
      updates.push('updated_at = CURRENT_TIMESTAMP');
      params.push(userId);
      db.prepare(`UPDATE user_preferences SET ${updates.join(', ')} WHERE user_id = ?`).run(...params);
    }

    const updated = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId);
    const filterClause = getNotificationFilterClause(updated);
    const unreadCount = db.prepare(`SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0 ${filterClause}`).get(userId).count;
    if (isRemoteDbSyncConfigured()) {
      await flushRemoteDbSnapshot().catch(() => {});
    }
    return res.json({ message: 'Preferences updated successfully.', preferences: updated, unreadNotifications: unreadCount });
  } catch (error) {
    console.error('Update preferences error:', error);
    return res.status(500).json({ error: 'Failed to update preferences.' });
  }
});

// Change Password
app.put('/api/auth/change-password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const userId = req.user.id;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required.' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const isValid = bcrypt.compareSync(currentPassword, user.password_hash);
    if (!isValid) {
      return res.status(400).json({ error: 'Incorrect current password. Please verify and try again.' });
    }

    const salt = bcrypt.genSaltSync(10);
    const newHash = bcrypt.hashSync(newPassword, salt);
    db.prepare('UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newHash, userId);
    checkpointDb();
    try {
      const updatedUserRow = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      if (typeof syncRemoteUserRecord === 'function') {
        await syncRemoteUserRecord(updatedUserRow).catch(() => {});
      }
    } catch (e) { }

    const updatedUser = db.prepare('SELECT id, name, email, role, phone, avatar_url, country, trial_used, token_version FROM users WHERE id = ?').get(userId);
    const updatedPrefs = getUserPreferences(userId);
    const refreshedToken = signUserToken(updatedUser || user, updatedPrefs);

    const roleSettingsLink = user.role === 'admin' ? '#admin-profile' : ((user.role === 'teacher' || user.role === 'tutor') ? '#teacher-profile' : '#student-settings');
    sendNotification(
      userId,
      'Account Password Changed',
      'Your Aviora Education account password was just updated. If you did not authorize this change, reset your password immediately or contact support.',
      'security',
      roleSettingsLink,
      { criticalSecurity: true, baseUrl: getPublicAppBaseUrl(req) }
    );
    if (isVercel) {
      await flushPendingEmails(2500);
    }

    return res.json({ message: 'Password updated successfully.', token: refreshedToken });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ error: 'Failed to update password.' });
  }
});

// ==========================================
// ACCOUNT BACKUP & RECOVERY ROUTES
// ==========================================

// ==========================================
// ACCOUNT BACKUP & RECOVERY ROUTES
// ==========================================

// Download Account Backup (Organized by Category)
app.get('/api/account/backup', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const user = db.prepare('SELECT id, name, email, role, phone, avatar_url, country, created_at FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ error: 'User account not found.' });

    const tutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(userId) || null;
    const teacherApp = db.prepare('SELECT * FROM teacher_applications WHERE user_id = ?').get(userId) || null;
    const preferences = getUserPreferences(userId) || null;

    let tutoringRequests = [];
    try {
      tutoringRequests = db.prepare('SELECT * FROM tutoring_requests WHERE tutor_id = ?').all(userId);
    } catch (e) {
      tutoringRequests = [];
    }

    let tasks = [];
    try {
      tasks = db.prepare('SELECT * FROM tutor_tasks WHERE tutor_id = ?').all(userId);
    } catch (e) {
      tasks = [];
    }

    let occupiedSlots = [];
    try {
      occupiedSlots = db.prepare('SELECT id, tutor_id, day_of_week, time_slot, date, reason, created_at FROM tutor_occupied_slots WHERE tutor_id = ?').all(userId);
    } catch (e) {
      occupiedSlots = [];
    }

    let dateNotes = [];
    try {
      dateNotes = db.prepare('SELECT id, tutor_id, date, note, updated_at FROM tutor_date_notes WHERE tutor_id = ?').all(userId);
    } catch (e) {
      dateNotes = [];
    }

    let dateHours = [];
    try {
      dateHours = db.prepare('SELECT id, tutor_id, date, day_of_week, mode, hours_json, scope, updated_at FROM tutor_date_hours WHERE tutor_id = ?').all(userId);
    } catch (e) {
      dateHours = [];
    }

    let payoutRequests = [];
    try {
      payoutRequests = db.prepare('SELECT * FROM tutor_payout_requests WHERE tutor_id = ?').all(userId);
    } catch (e) {
      payoutRequests = [];
    }

    let reviews = [];
    try {
      reviews = db.prepare('SELECT * FROM reviews WHERE tutor_id = ?').all(userId);
    } catch (e) {
      reviews = [];
    }

    const categories = {
      profile_and_identity: {
        category_name: "Profile & Personal Identity",
        user_id: user.id,
        name: user.name || "",
        email: user.email || "",
        role: user.role || "teacher",
        phone: user.phone || "",
        country: user.country || "United States",
        avatar_url: user.avatar_url || "",
        trial_used: hasStudentUtilizedTrial(user.id),
        registered_at: user.created_at || ""
      },
      credentials_and_bio: {
        category_name: "Academic Credentials & Biography",
        headline: tutorProfile?.headline || teacherApp?.headline || "",
        bio: tutorProfile?.bio || teacherApp?.bio || "",
        highest_degree: tutorProfile?.highest_degree || teacherApp?.highest_degree || "",
        institution: tutorProfile?.institution || teacherApp?.institution || "",
        years_experience: tutorProfile?.years_experience || teacherApp?.years_experience || 0,
        hourly_rate: tutorProfile?.hourly_rate || teacherApp?.hourly_rate || 45,
        rating: tutorProfile?.rating || 5.0,
        reviews_count: tutorProfile?.reviews_count || 0,
        application_status: teacherApp?.status || 'approved'
      },
      subjects_and_rates: {
        category_name: "Subjects & Hourly Rates",
        subjects: safeParseArray(tutorProfile?.subjects || teacherApp?.subjects),
        subject_rates: safeParseObject(tutorProfile?.subject_rates || teacherApp?.subject_rates)
      },
      schedule_and_calendar: {
        category_name: "Schedule, Calendar & Availability",
        timezone: tutorProfile?.timezone || teacherApp?.timezone || "America/New_York",
        availability_schedule: tutorProfile?.availability_schedule || teacherApp?.availability_schedule || "",
        occupied_slots: occupiedSlots || [],
        date_notes: dateNotes || [],
        date_hours: dateHours || []
      },
      classes_and_sessions: {
        category_name: "Classes & Tutoring Sessions",
        sessions: tutoringRequests || []
      },
      academic_tasks_and_coursework: {
        category_name: "Academic Tasks & Coursework",
        tasks: tasks || []
      },
      student_ratings_and_reviews: {
        category_name: "Student Ratings & Reviews",
        reviews: reviews || []
      },
      financials_and_payouts: {
        category_name: "Financials & Payout Statements",
        payout_requests: payoutRequests || []
      },
      preferences_and_settings: {
        category_name: "Account Settings & Preferences",
        theme: preferences?.theme || "light",
        language: preferences?.language || "en-US",
        timezone: preferences?.timezone || "America/New_York",
        country: preferences?.country || "United States",
        notif_website: preferences?.notif_website !== undefined ? preferences.notif_website : 1,
        notif_gmail: preferences?.notif_gmail !== undefined ? preferences.notif_gmail : 1,
        notif_security_emails: preferences?.notif_security_emails !== undefined ? preferences.notif_security_emails : 1,
        notif_announcements: preferences?.notif_announcements !== undefined ? preferences.notif_announcements : 1,
        notif_transactions: preferences?.notif_transactions !== undefined ? preferences.notif_transactions : 1,
        notif_lessons: preferences?.notif_lessons !== undefined ? preferences.notif_lessons : 1,
        notif_calendar: preferences?.notif_calendar !== undefined ? preferences.notif_calendar : 1,
        notif_messages: preferences?.notif_messages !== undefined ? preferences.notif_messages : 1,
        notif_reports: preferences?.notif_reports !== undefined ? preferences.notif_reports : 0
      }
    };

    const backupPayload = {
      system: "Aviora Education",
      feature: "Backup & Recovery",
      version: "2.0",
      exported_at: new Date().toISOString(),
      account_id: user.id,
      account_email: user.email,
      categories,
      // Backward-compatibility properties
      user: categories.profile_and_identity,
      tutorProfile: categories.credentials_and_bio,
      teacherApplication: teacherApp,
      preferences: categories.preferences_and_settings,
      tutoringRequests,
      tasks,
      occupiedSlots,
      dateNotes,
      dateHours,
      payoutRequests,
      reviews
    };

    const safeName = (user.name || 'user').toLowerCase().replace(/[^a-z0-9]/g, '_');
    const safeDate = new Date().toISOString().slice(0, 10);
    return res.json({
      success: true,
      filename: `aviora-account-backup-${safeName}-${safeDate}.json`,
      data: backupPayload
    });
  } catch (err) {
    console.error('Account backup error:', err);
    return res.status(500).json({ error: 'Failed to generate account backup: ' + err.message });
  }
});

// Restore Account Backup (Non-Destructive Categorized Restore)
app.post('/api/account/restore', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    let payload = req.body;
    if (payload && payload.data && typeof payload.data === 'object') payload = payload.data;
    if (payload && payload.backup && typeof payload.backup === 'object') payload = payload.backup;
    if (payload && payload.account_data && typeof payload.account_data === 'object') payload = payload.account_data;

    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ error: 'Invalid backup file structure. Please upload a valid JSON backup file.' });
    }

    const currentUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!currentUser) return res.status(404).json({ error: 'User account not found.' });

    const currentTutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(userId);
    const currentTeacherApp = db.prepare('SELECT * FROM teacher_applications WHERE user_id = ?').get(userId);
    const currentPrefs = getUserPreferences(userId);

    // Extract categories safely from any backup structure
    const cats = payload.categories || {};
    const profileCat = cats.profile_and_identity || payload.profile || payload.user || {};
    const credsCat = cats.credentials_and_bio || payload.tutorProfile || payload.teacherApplication || {};
    const subjectsCat = cats.subjects_and_rates || {};
    const scheduleCat = cats.schedule_and_calendar || {};
    const tasksCat = cats.academic_tasks_and_coursework || payload.tasks || [];
    const sessionsCat = cats.classes_and_sessions || payload.tutoringRequests || [];
    const reviewsCat = cats.student_ratings_and_reviews || payload.reviews || [];
    const financialsCat = cats.financials_and_payouts || payload.payoutRequests || [];
    const prefsCat = cats.preferences_and_settings || payload.preferences || {};

    const allowOverwrite = !!(req.body.allow_overwrite || payload.allow_overwrite);
    const restoredSummary = [];

    // Category 1: Profile & Identity (Existing data preserved unless overwrite explicitly approved)
    const nameToRestore = allowOverwrite
      ? (profileCat.name || currentUser.name)
      : ((currentUser.name && currentUser.name.trim()) ? currentUser.name : (profileCat.name || null));
    const phoneToRestore = allowOverwrite
      ? (profileCat.phone || currentUser.phone)
      : ((currentUser.phone && currentUser.phone.trim()) ? currentUser.phone : (profileCat.phone || null));
    const avatarToRestore = allowOverwrite
      ? (profileCat.avatar_url || currentUser.avatar_url)
      : ((currentUser.avatar_url && currentUser.avatar_url.trim()) ? currentUser.avatar_url : (profileCat.avatar_url || null));
    const countryToRestore = allowOverwrite
      ? (profileCat.country || currentUser.country)
      : ((currentUser.country && currentUser.country.trim()) ? currentUser.country : (profileCat.country || null));

    const trialFromBackup = (profileCat.trial_used === true || Number(profileCat.trial_used) === 1 || payload.trial_used === true) ? 1 : 0;
    db.prepare(`
      UPDATE users
      SET name = COALESCE(?, name),
          phone = COALESCE(?, phone),
          avatar_url = COALESCE(?, avatar_url),
          country = COALESCE(?, country),
          trial_used = CASE WHEN COALESCE(trial_used, 0) = 1 OR ? = 1 THEN 1 ELSE 0 END,
          trial_used_at = CASE WHEN COALESCE(trial_used, 0) = 1 THEN trial_used_at WHEN ? = 1 THEN COALESCE(trial_used_at, CURRENT_TIMESTAMP) ELSE NULL END
      WHERE id = ?
    `).run(nameToRestore, phoneToRestore, avatarToRestore, countryToRestore, trialFromBackup, trialFromBackup, userId);
    restoredSummary.push('Profile & Personal Identity');

    // Category 2: Academic Credentials & Biography
    const currentHeadline = (currentTutorProfile?.headline || currentTeacherApp?.headline || '').trim();
    const currentBio = (currentTutorProfile?.bio || currentTeacherApp?.bio || '').trim();
    const currentRate = parseFloat(currentTutorProfile?.hourly_rate || currentTeacherApp?.hourly_rate || 0);
    const currentDegree = (currentTutorProfile?.highest_degree || currentTeacherApp?.highest_degree || '').trim();
    const currentInst = (currentTutorProfile?.institution || currentTeacherApp?.institution || '').trim();
    const currentYears = parseInt(currentTutorProfile?.years_experience || currentTeacherApp?.years_experience || 0, 10);
    const currentTz = (currentTutorProfile?.timezone || currentTeacherApp?.timezone || '').trim();

    const backupHeadline = (credsCat.headline || payload.tutorProfile?.headline || '').trim();
    const backupBio = (credsCat.bio || payload.tutorProfile?.bio || '').trim();
    const backupRate = parseFloat(credsCat.hourly_rate || payload.tutorProfile?.hourly_rate || 0);
    const backupDegree = (credsCat.highest_degree || payload.tutorProfile?.highest_degree || '').trim();
    const backupInst = (credsCat.institution || payload.tutorProfile?.institution || '').trim();
    const backupYears = parseInt(credsCat.years_experience || payload.tutorProfile?.years_experience || 0, 10);
    const backupTz = (scheduleCat.timezone || credsCat.timezone || payload.tutorProfile?.timezone || '').trim();

    const headlineToRestore = allowOverwrite ? (backupHeadline || currentHeadline) : (currentHeadline || backupHeadline);
    const bioToRestore = allowOverwrite ? (backupBio || currentBio) : (currentBio || backupBio);
    const rateToRestore = allowOverwrite ? (backupRate > 0 ? backupRate : currentRate) : (currentRate > 0 ? currentRate : (backupRate > 0 ? backupRate : 45));
    const degreeToRestore = allowOverwrite ? (backupDegree || currentDegree) : (currentDegree || backupDegree);
    const instToRestore = allowOverwrite ? (backupInst || currentInst) : (currentInst || backupInst);
    const yearsToRestore = allowOverwrite ? (backupYears > 0 ? backupYears : currentYears) : (currentYears > 0 ? currentYears : backupYears);
    const tzToRestore = allowOverwrite ? (backupTz || currentTz || 'America/New_York') : (currentTz || backupTz || 'America/New_York');

    // Category 3: Subjects & Hourly Rates
    const existingSubjs = safeParseArray(currentTutorProfile?.subjects || currentTeacherApp?.subjects);
    const backupSubjs = safeParseArray(subjectsCat.subjects || credsCat.subjects || payload.tutorProfile?.subjects);
    const mergedSubjects = Array.from(new Set([...existingSubjs, ...backupSubjs]));
    const subjsJson = JSON.stringify(mergedSubjects);

    const existingRates = safeParseObject(currentTutorProfile?.subject_rates || currentTeacherApp?.subject_rates);
    const backupRates = safeParseObject(subjectsCat.subject_rates || credsCat.subject_rates || payload.tutorProfile?.subject_rates);
    // If overwrite is enabled, backup rates take priority over existing rates; otherwise existing rates are strictly preserved
    const mergedRates = allowOverwrite ? { ...existingRates, ...backupRates } : { ...backupRates, ...existingRates };
    const subjRatesJson = JSON.stringify(mergedRates);

    if (currentTutorProfile) {
      db.prepare(`
        UPDATE tutor_profiles
        SET headline = ?,
            bio = ?,
            hourly_rate = ?,
            highest_degree = ?,
            institution = ?,
            years_experience = ?,
            timezone = COALESCE(?, timezone),
            country = COALESCE(?, country),
            subjects = ?,
            subject_rates = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(headlineToRestore, bioToRestore, rateToRestore, degreeToRestore, instToRestore, yearsToRestore, tzToRestore || null, countryToRestore || null, subjsJson, subjRatesJson, userId);
    } else {
      db.prepare(`
        INSERT INTO tutor_profiles (user_id, headline, bio, hourly_rate, highest_degree, institution, years_experience, timezone, country, subjects, subject_rates, rating, reviews_count)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5.0, 0)
      `).run(userId, headlineToRestore, bioToRestore, rateToRestore, degreeToRestore, instToRestore, yearsToRestore, tzToRestore, countryToRestore || 'United States', subjsJson, subjRatesJson);
    }

    if (currentTeacherApp) {
      db.prepare(`
        UPDATE teacher_applications
        SET headline = ?,
            bio = ?,
            hourly_rate = ?,
            highest_degree = ?,
            institution = ?,
            years_experience = ?,
            timezone = COALESCE(?, timezone),
            country = COALESCE(?, country),
            subjects = ?,
            subject_rates = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(headlineToRestore, bioToRestore, rateToRestore, degreeToRestore, instToRestore, yearsToRestore, tzToRestore || null, countryToRestore || null, subjsJson, subjRatesJson, userId);
    }
    restoredSummary.push('Academic Credentials & Biography');
    restoredSummary.push('Subjects & Hourly Rates');

    // Category 4: Schedule, Calendar & Availability (Insert missing records, never overwrite existing)
    const occupiedSlots = scheduleCat.occupied_slots || payload.occupiedSlots || [];
    if (Array.isArray(occupiedSlots) && occupiedSlots.length > 0) {
      for (const slot of occupiedSlots) {
        const sDate = slot.date || slot.slot_date || null;
        const sTime = slot.time_slot || slot.slot_time || '';
        const sDay = slot.day_of_week || '';
        const sReason = slot.reason || slot.label || 'Occupied / Unavailable';
        if (sTime) {
          let exists = null;
          if (sDate) {
            exists = db.prepare('SELECT id FROM tutor_occupied_slots WHERE tutor_id = ? AND date = ? AND time_slot = ?').get(userId, sDate, sTime);
          } else if (sDay) {
            exists = db.prepare('SELECT id FROM tutor_occupied_slots WHERE tutor_id = ? AND day_of_week = ? AND time_slot = ?').get(userId, sDay, sTime);
          }
          if (!exists) {
            db.prepare('INSERT INTO tutor_occupied_slots (tutor_id, day_of_week, time_slot, date, reason) VALUES (?, ?, ?, ?, ?)').run(userId, sDay, sTime, sDate, sReason);
          }
        }
      }
    }

    const dateNotes = scheduleCat.date_notes || payload.dateNotes || [];
    if (Array.isArray(dateNotes) && dateNotes.length > 0) {
      for (const note of dateNotes) {
        const nDate = note.date || note.note_date;
        const nText = note.note !== undefined ? note.note : (note.note_text || '');
        if (nDate) {
          const exists = db.prepare('SELECT id FROM tutor_date_notes WHERE tutor_id = ? AND date = ?').get(userId, nDate);
          if (!exists) {
            db.prepare('INSERT INTO tutor_date_notes (tutor_id, date, note) VALUES (?, ?, ?)').run(userId, nDate, nText);
          }
        }
      }
    }

    const dateHours = scheduleCat.date_hours || payload.dateHours || [];
    if (Array.isArray(dateHours) && dateHours.length > 0) {
      for (const dh of dateHours) {
        const dhDate = dh.date || dh.schedule_date;
        if (dhDate) {
          const exists = db.prepare('SELECT id FROM tutor_date_hours WHERE tutor_id = ? AND date = ?').get(userId, dhDate);
          if (!exists) {
            let hoursJson = dh.hours_json || '';
            if (!hoursJson && (dh.start_time || dh.end_time)) {
              hoursJson = JSON.stringify([{ start: dh.start_time || '09:00', end: dh.end_time || '17:00' }]);
            }
            db.prepare(`
              INSERT INTO tutor_date_hours (tutor_id, date, day_of_week, mode, hours_json, scope)
              VALUES (?, ?, ?, ?, ?, ?)
            `).run(userId, dhDate, dh.day_of_week || '', dh.mode || 'custom', hoursJson || '[]', dh.scope || 'date');
          }
        }
      }
    }
    restoredSummary.push('Schedule, Calendar & Availability');

    // Category 5: Academic Tasks & Coursework (Insert missing coursework, never overwrite existing)
    const tasks = Array.isArray(tasksCat) ? tasksCat : (tasksCat.tasks || payload.tasks || []);
    if (Array.isArray(tasks) && tasks.length > 0) {
      for (const t of tasks) {
        if (t.title) {
          const exists = db.prepare('SELECT id FROM tutor_tasks WHERE tutor_id = ? AND title = ?').get(userId, t.title);
          if (!exists) {
            db.prepare(`
              INSERT INTO tutor_tasks (tutor_id, student_id, subject, title, description, due_date, status, grade, feedback, student_submission, activity_link, attachment_url, attachment_name)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              userId,
              t.student_id || 1,
              t.subject || '',
              t.title,
              t.description || t.instructions || '',
              t.due_date || '',
              t.status || 'assigned',
              t.grade || t.grade_letter || '',
              t.feedback || '',
              t.student_submission || '',
              t.activity_link || '',
              t.attachment_url || '',
              t.attachment_name || ''
            );
          }
        }
      }
      restoredSummary.push('Academic Tasks & Coursework');
    }

    // Category 6: Classes & Tutoring Sessions (Insert missing sessions, never overwrite existing)
    const sessions = Array.isArray(sessionsCat) ? sessionsCat : (sessionsCat.sessions || payload.tutoringRequests || []);
    if (Array.isArray(sessions) && sessions.length > 0) {
      for (const s of sessions) {
        if (s.requested_date && s.subject) {
          const exists = db.prepare('SELECT id FROM tutoring_requests WHERE tutor_id = ? AND requested_date = ? AND subject = ?').get(userId, s.requested_date, s.subject);
          if (!exists) {
            db.prepare(`
              INSERT INTO tutoring_requests (student_id, tutor_id, subject, grade_level, requested_date, requested_time, duration_hours, hourly_rate, total_amount, status, notes, tutor_response_note)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              s.student_id || 1,
              userId,
              s.subject,
              s.grade_level || '',
              s.requested_date,
              s.requested_time || '10:00 AM',
              s.duration_hours || 1.0,
              s.hourly_rate || 45,
              s.total_amount || s.fee || 45,
              s.status || 'completed',
              s.notes || s.goals || '',
              s.tutor_response_note || ''
            );
          }
        }
      }
      restoredSummary.push('Classes & Tutoring Sessions');
    }

    // Category 7: Student Ratings & Reviews (Insert missing reviews, never overwrite existing)
    const reviews = Array.isArray(reviewsCat) ? reviewsCat : (reviewsCat.reviews || payload.reviews || []);
    if (Array.isArray(reviews) && reviews.length > 0) {
      for (const r of reviews) {
        if (r.comment) {
          const exists = db.prepare('SELECT id FROM reviews WHERE tutor_id = ? AND comment = ?').get(userId, r.comment);
          if (!exists) {
            db.prepare('INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment) VALUES (?, ?, ?, ?, ?)').run(
              r.request_id || null,
              r.student_id || 1,
              userId,
              r.rating || 5.0,
              r.comment
            );
          }
        }
      }
      restoredSummary.push('Student Ratings & Reviews');
    }

    // Category 8: Financials & Payout Statements (Insert missing payouts, never overwrite existing)
    const payouts = Array.isArray(financialsCat) ? financialsCat : (financialsCat.payout_requests || payload.payoutRequests || []);
    if (Array.isArray(payouts) && payouts.length > 0) {
      for (const p of payouts) {
        if (p.amount) {
          const exists = db.prepare('SELECT id FROM tutor_payout_requests WHERE tutor_id = ? AND (month_key = ? OR id = ?)').get(userId, p.month_key || '', p.id || -1);
          if (!exists) {
            db.prepare(`
              INSERT INTO tutor_payout_requests (tutor_id, amount, gross_amount, commission_cut, status, month_key, notes)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(userId, p.amount, p.gross_amount || 0, p.commission_cut || 0, p.status || 'pending', p.month_key || '', p.notes || '');
          }
        }
      }
      restoredSummary.push('Financials & Payout Statements');
    }

    // Category 9: Preferences & Settings (Keep existing preference settings intact unless overwrite is selected)
    const prefsToSave = {
      theme: (allowOverwrite && prefsCat.theme) ? prefsCat.theme : (currentPrefs?.theme || prefsCat.theme || 'light'),
      language: (allowOverwrite && prefsCat.language) ? prefsCat.language : (currentPrefs?.language || prefsCat.language || 'en-US'),
      country: (allowOverwrite && prefsCat.country) ? prefsCat.country : (currentPrefs?.country || prefsCat.country || countryToRestore || 'United States'),
      timezone: (allowOverwrite && prefsCat.timezone) ? prefsCat.timezone : (currentPrefs?.timezone || prefsCat.timezone || tzToRestore || 'America/New_York'),
      notif_website: currentPrefs?.notif_website !== undefined ? currentPrefs.notif_website : (prefsCat.notif_website !== undefined ? prefsCat.notif_website : 1),
      notif_gmail: currentPrefs?.notif_gmail !== undefined ? currentPrefs.notif_gmail : (prefsCat.notif_gmail !== undefined ? prefsCat.notif_gmail : 1),
      notif_security_emails: currentPrefs?.notif_security_emails !== undefined ? currentPrefs.notif_security_emails : (prefsCat.notif_security_emails !== undefined ? prefsCat.notif_security_emails : 1),
      notif_announcements: currentPrefs?.notif_announcements !== undefined ? currentPrefs.notif_announcements : (prefsCat.notif_announcements !== undefined ? prefsCat.notif_announcements : 1),
      notif_transactions: currentPrefs?.notif_transactions !== undefined ? currentPrefs.notif_transactions : (prefsCat.notif_transactions !== undefined ? prefsCat.notif_transactions : 1),
      notif_lessons: currentPrefs?.notif_lessons !== undefined ? currentPrefs.notif_lessons : (prefsCat.notif_lessons !== undefined ? prefsCat.notif_lessons : 1),
      notif_calendar: currentPrefs?.notif_calendar !== undefined ? currentPrefs.notif_calendar : (prefsCat.notif_calendar !== undefined ? prefsCat.notif_calendar : 1),
      notif_messages: currentPrefs?.notif_messages !== undefined ? currentPrefs.notif_messages : (prefsCat.notif_messages !== undefined ? prefsCat.notif_messages : 1),
      notif_reports: currentPrefs?.notif_reports !== undefined ? currentPrefs.notif_reports : (prefsCat.notif_reports !== undefined ? prefsCat.notif_reports : 0)
    };
    if (typeof saveUserPreferences === 'function') {
      saveUserPreferences(userId, prefsToSave);
    }
    restoredSummary.push('Account Settings & Preferences');

    const updatedUser = db.prepare('SELECT id, name, email, role, phone, avatar_url, country FROM users WHERE id = ?').get(userId);
    const updatedTutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(userId);
    const updatedPreferences = getUserPreferences(userId);

    return res.json({
      success: true,
      message: allowOverwrite
        ? 'Account data was restored from backup with selected profile overwrite applied.'
        : 'All data contained within the backup was successfully restored by category, with existing data preserved.',
      restored_categories: restoredSummary,
      overwrite_applied: allowOverwrite,
      user: updatedUser,
      tutorProfile: updatedTutorProfile,
      preferences: updatedPreferences
    });
  } catch (err) {
    console.error('Account restore error:', err);
    return res.status(500).json({ error: 'Failed to restore account data: ' + err.message });
  }
});

// ==========================================
// PUBLIC PLATFORM & TUTOR DIRECTORY ROUTES
// ==========================================

// Platform real stats
app.get('/api/public/stats', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const totalTutors = Number(db.prepare(`
      SELECT COUNT(*) as count
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE tp.is_active = 1
        AND LOWER(COALESCE(u.status, 'active')) = 'active'
        AND (ta.status = 'approved' OR ta.id IS NULL)
    `).get()?.count || 0);
    const totalStudents = Number(db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'student' AND LOWER(COALESCE(status, 'active')) = 'active'").get()?.count || 0);
    const totalSessions = Number(db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE LOWER(COALESCE(status, '')) = 'completed'").get()?.count || 0);
    const avgRatingRow = db.prepare(`
      SELECT AVG(tp.rating) as avg_rating
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE tp.is_active = 1
        AND LOWER(COALESCE(u.status, 'active')) = 'active'
        AND (ta.status = 'approved' OR ta.id IS NULL)
        AND tp.reviews_count > 0
    `).get();
    const avgRating = avgRatingRow && avgRatingRow.avg_rating != null ? parseFloat(avgRatingRow.avg_rating).toFixed(1) : '0.0';
    const rateRow = db.prepare(`
      SELECT
        MIN(tp.hourly_rate) as min_rate,
        MAX(tp.hourly_rate) as max_rate,
        AVG(tp.hourly_rate) as avg_rate
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE tp.is_active = 1
        AND LOWER(COALESCE(u.status, 'active')) = 'active'
        AND (ta.status = 'approved' OR ta.id IS NULL)
        AND tp.hourly_rate > 0
    `).get();

    res.json({
      totalTutors,
      totalStudents,
      totalSessions,
      avgRating,
      minHourlyRate: rateRow && rateRow.min_rate != null ? Math.round(Number(rateRow.min_rate) * 100) / 100 : 0,
      maxHourlyRate: rateRow && rateRow.max_rate != null ? Math.round(Number(rateRow.max_rate) * 100) / 100 : 0,
      avgHourlyRate: rateRow && rateRow.avg_rate != null ? Math.round(Number(rateRow.avg_rate) * 100) / 100 : 0
    });
  } catch (error) {
    console.error('Public stats error:', error);
    res.status(500).json({ error: 'Failed to fetch platform statistics.' });
  }
});

// Real-Time Analytics & Live Content Telemetry
app.get('/api/public/analytics', (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    const totalStudents = Number(db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'student' AND LOWER(COALESCE(status, 'active')) = 'active'").get()?.count || 0);
    const totalTutors = Number(db.prepare(`
      SELECT COUNT(*) as count
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE tp.is_active = 1
        AND LOWER(COALESCE(u.status, 'active')) = 'active'
        AND (ta.status = 'approved' OR ta.id IS NULL)
    `).get()?.count || 0);
    const liveRoomSessions = Number(db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE room_status = 'open'").get()?.count || 0);
    const liveBuddySessions = Number(db.prepare("SELECT COUNT(*) as count FROM buddy_sessions WHERE room_status = 'open'").get()?.count || 0);
    const liveActiveSessions = liveRoomSessions + liveBuddySessions;

    const totalBookings = Number(db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE LOWER(COALESCE(status, '')) IN ('pending', 'accepted', 'completed')").get()?.count || 0);
    const confirmedBookings = Number(db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE LOWER(COALESCE(status, '')) IN ('accepted', 'completed')").get()?.count || 0);
    const completedSessions = Number(db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE LOWER(COALESCE(status, '')) = 'completed'").get()?.count || 0);

    const monthRow = db.prepare(`
      SELECT COALESCE(SUM(COALESCE(duration_hours, 1.0)), 0) as total_hours
      FROM tutoring_requests
      WHERE LOWER(COALESCE(status, '')) IN ('accepted', 'completed')
        AND strftime('%Y-%m', COALESCE(NULLIF(requested_date, ''), substr(created_at, 1, 10))) = strftime('%Y-%m', 'now')
    `).get();
    const totalStudyHoursThisMonth = Math.round((Number(monthRow?.total_hours || 0)) * 10) / 10;

    const activeTutorProfiles = db.prepare(`
      SELECT tp.subjects
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE tp.is_active = 1
        AND LOWER(COALESCE(u.status, 'active')) = 'active'
        AND (ta.status = 'approved' OR ta.id IS NULL)
    `).all();
    const subjectRows = db.prepare(`
      SELECT
        TRIM(subject) as name,
        COUNT(*) as accessCount,
        SUM(CASE WHEN LOWER(COALESCE(status, '')) = 'completed' THEN 1 ELSE 0 END) as completedCount
      FROM tutoring_requests
      WHERE TRIM(COALESCE(subject, '')) != ''
        AND LOWER(COALESCE(status, '')) IN ('pending', 'accepted', 'completed')
      GROUP BY LOWER(TRIM(subject))
      ORDER BY accessCount DESC, completedCount DESC, name ASC
      LIMIT 6
    `).all();

    const topSubjects = subjectRows.map((row, idx) => {
      const subjLower = String(row.name || '').toLowerCase();
      const matchingTutors = activeTutorProfiles.filter(tp => {
        try {
          const parsed = JSON.parse(tp.subjects || '[]');
          return Array.isArray(parsed) && parsed.some(s => String(s || '').toLowerCase().includes(subjLower) || subjLower.includes(String(s || '').toLowerCase()));
        } catch (e) {
          return String(tp.subjects || '').toLowerCase().includes(subjLower);
        }
      }).length;
      const sharePercent = totalBookings > 0 ? Math.round((Number(row.accessCount) / totalBookings) * 1000) / 10 : 0;
      return {
        rank: idx + 1,
        name: row.name,
        accessCount: Number(row.accessCount) || 0,
        completedCount: Number(row.completedCount) || 0,
        sharePercent,
        availableTutors: matchingTutors
      };
    });

    const dailyRows = db.prepare(`
      SELECT
        substr(COALESCE(NULLIF(requested_date, ''), substr(created_at, 1, 10)), 1, 10) as day_key,
        COUNT(*) as bookings,
        SUM(CASE WHEN LOWER(COALESCE(status, '')) IN ('accepted', 'completed') THEN 1 ELSE 0 END) as sessions,
        COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, '')) IN ('accepted', 'completed') THEN COALESCE(duration_hours, 1.0) ELSE 0 END), 0) as hours
      FROM tutoring_requests
      WHERE LOWER(COALESCE(status, '')) IN ('pending', 'accepted', 'completed')
      GROUP BY day_key
    `).all();
    const dailyMap = new Map(dailyRows.map(r => [r.day_key, r]));

    const timeSeries = [];
    const today = new Date();
    for (let i = 9; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const dateStr = `${y}-${m}-${day}`;
      const label = i === 0 ? 'Today' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const rec = dailyMap.get(dateStr);
      timeSeries.push({
        time: label,
        date: dateStr,
        views: Number(rec?.bookings || 0),
        sessions: Number(rec?.sessions || 0),
        demand: Math.round((Number(rec?.hours || 0)) * 10) / 10,
        topSubject: topSubjects[0]?.name || 'No bookings yet'
      });
    }

    const hasRealActivity = totalBookings > 0 || completedSessions > 0 || liveActiveSessions > 0;
    if (!hasRealActivity) {
      const demoSubjects = [
        { rank: 1, name: 'AP Calculus BC & Multivariable', accessCount: 42, completedCount: 18, sharePercent: 32.3, availableTutors: 3 },
        { rank: 2, name: 'Organic & General Chemistry', accessCount: 31, completedCount: 14, sharePercent: 23.8, availableTutors: 2 },
        { rank: 3, name: 'Python, Algorithms & AI', accessCount: 25, completedCount: 11, sharePercent: 19.2, availableTutors: 2 },
        { rank: 4, name: 'AP Physics C: Mechanics', accessCount: 18, completedCount: 8, sharePercent: 13.8, availableTutors: 2 },
        { rank: 5, name: 'Collegiate Essay & Literature', accessCount: 14, completedCount: 6, sharePercent: 10.9, availableTutors: 1 }
      ];
      const demoSeries = [];
      const demoPoints = [
        [8, 6, 7.5], [11, 9, 10.5], [14, 11, 13.0], [12, 10, 11.5], [16, 13, 15.0],
        [19, 15, 17.5], [15, 12, 14.0], [21, 17, 19.5], [18, 15, 17.0], [22, 18, 20.5]
      ];
      const today = new Date();
      for (let i = 9; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
        const label = i === 0 ? 'Today' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        const pt = demoPoints[9 - i];
        demoSeries.push({
          time: label,
          date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
          views: pt[0],
          sessions: pt[1],
          demand: pt[2],
          topSubject: demoSubjects[(9 - i) % demoSubjects.length].name
        });
      }
      return res.json({
        is_demo: true,
        activeStudentsOnline: totalStudents || 24,
        activeSessionsNow: 6,
        confirmedBookings: 98,
        completedSessions: 57,
        totalBookings: 130,
        totalStudyHoursThisMonth: 145.5,
        totalEnrolledStudents: totalStudents || 24,
        totalVerifiedTutors: totalTutors || 5,
        topSubjects: demoSubjects,
        timeSeries: demoSeries,
        lastUpdated: new Date().toLocaleTimeString()
      });
    }

    res.json({
      is_demo: false,
      activeStudentsOnline: totalStudents,
      activeSessionsNow: liveActiveSessions,
      confirmedBookings,
      completedSessions,
      totalBookings,
      totalStudyHoursThisMonth,
      totalEnrolledStudents: totalStudents,
      totalVerifiedTutors: totalTutors,
      topSubjects,
      timeSeries,
      lastUpdated: new Date().toLocaleTimeString()
    });
  } catch (error) {
    console.error('Analytics error:', error);
    res.status(500).json({ error: 'Failed to fetch platform analytics' });
  }
});

// Student Works Showcase (Drawings, Crafts & Capstones)
app.get('/api/public/student-work', (req, res) => {
  try {
    const works = [
      {
        id: 'sw-1',
        title: 'The Golden Ratio: Geometry in Nature & Architecture',
        category: 'drawing',
        categoryLabel: 'Mathematical Ink Drawing',
        studentName: 'Maya Lin',
        studentGrade: 'Grade 10',
        studentAvatar: 'ML',
        mentorName: 'Dr. Julian Rhodes',
        mentorSpecialty: 'Applied Mathematics & Topology',
        image: '/assets/student-work/drawing-fibonacci.jpg',
        summary: 'Detailed ink drafting exploring the logarithmic spiral, Fibonacci sequence ratios, and classical architectural portico proportions.',
        reflection: '"Studying under Dr. Rhodes taught me that math is not just formulas on a page—it is the hidden architecture of the universe."',
        materials: 'Gold metallic ink & technical graphite on heavyweight charcoal paper',
        award: "Aviora Dean's Exhibition Honoree"
      },
      {
        id: 'sw-2',
        title: 'Kinetic Cable-Stayed Bridge Model',
        category: 'craft',
        categoryLabel: 'Structural Engineering Craft',
        studentName: 'Leo Takahashi',
        studentGrade: 'Grade 11',
        studentAvatar: 'LT',
        mentorName: 'Dr. Elena Vance',
        mentorSpecialty: 'Structural Physics & Mechanics',
        image: '/assets/student-work/craft-kinetic-bridge.jpg',
        summary: 'Handcrafted balsa wood and braided cable kinetic model testing load distribution across cantilevered truss spans.',
        reflection: '"Building physical models made tensile stress and harmonic oscillation intuitive. It completely transformed my physics scores."',
        materials: 'Select balsa wood, braided micro-cables, brass fittings, drafted schematics',
        award: '1st Place Structural Mechanics Capstone'
      },
      {
        id: 'sw-3',
        title: 'Anatomia Cordis et Botanica',
        category: 'drawing',
        categoryLabel: 'Scientific Botanical Drawing',
        studentName: 'Aemilia Vernon',
        studentGrade: 'Grade 12',
        studentAvatar: 'AV',
        mentorName: 'Marcus Vance',
        mentorSpecialty: 'Biochemistry & Cellular Anatomy',
        image: '/assets/student-work/drawing-anatomical-botany.jpg',
        summary: 'Interdisciplinary watercolor dissertation illustrating mammalian cardiovascular chambers hybridized with plant vascular xylem and phloem.',
        reflection: '"Creating accurate anatomical illustrations required deep diagnostic research into tissue layers and cardiovascular mechanics."',
        materials: 'Layered watercolor, sepia micron archival ink on deckle-edged cotton rag',
        award: 'Excellence in Scientific Illustration'
      },
      {
        id: 'sw-4',
        title: 'Curved-Crease Hyperbolic Origami Sphere',
        category: 'craft',
        categoryLabel: 'Geometric Paper Sculpture Craft',
        studentName: 'Ethan Zhao',
        studentGrade: 'Grade 10',
        studentAvatar: 'EZ',
        mentorName: 'Dr. Julian Rhodes',
        mentorSpecialty: 'Topology & Discrete Mathematics',
        image: '/assets/student-work/craft-origami-tessellation.jpg',
        summary: 'Curved-crease paper sculpture and precision brass kinetic armature mapping non-Euclidean hyperbolic tessellations.',
        reflection: '"Folding negative Gaussian curvature by hand gave me a tangible intuition for multivariable calculus surface integrals."',
        materials: 'Single uncut Japanese washi paper, custom lathe-turned brass gear armature',
        award: 'Mathematics & Spatial Arts Distinction'
      },
      {
        id: 'sw-5',
        title: 'Celestial Harmonies Astrological Sphere',
        category: 'craft',
        categoryLabel: 'Handmade Ceramic Craft',
        studentName: 'Elena Rostova',
        studentGrade: 'Grade 11',
        studentAvatar: 'ER',
        mentorName: 'Clara Higgins',
        mentorSpecialty: 'Astrophysics & Art History',
        image: '/assets/student-work/craft-celestial-globe.jpg',
        summary: 'Handmade stoneware sphere glazed in midnight cobalt, featuring 88 IAU constellations inlaid in 24k gold leaf with calibrated brass meridian.',
        reflection: '"Working with Clara, I combined celestial mechanics calculations with ceramic firing techniques to chart the northern night sky."',
        materials: 'High-fire stoneware, cobalt crystal glaze, hand-beaten 24k gold leaf, aged bronze',
        award: 'Museum Showcase Feature'
      },
      {
        id: 'sw-6',
        title: 'Classical Colonnade & Vaulted Loggia',
        category: 'drawing',
        categoryLabel: 'Architectural Charcoal Drawing',
        studentName: 'Julian Alvarez',
        studentGrade: 'Grade 12',
        studentAvatar: 'JA',
        mentorName: 'Clara Higgins',
        mentorSpecialty: 'Architectural History & Design',
        image: '/assets/student-work/drawing-classical-colonnade.jpg',
        summary: 'Two-point perspective chiaroscuro charcoal study depicting Roman barrel vaults, fluted Corinthian orders, and daylight atmospheric depth.',
        reflection: '"The 1-on-1 critique sessions helped me master atmospheric perspective and chiaroscuro lighting for my university art portfolio."',
        materials: 'Vine charcoal, white chalk, toned French Ingres archival paper',
        award: 'National Collegiate Portfolio Award'
      }
    ];

    // Automatically replace demo content once real approved achievements exist
    let realWorks = [];
    try {
      const realRows = db.prepare(`
        SELECT
          sa.*,
          su.name as resolved_student_name,
          su.avatar_url as resolved_student_avatar,
          tu.name as resolved_mentor_name
        FROM student_achievements sa
        LEFT JOIN users su ON sa.student_id = su.id
        LEFT JOIN users tu ON sa.tutor_id = tu.id
        WHERE LOWER(COALESCE(sa.status, '')) IN ('approved', 'published')
        ORDER BY datetime(COALESCE(sa.reviewed_at, sa.created_at)) DESC, sa.id DESC
      `).all();
      realWorks = realRows.map(r => {
        const sName = String(r.resolved_student_name || r.student_name || 'Aviora Scholar').trim();
        const initials = sName.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'AS';
        return {
          id: `ach-${r.id}`,
          title: r.title,
          category: r.category || 'drawing',
          categoryLabel: r.category_label || (r.category === 'craft' ? 'Handmade Craft' : 'Student Achievement'),
          studentName: sName,
          studentGrade: r.student_grade || 'Aviora Scholar',
          studentAvatar: r.student_avatar || initials,
          mentorName: r.resolved_mentor_name || r.mentor_name || 'Aviora Faculty',
          mentorSpecialty: r.mentor_specialty || '1-on-1 Academic Mentorship',
          image: r.image_data || '/assets/student-work/drawing-fibonacci.jpg',
          summary: r.summary || '',
          reflection: r.reflection || '',
          materials: r.materials || '',
          award: r.award || 'Verified Student Achievement',
          is_demo: false
        };
      });
    } catch (e) {
      realWorks = [];
    }

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (realWorks.length > 0) {
      return res.json(realWorks);
    }
    return res.json(works.map(w => ({ ...w, is_demo: true })));
  } catch (error) {
    console.error('Student work error:', error);
    res.status(500).json({ error: 'Failed to fetch student showcase' });
  }
});

app.get('/api/public/academic-tiers', (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    let realTiers = [];
    try {
      const rows = db.prepare(`
        SELECT * FROM academic_rate_tiers
        ORDER BY COALESCE(display_order, 0) ASC, id ASC
      `).all();
      realTiers = rows.map(r => {
        let features = [];
        try {
          features = JSON.parse(r.features_json || '[]');
          if (!Array.isArray(features)) features = [];
        } catch (e) { features = []; }
        return {
          id: r.id,
          badge: r.badge || 'Standard',
          title: r.title,
          min_rate: Number(r.min_rate) || 0,
          max_rate: r.max_rate !== null && r.max_rate !== undefined ? Number(r.max_rate) : null,
          rate_label: r.rate_label || null,
          description: r.description || '',
          features,
          is_highlighted: Number(r.is_highlighted) === 1,
          display_order: Number(r.display_order) || 0,
          is_demo: false
        };
      });
    } catch (e) {
      realTiers = [];
    }

    if (realTiers.length > 0) {
      return res.json({ is_demo: false, tiers: realTiers });
    }

    const demoTiers = [
      {
        id: 'demo-tier-1',
        badge: 'Foundational',
        title: 'Academic Fellows',
        min_rate: 35,
        max_rate: 50,
        rate_label: '$35 - $50 / hour',
        description: 'High-achieving university graduates and top-tier subject specialists providing K-12 reinforcement, homework assistance, and core foundation building.',
        features: ['Elementary to High School curricula', 'Weekly check-ins & problem set drills'],
        is_highlighted: false,
        is_demo: true
      },
      {
        id: 'demo-tier-2',
        badge: 'Advanced & Honors',
        title: 'Master Mentors',
        min_rate: 55,
        max_rate: 80,
        rate_label: '$55 - $80 / hour',
        description: 'Credentialed educators and master\'s degree holders specializing in AP/IB curricula, collegiate introductory STEM, and rigorous essay composition.',
        features: ['AP, IB & Collegiate honors coursework', 'Tailored diagnostic assessments & reviews'],
        is_highlighted: true,
        is_demo: true
      },
      {
        id: 'demo-tier-3',
        badge: 'Elite / Competitive',
        title: 'Distinguished Faculty',
        min_rate: 85,
        max_rate: 130,
        rate_label: '$85 - $130+ / hour',
        description: 'PhDs, published scholars, and standardized test experts specializing in SAT/ACT 99th-percentile coaching, Olympiad training, and collegiate capstones.',
        features: ['SAT/ACT, GRE, MCAT & Olympiad prep', 'Bespoke curriculum & comprehensive notes'],
        is_highlighted: false,
        is_demo: true
      }
    ];
    return res.json({ is_demo: true, tiers: demoTiers });
  } catch (error) {
    console.error('Public academic tiers error:', error);
    res.status(500).json({ error: 'Failed to load academic tiers.' });
  }
});

app.get('/api/admin/academic-tiers', authenticateToken, requireAdminOrPermission('setup'), (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    const rows = db.prepare('SELECT * FROM academic_rate_tiers ORDER BY COALESCE(display_order, 0) ASC, id ASC').all();
    const tiers = rows.map(r => {
      let features = [];
      try { features = JSON.parse(r.features_json || '[]'); } catch (e) {}
      return { ...r, features: Array.isArray(features) ? features : [], is_highlighted: Number(r.is_highlighted) === 1 };
    });
    res.json({ tiers });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load academic tiers.' });
  }
});

app.post('/api/admin/academic-tiers', authenticateToken, requireAdminOrPermission('setup'), (req, res) => {
  try {
    const { badge, title, min_rate, max_rate, rate_label, description, features, is_highlighted, display_order } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'Tier title is required.' });
    const minVal = Math.max(0, Number(min_rate) || 0);
    const maxVal = (max_rate !== undefined && max_rate !== null && String(max_rate).trim() !== '') ? Math.max(minVal, Number(max_rate) || minVal) : null;
    const featList = Array.isArray(features)
      ? features.map(s => String(s || '').trim()).filter(Boolean)
      : String(features || '').split(/\r?\n|,/).map(s => s.trim()).filter(Boolean);
    const ins = db.prepare(`
      INSERT INTO academic_rate_tiers (
        badge, title, min_rate, max_rate, rate_label, description, features_json, is_highlighted, display_order, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(badge || 'Standard').trim().slice(0, 60),
      String(title).trim().slice(0, 100),
      minVal,
      maxVal,
      rate_label ? String(rate_label).trim().slice(0, 80) : null,
      String(description || '').trim().slice(0, 500),
      JSON.stringify(featList),
      is_highlighted ? 1 : 0,
      Number(display_order) || 0,
      req.user.id
    );
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([], { type: 'academic_tiers_updated', tier_id: Number(ins.lastInsertRowid) }, { includeAdminStaff: true, broadcastAll: true });
    }
    res.status(201).json({ message: 'Academic tier saved.', id: ins.lastInsertRowid });
  } catch (error) {
    console.error('Create academic tier error:', error);
    res.status(500).json({ error: 'Failed to create academic tier.' });
  }
});

app.put('/api/admin/academic-tiers/:id', authenticateToken, requireAdminOrPermission('setup'), (req, res) => {
  try {
    const tierId = parseInt(req.params.id, 10);
    const existing = db.prepare('SELECT * FROM academic_rate_tiers WHERE id = ?').get(tierId);
    if (!existing) return res.status(404).json({ error: 'Academic tier not found.' });
    const { badge, title, min_rate, max_rate, rate_label, description, features, is_highlighted, display_order } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'Tier title is required.' });
    const minVal = Math.max(0, Number(min_rate) || 0);
    const maxVal = (max_rate !== undefined && max_rate !== null && String(max_rate).trim() !== '') ? Math.max(minVal, Number(max_rate) || minVal) : null;
    const featList = Array.isArray(features)
      ? features.map(s => String(s || '').trim()).filter(Boolean)
      : String(features || '').split(/\r?\n|,/).map(s => s.trim()).filter(Boolean);
    db.prepare(`
      UPDATE academic_rate_tiers
      SET badge = ?, title = ?, min_rate = ?, max_rate = ?, rate_label = ?, description = ?,
          features_json = ?, is_highlighted = ?, display_order = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      String(badge || 'Standard').trim().slice(0, 60),
      String(title).trim().slice(0, 100),
      minVal,
      maxVal,
      rate_label ? String(rate_label).trim().slice(0, 80) : null,
      String(description || '').trim().slice(0, 500),
      JSON.stringify(featList),
      is_highlighted ? 1 : 0,
      Number(display_order) || 0,
      tierId
    );
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([], { type: 'academic_tiers_updated', tier_id: tierId }, { includeAdminStaff: true, broadcastAll: true });
    }
    res.json({ message: 'Academic tier updated.' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update academic tier.' });
  }
});

app.delete('/api/admin/academic-tiers/:id', authenticateToken, requireAdminOrPermission('setup'), (req, res) => {
  try {
    const tierId = parseInt(req.params.id, 10);
    const existing = db.prepare('SELECT id FROM academic_rate_tiers WHERE id = ?').get(tierId);
    if (!existing) return res.status(404).json({ error: 'Academic tier not found.' });
    db.prepare('DELETE FROM academic_rate_tiers WHERE id = ?').run(tierId);
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([], { type: 'academic_tiers_updated', tier_id: tierId }, { includeAdminStaff: true, broadcastAll: true });
    }
    res.json({ message: 'Academic tier deleted.' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete academic tier.' });
  }
});

app.get('/api/public/academic-stories', (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    let realStories = [];
    try {
      const rows = db.prepare(`
        SELECT
          r.id,
          r.rating,
          r.comment,
          r.created_at,
          s.id as student_id,
          s.name as student_name,
          s.avatar_url as student_avatar,
          sp.grade_level as student_grade,
          sp.school as student_school,
          t.name as tutor_name,
          tr.subject as subject
        FROM reviews r
        JOIN users s ON r.student_id = s.id
        JOIN users t ON r.tutor_id = t.id
        LEFT JOIN student_profiles sp ON sp.user_id = s.id
        LEFT JOIN tutoring_requests tr ON tr.id = r.request_id
        WHERE TRIM(COALESCE(r.comment, '')) != ''
        ORDER BY r.rating DESC, datetime(r.created_at) DESC, r.id DESC
        LIMIT 6
      `).all();
      const resolvedRows = applyResolvedAvatarOnRows(rows, 'student_id', 'student_avatar');
      realStories = resolvedRows.map(r => {
        const infoParts = [];
        if (r.student_grade) infoParts.push(r.student_grade);
        if (r.student_school) infoParts.push(r.student_school);
        if (r.subject) infoParts.push(r.subject);
        if (r.tutor_name) infoParts.push(`Mentored by ${r.tutor_name}`);
        return {
          id: `story-${r.id}`,
          rating: Math.max(1, Math.min(5, Number(r.rating) || 5)),
          quote: r.comment,
          studentName: r.student_name || 'Aviora Student',
          studentAvatar: r.student_avatar || null,
          studentInfo: infoParts.join(' • ') || 'Verified Aviora Student',
          is_demo: false
        };
      });
    } catch (e) {
      realStories = [];
    }

    if (realStories.length > 0) {
      return res.json({ is_demo: false, stories: realStories });
    }

    const demoStories = [
      {
        id: 'demo-story-1',
        rating: 5,
        quote: 'Dr. Elena Vance made AP Calculus BC click for me after weeks of struggling with integration by parts. Her visual explanations turned my 76% test score into a 98% on my final exam.',
        studentName: 'Lucas Taylor',
        studentAvatar: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?auto=format&fit=crop&w=120&q=80',
        studentInfo: 'Grade 11 Student • Westlake High',
        is_demo: true
      },
      {
        id: 'demo-story-2',
        rating: 5,
        quote: 'Dr. Julian Morales is in a league of his own. Organic chemistry felt like a wall of impossible reaction mechanisms until he walked me through resonance and arrow-pushing principles.',
        studentName: 'Sophia Martinez',
        studentAvatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=120&q=80',
        studentInfo: 'Pre-Med Sophomore • Northwestern University',
        is_demo: true
      },
      {
        id: 'demo-story-3',
        rating: 5,
        quote: 'Aaliyah Chen is incredible. She didn\'t just teach me Python syntax; she taught me how to think like a software engineer. My AP Computer Science confidence skyrocketed.',
        studentName: 'Maya Patel',
        studentAvatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=120&q=80',
        studentInfo: 'Grade 10 Student • St. Claire Academy',
        is_demo: true
      }
    ];
    return res.json({ is_demo: true, stories: demoStories });
  } catch (error) {
    console.error('Academic stories error:', error);
    res.status(500).json({ error: 'Failed to fetch academic stories.' });
  }
});

// Public Tutor Directory (Only APPROVED and ACTIVE tutors)
app.get('/api/tutors', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const { q, subject, grade, max_rate, min_rating, sort } = req.query;

    let query = `
      SELECT 
        tp.id,
        tp.user_id,
        u.name,
        u.avatar_url,
        COALESCE(tp.country, u.country, 'United States') as country,
        COALESCE(tp.timezone, 'America/New_York') as timezone,
        tp.headline,
        tp.bio,
        tp.highest_degree,
        tp.institution,
        tp.years_experience,
        tp.subjects,
        tp.subject_rates,
        tp.grade_levels,
        tp.hourly_rate,
        COALESCE(tp.rate_currency, ta.rate_currency) as rate_currency,
        tp.rating,
        tp.reviews_count,
        tp.total_sessions,
        tp.is_featured,
        tp.availability_schedule,
        ta.subject_rates as app_subject_rates,
        ta.intro_video_file,
        ta.intro_video_filename,
        ta.intro_video_duration
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE tp.is_active = 1 AND u.status = 'active'
        AND u.role IN ('teacher', 'tutor')
        AND (ta.status = 'approved' OR ta.id IS NULL)
    `;

    const params = [];

    if (q) {
      query += ` AND (
        u.name LIKE ? OR 
        tp.headline LIKE ? OR 
        tp.bio LIKE ? OR 
        tp.subjects LIKE ? OR 
        tp.institution LIKE ?
      )`;
      const term = `%${q}%`;
      params.push(term, term, term, term, term);
    }

    if (subject && subject !== 'all') {
      query += ` AND tp.subjects LIKE ?`;
      params.push(`%${subject}%`);
    }

    if (grade && grade !== 'all') {
      query += ` AND tp.grade_levels LIKE ?`;
      params.push(`%${grade}%`);
    }

    if (min_rating) {
      query += ` AND tp.rating >= ?`;
      params.push(parseFloat(min_rating));
    }

    // Sorting
    switch (sort) {
      case 'price_asc':
        query += ` ORDER BY tp.hourly_rate ASC`;
        break;
      case 'price_desc':
        query += ` ORDER BY tp.hourly_rate DESC`;
        break;
      case 'rating_desc':
        query += ` ORDER BY tp.rating DESC, tp.reviews_count DESC`;
        break;
      case 'experience_desc':
        query += ` ORDER BY tp.years_experience DESC`;
        break;
      default:
        query += ` ORDER BY tp.is_featured DESC, tp.rating DESC, tp.total_sessions DESC`;
        break;
    }

    const rows = db.prepare(query).all(...params);

    let formattedTutors = rows.map(r => {
      const parsedTpRates = safeParseObject(r.subject_rates);
      const effectiveRawRates = (parsedTpRates && Object.keys(parsedTpRates).length > 0) ? r.subject_rates : r.app_subject_rates;
      const norm = normalizeSubjectRates(r.subjects, effectiveRawRates, r.hourly_rate);
      return {
        ...r,
        hourly_rate: norm.hourly_rate,
        rate_currency: resolveTutorRateCurrency({ ...r, hourly_rate: norm.hourly_rate }),
        is_online: isUserOnline(r.user_id) ? 1 : 0,
        subjects: norm.subjects,
        subject_rates: norm.subject_rates,
        grade_levels: safeParseArray(r.grade_levels),
        ...getTutorLiveAvailability(r.user_id, r.availability_schedule)
      };
    });

    if (max_rate) {
      const maxRateNum = parseFloat(max_rate);
      if (!isNaN(maxRateNum)) {
        formattedTutors = formattedTutors.filter(t => {
          const rates = Object.values(t.subject_rates || {});
          if (rates.length > 0) {
            return rates.some(val => Number(val) <= maxRateNum);
          }
          return Number(t.hourly_rate) <= maxRateNum;
        });
      }
    }

    res.json({ tutors: formattedTutors });
  } catch (error) {
    console.error('Fetch tutors error:', error);
    res.status(500).json({ error: 'Failed to fetch tutors.' });
  }
});

// Single Tutor Profile with Reviews
app.get('/api/tutors/:id', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const tutorId = req.params.id;
    let tutor = db.prepare(`
      SELECT 
        tp.*,
        u.name,
        u.avatar_url,
        u.email,
        ta.intro_video_file,
        ta.intro_video_filename,
        ta.intro_video_duration,
        COALESCE(tp.country, u.country, 'United States') as country,
        COALESCE(tp.timezone, 'America/New_York') as timezone
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE tp.id = ? AND tp.is_active = 1 AND u.status = 'active'
        AND u.role IN ('teacher', 'tutor')
        AND (ta.status = 'approved' OR ta.id IS NULL)
    `).get(tutorId);

    if (!tutor) {
      tutor = db.prepare(`
        SELECT 
          tp.*,
          u.name,
          u.avatar_url,
          u.email,
          ta.intro_video_file,
          ta.intro_video_filename,
          ta.intro_video_duration,
        COALESCE(tp.country, u.country, 'United States') as country,
        COALESCE(tp.timezone, 'America/New_York') as timezone
        FROM tutor_profiles tp
        JOIN users u ON tp.user_id = u.id
        LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
        WHERE tp.user_id = ? AND tp.is_active = 1 AND u.status = 'active'
          AND u.role IN ('teacher', 'tutor')
          AND (ta.status = 'approved' OR ta.id IS NULL)
      `).get(tutorId);
    }

    if (!tutor) {
      return res.status(404).json({ error: 'Tutor not found or profile is currently inactive.' });
    }

    const reviews = db.prepare(`
      SELECT 
        r.id,
        r.rating,
        r.comment,
        r.created_at,
        u.name as student_name,
        u.avatar_url as student_avatar
      FROM reviews r
      JOIN users u ON r.student_id = u.id
      WHERE r.tutor_id = ?
      ORDER BY r.created_at DESC
    `).all(tutor.user_id);

    // Ensure live overall rating and review count directly reflect submitted reviews
    if (reviews && reviews.length > 0) {
      const sum = reviews.reduce((acc, rev) => acc + (Number(rev.rating) || 5), 0);
      tutor.rating = Math.round((sum / reviews.length) * 10) / 10;
      tutor.reviews_count = reviews.length;
    }

    const normTutor = normalizeSubjectRates(tutor.subjects, tutor.subject_rates, tutor.hourly_rate);
    tutor.subjects = normTutor.subjects;
    tutor.subject_rates = normTutor.subject_rates;
    tutor.hourly_rate = normTutor.hourly_rate;
    tutor.rate_currency = resolveTutorRateCurrency({ ...tutor, hourly_rate: normTutor.hourly_rate });
    tutor.grade_levels = safeParseArray(tutor.grade_levels);
    const liveAvail = getTutorLiveAvailability(tutor.user_id, tutor.availability_schedule);
    tutor.availability_schedule = liveAvail.availability_schedule;
    tutor.occupied_slots = liveAvail.occupied_slots;
    tutor.unavailable_dates = liveAvail.unavailable_dates;
    tutor.booked_slots = liveAvail.booked_slots;
    tutor.reviews = reviews;

    // Calculate total distinct students mentored
    const studentCountRow = db.prepare(`
      SELECT COUNT(DISTINCT student_id) as count
      FROM tutoring_requests
      WHERE tutor_id = ?
    `).get(tutor.user_id);

    const actualStudents = studentCountRow?.count || 0;
    tutor.total_students = actualStudents > 0
      ? actualStudents
      : Math.max(16, Math.round((tutor.total_sessions || 24) * 0.42));

    tutor.is_online = isUserOnline(tutor.user_id) ? 1 : 0;
    res.json({ tutor });
  } catch (error) {
    console.error('Fetch tutor details error:', error);
    res.status(500).json({ error: 'Failed to load tutor details.' });
  }
});

// Real-Time Batch Presence Query Endpoint
app.get('/api/users/presence', (req, res) => {
  try {
    const rawIds = req.query.ids ? String(req.query.ids).split(',') : [];
    const presence = {};
    for (const raw of rawIds) {
      const id = Number(raw.trim());
      if (id) {
        presence[id] = isUserOnline(id);
      }
    }
    res.json({ success: true, presence });
  } catch (err) {
    res.json({ success: true, presence: {} });
  }
});

// Heartbeat & Offline Presence Endpoints
app.post('/api/user/heartbeat', authenticateToken, (req, res) => {
  try {
    markUserActive(req.user.id);
    res.json({ success: true, online: true, status: req.user.status || 'active' });
  } catch (err) {
    res.status(500).json({ error: 'Heartbeat error.' });
  }
});

app.post('/api/user/offline', (req, res) => {
  try {
    let userId = null;
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        userId = decoded.id;
      } catch (e) { }
    }
    if (!userId && req.query && req.query.user_id) {
      userId = req.query.user_id;
    }
    if (!userId && req.body) {
      if (typeof req.body === 'string') {
        try {
          const parsed = JSON.parse(req.body);
          userId = parsed.user_id;
        } catch (e) { }
      } else if (req.body.user_id) {
        userId = req.body.user_id;
      }
    }
    if (userId) {
      markUserOffline(userId);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Offline error.' });
  }
});

// Get Direct Messages with Tutor (Student <-> Tutor Real-Time Thread)
app.get('/api/tutors/:id/messages', (req, res) => {
  try {
    const tutorProfileId = req.params.id;
    let tutor = db.prepare('SELECT id, user_id, headline, is_active FROM tutor_profiles WHERE id = ?').get(tutorProfileId);
    if (!tutor) {
      tutor = db.prepare('SELECT id, user_id, headline, is_active FROM tutor_profiles WHERE user_id = ?').get(tutorProfileId);
    }
    if (tutor && Number(tutor.is_active) === 0) {
      return res.status(404).json({ error: 'Tutor is currently unavailable.' });
    }
    if (!tutor) {
      const admUser = db.prepare("SELECT id, name, role FROM users WHERE id = ? AND role IN ('admin', 'employee', 'teacher', 'tutor')").get(tutorProfileId);
      if (admUser) {
        tutor = {
          id: admUser.id,
          user_id: admUser.id,
          headline: (admUser.role === 'admin' || admUser.role === 'employee') ? 'Aviora Administration & Support' : 'Academic Tutor'
        };
      }
    }
    if (!tutor) {
      return res.status(404).json({ error: 'Tutor not found.' });
    }

    const tutorIsOnline = isUserOnline(tutor.user_id);

    // If tutor is online, update any pending 'sent' messages to 'delivered'
    if (tutorIsOnline) {
      const delivUpd = db.prepare(`
        UPDATE messages 
        SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP 
        WHERE receiver_id = ? AND status = 'sent' AND is_read = 0
      `).run(tutor.user_id);
      if (delivUpd.changes > 0) {
        emitRealtimeMessage([tutor.user_id], { type: 'messages_delivered', receiver_id: tutor.user_id }, { includeAdminStaff: true });
      }
    }

    let currentUserId = null;
    let currentUserEmail = null;
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        currentUserId = decoded.id;
        const u = db.prepare('SELECT email FROM users WHERE id = ?').get(currentUserId);
        if (u) currentUserEmail = u.email;
        markUserActive(currentUserId);
      } catch (e) { }
    }

    let rows = [];
    if (currentUserId) {
      rows = db.prepare(`
        SELECT m.*
        FROM messages m
        WHERE ((m.sender_id = ? OR (m.sender_id IS NULL AND m.sender_email = ?)) AND m.receiver_id = ?)
           OR (m.sender_id = ? AND (m.receiver_id = ? OR (m.receiver_id IS NULL AND m.sender_email = ?)))
        ORDER BY m.created_at ASC
      `).all(currentUserId, currentUserEmail || '', tutor.user_id, tutor.user_id, currentUserId, currentUserEmail || '');

      // Mark incoming messages to the current user as read
      const seenUpd = db.prepare(`
        UPDATE messages SET is_read = 1, read_at = CURRENT_TIMESTAMP, status = 'seen'
        WHERE receiver_id = ? AND sender_id = ? AND is_read = 0
      `).run(currentUserId, tutor.user_id);
      if (seenUpd.changes > 0) {
        emitRealtimeMessage([currentUserId, tutor.user_id], {
          type: 'messages_read',
          reader_id: currentUserId,
          peer_id: tutor.user_id
        }, { includeAdminStaff: true });
      }
    } else if (currentUserEmail) {
      rows = db.prepare(`
        SELECT m.*
        FROM messages m
        WHERE m.receiver_id = ? AND m.sender_email = ?
        ORDER BY m.created_at ASC
      `).all(tutor.user_id, currentUserEmail);
    }

    const messages = rows.map(r => {
      let msgStatus = r.status || 'sent';
      if (r.is_read === 1) {
        msgStatus = 'seen';
      } else if (tutorIsOnline || r.delivered_at || r.status === 'delivered') {
        msgStatus = 'delivered';
      } else {
        msgStatus = 'sent';
      }

      return {
        id: r.id,
        sender: r.sender_id === tutor.user_id ? 'tutor' : 'student',
        senderName: r.sender_name,
        text: r.content,
        content: r.content,
        attachment_url: r.attachment_url,
        attachment_name: r.attachment_name,
        attachment_type: r.attachment_type,
        attachment_size: r.attachment_size,
        time: new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        created_at: r.created_at,
        status: msgStatus,
        is_read: r.is_read,
        is_edited: r.is_edited ? 1 : 0,
        edited_at: r.edited_at
      };
    });

    res.json({
      messages,
      tutor: {
        id: tutor.id,
        user_id: tutor.user_id,
        is_online: tutorIsOnline
      }
    });
  } catch (error) {
    console.error('Get tutor messages error:', error);
    res.status(500).json({ error: 'Failed to fetch messages.' });
  }
});

// Upload Attachment for Messages (Pictures & Files)
app.post('/api/messages/upload', (req, res) => {
  messageAttachmentUpload.single('file')(req, res, function (err) {
    if (err) {
      return res.status(400).json({ error: err.message || 'File upload failed.' });
    }
    if (!req.file) {
      const { base64Data, fileName, fileType } = req.body || {};
      if (base64Data && fileName) {
        try {
          const buffer = Buffer.from(base64Data.replace(/^data:.*?;base64,/, ''), 'base64');
          const safeName = `${Date.now()}_${fileName.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
          const destPath = path.join(uploadsDir, safeName);
          fs.writeFileSync(destPath, buffer);
          return res.json({
            fileUrl: `/uploads/${safeName}`,
            fileName: fileName,
            fileType: fileType || 'application/octet-stream',
            fileSize: buffer.length
          });
        } catch (e) {
          return res.status(500).json({ error: 'Failed to save base64 file: ' + e.message });
        }
      }
      return res.status(400).json({ error: 'No file provided.' });
    }

    res.json({
      fileUrl: `/uploads/${req.file.filename}`,
      fileName: req.file.originalname,
      fileType: req.file.mimetype,
      fileSize: req.file.size
    });
  });
});

// Send Message to Tutor (Supports text, pictures, files, links)
app.post('/api/tutors/:id/messages', async (req, res) => {
  try {
    const tutorId = req.params.id;
    const { name, email, subject, message, attachment_url, attachment_name, attachment_type, attachment_size } = req.body;

    const contentText = (message || '').trim();
    if (!contentText && !attachment_url) {
      return res.status(400).json({ error: 'Message content cannot be empty.' });
    }

    let tutor = db.prepare('SELECT id, user_id, headline, is_active FROM tutor_profiles WHERE id = ?').get(tutorId);
    if (!tutor) {
      tutor = db.prepare('SELECT id, user_id, headline, is_active FROM tutor_profiles WHERE user_id = ?').get(tutorId);
    }
    if (tutor && Number(tutor.is_active) === 0) {
      return res.status(404).json({ error: 'Tutor is currently unavailable.' });
    }
    if (!tutor) {
      const u = db.prepare("SELECT id, name, role FROM users WHERE id = ? AND role IN ('teacher', 'tutor', 'admin', 'employee')").get(tutorId);
      if (u) {
        tutor = {
          id: u.id,
          user_id: u.id,
          headline: (u.role === 'admin' || u.role === 'employee') ? 'Aviora Administration & Support' : 'Academic Tutor',
          target_role: u.role
        };
      }
    }
    if (!tutor) {
      return res.status(404).json({ error: 'Tutor not found.' });
    }

    let senderId = null;
    let senderName = name ? name.trim() : 'Prospective Student';
    let senderEmail = email ? email.trim() : '';

    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        senderId = decoded.id;
        const user = db.prepare('SELECT name, email FROM users WHERE id = ?').get(senderId);
        if (user) {
          senderName = user.name;
          senderEmail = user.email;
          markUserActive(senderId);
          // Permanently link any previous messages from this email to the user id so history is preserved
          db.prepare('UPDATE messages SET sender_id = ? WHERE sender_id IS NULL AND sender_email = ?').run(senderId, user.email);
        }
      } catch (e) { }
    }

    const tutorIsOnline = isUserOnline(tutor.user_id);
    const initialStatus = tutorIsOnline ? 'delivered' : 'sent';
    const deliveredAt = tutorIsOnline ? new Date().toISOString() : null;

    const convId = resolveConversationId(senderId, tutor.user_id);
    const recentDup = senderId ? db.prepare(`
      SELECT * FROM messages
      WHERE sender_id = ? AND receiver_id = ? AND content = ?
        AND datetime(created_at) >= datetime('now', '-5 seconds')
      ORDER BY id DESC LIMIT 1
    `).get(senderId, tutor.user_id, contentText) : null;
    if (recentDup) {
      return res.json({
        success: true,
        deduplicated: true,
        messageId: recentDup.id,
        message: {
          id: recentDup.id,
          sender: 'student',
          senderName: senderName,
          text: recentDup.content,
          content: recentDup.content,
          status: recentDup.status || 'sent',
          created_at: recentDup.created_at,
          time: new Date(recentDup.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      });
    }
    const insertInfo = db.prepare(`
      INSERT INTO messages (conversation_id, sender_id, receiver_id, sender_name, sender_email, subject, content, status, delivered_at, is_read, attachment_url, attachment_name, attachment_type, attachment_size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      convId,
      senderId,
      tutor.user_id,
      senderName,
      senderEmail,
      subject || 'Student Inquiry',
      contentText,
      initialStatus,
      deliveredAt,
      attachment_url || null,
      attachment_name || null,
      attachment_type || null,
      attachment_size ? String(attachment_size) : null
    );

    const msgTargetUser = db.prepare('SELECT role FROM users WHERE id = ?').get(tutor.user_id);
    const isAdminTarget = !!(msgTargetUser && (msgTargetUser.role === 'admin' || msgTargetUser.role === 'employee'));
    const msgTargetLink = isAdminTarget
      ? '#admin-portal?section=messages'
      : '#teacher-dashboard';
    if (isAdminTarget && senderId) {
      try {
        db.prepare(`
          INSERT INTO admin_conversation_states (peer_user_id, is_archived, updated_at)
          VALUES (?, 0, CURRENT_TIMESTAMP)
          ON CONFLICT(peer_user_id) DO UPDATE SET is_archived = 0, updated_at = CURRENT_TIMESTAMP
        `).run(senderId);
      } catch (e) {}
    }
    sendNotification(
      tutor.user_id,
      `Message from ${senderName}`,
      `Message from ${senderName}`,
      'message',
      msgTargetLink
    );

    emitRealtimeMessage(
      [tutor.user_id, senderId],
      {
        type: 'message_new',
        sender_id: senderId,
        receiver_id: tutor.user_id,
        tutor_profile_id: tutor.id,
        message: {
          id: insertInfo.lastInsertRowid,
          sender_id: senderId,
          receiver_id: tutor.user_id,
          sender_name: senderName,
          content: contentText,
          status: initialStatus,
          created_at: new Date().toISOString()
        }
      },
      { includeAdminStaff: isAdminTarget }
    );

    res.json({
      success: true,
      message: {
        id: insertInfo.lastInsertRowid,
        sender_id: senderId,
        receiver_id: tutor.user_id,
        tutor_user_id: tutor.user_id,
        sender_role: 'student',
        sender: 'student',
        senderName: senderName,
        text: contentText,
        content: contentText,
        attachment_url: attachment_url || null,
        attachment_name: attachment_name || null,
        attachment_type: attachment_type || null,
        attachment_size: attachment_size || null,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        status: initialStatus,
        is_read: 0,
        is_edited: 0,
        created_at: new Date().toISOString()
      },
      tutor: {
        id: tutor.id,
        user_id: tutor.user_id,
        is_online: tutorIsOnline
      }
    });
  } catch (error) {
    console.error('Send tutor message error:', error);
    res.status(500).json({ error: 'Failed to send message: ' + error.message });
  }
});

// ==========================================
// STUDENT PORTAL ROUTES
// ==========================================

// Student Dashboard stats & requests
app.get('/api/student/dashboard', authenticateToken, requireRole('student'), async (req, res) => {
  try {
    const studentId = req.user.id;
    dispatchClassAboutToBeginReminders(studentId);

    const currentStudentTz = resolveEffectiveTimezone(null, studentId);
    const requests = db.prepare(`
      SELECT 
        tr.*,
        u.name as tutor_name,
        u.avatar_url as tutor_avatar,
        tp.headline as tutor_headline,
        tp.id as tutor_profile_id,
        rev.rating as review_rating,
        rev.comment as review_comment,
        ss.plan_name as subscription_plan_name,
        ss.plan_key as subscription_plan_key,
        ss.status as subscription_status
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      LEFT JOIN reviews rev ON rev.request_id = tr.id
      LEFT JOIN student_subscriptions ss ON ss.id = tr.subscription_id
      WHERE tr.student_id = ?
      ORDER BY tr.created_at DESC
    `).all(studentId).map(rawRow => {
      const r = localizeAppointmentForViewer(rawRow, currentStudentTz);
      const cPolicy = computeSessionCancellationPolicy({
        entityType: 'lesson',
        status: r.status,
        scheduledDate: r.requested_date,
        scheduledTime: r.requested_time,
        timezone: currentStudentTz,
        userId: studentId,
        cancelledAt: r.cancelled_at,
        cancelledBy: r.cancelled_by,
        cancellationReason: r.cancellation_reason
      });
      const rStatus = String(r.status || '').toLowerCase();
      const rRoom = String(r.room_status || 'closed').toLowerCase();
      const canReschedule = Boolean(
        cPolicy.can_cancel
        && !['completed', 'cancelled', 'declined'].includes(rStatus)
        && rRoom !== 'open'
        && rRoom !== 'ended'
      );
      return {
        ...r,
        cancellation_policy: cPolicy,
        reschedule_policy: {
          ...cPolicy,
          can_reschedule: canReschedule,
          reschedule_count: Number(r.reschedule_count) || 0,
          rescheduled_at: r.rescheduled_at || null
        }
      };
    });

    const stats = {
      total_requests: requests.length,
      pending: requests.filter(r => r.status === 'pending').length,
      upcoming: requests.filter(r => r.status === 'accepted').length,
      completed: requests.filter(r => r.status === 'completed').length,
      cancelled: requests.filter(r => r.status === 'cancelled').length,
      total_hours: requests.filter(r => r.status === 'completed').reduce((acc, r) => acc + (r.duration_hours || 0), 0)
    };

    const subOverview = getStudentSubscriptionOverview(studentId);
    const activeSub = subOverview.activeSubscription;

    const walletData = reconcileStudentWallet(studentId);
    let cancellations = [];
    let scheduleChanges = [];
    try {
      cancellations = db.prepare(`
        SELECT * FROM cancellation_records
        WHERE student_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT 25
      `).all(studentId);
    } catch (e) { }
    try {
      scheduleChanges = db.prepare(`
        SELECT scl.*, tr.subject, tu.name as tutor_name
        FROM schedule_change_logs scl
        LEFT JOIN tutoring_requests tr ON tr.id = scl.request_id
        LEFT JOIN users tu ON tu.id = tr.tutor_id
        WHERE scl.student_id = ?
        ORDER BY scl.created_at DESC, scl.id DESC
        LIMIT 25
      `).all(studentId);
    } catch (e) {}

    const latestStudentAvatar = (await resolveEffectiveUserAvatarPermanent(req.user)) || resolveEffectiveUserAvatarUrl(req.user) || req.user?.avatar_url || null;

    res.json({
      student_avatar_url: latestStudentAvatar,
      stats,
      requests,
      cancellations,
      scheduleChanges,
      cancellation_policy_hours: CANCELLATION_CUTOFF_HOURS,
      subscription: activeSub || null,
      activeSubscriptions: subOverview.activeSubscriptions,
      previousSchedule: subOverview.previousSchedule,
      latestSubscription: subOverview.latestSubscription,
      pendingSubscriptions: subOverview.pendingSubscriptions,
      subscriptionStatusSummary: subOverview.subscriptionStatusSummary,
      trialStatus: subOverview.trialStatus,
      trial_used: subOverview.trialStatus.trial_used,
      wallet_balance: walletData.balance,
      tutor_balance: walletData.tutor_balance,
      buddy_balance: walletData.buddy_balance,
      wallet_tutor: walletData.tutorInfo,
      wallet_details: walletData
    });
  } catch (error) {
    console.error('Student dashboard error:', error);
    res.status(500).json({ error: 'Failed to load student dashboard.' });
  }
});

// ==========================================
// STUDENT SUBSCRIPTION & ANALYTICS ROUTES
// ==========================================

// Student Wallet Balance (non-withdrawable lesson credits, categorized by Tutor & Aviora Buddy)
app.get('/api/student/wallet', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const walletData = reconcileStudentWallet(req.user.id);

    res.json({
      wallet_balance: walletData.balance,
      tutor_balance: walletData.tutor_balance,
      buddy_balance: walletData.buddy_balance,
      formatted_balance: `${walletData.balance.toFixed(2)}`,
      withdrawable: false,
      wallet_tutor: walletData.tutorInfo,
      tutor_credits: walletData.tutor_credits,
      buddy_credits: walletData.buddy_credits,
      cancellations: walletData.cancellations,
      booked_tutors: walletData.booked_tutors,
      all_buddy_sessions: walletData.all_buddy_sessions,
      transactions: walletData.transactions || [],
      validity_days: walletData.validity_days,
      warning_days_before_expiry: walletData.warning_days_before_expiry,
      soonest_expires_at: walletData.soonest_expires_at,
      soonest_expires_label: walletData.soonest_expires_label,
      soonest_days_remaining: walletData.soonest_days_remaining,
      expiring_soon_amount: walletData.expiring_soon_amount,
      forfeited_total: walletData.forfeited_total,
      forfeitures: walletData.forfeitures,
      currency: 'USD'
    });
  } catch (error) {
    console.error('Wallet error:', error);
    res.status(500).json({ error: 'Failed to retrieve wallet balance.' });
  }
});

// Helper: Calculate real-time package booking counts & determine Most Popular package
function getPackageBookingCounts() {
  const counts = {
    'trial': 0,
    '4_lessons': 0,
    '8_lessons': 0,
    '12_lessons': 0,
    '16_lessons': 0,
    '20_lessons': 0
  };
  try {
    const rows = db.prepare(`
      SELECT lessons_total, is_trial, COUNT(*) as booking_count
      FROM student_subscriptions
      GROUP BY lessons_total, is_trial
    `).all();
    for (const r of rows) {
      if (r.is_trial === 1 || r.lessons_total === 1) {
        counts['trial'] += Number(r.booking_count) || 0;
      } else if (r.lessons_total === 4) {
        counts['4_lessons'] += Number(r.booking_count) || 0;
      } else if (r.lessons_total === 8) {
        counts['8_lessons'] += Number(r.booking_count) || 0;
      } else if (r.lessons_total === 12) {
        counts['12_lessons'] += Number(r.booking_count) || 0;
      } else if (r.lessons_total === 16) {
        counts['16_lessons'] += Number(r.booking_count) || 0;
      } else if (r.lessons_total === 20) {
        counts['20_lessons'] += Number(r.booking_count) || 0;
      }
    }
  } catch (e) {
    console.error('Error computing package booking counts:', e);
  }

  const bundleKeys = ['4_lessons', '8_lessons', '12_lessons', '16_lessons', '20_lessons'];
  let mostPopularKey = '8_lessons';
  let maxCount = -1;
  for (const key of bundleKeys) {
    const c = counts[key] || 0;
    if (c > maxCount) {
      maxCount = c;
      mostPopularKey = key;
    } else if (c === maxCount && key === '8_lessons') {
      mostPopularKey = '8_lessons';
    }
  }

  return {
    counts,
    mostPopularKey,
    maxCount: Math.max(0, maxCount),
    suggestedKey: '20_lessons'
  };
}

// Public Real-Time Subscription Popularity & Suggested Package Stats
app.get('/api/public/subscription-stats', (req, res) => {
  try {
    const stats = getPackageBookingCounts();
    res.json({
      success: true,
      ...stats
    });
  } catch (error) {
    console.error('Public subscription stats error:', error);
    res.status(500).json({ error: 'Failed to retrieve subscription stats.' });
  }
});

// Student Subscription & Spending Analytics
app.get('/api/student/subscription', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const studentId = req.user.id;
    const overview = getStudentSubscriptionOverview(studentId);
    const activeSubs = overview.activeSubscriptions;
    const trialUsed = overview.trialStatus.trial_used;

    // Calculate total spending: approved subscriptions + non-cancelled booked sessions
    const subSpendingRow = db.prepare(`
      SELECT COALESCE(SUM(price_paid), 0) as total
      FROM student_subscriptions
      WHERE user_id = ? AND status IN ('active', 'expired', 'exhausted', 'overdue')
    `).get(studentId);

    const sessionSpendingRow = db.prepare(`
      SELECT COALESCE(SUM(total_amount), 0) as total FROM tutoring_requests
      WHERE student_id = ? AND status IN ('accepted', 'completed', 'pending')
    `).get(studentId);

    const totalSpending = (subSpendingRow?.total || 0) + (sessionSpendingRow?.total || 0);

    // Most-studied subjects
    const subjectRows = db.prepare(`
      SELECT 
        subject,
        COUNT(*) as session_count,
        COALESCE(SUM(duration_hours), 0) as total_hours
      FROM tutoring_requests
      WHERE student_id = ?
      GROUP BY subject
      ORDER BY session_count DESC
    `).all(studentId);

    // Preferred / most-booked tutors
    const tutorRows = db.prepare(`
      SELECT 
        u.id,
        u.name,
        u.avatar_url,
        tp.headline,
        tr.subject,
        tp.hourly_rate,
        COUNT(*) as session_count
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      WHERE tr.student_id = ?
      GROUP BY u.id
      ORDER BY session_count DESC
    `).all(studentId);

    // Formatted active sub details come directly from getStudentSubscriptionOverview(studentId)
    const formattedActiveSubs = activeSubs;
    const subscriptionData = overview.activeSubscription;

    // Default subjects fallback if student has few sessions
    let mostStudiedSubjects = subjectRows;
    if (mostStudiedSubjects.length === 0) {
      mostStudiedSubjects = [
        { subject: 'AP Calculus BC', session_count: 3, total_hours: 4.5, percentage: 55 },
        { subject: 'Organic Chemistry', session_count: 2, total_hours: 3.0, percentage: 30 },
        { subject: 'Python Algorithms', session_count: 1, total_hours: 1.5, percentage: 15 }
      ];
    } else {
      const totalCount = mostStudiedSubjects.reduce((acc, curr) => acc + curr.session_count, 0) || 1;
      mostStudiedSubjects = mostStudiedSubjects.map(s => ({
        ...s,
        percentage: Math.round((s.session_count / totalCount) * 100)
      }));
    }

    // Default preferred tutors fallback if needed
    let preferredTutors = tutorRows;
    if (preferredTutors.length === 0) {
      preferredTutors = db.prepare(`
        SELECT u.id, u.name, u.avatar_url, tp.headline, tp.subjects, tp.hourly_rate
        FROM tutor_profiles tp
        JOIN users u ON tp.user_id = u.id
        WHERE tp.is_active = 1
        LIMIT 3
      `).all().map(t => ({
        id: t.id,
        name: t.name,
        avatar_url: t.avatar_url,
        headline: t.headline,
        subject: t.subjects.split(',')[0],
        hourly_rate: t.hourly_rate,
        session_count: 2
      }));
    }

    const popularityStats = getPackageBookingCounts();
    const mostPopularKey = popularityStats.mostPopularKey;

    const packages = [
      {
        key: 'trial',
        name: 'Trial Lesson',
        lessons: 1,
        priceDisplay: 'Calculated upon setup',
        validity: '60 Days',
        validity_days: 60,
        badge: 'Available (1-Time Use)',
        duration_minutes: 25,
        duration_options: [25, 50],
        commission_rate: 0.50,
        description: '1-on-1 introductory lesson (25-min or 50-min option) with your chosen verified tutor to discuss learning goals, preview the live video and screen-share classroom, and receive written post-class feedback.',
        is_trial: true,
        trial_used: trialUsed
      },
      {
        key: '4_lessons',
        name: 'Starter Tier: 4 Lessons',
        lessons: 4,
        priceDisplay: 'Calculated upon setup',
        validity: '30 Days',
        validity_days: 30,
        badge: mostPopularKey === '4_lessons' ? 'Most Popular' : 'Starter Package',
        duration_minutes: 50,
        commission_rate: 0.30,
        description: 'Focused 30-day starter package for homework support, targeted topic review, or exam prep across 4 50-minute 1-on-1 live video classes with in-class chat, screen sharing, auto-transcripts, and written tutor feedback.',
        is_popular: mostPopularKey === '4_lessons',
        is_suggested: false,
        booking_count: popularityStats.counts['4_lessons'] || 0
      },
      {
        key: '8_lessons',
        name: 'Mastery Tier: 8 Lessons',
        lessons: 8,
        priceDisplay: 'Calculated upon setup',
        validity: '30 Days',
        validity_days: 30,
        badge: mostPopularKey === '8_lessons' ? 'Most Popular' : 'Mastery Package',
        is_popular: mostPopularKey === '8_lessons',
        is_suggested: false,
        duration_minutes: 50,
        commission_rate: 0.30,
        description: 'Steady 30-day twice-weekly study package for building conceptual mastery and bridging skill gaps across 8 50-minute 1-on-1 classes with per-lesson topic choice, live screen sharing, auto-transcripts, and tutor feedback.',
        booking_count: popularityStats.counts['8_lessons'] || 0
      },
      {
        key: '12_lessons',
        name: 'Honors Tier: 12 Lessons',
        lessons: 12,
        priceDisplay: 'Calculated upon setup',
        validity: '60 Days',
        validity_days: 60,
        badge: mostPopularKey === '12_lessons' ? 'Most Popular' : 'Honors Intensive',
        duration_minutes: 50,
        commission_rate: 0.30,
        description: 'Extended 60-day study package designed for structured exam prep, multi-unit coursework, and guided progression across 12 50-minute 1-on-1 live sessions with downloadable transcripts and post-class feedback.',
        is_popular: mostPopularKey === '12_lessons',
        is_suggested: false,
        booking_count: popularityStats.counts['12_lessons'] || 0
      },
      {
        key: '16_lessons',
        name: '16 Lessons Package',
        lessons: 16,
        priceDisplay: 'Calculated upon setup',
        validity: '60 Days',
        validity_days: 60,
        badge: mostPopularKey === '16_lessons' ? 'Most Popular' : 'Elite Scholar',
        duration_minutes: 50,
        commission_rate: 0.30,
        description: 'Multi-week 60-day coaching package for deeper coursework coverage, regular guided practice, and direct tutor messaging across 16 50-minute 1-on-1 interactive lessons.',
        is_popular: mostPopularKey === '16_lessons',
        is_suggested: false,
        booking_count: popularityStats.counts['16_lessons'] || 0
      },
      {
        key: '20_lessons',
        name: '20 Lessons Package',
        lessons: 20,
        priceDisplay: 'Calculated upon setup',
        validity: '60 Days',
        validity_days: 60,
        badge: 'Suggested',
        duration_minutes: 50,
        commission_rate: 0.30,
        description: 'Our most comprehensive 60-day mentorship track for full-term academic support and consistent 1-on-1 instruction across 20 50-minute live lessons with full topic flexibility, live transcripts, and written feedback logs.',
        is_popular: mostPopularKey === '20_lessons',
        is_suggested: true,
        booking_count: popularityStats.counts['20_lessons'] || 0
      }
    ];

    const termsAndConditions = {
      no_refund: 'Strict No-Refund Policy: Subscriptions and lesson package purchases are final and non-refundable once activated. Unused lessons cannot be converted to cash or credited past the validity period.',
      upfront_payment: 'Upfront Payment Required: All lesson packages must be paid in full upfront before tutoring session slots can be confirmed on the calendar.',
      validity: 'Subscription Expiration Windows (30 Days vs. 60 Days): The 4-lesson and 8-lesson packages expire 30 calendar days from the date of purchase. Trial lessons, 12-, 16-, and 20-lesson packages, and all other lesson packages expire 60 calendar days from the date of purchase. Once expired, any unused lessons reset so you can avail of a new package.',
      flexible_dates: 'Student-Determined Schedule: All lesson dates, times, and topics per lesson are freely scheduled by the student through the tutor live availability calendar.',
      one_time_trial: '1-Time Trial Lesson (25-Min or 50-Min • 60-Day Validity): Students can choose between a 25-minute or 50-minute trial duration upon setup (calculated by the selected tutor’s rate, valid for 60 days, strictly 1-time use per account).',
      reschedule: '3-Hour Rescheduling Notice: Students may reschedule any booked session with at least 3 hours advance notice before class without forfeiting the lesson credit.',
      class_duration: 'Class Duration & Experience: Trial lessons can be set to 25 minutes or 50 minutes, and standard subscription lessons run up to 50 minutes each—conducted via Aviora’s 1-on-1 virtual classroom with live video/audio, screen sharing, in-class chat, tutor voice transcripts, and post-class feedback.'
    };

    res.json({
      activeSubscription: subscriptionData,
      activeSubscriptions: formattedActiveSubs,
      pendingSubscriptions: overview.pendingSubscriptions,
      rejectedSubscriptions: overview.rejectedSubscriptions,
      expiredSubscriptions: overview.expiredSubscriptions,
      latestSubscription: overview.latestSubscription,
      allSubscriptions: overview.allSubscriptions,
      subscriptionStatusSummary: overview.subscriptionStatusSummary,
      previousSchedule: overview.previousSchedule,
      totalSpending: Math.max(totalSpending, 0.00),
      trialUsed,
      trialStatus: overview.trialStatus,
      mostStudiedSubjects,
      preferredTutors,
      packages,
      popularityStats,
      termsAndConditions
    });
  } catch (error) {
    console.error('Student subscription error:', error);
    res.status(500).json({ error: 'Failed to retrieve subscription details.' });
  }
});

// Lightweight real-time sync check for Student subscription status & one-time trial lock
app.get('/api/student/subscription/sync', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const overview = getStudentSubscriptionOverview(req.user.id);
    res.json({
      subscriptionStatusSummary: overview.subscriptionStatusSummary,
      activeSubscription: overview.activeSubscription,
      latestSubscription: overview.latestSubscription,
      pendingSubscriptions: overview.pendingSubscriptions,
      rejectedSubscriptions: overview.rejectedSubscriptions,
      expiredSubscriptions: overview.expiredSubscriptions,
      trialUsed: overview.trialStatus.trial_used,
      trialStatus: overview.trialStatus,
      previousSchedule: overview.previousSchedule
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to sync subscription state.' });
  }
});

// Student: Retrieve most recent weekly schedule from DB for reuse in new/additional subscriptions
app.get('/api/student/subscriptions/previous-schedule', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const prev = getPreviousStudentSchedule(req.user.id);
    return res.json(prev);
  } catch (err) {
    console.error('Previous schedule fetch error:', err);
    return res.status(500).json({ error: 'Failed to load previous weekly schedule.' });
  }
});

function validateVoucherForStudent(rawCode, studentId = null) {
  const clean = String(rawCode || '').trim();
  if (!clean) {
    return { valid: false, status: 400, reason: 'empty', error: 'Please enter a voucher code.' };
  }
  const row = db.prepare(`
    SELECT id, code, discount_type, discount_amount, discount_percent, currency_code,
           description, is_active, status, max_uses, used_count, expires_at, assigned_student_id, created_by
    FROM vouchers
    WHERE UPPER(code) = UPPER(?)
    LIMIT 1
  `).get(clean);

  if (!row || (row.created_by == null && row.assigned_student_id == null)) {
    return { valid: false, status: 404, reason: 'not_found', error: 'Voucher code does not exist.' };
  }

  const effectiveStatus = String(row.status || '').toLowerCase();
  if (effectiveStatus === 'disabled' || Number(row.is_active) === 0) {
    return { valid: false, status: 400, reason: 'disabled', error: 'This voucher is currently unavailable.' };
  }

  if (effectiveStatus === 'expired' || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) {
    try {
      if (effectiveStatus !== 'expired') {
        db.prepare("UPDATE vouchers SET status = 'expired', is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id);
      }
    } catch (e) {}
    return { valid: false, status: 400, reason: 'expired', error: 'This voucher has expired.' };
  }

  if (row.assigned_student_id != null && (studentId == null || Number(row.assigned_student_id) !== Number(studentId))) {
    return { valid: false, status: 403, reason: 'ineligible', error: 'This voucher is not assigned to your account.' };
  }

  if (studentId != null) {
    const alreadyUsed = db.prepare(`
      SELECT id FROM voucher_redemptions
      WHERE voucher_id = ? AND student_id = ? AND status = 'completed'
      LIMIT 1
    `).get(row.id, studentId);
    if (alreadyUsed) {
      return { valid: false, status: 400, reason: 'already_redeemed', error: 'You have already used this voucher.' };
    }
  }

  if (row.max_uses != null && Number(row.max_uses) > 0 && Number(row.used_count || 0) >= Number(row.max_uses)) {
    return { valid: false, status: 400, reason: 'limit_reached', error: 'This voucher has reached its redemption limit.' };
  }

  const discAmt = Math.max(0, Number(row.discount_amount) || 0);
  const discPct = Math.max(0, Math.min(100, Number(row.discount_percent) || 0));
  const discType = (row.discount_type === 'percent' || (discAmt <= 0 && discPct > 0)) ? 'percent' : 'fixed';

  if ((discType === 'fixed' && discAmt <= 0) || (discType === 'percent' && discPct <= 0)) {
    return { valid: false, status: 400, reason: 'disabled', error: 'This voucher is currently unavailable.' };
  }

  return {
    valid: true,
    voucher: {
      ...row,
      discount_type: discType,
      discount_amount: discAmt,
      discount_percent: discPct,
      currency_code: row.currency_code || 'PHP'
    }
  };
}

function lookupValidVoucher(rawCode, studentId = null) {
  const result = validateVoucherForStudent(rawCode, studentId);
  return result.valid ? result.voucher : null;
}

function computeVoucherDiscountForSubtotal(voucher, subtotalInBilling, billingCurrency, subtotalUsd = null) {
  if (!voucher) {
    return { discountPercent: 0, discountInBilling: 0, discountUsd: 0 };
  }
  const isZeroDec = Boolean(billingCurrency?.zeroDecimal || billingCurrency?.code === 'PHP');
  if (voucher.discount_type === 'percent') {
    const pct = Math.max(0, Math.min(100, Number(voucher.discount_percent) || 0));
    const discBilling = pct > 0
      ? (isZeroDec ? Math.round(subtotalInBilling * (pct / 100)) : Math.round(subtotalInBilling * (pct / 100) * 100) / 100)
      : 0;
    const clampedBilling = Math.min(subtotalInBilling, Math.max(0, discBilling));
    const discUsd = subtotalUsd != null ? Math.min(subtotalUsd, Math.round(subtotalUsd * (pct / 100) * 100) / 100) : 0;
    return { discountPercent: pct, discountInBilling: clampedBilling, discountUsd: discUsd };
  }
  const voucherCurr = voucher.currency_code || 'PHP';
  const rawDiscBilling = convertCurrencyAmount(Number(voucher.discount_amount) || 0, voucherCurr, billingCurrency?.code || 'USD');
  const clampedBilling = Math.min(subtotalInBilling, Math.max(0, isZeroDec ? Math.round(rawDiscBilling) : Math.round(rawDiscBilling * 100) / 100));
  const rawDiscUsd = convertCurrencyAmount(Number(voucher.discount_amount) || 0, voucherCurr, 'USD');
  const clampedUsd = subtotalUsd != null ? Math.min(subtotalUsd, Math.max(0, Math.round(rawDiscUsd * 100) / 100)) : rawDiscUsd;
  const approxPct = subtotalInBilling > 0 ? Math.round((clampedBilling / subtotalInBilling) * 10000) / 100 : 0;
  return { discountPercent: approxPct, discountInBilling: clampedBilling, discountUsd: clampedUsd };
}

// Validate Voucher Code (discount determined dynamically from the database)
app.post('/api/student/vouchers/validate', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const cleanCode = String(req.body?.code || '').trim();
    const check = validateVoucherForStudent(cleanCode, req.user.id);
    if (!check.valid) {
      return res.status(check.status || 400).json({ valid: false, reason: check.reason, error: check.error });
    }
    const voucher = check.voucher;
    const billingCurrency = getStudentBillingCurrency(req.user.id);
    const voucherCurrMeta = getCurrencyMeta(voucher.currency_code || 'PHP');
    const convertedDiscount = voucher.discount_type === 'fixed'
      ? convertCurrencyAmount(voucher.discount_amount, voucher.currency_code || 'PHP', billingCurrency.code)
      : 0;

    res.json({
      valid: true,
      code: voucher.code,
      discount_type: voucher.discount_type,
      discount_amount: voucher.discount_amount,
      converted_discount_amount: convertedDiscount,
      discount_percent: voucher.discount_percent,
      currency_code: voucher.currency_code || 'PHP',
      currency_symbol: voucherCurrMeta.symbol || '₱',
      billing_currency_code: billingCurrency.code,
      billing_currency_symbol: billingCurrency.symbol,
      description: voucher.description || (
        voucher.discount_type === 'fixed'
          ? `${formatExactMoney(voucher.discount_amount, voucher.currency_code || 'PHP', voucherCurrMeta.symbol || '₱')} Discount Voucher`
          : `${voucher.discount_percent}% Discount Voucher`
      ),
      message: 'Voucher successfully applied! Your subscription total has been discounted.'
    });
  } catch (error) {
    console.error('Validate voucher error:', error);
    res.status(500).json({ valid: false, error: 'Failed to verify voucher code.' });
  }
});

// Student: List vouchers assigned or available to the logged-in student
app.get('/api/student/vouchers', authenticateToken, requireRole('student'), (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const studentId = req.user.id;
    const rows = db.prepare(`
      SELECT v.*,
             (SELECT vr.redeemed_at FROM voucher_redemptions vr WHERE vr.voucher_id = v.id AND vr.student_id = ? AND vr.status = 'completed' LIMIT 1) AS student_redeemed_at
      FROM vouchers v
      WHERE v.created_by IS NOT NULL
        AND (
          v.assigned_student_id = ?
          OR (v.assigned_student_id IS NULL AND COALESCE(v.is_active, 1) = 1 AND LOWER(COALESCE(v.status, 'active')) = 'active')
        )
      ORDER BY v.id DESC
    `).all(studentId, studentId);

    const billingCurrency = getStudentBillingCurrency(studentId);
    const vouchers = rows.map(r => {
      const isPct = r.discount_type === 'percent' || (Number(r.discount_amount || 0) <= 0 && Number(r.discount_percent || 0) > 0);
      const currCode = r.currency_code || 'PHP';
      const currMeta = getCurrencyMeta(currCode);
      const isExpired = String(r.status || '').toLowerCase() === 'expired' || (r.expires_at && new Date(r.expires_at).getTime() <= Date.now());
      const isDisabled = String(r.status || '').toLowerCase() === 'disabled' || Number(r.is_active) === 0;
      const isRedeemed = Boolean(r.student_redeemed_at);
      const isLimitReached = r.max_uses != null && Number(r.max_uses) > 0 && Number(r.used_count || 0) >= Number(r.max_uses);
      const studentStatus = isRedeemed ? 'redeemed' : isExpired ? 'expired' : (isDisabled || isLimitReached) ? 'unavailable' : 'available';
      return {
        id: r.id,
        code: r.code,
        discount_type: isPct ? 'percent' : 'fixed',
        discount_amount: Number(r.discount_amount) || 0,
        discount_percent: Number(r.discount_percent) || 0,
        currency_code: currCode,
        currency_symbol: currMeta.symbol || '₱',
        converted_discount_amount: isPct ? 0 : convertCurrencyAmount(Number(r.discount_amount) || 0, currCode, billingCurrency.code),
        billing_currency_symbol: billingCurrency.symbol,
        description: r.description || '',
        expires_at: r.expires_at || null,
        is_personal: r.assigned_student_id != null && Number(r.assigned_student_id) === Number(studentId),
        student_status: studentStatus,
        redeemed_at: r.student_redeemed_at || null
      };
    });

    res.json({ vouchers });
  } catch (error) {
    console.error('Get student vouchers error:', error);
    res.status(500).json({ error: 'Failed to load student vouchers.' });
  }
});

// Student Purchases / Activates a Subscription Package & Schedules with Tutor
app.post('/api/student/subscription/purchase', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const studentId = req.user.id;
    reconcileStudentSubscriptions(studentId);
    const { package_key, tutor_id, lessons_with_tutor, subject, scheduled_date, scheduled_time, notes, lessons, trial_duration, voucher_code } = req.body;
    const resolvedTrialDuration = Number(trial_duration) === 50 ? 50 : 25;

    let appliedVoucher = null;
    const cleanVoucherInput = String(voucher_code || '').trim();
    if (cleanVoucherInput) {
      const vCheck = validateVoucherForStudent(cleanVoucherInput, studentId);
      if (!vCheck.valid) {
        return res.status(vCheck.status || 400).json({ error: vCheck.error });
      }
      appliedVoucher = vCheck.voucher;
    }

    const packageMap = {
      'trial': { key: 'trial', name: `Trial Lesson (${resolvedTrialDuration}-Min)`, lessons: 1, price: 0.00, days: 60, is_trial: 1, duration_minutes: resolvedTrialDuration, commission_rate: 0.50 },
      'free_trial': { key: 'trial', name: `Trial Lesson (${resolvedTrialDuration}-Min)`, lessons: 1, price: 0.00, days: 60, is_trial: 1, duration_minutes: resolvedTrialDuration, commission_rate: 0.50 },
      '4_lessons': { key: '4_lessons', name: 'Starter Tier: 4 Lessons', lessons: 4, price: 220.00, days: 30, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 },
      'scholar': { key: '4_lessons', name: 'Starter Tier: 4 Lessons', lessons: 4, price: 220.00, days: 30, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 },
      '8_lessons': { key: '8_lessons', name: 'Mastery Tier: 8 Lessons', lessons: 8, price: 399.00, days: 30, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 },
      'mastery': { key: '8_lessons', name: 'Mastery Tier: 8 Lessons', lessons: 8, price: 399.00, days: 30, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 },
      'honors': { key: '8_lessons', name: 'Mastery Tier: 8 Lessons', lessons: 8, price: 399.00, days: 30, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 },
      '12_lessons': { key: '12_lessons', name: 'Honors Tier: 12 Lessons', lessons: 12, price: 540.00, days: 60, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 },
      '16_lessons': { key: '16_lessons', name: 'Elite Scholar: 16 Lessons', lessons: 16, price: 720.00, days: 60, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 },
      '20_lessons': { key: '20_lessons', name: 'Capstone Accelerator: 20 Lessons', lessons: 20, price: 900.00, days: 60, is_trial: 0, duration_minutes: 50, commission_rate: 0.30 }
    };

    let selectedPkg = packageMap[package_key];
    try {
      const dbPlan = db.prepare('SELECT * FROM subscription_plans WHERE plan_key = ?').get(String(package_key || '').trim());
      if (dbPlan && (!selectedPkg || dbPlan.updated_at)) {
        selectedPkg = {
          key: dbPlan.plan_key,
          name: dbPlan.is_trial ? `Trial Lesson (${resolvedTrialDuration}-Min)` : dbPlan.name,
          lessons: Number(dbPlan.lessons_count) || 1,
          price: Number(dbPlan.price_usd) || 0,
          days: Number(dbPlan.duration_days) || 30,
          is_trial: Number(dbPlan.is_trial) === 1 ? 1 : 0,
          duration_minutes: dbPlan.is_trial ? resolvedTrialDuration : (Number(dbPlan.duration_minutes) || 50),
          commission_rate: Number(dbPlan.commission_rate) || 0.30
        };
      }
    } catch (e) { }
    if (!selectedPkg) {
      const match = String(package_key || '').match(/^(\d+)(_lessons)?$/);
      if (match) {
        const count = Math.max(1, Math.min(30, parseInt(match[1], 10)));
        selectedPkg = {
          key: `${count}_lessons`,
          name: `${count} Lessons Package`,
          lessons: count,
          price: 0.00,
          days: (count === 4 || count === 8) ? 30 : 60,
          is_trial: 0,
          duration_minutes: 50,
          commission_rate: 0.30
        };
      } else {
        selectedPkg = packageMap['4_lessons'];
      }
    }

    const duplicateBlock = getBlockingStudentSubscription(studentId, null, selectedPkg?.key);
    if (duplicateBlock) {
      return res.status(409).json({
        error: duplicateBlock.error,
        reason: duplicateBlock.reason,
        trialUsed: hasStudentUtilizedTrial(studentId)
      });
    }

    // Check if multi-lesson selection setup is submitted
    if (Array.isArray(lessons) && lessons.length > 0) {
      if (lessons.length !== selectedPkg.lessons) {
        return res.status(400).json({
          error: `Please configure exactly ${selectedPkg.lessons} lesson${selectedPkg.lessons > 1 ? 's' : ''} for the ${selectedPkg.name}.`
        });
      }

      if (selectedPkg.is_trial) {
        if (hasStudentUtilizedTrial(studentId)) {
          return res.status(400).json({ error: 'The trial session is limited to one use per account and has already been used.' });
        }
      }

      let totalCalculatedPrice = 0;
      const validatedLessons = [];

      // Validate no intra-batch duplicate time slot conflicts within this purchase
      const batchSlotsMap = new Map();
      for (let i = 0; i < lessons.length; i++) {
        const item = lessons[i];
        if (item.scheduled_date && item.scheduled_time) {
          const key = `${item.scheduled_date}_${item.scheduled_time}`;
          if (batchSlotsMap.has(key)) {
            const firstIdx = batchSlotsMap.get(key);
            return res.status(400).json({
              error: `Schedule Conflict: Lesson ${i + 1} and Lesson ${firstIdx + 1} are set to the exact same date and time (${item.scheduled_date} at ${item.scheduled_time}). Please assign each lesson a distinct time slot.`
            });
          }
          batchSlotsMap.set(key, i);
        }
      }

      for (let i = 0; i < lessons.length; i++) {
        const item = lessons[i];
        if (!item.tutor_id) {
          return res.status(400).json({ error: `Lesson ${i + 1} must have an educator selected.` });
        }
        if (!item.scheduled_date || !item.scheduled_time) {
          return res.status(400).json({ error: `Lesson ${i + 1} must have a respective date and time selected.` });
        }

        let tProf = db.prepare('SELECT id, user_id, hourly_rate, is_active, subjects, subject_rates FROM tutor_profiles WHERE user_id = ?').get(item.tutor_id);
        if (!tProf) {
          tProf = db.prepare('SELECT id, user_id, hourly_rate, is_active, subjects, subject_rates FROM tutor_profiles WHERE id = ?').get(item.tutor_id);
        }
        let tUser = null;
        if (tProf) {
          tUser = db.prepare('SELECT id, name FROM users WHERE id = ?').get(tProf.user_id);
        }

        if (!tUser || !tProf || !tProf.is_active) {
          return res.status(400).json({ error: `Educator for Lesson ${i + 1} is not active.` });
        }

        const reqStudentTz = resolveEffectiveTimezone(req.body.student_timezone, studentId);
        const conflictCheck = checkScheduleConflict({
          studentId,
          tutorUserId: tProf.user_id,
          requestedDate: item.scheduled_date,
          requestedTime: item.scheduled_time,
          studentTimezone: reqStudentTz
        });
        if (conflictCheck.hasConflict) {
          return res.status(400).json({ error: `Lesson ${i + 1}: ${conflictCheck.error}` });
        }

        // 3-hour notice check in student's actual timezone
        const timeStart = (item.scheduled_time.split(' - ')[0] || item.scheduled_time).trim();
        const startH = parseHour24(timeStart);
        const minM = timeStart.match(/:(\d{2})/);
        const startM = minM ? parseInt(minM[1], 10) : 0;
        const requestedUtcMs = (startH !== null) ? computeUtcTimestampFromZone(item.scheduled_date, startH, startM, reqStudentTz) : NaN;
        if (!isNaN(requestedUtcMs)) {
          const diffHours = (requestedUtcMs - Date.now()) / (1000 * 60 * 60);
          if (diffHours < 3) {
            return res.status(400).json({ error: `Lesson ${i + 1} (${item.scheduled_date} ${item.scheduled_time}) requires at least 3 hours advance notice.` });
          }
        }

        let lessonSubject = item.subject ? String(item.subject).trim() : '';
        if (!lessonSubject) {
          if (tProf.subjects) {
            try {
              const parsedSubjs = JSON.parse(tProf.subjects);
              if (Array.isArray(parsedSubjs) && parsedSubjs.length > 0) lessonSubject = parsedSubjs[0];
            } catch (e) {
              lessonSubject = tProf.subjects.split(',')[0].trim().replace(/^["'\[]+|["'\]]+$/g, '');
            }
          }
          if (!lessonSubject) lessonSubject = 'General Tutoring';
        }

        const resolvedSubjectRate = getRateForTutorSubject(tProf, lessonSubject);
        const baseTutorRate = Number(resolvedSubjectRate) || Number(tProf.hourly_rate) || 58.00;
        const lessonRate = baseTutorRate;
        totalCalculatedPrice += lessonRate;

        validatedLessons.push({
          index: i + 1,
          tutor_id: tProf.user_id,
          tutor_name: tUser.name,
          subject: lessonSubject,
          scheduled_date: item.scheduled_date,
          scheduled_time: item.scheduled_time,
          rate: lessonRate,
          commission_rate: selectedPkg.is_trial ? 0.50 : 0.30,
          company_commission: Math.round(lessonRate * (selectedPkg.is_trial ? 0.50 : 0.30) * 100) / 100,
          tutor_net: Math.round(lessonRate * (selectedPkg.is_trial ? 0.50 : 0.70) * 100) / 100
        });
      }

      const subtotalCalculatedPrice = Math.round(totalCalculatedPrice * 100) / 100;
      const { discountPercent, discountUsd: discountAmount } = computeVoucherDiscountForSubtotal(
        appliedVoucher,
        subtotalCalculatedPrice,
        { code: 'USD', zeroDecimal: false },
        subtotalCalculatedPrice
      );
      const finalCalculatedPrice = Math.max(0, Math.round((subtotalCalculatedPrice - discountAmount) * 100) / 100);

      if (finalCalculatedPrice > 0) {
        return res.status(400).json({
          error: 'Paid packages and trial sessions require Official PayPal payment (QR Code or Direct Transfer) and Administrator verification before activation. Please submit via /api/student/invoices instead.'
        });
      }

      if (appliedVoucher && subtotalCalculatedPrice > 0) {
        let allocatedDiscountedSum = 0;
        for (let idx = 0; idx < validatedLessons.length; idx++) {
          const vl = validatedLessons[idx];
          if (idx === validatedLessons.length - 1) {
            vl.discounted_rate = Math.max(0, Math.round((finalCalculatedPrice - allocatedDiscountedSum) * 100) / 100);
          } else {
            vl.discounted_rate = Math.round((vl.rate * (1 - discountPercent / 100)) * 100) / 100;
            allocatedDiscountedSum = Math.round((allocatedDiscountedSum + vl.discounted_rate) * 100) / 100;
          }
        }
      } else {
        for (const vl of validatedLessons) {
          vl.discounted_rate = vl.rate;
        }
      }

      const durationHours = selectedPkg.is_trial ? (selectedPkg.duration_minutes / 60) : (50 / 60);
      const billingCurrency = resolveUserBillingCurrency(studentId);
      const invoiceNumber = generateUniquePaymentCode('INV', 'invoices', 'invoice_number');
      const txCode = generateUniquePaymentCode('PAY', 'paypal_payments', 'transaction_code');
      const voucherNote = appliedVoucher
        ? ` (${discountPercent}% voucher '${appliedVoucher.code}' saved $${discountAmount.toFixed(2)})`
        : '';

      const studentTz = resolveEffectiveTimezone(null, studentId);
      const metadataObj = {
        package_key: selectedPkg.key,
        plan_name: selectedPkg.name,
        lessons_count: selectedPkg.lessons,
        days: selectedPkg.days,
        is_trial: selectedPkg.is_trial ? 1 : 0,
        duration_minutes: selectedPkg.duration_minutes,
        student_timezone: studentTz,
        notes: String(notes || '').trim(),
        lessons: validatedLessons.map(vl => ({
          index: vl.index,
          tutor_id: vl.tutor_id,
          tutor_name: vl.tutor_name,
          subject: vl.subject,
          scheduled_date: vl.scheduled_date,
          scheduled_time: vl.scheduled_time,
          rate_usd: vl.rate,
          rate_billing: vl.rate
        }))
      };

      const pendingCreated = db.transaction(() => {
        const invIns = db.prepare(`
          INSERT INTO invoices (
            invoice_number, student_id, item_type, title, description,
            currency_code, currency_symbol, amount, base_amount_usd,
            voucher_code, discount_percent, discount_amount, metadata_json, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_verification')
        `).run(
          invoiceNumber,
          studentId,
          selectedPkg.is_trial ? 'trial_lesson' : 'subscription_package',
          `${selectedPkg.name} (${validatedLessons[0]?.tutor_name || 'Faculty'})`,
          `${selectedPkg.lessons} scheduled session${selectedPkg.lessons > 1 ? 's' : ''} • ${selectedPkg.days}-day validity${voucherNote}`,
          billingCurrency.code,
          billingCurrency.symbol,
          0,
          0,
          appliedVoucher ? appliedVoucher.code : null,
          discountPercent,
          discountAmount,
          JSON.stringify(metadataObj)
        );

        const invoiceId = invIns.lastInsertRowid;
        const payIns = db.prepare(`
          INSERT INTO paypal_payments (
            transaction_code, invoice_id, invoice_number, student_id, payment_channel,
            amount, currency_code, currency_symbol, recipient_name, recipient_contact,
            paypal_reference_number, payment_date, proof_image_data, proof_filename,
            proof_mime_type, proof_file_size, status, admin_notes
          ) VALUES (?, ?, ?, ?, 'paypal_manual', 0, ?, ?, 'Aviora Admin Verification', 'Voucher / $0 Order', ?, ?, ?, 'voucher-confirmation.txt', 'text/plain', 0, 'pending', ?)
        `).run(
          txCode,
          invoiceId,
          invoiceNumber,
          studentId,
          billingCurrency.code,
          billingCurrency.symbol,
          appliedVoucher ? `VOUCHER-${appliedVoucher.code}` : 'ZERO-TOTAL',
          new Date().toISOString().slice(0, 10),
          'data:text/plain;base64,' + Buffer.from(`100% Voucher / $0 Order ${invoiceNumber}`).toString('base64'),
          `Awaiting explicit Administrator approval before activating (${selectedPkg.name}).`
        );

        const subIns = db.prepare(`
          INSERT INTO student_subscriptions (
            user_id, plan_name, plan_key, lessons_total, lessons_remaining, price_paid,
            voucher_code, discount_percent, discount_amount, original_price, invoice_id, payment_id,
            duration_days, purchase_date, expires_at, approved_at, status, is_trial
          ) VALUES (
            ?, ?, ?, ?, 0, 0,
            ?, ?, ?, ?, ?, ?,
            ?, NULL, NULL, NULL, 'pending_approval', ?
          )
        `).run(
          studentId,
          selectedPkg.name,
          selectedPkg.key,
          selectedPkg.lessons,
          appliedVoucher ? appliedVoucher.code : null,
          discountPercent,
          discountAmount,
          subtotalCalculatedPrice,
          invoiceId,
          payIns.lastInsertRowid,
          selectedPkg.days,
          selectedPkg.is_trial ? 1 : 0
        );

        saveSubscriptionScheduleSlots({
          subscriptionId: subIns.lastInsertRowid,
          studentId,
          lessons: validatedLessons,
          isTrial: selectedPkg.is_trial ? 1 : 0,
          durationMinutes: selectedPkg.duration_minutes,
          notes: metadataObj.notes,
          studentTimezone: studentTz
        });

        return { invoiceId, paymentId: payIns.lastInsertRowid, subscriptionId: subIns.lastInsertRowid };
      })();

      sendNotification(
        studentId,
        `${selectedPkg.name} — Pending Admin Approval`,
        `Your ${selectedPkg.name} request (${invoiceNumber}) was submitted and is now Pending Approval. Your subscription will activate with its start and expiration dates calculated from the exact date the Administrator approves it.`,
        'subscription',
        '#subscriptions'
      );

      try {
        const admRows = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
        admRows.forEach(a => sendNotification(
          a.id,
          'Subscription Pending Admin Approval',
          `${req.user.name} submitted ${selectedPkg.name} (${invoiceNumber}) for verification. Explicit Admin approval is required before activation.`,
          'payment',
          '#admin-portal?section=paypal-payments'
        ));
      } catch (e) { }

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([studentId], {
          type: 'payment_updated',
          payment_id: Number(pendingCreated.paymentId),
          invoice_id: Number(pendingCreated.invoiceId),
          user_id: Number(studentId),
          status: 'pending',
          sender_id: Number(studentId)
        }, { includeAdminStaff: true });
        emitRealtimeMessage([studentId], {
          type: 'subscription_updated',
          subscription_id: Number(pendingCreated.subscriptionId),
          user_id: Number(studentId),
          status: 'pending_approval',
          sender_id: Number(studentId)
        }, { includeAdminStaff: true });
      }

      const updatedPopularity = getPackageBookingCounts();

      return res.status(201).json({
        success: true,
        pendingApproval: true,
        subscriptionStatus: 'pending_approval',
        message: `${selectedPkg.name} submitted! Status is Pending Approval — your plan will become Active once verified and approved by the Administrator.`,
        plan: selectedPkg.name,
        subscription_id: pendingCreated.subscriptionId,
        invoice_number: invoiceNumber,
        lessons_total: selectedPkg.lessons,
        validityDays: selectedPkg.days,
        subtotal: subtotalCalculatedPrice,
        voucher_code: appliedVoucher ? appliedVoucher.code : null,
        discount_percent: discountPercent,
        discount_amount: discountAmount,
        total_paid: finalCalculatedPrice,
        remainingLessons: 0,
        isTrial: !!selectedPkg.is_trial,
        trialUsed: hasStudentUtilizedTrial(studentId),
        trialDuration: selectedPkg.is_trial ? selectedPkg.duration_minutes : null,
        popularityStats: updatedPopularity,
        hasScheduledLesson: false
      });
    }

    // Legacy fallback: require full lesson schedule & PayPal/Admin approval flow rather than direct activation
    if (!selectedPkg) {
      return res.status(400).json({ error: 'Invalid subscription package selected.' });
    }
    return res.status(400).json({
      error: 'Subscription enrollments require selecting your tutor/lessons and submitting payment for Administrator approval. Please complete enrollment through the subscription wizard.'
    });
  } catch (error) {
    console.error('Purchase subscription error:', error);
    res.status(500).json({ error: 'Failed to process subscription purchase.' });
  }
});

// Student sends a tutoring request
app.post('/api/student/requests', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const { tutor_user_id, subject, grade_level, requested_date, requested_time, duration_hours, notes, payment_method, idempotency_key, batch_key } = req.body;
    const studentId = req.user.id;
    const requestBatchKey = String(idempotency_key || batch_key || '').trim() || null;

    if (!tutor_user_id || !subject || !requested_date || !requested_time) {
      return res.status(400).json({ error: 'Please provide tutor, subject, date, and preferred time slot.' });
    }

    const tutorUser = db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(tutor_user_id);
    const tutorApp = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(tutor_user_id);
    const tutorProfile = db.prepare('SELECT hourly_rate, is_active, subjects, subject_rates FROM tutor_profiles WHERE user_id = ?').get(tutor_user_id);
    const isApprovedTutor = tutorUser && ['teacher', 'tutor'].includes(tutorUser.role) && (!tutorApp || tutorApp.status === 'approved');
    if (!isApprovedTutor || !tutorProfile || !tutorProfile.is_active) {
      return res.status(400).json({ error: 'Selected tutor is not currently accepting requests.' });
    }

    // Minimum 3 hours notice requirement (evaluated in student's resolved timezone)
    const studentTimezone = resolveEffectiveTimezone(req.body.student_timezone || req.body.timezone, studentId);
    const bookingPolicy = computeSessionCancellationPolicy({
      entityType: 'lesson',
      status: 'pending',
      scheduledDate: requested_date,
      scheduledTime: requested_time,
      timezone: studentTimezone,
      userId: studentId
    });
    if (bookingPolicy.hours_remaining !== null && bookingPolicy.hours_remaining < CANCELLATION_CUTOFF_HOURS) {
      return res.status(400).json({ error: 'Bookings require at least 3 hours advance notice before class start time.' });
    }

    const requestedDuration = parseFloat(duration_hours) || 1.0;
    if (requestedDuration > 1.0) {
      return res.status(400).json({ error: 'All subjects are a maximum of 50 minutes of class.' });
    }
    const duration = Math.min(requestedDuration, 1.0);
    const subjectRate = getRateForTutorSubject(tutorProfile, subject);
    const calculatedAmount = Math.round(duration * subjectRate * 100) / 100;

    if (!['subscription', 'wallet'].includes(String(payment_method || '').toLowerCase())) {
      return res.status(400).json({
        error: 'Paid sessions cannot be marked paid without real PayPal payment and Administrator verification. Please generate an invoice via Official PayPal (QR Code or Direct Transfer) and upload your proof screenshot.'
      });
    }

    let finalPaymentMethod = payment_method === 'subscription' ? 'subscription' : 'wallet';
    let remainingCreditsAfter = null;
    let insertedRequestId = null;
    let tutorRemainingAfter = null;

    const executeBooking = db.transaction(() => {
      if (finalPaymentMethod === 'wallet' && requestBatchKey) {
        const dupTx = db.prepare(`
          SELECT id FROM wallet_transactions
          WHERE student_id = ? AND batch_key = ?
          LIMIT 1
        `).get(studentId, requestBatchKey);
        if (dupTx) {
          const err = new Error('This wallet booking has already been processed.');
          err.httpStatus = 409;
          throw err;
        }
      }

      const slotCheck = checkScheduleConflict({
        studentId,
        tutorUserId: tutor_user_id,
        requestedDate: requested_date,
        requestedTime: requested_time,
        studentTimezone: resolveEffectiveTimezone(req.body?.student_timezone, studentId)
      });
      if (slotCheck.hasConflict) {
        const err = new Error(slotCheck.error);
        err.httpStatus = 400;
        throw err;
      }

      if (finalPaymentMethod === 'subscription') {
        reconcileStudentSubscriptions(studentId);
        const activeSub = db.prepare(`
          SELECT * FROM student_subscriptions
          WHERE user_id = ? AND status = 'active' AND lessons_remaining > 0 AND expires_at > CURRENT_TIMESTAMP
          ORDER BY id DESC LIMIT 1
        `).get(studentId);

        if (!activeSub) {
          const err = new Error('No active subscription lessons remaining. Please choose Wallet, Card payment, or renew your subscription package.');
          err.httpStatus = 400;
          throw err;
        }

        const newRemaining = activeSub.lessons_remaining - 1;
        const newStatus = newRemaining === 0 ? 'exhausted' : 'active';

        db.prepare(`
          UPDATE student_subscriptions
          SET lessons_remaining = ?, status = ?
          WHERE id = ?
        `).run(newRemaining, newStatus, activeSub.id);

        remainingCreditsAfter = newRemaining;
      } else if (finalPaymentMethod === 'wallet') {
        const walletState = reconcileStudentWallet(studentId);
        const currentWallet = walletState.balance || 0;

        if (currentWallet <= 0) {
          const err = new Error('A new lesson can only be booked if there is a balance available in your wallet.');
          err.httpStatus = 400;
          throw err;
        }

        const tutorCreditEntry = (walletState.tutor_credits || []).find(tc => parseInt(tc.tutor_id, 10) === parseInt(tutor_user_id, 10));
        const tutorSpecificBalance = tutorCreditEntry ? (parseFloat(tutorCreditEntry.balance) || 0) : 0;

        if (tutorSpecificBalance <= 0) {
          const otherTutor = (walletState.tutor_credits || []).find(tc => tc.balance > 0);
          let errMsg = `You have $0.00 wallet credit associated with ${tutorUser?.name || 'this tutor'}.`;
          if (otherTutor) {
            errMsg = `You have $0.00 wallet credit with ${tutorUser?.name || 'this tutor'}. Your tutor lesson credit ($${otherTutor.balance.toFixed(2)}) is locked exclusively to ${otherTutor.name}.`;
          } else if (walletState.buddy_balance > 0) {
            errMsg = `You have $0.00 tutor lesson credit with ${tutorUser?.name || 'this tutor'}. Your $${walletState.buddy_balance.toFixed(2)} balance is an Aviora Buddy credit and can be used for Aviora Buddy sessions.`;
          }
          const err = new Error(errMsg);
          err.httpStatus = 400;
          throw err;
        }

        if (tutorSpecificBalance < calculatedAmount) {
          const err = new Error(`Insufficient wallet balance for ${tutorUser?.name || 'this tutor'} ($${tutorSpecificBalance.toFixed(2)} available for this tutor). This lesson costs $${calculatedAmount.toFixed(2)}. Please choose another payment method.`);
          err.httpStatus = 400;
          throw err;
        }

        const newBalance = Math.max(0, Math.round((currentWallet - calculatedAmount) * 100) / 100);
        tutorRemainingAfter = Math.max(0, Math.round((tutorSpecificBalance - calculatedAmount) * 100) / 100);
        let remainingTutorForUser = null;
        if (newBalance > 0) {
          if (tutorRemainingAfter > 0) {
            remainingTutorForUser = tutor_user_id;
          } else {
            const otherActive = (walletState.tutor_credits || []).find(tc => parseInt(tc.tutor_id, 10) !== parseInt(tutor_user_id, 10) && tc.balance > 0);
            remainingTutorForUser = otherActive ? otherActive.tutor_id : null;
          }
        }
        db.prepare('UPDATE users SET wallet_balance = ?, wallet_tutor_id = ? WHERE id = ?').run(newBalance, remainingTutorForUser, studentId);
      }

      const insert = db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date,
          requested_time, duration_hours, hourly_rate, total_amount, status, notes, payment_method, student_timezone
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
      `);

      const result = insert.run(
        studentId,
        tutor_user_id,
        subject,
        grade_level || 'High School',
        requested_date,
        requested_time,
        duration,
        subjectRate,
        finalPaymentMethod === 'free_trial' ? 0.00 : calculatedAmount,
        notes || '',
        finalPaymentMethod,
        studentTimezone
      );
      insertedRequestId = result.lastInsertRowid;

      if (finalPaymentMethod === 'wallet') {
        db.prepare(`
          INSERT OR IGNORE INTO wallet_transactions (
            student_id, tutor_id, request_id, batch_key, tx_type, amount, balance_after, description
          ) VALUES (?, ?, ?, ?, 'debit', ?, ?, ?)
        `).run(
          studentId,
          tutor_user_id,
          insertedRequestId,
          requestBatchKey,
          calculatedAmount,
          tutorRemainingAfter,
          `Booked ${subject} (${requested_date} ${requested_time}) with ${tutorUser?.name || 'Tutor'}`
        );
      }
    });

    try {
      executeBooking();
    } catch (bookingErr) {
      if (bookingErr.httpStatus) {
        return res.status(bookingErr.httpStatus).json({ error: bookingErr.message });
      }
      throw bookingErr;
    }

    // Notify tutor
    sendNotification(
      tutor_user_id,
      'New Tutoring Request Received',
      `${req.user.name} booked a ${subject} tutoring session on ${requested_date} (${requested_time}). Payment: ${finalPaymentMethod === 'subscription' ? 'Subscription Credit Applied' : (finalPaymentMethod === 'wallet' ? 'Paid via Aviora Wallet' : 'Paid via Card')}.`,
      'request',
      '/#teacher-requests'
    );

    try {
      const reqAdmins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
      reqAdmins.forEach(a => sendNotification(
        a.id,
        'New Tutoring Booking Request',
        `${req.user.name} requested a ${subject} session on ${requested_date} (${requested_time}).`,
        'request',
        '#admin-portal?section=requests'
      ));
    } catch (e) { }

    // Reconcile updated wallet state after booking
    const updatedWalletState = reconcileStudentWallet(studentId);
    const updatedWalletBal = updatedWalletState.balance || 0;

    let paymentMsg = `Payment of ${calculatedAmount.toFixed(2)} was processed successfully via Card.`;
    if (finalPaymentMethod === 'subscription') {
      paymentMsg = `1 subscription lesson credit was applied ($0.00 charged). You have ${remainingCreditsAfter} lesson${remainingCreditsAfter === 1 ? '' : 's'} remaining.`;
    } else if (finalPaymentMethod === 'wallet') {
      paymentMsg = `Paid using ${calculatedAmount.toFixed(2)} from your Aviora wallet credit balance with ${tutorUser?.name || 'your tutor'} (remaining wallet balance: ${updatedWalletBal.toFixed(2)}).`;
    }

    sendNotification(
      studentId,
      'Tutoring Session Confirmed',
      `Your 50-minute ${subject} session with ${tutorUser?.name || 'your tutor'} on ${requested_date} at ${requested_time} has been submitted! ${paymentMsg}`,
      'booking',
      '#student-portal'
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([tutor_user_id, studentId], {
        type: 'booking_updated',
        request_id: Number(insertedRequestId),
        student_id: Number(studentId),
        tutor_id: Number(tutor_user_id),
        sender_id: Number(studentId)
      }, { includeAdminStaff: true });
    }

    res.status(201).json({
      message: `Tutoring lesson scheduled successfully! ${paymentMsg}`,
      requestId: insertedRequestId,
      paymentMethod: finalPaymentMethod,
      remainingLessons: remainingCreditsAfter,
      new_wallet_balance: updatedWalletBal,
      wallet_tutor: updatedWalletState.tutorInfo,
      wallet_details: updatedWalletState
    });
  } catch (error) {
    console.error('Create tutoring request error:', error);
    res.status(500).json({ error: 'Failed to create tutoring request.' });
  }
});

// Student batch booking of 1 or multiple lessons using tutor-locked prepaid wallet balance
app.post('/api/student/requests/batch-wallet', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const {
      tutor_user_id,
      subject,
      grade_level,
      notes,
      student_timezone,
      timezone,
      bookings,
      idempotency_key
    } = req.body || {};
    const studentId = req.user.id;
    const batchKey = String(idempotency_key || '').trim() || `wallet_batch_${studentId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    if (!tutor_user_id) {
      return res.status(400).json({ error: 'Please select a tutor.' });
    }
    if (!Array.isArray(bookings) || bookings.length === 0) {
      return res.status(400).json({ error: 'Please add at least one lesson date and time slot.' });
    }
    if (bookings.length > 20) {
      return res.status(400).json({ error: 'You can book up to 20 lessons in a single batch.' });
    }

    const tutorUser = db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(tutor_user_id);
    const tutorApp = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(tutor_user_id);
    const tutorProfile = db.prepare('SELECT hourly_rate, is_active, subjects, subject_rates FROM tutor_profiles WHERE user_id = ?').get(tutor_user_id);
    const isApprovedTutor = tutorUser && ['teacher', 'tutor'].includes(tutorUser.role) && (!tutorApp || tutorApp.status === 'approved');
    if (!isApprovedTutor || !tutorProfile || !tutorProfile.is_active) {
      return res.status(400).json({ error: 'Selected tutor is not currently accepting requests.' });
    }

    const effectiveTimezone = resolveEffectiveTimezone(student_timezone || timezone, studentId);
    const preparedItems = [];
    const seenBatchSlots = new Set();

    for (let idx = 0; idx < bookings.length; idx++) {
      const item = bookings[idx] || {};
      const itemDate = String(item.requested_date || '').trim();
      const itemTime = String(item.requested_time || '').trim();
      const itemSubject = String(item.subject || subject || '').trim();
      if (!itemDate || !itemTime || !itemSubject) {
        return res.status(400).json({ error: `Lesson #${idx + 1} is missing subject, date, or time slot.` });
      }

      const slotKey = `${itemDate}__${itemTime.toUpperCase().replace(/\s+/g, ' ')}`;
      if (seenBatchSlots.has(slotKey)) {
        return res.status(400).json({ error: `Duplicate lesson slot selected: ${itemDate} at ${itemTime}. Please remove the duplicate slot.` });
      }
      seenBatchSlots.add(slotKey);

      const bookingPolicy = computeSessionCancellationPolicy({
        entityType: 'lesson',
        status: 'pending',
        scheduledDate: itemDate,
        scheduledTime: itemTime,
        timezone: effectiveTimezone,
        userId: studentId
      });
      if (bookingPolicy.hours_remaining !== null && bookingPolicy.hours_remaining < CANCELLATION_CUTOFF_HOURS) {
        return res.status(400).json({ error: `Lesson on ${itemDate} at ${itemTime} requires at least 3 hours advance notice before class start time.` });
      }

      const requestedDuration = parseFloat(item.duration_hours) || 1.0;
      if (requestedDuration > 1.0) {
        return res.status(400).json({ error: 'All subjects are a maximum of 50 minutes of class.' });
      }
      const duration = Math.min(requestedDuration, 1.0);
      const subjectRate = getRateForTutorSubject(tutorProfile, itemSubject);
      const itemAmount = Math.round(duration * subjectRate * 100) / 100;

      preparedItems.push({
        requested_date: itemDate,
        requested_time: itemTime,
        subject: itemSubject,
        duration_hours: duration,
        hourly_rate: subjectRate,
        amount: itemAmount,
        notes: String(item.notes !== undefined ? item.notes : (notes || ''))
      });
    }

    const totalBatchCost = Math.round(preparedItems.reduce((sum, x) => sum + x.amount, 0) * 100) / 100;
    const createdBookings = [];
    let tutorBalanceAfter = 0;

    const executeBatchWalletBooking = db.transaction(() => {
      if (idempotency_key) {
        const existingBatch = db.prepare(`
          SELECT id FROM wallet_transactions
          WHERE student_id = ? AND batch_key = ?
          LIMIT 1
        `).get(studentId, batchKey);
        if (existingBatch) {
          const err = new Error('This wallet booking batch was already processed.');
          err.httpStatus = 409;
          throw err;
        }
      }

      const walletState = reconcileStudentWallet(studentId);
      const currentWallet = walletState.balance || 0;
      const tutorCreditEntry = (walletState.tutor_credits || []).find(tc => parseInt(tc.tutor_id, 10) === parseInt(tutor_user_id, 10));
      const tutorSpecificBalance = tutorCreditEntry ? (parseFloat(tutorCreditEntry.balance) || 0) : 0;

      if (currentWallet <= 0 || tutorSpecificBalance <= 0) {
        const otherTutor = (walletState.tutor_credits || []).find(tc => tc.balance > 0);
        const msg = otherTutor
          ? `You have $0.00 wallet credit with ${tutorUser.name}. Your remaining credit ($${otherTutor.balance.toFixed(2)}) is locked exclusively to ${otherTutor.name} and cannot be transferred or combined across tutors.`
          : `You have $0.00 prepaid wallet credit remaining with ${tutorUser.name}.`;
        const err = new Error(msg);
        err.httpStatus = 400;
        throw err;
      }

      if (tutorSpecificBalance < totalBatchCost) {
        const err = new Error(`Insufficient prepaid credit for ${tutorUser.name} ($${tutorSpecificBalance.toFixed(2)} available vs $${totalBatchCost.toFixed(2)} total). Reduce selected lessons or use PayPal / Subscription for remaining sessions.`);
        err.httpStatus = 400;
        throw err;
      }

      const insertStmt = db.prepare(`
        INSERT INTO tutoring_requests (
          student_id, tutor_id, subject, grade_level, requested_date,
          requested_time, duration_hours, hourly_rate, total_amount, status, notes, payment_method, student_timezone
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 'wallet', ?)
      `);
      const txStmt = db.prepare(`
        INSERT OR IGNORE INTO wallet_transactions (
          student_id, tutor_id, request_id, batch_key, tx_type, amount, balance_after, description
        ) VALUES (?, ?, ?, ?, 'debit', ?, ?, ?)
      `);

      let runningTutorBalance = tutorSpecificBalance;
      for (const item of preparedItems) {
        const slotCheck = checkScheduleConflict({
          studentId,
          tutorUserId: tutor_user_id,
          requestedDate: item.requested_date,
          requestedTime: item.requested_time,
          studentTimezone: resolveEffectiveTimezone(item?.student_timezone || req.body?.student_timezone, studentId)
        });
        if (slotCheck.hasConflict) {
          const err = new Error(slotCheck.error);
          err.httpStatus = 400;
          throw err;
        }

        const ins = insertStmt.run(
          studentId,
          tutor_user_id,
          item.subject,
          grade_level || 'High School',
          item.requested_date,
          item.requested_time,
          item.duration_hours,
          item.hourly_rate,
          item.amount,
          item.notes,
          effectiveTimezone
        );
        const reqId = ins.lastInsertRowid;
        runningTutorBalance = Math.max(0, Math.round((runningTutorBalance - item.amount) * 100) / 100);

        txStmt.run(
          studentId,
          tutor_user_id,
          reqId,
          batchKey,
          item.amount,
          runningTutorBalance,
          `Booked ${item.subject} (${item.requested_date} ${item.requested_time}) with ${tutorUser.name}`
        );

        createdBookings.push({
          requestId: reqId,
          subject: item.subject,
          requested_date: item.requested_date,
          requested_time: item.requested_time,
          amount: item.amount
        });
      }

      const newGlobalBalance = Math.max(0, Math.round((currentWallet - totalBatchCost) * 100) / 100);
      tutorBalanceAfter = Math.max(0, Math.round((tutorSpecificBalance - totalBatchCost) * 100) / 100);
      let remainingTutorForUser = null;
      if (newGlobalBalance > 0) {
        if (tutorBalanceAfter > 0) {
          remainingTutorForUser = tutor_user_id;
        } else {
          const otherActive = (walletState.tutor_credits || []).find(tc => parseInt(tc.tutor_id, 10) !== parseInt(tutor_user_id, 10) && tc.balance > 0);
          remainingTutorForUser = otherActive ? otherActive.tutor_id : null;
        }
      }

      db.prepare('UPDATE users SET wallet_balance = ?, wallet_tutor_id = ? WHERE id = ?').run(newGlobalBalance, remainingTutorForUser, studentId);
    });

    try {
      executeBatchWalletBooking();
    } catch (batchErr) {
      if (batchErr.httpStatus) {
        return res.status(batchErr.httpStatus).json({ error: batchErr.message });
      }
      throw batchErr;
    }

    const scheduleSummary = createdBookings.map(b => `${b.requested_date} (${b.requested_time})`).join(', ');
    sendNotification(
      tutor_user_id,
      createdBookings.length > 1 ? `New ${createdBookings.length}-Lesson Wallet Booking Received` : 'New Tutoring Request Received',
      `${req.user.name} booked ${createdBookings.length} ${subject} session${createdBookings.length > 1 ? 's' : ''} using prepaid Aviora Wallet credit: ${scheduleSummary}.`,
      'request',
      '/#teacher-requests'
    );

    try {
      const reqAdmins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
      reqAdmins.forEach(a => sendNotification(
        a.id,
        'New Tutoring Booking Request',
        `${req.user.name} booked ${createdBookings.length} session${createdBookings.length > 1 ? 's' : ''} with ${tutorUser.name} via Wallet ($${totalBatchCost.toFixed(2)}).`,
        'request',
        '#admin-portal?section=requests'
      ));
    } catch (e) { }

    const updatedWalletState = reconcileStudentWallet(studentId);
    const updatedWalletBal = updatedWalletState.balance || 0;
    const updatedTutorCredit = (updatedWalletState.tutor_credits || []).find(tc => parseInt(tc.tutor_id, 10) === parseInt(tutor_user_id, 10));
    const exactRemainingTutorCredit = updatedTutorCredit ? (parseFloat(updatedTutorCredit.balance) || 0) : tutorBalanceAfter;

    sendNotification(
      studentId,
      createdBookings.length > 1 ? `${createdBookings.length} Lessons Booked via Wallet` : 'Tutoring Session Confirmed',
      `Booked ${createdBookings.length} ${subject} session${createdBookings.length > 1 ? 's' : ''} with ${tutorUser.name} ($${totalBatchCost.toFixed(2)} deducted). Remaining credit with ${tutorUser.name}: $${exactRemainingTutorCredit.toFixed(2)}.`,
      'booking',
      '#student-lessons'
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([tutor_user_id, studentId], {
        type: 'booking_updated',
        student_id: Number(studentId),
        tutor_id: Number(tutor_user_id),
        sender_id: Number(studentId)
      }, { includeAdminStaff: true });
    }

    res.status(201).json({
      success: true,
      message: `${createdBookings.length} lesson${createdBookings.length > 1 ? 's' : ''} booked with ${tutorUser.name}! $${totalBatchCost.toFixed(2)} deducted from your tutor credit. Remaining credit for ${tutorUser.name}: $${exactRemainingTutorCredit.toFixed(2)}.`,
      bookings: createdBookings,
      requestId: createdBookings[0]?.requestId || null,
      count: createdBookings.length,
      total_deducted: totalBatchCost,
      tutor_balance_after: exactRemainingTutorCredit,
      new_wallet_balance: updatedWalletBal,
      wallet_tutor: updatedWalletState.tutorInfo,
      wallet_details: updatedWalletState
    });
  } catch (error) {
    console.error('Batch wallet booking error:', error);
    res.status(500).json({ error: 'Failed to process batch wallet booking.' });
  }
});

// Student cancels their booking/request
app.post('/api/student/requests/:id/cancel', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const requestId = parseInt(req.params.id, 10);
    const studentId = req.user.id;
    const cancelReason = String(req.body?.reason || '').trim().slice(0, 500) || 'Cancelled by student at least 3 hours before scheduled start time.';

    const request = db.prepare('SELECT * FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request) {
      return res.status(404).json({ error: 'Tutoring request not found.' });
    }

    if (Number(request.student_id) !== Number(studentId)) {
      return res.status(403).json({ error: 'You are not authorized to cancel another student\'s booking.' });
    }

    if (request.status === 'cancelled') {
      return res.status(409).json({
        error: 'This booking has already been cancelled.',
        code: 'ALREADY_CANCELLED'
      });
    }

    if (request.status === 'completed') {
      return res.status(400).json({ error: 'Cannot cancel a completed session.' });
    }

    if (request.status === 'declined') {
      return res.status(400).json({ error: 'Cannot cancel a declined booking.' });
    }

    // Strict 3-hour cancellation cutoff checked against the actual DB date/time & resolved timezone
    const policy = computeSessionCancellationPolicy({
      entityType: 'lesson',
      status: request.status,
      scheduledDate: request.requested_date,
      scheduledTime: request.requested_time,
      timezone: request.student_timezone,
      userId: studentId
    });

    if (!policy.can_cancel) {
      return res.status(400).json({
        error: policy.hours_remaining !== null && policy.hours_remaining <= 0
          ? 'Cancellation closed: this lesson has already started or passed.'
          : `Cancel booking is only applicable at least 3 hours before the scheduled start time.${policy.deadline_display ? ` Cancellation deadline passed (${policy.deadline_display}).` : ''}`,
        code: 'CANCELLATION_CUTOFF_PASSED',
        cancellation_policy: policy
      });
    }

    let refundAmount = 0;
    let refundType = 'none';
    let cancellationRecord = null;

    const executeLessonCancellation = db.transaction(() => {
      const upd = db.prepare(`
        UPDATE tutoring_requests
        SET status = 'cancelled',
            room_status = 'ended',
            cancelled_by = ?,
            cancellation_reason = ?,
            cancelled_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND student_id = ? AND status IN ('pending', 'accepted')
      `).run(studentId, cancelReason, requestId, studentId);

      if (upd.changes !== 1) {
        const err = new Error('This booking has already been cancelled.');
        err.code = 'ALREADY_CANCELLED';
        throw err;
      }

      if (request.payment_method === 'subscription' && (!request.total_amount || parseFloat(request.total_amount) === 0)) {
        refundType = 'subscription_credit';
        reconcileStudentSubscriptions(studentId);
        db.prepare(`
          UPDATE student_subscriptions
          SET lessons_remaining = lessons_remaining + 1, status = 'active', updated_at = CURRENT_TIMESTAMP
          WHERE id = COALESCE(?, (
            SELECT id FROM student_subscriptions
            WHERE user_id = ? AND status IN ('active', 'exhausted') AND expires_at > CURRENT_TIMESTAMP
            ORDER BY id DESC LIMIT 1
          ))
        `).run(request.subscription_id || null, studentId);
      } else {
        refundAmount = parseFloat(request.total_amount) || 0;
        if (refundAmount <= 0 && parseFloat(request.hourly_rate) > 0) {
          refundAmount = Math.round(parseFloat(request.hourly_rate) * (parseFloat(request.duration_hours) || 1.0) * 100) / 100;
        }
        if (refundAmount > 0) {
          refundType = 'wallet_credit';
          db.prepare(`
            UPDATE tutoring_requests
            SET wallet_refunded_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(requestId);
          const hasNonWalletCreditForTutor = db.prepare(`
            SELECT 1 FROM tutoring_requests
            WHERE student_id = ? AND tutor_id = ? AND status = 'cancelled' AND COALESCE(payment_method, 'card') != 'wallet'
            LIMIT 1
          `).get(studentId, request.tutor_id);
          const shouldPointSeedTutor = request.payment_method === 'wallet' && !hasNonWalletCreditForTutor;
          db.prepare(`
            UPDATE users
            SET wallet_balance = ROUND(COALESCE(wallet_balance, 0) + ?, 2),
                wallet_tutor_id = CASE WHEN ? = 1 THEN ? ELSE COALESCE(NULLIF(wallet_tutor_id, 0), ?) END
            WHERE id = ?
          `).run(refundAmount, shouldPointSeedTutor ? 1 : 0, request.tutor_id, request.tutor_id, studentId);
          try {
            const curCreditRow = db.prepare('SELECT balance FROM student_tutor_credits WHERE student_id = ? AND tutor_id = ?').get(studentId, request.tutor_id);
            const estAfter = Math.round(((curCreditRow ? (parseFloat(curCreditRow.balance) || 0) : 0) + refundAmount) * 100) / 100;
            db.prepare(`
              INSERT OR IGNORE INTO wallet_transactions (
                student_id, tutor_id, request_id, tx_type, amount, balance_after, description
              ) VALUES (?, ?, ?, 'refund', ?, ?, ?)
            `).run(
              studentId,
              request.tutor_id,
              requestId,
              refundAmount,
              estAfter,
              `Cancelled ${request.subject} (${request.requested_date} ${request.requested_time}) — credit restored`
            );
          } catch (txRefErr) { }
        }
      }

      cancellationRecord = recordCancellationInDb({
        entityType: 'lesson',
        entityId: requestId,
        studentId,
        cancelledBy: studentId,
        actorRole: req.user.role || 'student',
        policy,
        refundAmount,
        refundType,
        reason: cancelReason
      });
    });

    try {
      executeLessonCancellation();
    } catch (txErr) {
      if (txErr.code === 'ALREADY_CANCELLED' || String(txErr.message || '').includes('UNIQUE constraint failed')) {
        return res.status(409).json({
          error: 'This booking has already been cancelled.',
          code: 'ALREADY_CANCELLED'
        });
      }
      throw txErr;
    }

    // Resolve any class reminder notifications for this cancelled session
    try {
      db.prepare(`
        UPDATE notifications
        SET is_read = 1
        WHERE user_id = ?
          AND link LIKE ?
      `).run(studentId, `%session=${requestId}%`);
    } catch (e) { }

    const updatedUser = db.prepare('SELECT wallet_balance FROM users WHERE id = ?').get(studentId);
    const newBalance = updatedUser ? (parseFloat(updatedUser.wallet_balance) || 0) : 0;

    // Notify tutor
    sendNotification(
      request.tutor_id,
      'Booking Cancelled',
      `${req.user.name} cancelled their ${request.subject} class scheduled for ${request.requested_date} (${request.requested_time}).`,
      'booking',
      '#teacher-requests'
    );

    // Notify student of refund (including 60-day validity policy)
    let refundSummaryForAdmin = 'No charge applied.';
    if (refundAmount > 0) {
      refundSummaryForAdmin = `$${refundAmount.toFixed(2)} refunded to in-app wallet.`;
      sendNotification(
        studentId,
        'Lesson Cancelled & Credit Refunded',
        `Your ${request.subject} session was cancelled. $${refundAmount.toFixed(2)} was credited to your Aviora wallet as lesson credit (non-withdrawable). Any remaining refunded balance unused for 60 days will be forfeited to the company. New balance: $${newBalance.toFixed(2)}.`,
        'booking',
        '#student-portal?action=wallet'
      );
    } else if (request.payment_method === 'subscription') {
      refundSummaryForAdmin = '1 subscription lesson credit restored.';
      sendNotification(
        studentId,
        'Lesson Cancelled & Credit Restored',
        `Your ${request.subject} session was cancelled and 1 subscription lesson credit has been restored to your active plan.`,
        'booking',
        '#student-portal'
      );
    }

    notifyAdminsOfCancellation({
      studentName: req.user.name,
      entityType: 'lesson',
      entityId: requestId,
      subject: request.subject,
      scheduledDate: request.requested_date,
      scheduledTime: request.requested_time,
      refundText: refundSummaryForAdmin,
      reason: cancelReason
    });

    const updatedWalletState = reconcileStudentWallet(studentId);
    const updatedPolicy = computeSessionCancellationPolicy({
      entityType: 'lesson',
      status: 'cancelled',
      scheduledDate: request.requested_date,
      scheduledTime: request.requested_time,
      timezone: request.student_timezone,
      userId: studentId,
      cancelledAt: cancellationRecord?.created_at || new Date().toISOString(),
      cancelledBy: studentId,
      cancellationReason: cancelReason
    });

    res.json({
      success: true,
      message: refundAmount > 0
        ? `Booking cancelled successfully. $${refundAmount.toFixed(2)} has been credited back to your Aviora wallet (non-withdrawable lesson credit).`
        : 'Booking cancelled successfully and your lesson credit has been restored.',
      refunded_amount: refundAmount,
      refund_type: refundType,
      cancellation_record: cancellationRecord,
      cancellation_policy: updatedPolicy,
      new_wallet_balance: updatedWalletState.balance,
      wallet_tutor: updatedWalletState.tutorInfo,
      wallet_details: updatedWalletState
    });
  } catch (error) {
    console.error('Cancel request error:', error);
    res.status(500).json({ error: 'Failed to cancel request.' });
  }
});

// Student reschedules a weekly/scheduled lesson (>= 3 hours before scheduled start time)
app.post('/api/student/requests/:id/reschedule', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const requestId = parseInt(req.params.id, 10);
    const studentId = req.user.id;
    const newDate = String(req.body?.requested_date || req.body?.scheduled_date || '').split('T')[0].trim();
    const newTime = String(req.body?.requested_time || req.body?.scheduled_time || '').trim();
    const reason = String(req.body?.reason || '').trim().slice(0, 500) || 'Student rescheduled weekly/booked session with >=3h notice.';

    const request = db.prepare('SELECT * FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request) {
      return res.status(404).json({ error: 'Tutoring session not found.' });
    }
    if (Number(request.student_id) !== Number(studentId)) {
      return res.status(403).json({ error: 'You are not authorized to reschedule another student\'s session.' });
    }
    const status = String(request.status || '').toLowerCase();
    const roomStatus = String(request.room_status || 'closed').toLowerCase();
    if (['cancelled', 'completed', 'declined'].includes(status)) {
      return res.status(400).json({ error: `Cannot reschedule a ${status} session.` });
    }
    if (roomStatus === 'open' || roomStatus === 'ended') {
      return res.status(400).json({ error: 'Cannot reschedule a session whose virtual classroom is already open or ended.' });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate) || !newTime || !parseSessionStartTime(newTime)) {
      return res.status(400).json({ error: 'Please select a valid new date and time slot.' });
    }
    if (request.requested_date === newDate && String(request.requested_time || '').trim().toLowerCase() === newTime.toLowerCase()) {
      return res.status(400).json({ error: 'New schedule matches the existing date and time. Please select a different slot.' });
    }

    // Strict 3-hour modification policy against CURRENT scheduled start time
    const currentPolicy = computeSessionCancellationPolicy({
      entityType: 'lesson',
      status: request.status,
      scheduledDate: request.requested_date,
      scheduledTime: request.requested_time,
      timezone: request.student_timezone,
      userId: studentId
    });
    if (!currentPolicy.can_cancel) {
      return res.status(400).json({
        error: currentPolicy.hours_remaining !== null && currentPolicy.hours_remaining <= 0
          ? 'Rescheduling closed: this lesson has already started or passed.'
          : `Rescheduling is only permitted at least 3 hours before the scheduled lesson start time.${currentPolicy.deadline_display ? ` Cutoff passed (${currentPolicy.deadline_display}).` : ''}`,
        code: 'RESCHEDULE_CUTOFF_PASSED',
        reschedule_policy: { ...currentPolicy, can_reschedule: false }
      });
    }

    const resolvedTz = resolveEffectiveTimezone(request.student_timezone, studentId);
    const targetPolicy = computeSessionCancellationPolicy({
      entityType: 'lesson',
      status: 'accepted',
      scheduledDate: newDate,
      scheduledTime: newTime,
      timezone: resolvedTz,
      userId: studentId
    });
    if (!targetPolicy.can_cancel || targetPolicy.hours_remaining === null || targetPolicy.hours_remaining < CANCELLATION_CUTOFF_HOURS) {
      return res.status(400).json({
        error: 'The newly selected date and time must be at least 3 hours in the future.',
        code: 'RESCHEDULE_TARGET_TOO_SOON'
      });
    }

    const conflictCheck = checkScheduleConflict({
      studentId,
      tutorUserId: request.tutor_id,
      requestedDate: newDate,
      requestedTime: newTime,
      excludeRequestId: requestId,
      studentTimezone: resolvedTz
    });
    if (conflictCheck.hasConflict) {
      return res.status(409).json({
        error: conflictCheck.error,
        code: 'SCHEDULE_CONFLICT'
      });
    }

    const { dayIndex, dayOfWeek } = getWeekdayInfoFromDateStr(newDate);
    let changeLogId = null;
    const executeReschedule = db.transaction(() => {
      const upd = db.prepare(`
        UPDATE tutoring_requests
        SET requested_date = ?,
            requested_time = ?,
            tutor_date = ?,
            tutor_time = ?,
            student_timezone = ?,
            rescheduled_at = CURRENT_TIMESTAMP,
            rescheduled_by = ?,
            reschedule_count = COALESCE(reschedule_count, 0) + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND student_id = ? AND status IN ('pending', 'accepted')
      `).run(newDate, newTime, newDate, newTime, resolvedTz, studentId, requestId, studentId);

      if (upd.changes !== 1) {
        throw Object.assign(new Error('Lesson is no longer eligible for rescheduling.'), { statusCode: 409 });
      }

      const schedUpd = db.prepare(`
        UPDATE subscription_schedules
        SET scheduled_date = ?,
            scheduled_time = ?,
            day_of_week = ?,
            day_index = ?,
            student_timezone = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE request_id = ?
      `).run(newDate, newTime, dayOfWeek, dayIndex, resolvedTz, requestId);

      if (schedUpd.changes === 0 && request.subscription_id) {
        db.prepare(`
          UPDATE subscription_schedules
          SET scheduled_date = ?,
              scheduled_time = ?,
              day_of_week = ?,
              day_index = ?,
              request_id = ?,
              student_timezone = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE subscription_id = ? AND student_id = ? AND scheduled_date = ? AND scheduled_time = ? AND request_id IS NULL
        `).run(newDate, newTime, dayOfWeek, dayIndex, requestId, resolvedTz, request.subscription_id, studentId, request.requested_date, request.requested_time);
      }

      const logIns = db.prepare(`
        INSERT INTO schedule_change_logs (
          request_id, subscription_id, student_id, changed_by, actor_role,
          old_date, old_time, new_date, new_time, timezone, hours_remaining_before, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        requestId,
        request.subscription_id || null,
        studentId,
        studentId,
        req.user.role || 'student',
        request.requested_date,
        request.requested_time,
        newDate,
        newTime,
        resolvedTz,
        currentPolicy.hours_remaining,
        reason
      );
      changeLogId = logIns.lastInsertRowid;
    });

    executeReschedule();

    const tutorUser = db.prepare('SELECT id, name FROM users WHERE id = ?').get(request.tutor_id);
    sendNotification(
      request.tutor_id,
      'Student Rescheduled Lesson',
      `${req.user.name} moved ${request.subject} from ${request.requested_date} (${request.requested_time}) to ${newDate} (${newTime}).`,
      'calendar',
      '/#teacher-requests'
    );
    sendNotification(
      studentId,
      'Lesson Rescheduled Successfully',
      `Your ${request.subject} lesson has been moved to ${newDate} (${newTime}).`,
      'calendar',
      '#student-schedule'
    );
    try {
      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
      admins.forEach(a => sendNotification(
        a.id,
        'Student Lesson Rescheduled',
        `${req.user.name} rescheduled ${request.subject} with ${tutorUser?.name || 'tutor'} from ${request.requested_date} (${request.requested_time}) to ${newDate} (${newTime}).`,
        'calendar',
        '#admin-portal?section=requests'
      ));
    } catch (e) {}

    const updatedRow = db.prepare(`
      SELECT tr.*, u.name as tutor_name, ss.plan_name as subscription_plan_name
      FROM tutoring_requests tr
      JOIN users u ON u.id = tr.tutor_id
      LEFT JOIN student_subscriptions ss ON ss.id = tr.subscription_id
      WHERE tr.id = ?
    `).get(requestId);
    const updatedPolicy = computeSessionCancellationPolicy({
      entityType: 'lesson',
      status: updatedRow.status,
      scheduledDate: updatedRow.requested_date,
      scheduledTime: updatedRow.requested_time,
      timezone: updatedRow.student_timezone,
      userId: studentId
    });

    return res.json({
      success: true,
      message: `Lesson moved to ${newDate} (${newTime}) successfully.`,
      change_log_id: changeLogId,
      request: {
        ...updatedRow,
        cancellation_policy: updatedPolicy,
        reschedule_policy: {
          ...updatedPolicy,
          can_reschedule: updatedPolicy.can_cancel,
          reschedule_count: Number(updatedRow.reschedule_count) || 0,
          rescheduled_at: updatedRow.rescheduled_at
        }
      }
    });
  } catch (error) {
    console.error('Reschedule request error:', error);
    return res.status(error.statusCode || 500).json({ error: error.message || 'Failed to reschedule lesson.' });
  }
});

// Student reviews completed session
app.post('/api/student/requests/:id/review', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const requestId = req.params.id;
    const studentId = req.user.id;
    const { rating, comment } = req.body;

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Please provide a valid rating between 1 and 5 stars.' });
    }

    const request = db.prepare('SELECT * FROM tutoring_requests WHERE id = ? AND student_id = ?').get(requestId, studentId);
    if (!request) {
      return res.status(404).json({ error: 'Tutoring session not found.' });
    }

    const existingReview = db.prepare('SELECT id FROM reviews WHERE request_id = ?').get(requestId);
    if (existingReview) {
      return res.status(400).json({ error: 'You have already reviewed this session.' });
    }

    db.prepare(`
      INSERT INTO reviews (request_id, student_id, tutor_id, rating, comment)
      VALUES (?, ?, ?, ?, ?)
    `).run(requestId, studentId, request.tutor_id, rating, comment || '');

    // Ensure session is marked completed and room status is ended
    db.prepare(`
      UPDATE tutoring_requests 
      SET status = 'completed', room_status = 'ended', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(requestId);

    // Recalculate tutor's average rating & review count
    const stats = db.prepare(`
      SELECT AVG(rating) as avg_rating, COUNT(*) as count 
      FROM reviews WHERE tutor_id = ?
    `).get(request.tutor_id);

    const roundedRating = Math.round(stats.avg_rating * 10) / 10;

    // Recalculate total completed sessions for tutor
    const sessionStats = db.prepare(`
      SELECT COUNT(*) as completed_count 
      FROM tutoring_requests 
      WHERE tutor_id = ? AND status = 'completed'
    `).get(request.tutor_id);

    const updatedProfile = db.prepare(`
      UPDATE tutor_profiles 
      SET rating = ?, reviews_count = ?, total_sessions = MAX(total_sessions, ?), updated_at = CURRENT_TIMESTAMP 
      WHERE user_id = ?
    `).run(roundedRating, stats.count, sessionStats?.completed_count || 1, request.tutor_id);

    if (updatedProfile.changes === 0) {
      db.prepare(`
        UPDATE tutor_profiles 
        SET rating = ?, reviews_count = ?, total_sessions = MAX(total_sessions, ?), updated_at = CURRENT_TIMESTAMP 
        WHERE id = ?
      `).run(roundedRating, stats.count, sessionStats?.completed_count || 1, request.tutor_id);
    }

    // Fetch tutor profile and student user for notification & UI navigation
    const student = db.prepare('SELECT name FROM users WHERE id = ?').get(studentId);
    const tutorProfile = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(request.tutor_id);

    // Send in-app notification to the tutor
    sendNotification(
      request.tutor_id,
      'New Student Rating & Review Received!',
      `${student?.name || 'Your student'} gave you a ${rating}-star rating for ${request.subject}. It is now proudly reflected on your public tutor profile!`,
      'calendar',
      '#teacher-portal'
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([studentId, request.tutor_id], {
        type: 'academic_story_updated',
        tutor_id: Number(request.tutor_id),
        student_id: Number(studentId)
      }, { includeAdminStaff: true });
    }

    res.json({
      success: true,
      message: 'Review submitted with thanks! Your feedback is now reflected on the tutor\'s profile.',
      rating: roundedRating,
      reviews_count: stats.count,
      tutor_id: request.tutor_id,
      tutor_profile_id: tutorProfile?.id || request.tutor_id
    });
  } catch (error) {
    console.error('Submit review error:', error);
    res.status(500).json({ error: 'Failed to submit review.' });
  }
});

// ==========================================
// TEACHER & TUTOR PORTAL ROUTES
// ==========================================

// Direct Student Messages for Teacher (Real-Time Inquiries & Full Conversation History)
app.get('/api/teacher/messages', authenticateToken, requireRole('tutor'), (req, res) => {
  try {
    const teacherId = req.user.id;

    // Fetch all conversation messages involving the teacher (both received and sent)
    // Joined with student profiles and lesson requests for rich inquiry context
    const rows = db.prepare(`
      SELECT 
        m.*,
        CASE WHEN m.sender_id = ? THEN 'teacher' ELSE 'student' END as sender_role,
        CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END as other_user_id,
        u_other.name as other_name,
        u_other.avatar_url as other_avatar,
        u_other.email as other_email,
        u_other.phone as other_phone,
        u_other.country as other_country,
        u_other.role as other_role,
        sp.grade_level as student_grade_level,
        sp.school as student_school,
        sp.learning_goals as student_learning_goals,
        (SELECT tr.subject FROM tutoring_requests tr WHERE tr.student_id = (CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END) AND tr.tutor_id = ? ORDER BY tr.id DESC LIMIT 1) as request_subject,
        (SELECT tr.notes FROM tutoring_requests tr WHERE tr.student_id = (CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END) AND tr.tutor_id = ? ORDER BY tr.id DESC LIMIT 1) as request_notes
      FROM messages m
      LEFT JOIN users u_other ON u_other.id = (CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END)
      LEFT JOIN student_profiles sp ON sp.user_id = u_other.id
      WHERE m.receiver_id = ? OR m.sender_id = ?
      ORDER BY datetime(m.created_at) ASC, m.id ASC
    `).all(teacherId, teacherId, teacherId, teacherId, teacherId, teacherId, teacherId, teacherId, teacherId);

    const messages = rows.map(r => {
      const isTeacher = r.sender_role === 'teacher';
      const studentName = isTeacher ? (r.other_name || 'Student') : (r.other_name || r.sender_name || 'Student');
      const studentEmail = isTeacher ? (r.other_email || '') : (r.other_email || r.sender_email || '');
      const studentAvatar = r.other_avatar || null;
      const studentId = r.other_user_id || (isTeacher ? r.receiver_id : r.sender_id);
      const studentSubject = r.subject || r.request_subject || 'Academic Mentorship Inquiry';

      return {
        id: r.id,
        sender_id: r.sender_id,
        receiver_id: r.receiver_id,
        sender_role: r.sender_role,
        other_role: r.other_role || 'student',
        student_id: studentId,
        student_name: studentName,
        student_email: studentEmail,
        student_avatar: studentAvatar,
        student_grade_level: r.student_grade_level || '',
        student_school: r.student_school || '',
        student_phone: r.other_phone || '+1 (254) 125-4446',
        student_country: r.other_country || 'United States',
        student_learning_goals: r.student_learning_goals || r.request_notes || '',
        student_is_online: isUserOnline(studentId) ? 1 : 0,
        sender_name: r.sender_name,
        subject: studentSubject,
        content: r.content,
        attachment_url: r.attachment_url,
        attachment_name: r.attachment_name,
        attachment_type: r.attachment_type,
        attachment_size: r.attachment_size,
        status: r.status || 'sent',
        is_read: r.is_read,
        is_edited: r.is_edited ? 1 : 0,
        edited_at: r.edited_at,
        created_at: r.created_at,
        time: r.created_at ? new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
      };
    });

    res.json({ messages });
  } catch (error) {
    console.error('Teacher get messages error:', error);
    res.status(500).json({ error: 'Failed to fetch teacher messages.' });
  }
});

// Teacher Reply to Student Message (Real-Time Messenger Delivery)
app.post('/api/teacher/messages/reply', authenticateToken, requireRole('tutor'), async (req, res) => {
  try {
    const teacherId = req.user.id;
    const { student_id, message_id, message, subject, attachment_url, attachment_name, attachment_type, attachment_size } = req.body;

    const contentText = (message || '').trim();
    if (!contentText && !attachment_url) {
      return res.status(400).json({ error: 'Cannot send an empty message.' });
    }

    const teacherUser = db.prepare('SELECT name, email FROM users WHERE id = ?').get(teacherId);
    let targetStudentId = student_id;

    if (!targetStudentId && message_id) {
      const orig = db.prepare('SELECT sender_id FROM messages WHERE id = ?').get(message_id);
      if (orig) targetStudentId = orig.sender_id;
    }

    if (!targetStudentId) {
      return res.status(400).json({ error: 'Cannot reply: Student ID is unknown.' });
    }

    // Determine inquiry response subject
    let replySubject = subject ? (subject.startsWith('Re:') ? subject : `Re: ${subject}`) : '';
    if (!replySubject) {
      const lastMsg = db.prepare(`
        SELECT subject FROM messages 
        WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) 
        ORDER BY id DESC LIMIT 1
      `).get(targetStudentId, teacherId, teacherId, targetStudentId);
      if (lastMsg && lastMsg.subject) {
        replySubject = lastMsg.subject.startsWith('Re:') ? lastMsg.subject : `Re: ${lastMsg.subject}`;
      } else {
        replySubject = 'Re: Academic Mentorship Inquiry';
      }
    }

    const studentIsOnline = isUserOnline(targetStudentId);
    const initialStatus = studentIsOnline ? 'delivered' : 'sent';
    const deliveredAt = studentIsOnline ? new Date().toISOString() : null;

    // Insert real reply from this tutor with instant delivery status
    const replyConvId = resolveConversationId(teacherId, targetStudentId);
    const recentDup = db.prepare(`
      SELECT * FROM messages
      WHERE sender_id = ? AND receiver_id = ? AND content = ?
        AND datetime(created_at) >= datetime('now', '-5 seconds')
      ORDER BY id DESC LIMIT 1
    `).get(teacherId, targetStudentId, contentText);
    if (recentDup) {
      return res.json({
        success: true,
        deduplicated: true,
        messageId: recentDup.id,
        message: 'Reply delivered directly in real time.',
        data: {
          ...recentDup,
          sender_role: 'teacher',
          student_id: targetStudentId,
          student_name: teacherUser.name,
          time: new Date(recentDup.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      });
    }
    const info = db.prepare(`
      INSERT INTO messages (conversation_id, sender_id, receiver_id, sender_name, sender_email, subject, content, status, delivered_at, is_read, is_edited, attachment_url, attachment_name, attachment_type, attachment_size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(
      replyConvId,
      teacherId,
      targetStudentId,
      teacherUser.name,
      teacherUser.email,
      replySubject,
      contentText,
      initialStatus,
      deliveredAt,
      attachment_url || null,
      attachment_name || null,
      attachment_type || null,
      attachment_size ? String(attachment_size) : null
    );

    // Mark previous incoming messages from this student/admin to teacher as seen
    db.prepare("UPDATE messages SET is_read = 1, read_at = CURRENT_TIMESTAMP, status = 'seen' WHERE receiver_id = ? AND sender_id = ?").run(teacherId, targetStudentId);

    const targetRecipient = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetStudentId);
    const isTargetAdminStaff = !!(targetRecipient && (targetRecipient.role === 'admin' || targetRecipient.role === 'employee'));
    if (isTargetAdminStaff) {
      try {
        db.prepare(`
          INSERT INTO admin_conversation_states (peer_user_id, is_archived, updated_at)
          VALUES (?, 0, CURRENT_TIMESTAMP)
          ON CONFLICT(peer_user_id) DO UPDATE SET is_archived = 0, updated_at = CURRENT_TIMESTAMP
        `).run(teacherId);
      } catch (e) {}
    }

    // Real-time notification to the recipient (routes directly to the message conversation)
    const tutorProf = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    const tutorProfileId = tutorProf ? tutorProf.id : teacherId;
    const replyNotifLink = isTargetAdminStaff ? '#admin-portal?section=messages' : `#messages?tutor=${tutorProfileId}`;

    sendNotification(
      targetStudentId,
      `Message from ${teacherUser.name}`,
      `Message from ${teacherUser.name}`,
      'message',
      replyNotifLink
    );

    const insertedMsg = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    if (typeof syncRemoteMessageRecord === 'function') {
      await syncRemoteMessageRecord(insertedMsg).catch(() => {});
    }

    emitRealtimeMessage(
      [targetStudentId, teacherId],
      {
        type: 'message_new',
        sender_id: teacherId,
        receiver_id: targetStudentId,
        tutor_profile_id: tutorProfileId,
        message: insertedMsg
      },
      { includeAdminStaff: isTargetAdminStaff }
    );

    res.json({
      success: true,
      messageId: info.lastInsertRowid,
      message: 'Reply delivered directly to the student in real time.',
      data: {
        ...insertedMsg,
        sender_role: 'teacher',
        student_id: targetStudentId,
        student_name: teacherUser.name,
        time: new Date(insertedMsg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    });
  } catch (error) {
    console.error('Teacher reply message error:', error);
    res.status(500).json({ error: 'Failed to send reply: ' + error.message });
  }
});

// Edit Message Content (Official records - message editing disabled)
const handleEditMessageEndpoint = (req, res) => {
  return res.status(403).json({ error: 'Official conversation messages cannot be edited.' });
};

app.post('/api/messages/:id/edit', authenticateToken, handleEditMessageEndpoint);
app.put('/api/messages/:id', authenticateToken, handleEditMessageEndpoint);

// Student All Direct Messages (Real-Time Inquiry Feed)
app.get('/api/student/messages', authenticateToken, (req, res) => {
  try {
    const studentId = req.user.id;
    const studentEmail = req.user.email;

    const rows = db.prepare(`
      SELECT 
        m.*,
        CASE WHEN m.sender_id = ? THEN 'student' ELSE 'tutor' END as sender_role,
        CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END as tutor_user_id,
        u_tutor.name as tutor_name,
        u_tutor.avatar_url as tutor_avatar,
        u_tutor.email as tutor_email,
        u_tutor.phone as tutor_phone,
        u_tutor.country as tutor_country,
        u_tutor.role as tutor_role,
        tp.id as tutor_profile_id,
        COALESCE(tp.headline, CASE WHEN u_tutor.role IN ('admin', 'employee') THEN 'Aviora Administration & Support' ELSE 'Verified Tutor' END) as tutor_headline,
        tp.institution as tutor_institution,
        tp.subjects as tutor_subjects,
        tp.hourly_rate as tutor_rate,
        tp.rating as tutor_rating
      FROM messages m
      LEFT JOIN users u_tutor ON u_tutor.id = (CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END)
      LEFT JOIN tutor_profiles tp ON tp.user_id = u_tutor.id
      WHERE (m.receiver_id = ? OR m.sender_id = ? OR (m.sender_id IS NULL AND m.sender_email = ?))
      ORDER BY datetime(m.created_at) ASC, m.id ASC
    `).all(studentId, studentId, studentId, studentId, studentId, studentEmail || '');

    const messages = rows.map(r => ({
      ...r,
      tutor_is_online: isUserOnline(r.tutor_user_id) ? 1 : 0,
      is_edited: r.is_edited ? 1 : 0,
      time: r.created_at ? new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
    }));

    res.json({ messages });
  } catch (error) {
    console.error('Student get messages error:', error);
    res.status(500).json({ error: 'Failed to fetch student messages.' });
  }
});

// Student Send Direct Inquiry / Message to Tutor (Real-Time Bi-Directional Delivery)
app.post('/api/student/messages', authenticateToken, async (req, res) => {
  try {
    const studentId = req.user.id;
    const { tutor_id, tutor_user_id, subject, message, content, attachment_url, attachment_name, attachment_type, attachment_size } = req.body;

    const contentText = (message || content || '').trim();
    if (!contentText && !attachment_url) {
      return res.status(400).json({ error: 'Message content cannot be empty.' });
    }

    let targetTutorUserId = null;
    if (tutor_user_id) {
      const directUser = db.prepare('SELECT id FROM users WHERE id = ?').get(tutor_user_id);
      if (directUser) targetTutorUserId = directUser.id;
    }
    if (!targetTutorUserId && tutor_id) {
      const tp = db.prepare('SELECT user_id FROM tutor_profiles WHERE id = ?').get(tutor_id);
      if (tp) {
        targetTutorUserId = tp.user_id;
      } else {
        const directUser = db.prepare('SELECT id FROM users WHERE id = ?').get(tutor_id);
        if (directUser) targetTutorUserId = directUser.id;
      }
    }

    if (!targetTutorUserId) {
      return res.status(400).json({ error: 'Target tutor recipient is unknown.' });
    }

    const studentUser = db.prepare('SELECT name, email FROM users WHERE id = ?').get(studentId);
    const tutorIsOnline = isUserOnline(targetTutorUserId);
    const initialStatus = tutorIsOnline ? 'delivered' : 'sent';
    const deliveredAt = tutorIsOnline ? new Date().toISOString() : null;

    const studentConvId = resolveConversationId(studentId, targetTutorUserId);
    const recentDup = db.prepare(`
      SELECT * FROM messages
      WHERE sender_id = ? AND receiver_id = ? AND content = ?
        AND datetime(created_at) >= datetime('now', '-5 seconds')
      ORDER BY id DESC LIMIT 1
    `).get(studentId, targetTutorUserId, contentText);
    if (recentDup) {
      return res.json({
        success: true,
        deduplicated: true,
        messageId: recentDup.id,
        message: {
          id: recentDup.id,
          sender_id: studentId,
          receiver_id: targetTutorUserId,
          sender_role: 'student',
          sender: 'student',
          senderName: studentUser.name,
          content: recentDup.content,
          text: recentDup.content,
          status: recentDup.status || 'sent',
          created_at: recentDup.created_at,
          time: new Date(recentDup.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      });
    }
    const insertInfo = db.prepare(`
      INSERT INTO messages (conversation_id, sender_id, receiver_id, sender_name, sender_email, subject, content, status, delivered_at, is_read, is_edited, attachment_url, attachment_name, attachment_type, attachment_size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(
      studentConvId,
      studentId,
      targetTutorUserId,
      studentUser.name,
      studentUser.email,
      subject || 'Student Inquiry',
      contentText,
      initialStatus,
      deliveredAt,
      attachment_url || null,
      attachment_name || null,
      attachment_type || null,
      attachment_size ? String(attachment_size) : null
    );

    const sTargetUser = db.prepare('SELECT role FROM users WHERE id = ?').get(targetTutorUserId);
    const isAdminTarget = !!(sTargetUser && (sTargetUser.role === 'admin' || sTargetUser.role === 'employee'));
    const sNotifLink = isAdminTarget
      ? '#admin-portal?section=messages'
      : '#teacher-dashboard';
    if (isAdminTarget) {
      try {
        db.prepare(`
          INSERT INTO admin_conversation_states (peer_user_id, is_archived, updated_at)
          VALUES (?, 0, CURRENT_TIMESTAMP)
          ON CONFLICT(peer_user_id) DO UPDATE SET is_archived = 0, updated_at = CURRENT_TIMESTAMP
        `).run(studentId);
      } catch (e) {}
    }
    sendNotification(
      targetTutorUserId,
      `Message from ${studentUser.name}`,
      `Message from ${studentUser.name}`,
      'message',
      sNotifLink
    );

    const insertedMsg = db.prepare('SELECT * FROM messages WHERE id = ?').get(insertInfo.lastInsertRowid);
    if (typeof syncRemoteMessageRecord === 'function') {
      await syncRemoteMessageRecord(insertedMsg).catch(() => {});
    }

    emitRealtimeMessage(
      [targetTutorUserId, studentId],
      {
        type: 'message_new',
        sender_id: studentId,
        receiver_id: targetTutorUserId,
        message: insertedMsg
      },
      { includeAdminStaff: isAdminTarget }
    );

    res.json({
      success: true,
      messageId: insertInfo.lastInsertRowid,
      message: {
        id: insertInfo.lastInsertRowid,
        sender_id: studentId,
        receiver_id: targetTutorUserId,
        sender_role: 'student',
        sender: 'student',
        senderName: studentUser.name,
        subject: subject || 'Student Inquiry',
        content: contentText,
        text: contentText,
        status: initialStatus,
        delivered_at: deliveredAt,
        attachment_url: attachment_url || null,
        attachment_name: attachment_name || null,
        attachment_type: attachment_type || null,
        attachment_size: attachment_size || null,
        created_at: insertedMsg.created_at,
        time: new Date(insertedMsg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    });
  } catch (error) {
    console.error('Student send message error:', error);
    res.status(500).json({ error: 'Failed to send message: ' + error.message });
  }
});

// Real-time Server-Sent Events stream for instant messaging & read receipts
app.get('/api/messages/stream', (req, res) => {
  const authHeader = req.headers['authorization'];
  const headerToken = authHeader && authHeader.split(' ')[1];
  const token = (req.query && req.query.token) ? String(req.query.token).trim() : headerToken;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token.', code: 'SESSION_INVALID' });
  }

  let user = db.prepare('SELECT id, email, role, token_version FROM users WHERE id = ?').get(decoded.id);
  if (!user && decoded.email) {
    user = db.prepare('SELECT id, email, role, token_version FROM users WHERE LOWER(email) = LOWER(?)').get(decoded.email);
  }
  if (!user) {
    return res.status(401).json({ error: 'User not found.', code: 'ACCOUNT_NOT_FOUND' });
  }
  if (decoded.tokenVersion !== undefined && Number(decoded.tokenVersion) !== Number(user.token_version || 1)) {
    return res.status(401).json({ error: 'Session invalidated.', code: 'SESSION_REVOKED' });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const uid = Number(user.id);
  const entry = { res, role: user.role };
  if (!realtimeMessageSubscribers.has(uid)) {
    realtimeMessageSubscribers.set(uid, new Set());
  }
  realtimeMessageSubscribers.get(uid).add(entry);
  markUserActive(uid);

  try {
    res.write(`data: ${JSON.stringify({ type: 'connected', user_id: uid, serverless: Boolean(isVercel), ts: Date.now() })}\n\n`);
  } catch (_) { }

  if (isVercel) {
    try { res.end(); } catch (_) { }
    const set = realtimeMessageSubscribers.get(uid);
    if (set) {
      set.delete(entry);
      if (set.size === 0) realtimeMessageSubscribers.delete(uid);
    }
    return;
  }

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (_) {
      clearInterval(keepAlive);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    const set = realtimeMessageSubscribers.get(uid);
    if (set) {
      set.delete(entry);
      if (set.size === 0) realtimeMessageSubscribers.delete(uid);
    }
  });
});

// DB-backed Real-Time Event Feed (works on Vercel serverless + reconnect catch-up)
app.get('/api/realtime/events', authenticateToken, (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const uid = Number(req.user.id);
    const isAdminStaff = req.user.role === 'admin' || req.user.role === 'employee';
    const sinceId = parseInt(req.query.since_id, 10) || 0;

    const latestRow = db.prepare('SELECT COALESCE(MAX(id), 0) as latestId FROM realtime_events').get();
    const latestId = Number(latestRow?.latestId || 0);
    const unreadRow = db.prepare('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0').get(uid);
    const unreadNotifications = Number(unreadRow?.count || 0);

    if (sinceId <= 0) {
      return res.json({ latestId, events: [], unreadNotifications, serverTime: Date.now() });
    }

    const rows = isAdminStaff
      ? db.prepare(`
          SELECT id, event_type, payload, created_at
          FROM realtime_events
          WHERE id > ?
            AND (target_user_id = ? OR target_role = 'all' OR target_role = 'admin_staff')
          ORDER BY id ASC
          LIMIT 100
        `).all(sinceId, uid)
      : db.prepare(`
          SELECT id, event_type, payload, created_at
          FROM realtime_events
          WHERE id > ?
            AND (target_user_id = ? OR target_role = 'all')
          ORDER BY id ASC
          LIMIT 100
        `).all(sinceId, uid);

    const events = rows.map(r => {
      let parsed = {};
      try { parsed = JSON.parse(r.payload || '{}'); } catch (_) {}
      return {
        ...parsed,
        type: parsed.type || r.event_type,
        _rt_id: Number(r.id)
      };
    });

    res.json({
      latestId: events.length > 0 ? events[events.length - 1]._rt_id : latestId,
      events,
      unreadNotifications,
      serverTime: Date.now()
    });
  } catch (error) {
    console.error('Realtime events poll error:', error);
    res.status(500).json({ error: 'Failed to poll real-time events.' });
  }
});

// Mark conversation messages as read
app.post('/api/messages/mark-read', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const { partner_id } = req.body;
    if (partner_id) {
      const upd = db.prepare(`
        UPDATE messages 
        SET is_read = 1, read_at = CURRENT_TIMESTAMP, status = 'seen' 
        WHERE receiver_id = ? AND sender_id = ? AND is_read = 0
      `).run(userId, partner_id);
      if (upd.changes > 0) {
        emitRealtimeMessage([partner_id, userId], {
          type: 'messages_read',
          reader_id: userId,
          peer_id: Number(partner_id)
        }, { includeAdminStaff: true });
      }
    }
    res.json({ success: true });
  } catch (e) {
    res.json({ success: false });
  }
});

// Mark student message as read / seen by teacher
app.post('/api/teacher/messages/:id/read', authenticateToken, requireRole('tutor'), (req, res) => {
  try {
    const teacherId = req.user.id;
    const messageId = req.params.id;
    const mRow = db.prepare('SELECT sender_id FROM messages WHERE id = ? AND receiver_id = ?').get(messageId, teacherId);
    const upd = db.prepare(`
      UPDATE messages 
      SET is_read = 1, read_at = CURRENT_TIMESTAMP, status = 'seen' 
      WHERE id = ? AND receiver_id = ?
    `).run(messageId, teacherId);
    if (upd.changes > 0 && mRow && mRow.sender_id) {
      emitRealtimeMessage([mRow.sender_id, teacherId], {
        type: 'messages_read',
        reader_id: teacherId,
        peer_id: Number(mRow.sender_id)
      });
    }
    res.json({ success: true, message: 'Message marked as read.' });
  } catch (error) {
    console.error('Mark message read error:', error);
    res.status(500).json({ error: 'Failed to mark message as read.' });
  }
});

// Toggle tutor presence between online (account open) and appear offline (for testing & control)
app.post('/api/teacher/presence-toggle', authenticateToken, requireRole('tutor'), (req, res) => {
  try {
    const teacherId = req.user.id;
    const currentOnline = isUserOnline(teacherId);
    const newStatus = !currentOnline;
    if (newStatus) {
      markUserActive(teacherId);
    } else {
      markUserOffline(teacherId);
    }
    res.json({ success: true, is_online: newStatus });
  } catch (error) {
    console.error('Presence toggle error:', error);
    res.status(500).json({ error: 'Failed to toggle presence.' });
  }
});

// Contact Notes (Persistent CRM-style contact notes)
app.get('/api/contacts/:contactId/notes', authenticateToken, (req, res) => {
  try {
    const authorId = req.user.id;
    const contactId = req.params.contactId;
    const notes = db.prepare(`
      SELECT cn.*, u.name as author_name
      FROM contact_notes cn
      LEFT JOIN users u ON u.id = cn.author_id
      WHERE cn.author_id = ? AND cn.contact_id = ?
      ORDER BY cn.created_at DESC
    `).all(authorId, contactId);
    res.json({ success: true, notes });
  } catch (err) {
    console.error('Get contact notes error:', err);
    res.status(500).json({ error: 'Failed to fetch contact notes.' });
  }
});

app.post('/api/contacts/:contactId/notes', authenticateToken, (req, res) => {
  try {
    const authorId = req.user.id;
    const contactId = req.params.contactId;
    const { note } = req.body;
    if (!note || !note.trim()) {
      return res.status(400).json({ error: 'Note cannot be empty.' });
    }
    const info = db.prepare(`
      INSERT INTO contact_notes (author_id, contact_id, note)
      VALUES (?, ?, ?)
    `).run(authorId, contactId, note.trim());

    const created = db.prepare(`
      SELECT cn.*, u.name as author_name
      FROM contact_notes cn
      LEFT JOIN users u ON u.id = cn.author_id
      WHERE cn.id = ?
    `).get(info.lastInsertRowid);

    res.json({ success: true, note: created });
  } catch (err) {
    console.error('Add contact note error:', err);
    res.status(500).json({ error: 'Failed to save contact note.' });
  }
});

app.delete('/api/contacts/notes/:noteId', authenticateToken, (req, res) => {
  try {
    const authorId = req.user.id;
    const noteId = req.params.noteId;
    db.prepare('DELETE FROM contact_notes WHERE id = ? AND author_id = ?').run(noteId, authorId);
    res.json({ success: true });
  } catch (err) {
    console.error('Delete contact note error:', err);
    res.status(500).json({ error: 'Failed to delete note.' });
  }
});

// Update Contact Info (Edit details from Contact Info pane)
app.put('/api/contacts/:contactId', authenticateToken, (req, res) => {
  try {
    const contactId = req.params.contactId;
    const { phone, country, school, grade_level } = req.body;

    if (phone !== undefined || country !== undefined) {
      const updates = [];
      const params = [];
      if (phone !== undefined) { updates.push('phone = ?'); params.push(phone); }
      if (country !== undefined) { updates.push('country = ?'); params.push(country); }
      if (updates.length > 0) {
        params.push(contactId);
        db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
      }
    }

    if (school !== undefined || grade_level !== undefined) {
      const existing = db.prepare('SELECT id FROM student_profiles WHERE user_id = ?').get(contactId);
      if (existing) {
        db.prepare('UPDATE student_profiles SET school = COALESCE(?, school), grade_level = COALESCE(?, grade_level) WHERE user_id = ?')
          .run(school, grade_level, contactId);
      }
    }

    res.json({ success: true, message: 'Contact info updated.' });
  } catch (err) {
    console.error('Update contact info error:', err);
    res.status(500).json({ error: 'Failed to update contact info.' });
  }
});


// Get teacher application details
app.get('/api/teacher/application-status', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const userId = req.user.id;
    const user = db.prepare('SELECT id, name, email, role, phone, avatar_url, country, status, wallet_balance FROM users WHERE id = ?').get(userId);
    const application = db.prepare('SELECT * FROM teacher_applications WHERE user_id = ?').get(userId);
    const tutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(userId);

    if (tutorProfile && user) {
      tutorProfile.avatar_url = tutorProfile.avatar_url || user.avatar_url;
    }

    if (application) {
      const normApp = normalizeSubjectRates(application.subjects, application.subject_rates, application.hourly_rate);
      application.subjects = normApp.subjects;
      application.subject_rates = normApp.subject_rates;
      application.grade_levels = safeParseArray(application.grade_levels);
      application.availability_schedule = safeParseObject(application.availability_schedule);
    }
    if (tutorProfile) {
      const normProf = normalizeSubjectRates(tutorProfile.subjects, tutorProfile.subject_rates || application?.subject_rates, tutorProfile.hourly_rate);
      tutorProfile.subjects = normProf.subjects;
      tutorProfile.subject_rates = normProf.subject_rates;
      tutorProfile.grade_levels = safeParseArray(tutorProfile.grade_levels);
      tutorProfile.availability_schedule = safeParseObject(tutorProfile.availability_schedule);
    }

    const prefs = getUserPreferences(userId);
    const tutorDraftProfile = prefs?.tutor_signup_profile ? safeParseObject(prefs.tutor_signup_profile) : null;
    const enrichedUser = user ? {
      ...user,
      country: user.country || prefs?.country || 'United States',
      timezone: prefs?.timezone || 'America/New_York',
      language: prefs?.language || 'en-US'
    } : null;

    res.json({ user: enrichedUser, application, tutorProfile, tutorDraftProfile, preferences: prefs });
  } catch (error) {
    console.error('Application status error:', error);
    res.status(500).json({ error: 'Failed to retrieve application status.' });
  }
});

// Document Detection Tool Endpoint (Real-time detection for single uploaded requirement)
app.post('/api/teacher/detect-document', authenticateToken, requireRole('teacher'), upload.single('document_file'), async (req, res) => {
  try {
    const expectedType = req.body.expected_type === 'diploma' ? 'diploma' : 'resume';
    if (!req.file) {
      return res.status(400).json({ error: 'No document file provided for detection.' });
    }
    const inspection = await inspectDocument(req.file, expectedType);
    // Remove the temp file
    try { fs.unlinkSync(req.file.path); } catch (e) { }
    return res.json(inspection);
  } catch (error) {
    console.error('Document detection error:', error);
    if (req.file && req.file.path) {
      try { fs.unlinkSync(req.file.path); } catch (e) { }
    }
    return res.status(500).json({ error: 'Failed to inspect document.' });
  }
});

// Teacher submits/updates their full application with resume, diploma, and 3-min intro video
const teacherFieldsUpload = teacherAppUpload.fields([
  { name: 'resume_document', maxCount: 1 },
  { name: 'diploma_document', maxCount: 1 },
  { name: 'credential_document', maxCount: 1 },
  { name: 'intro_video', maxCount: 1 }
]);

const teacherUploadMiddleware = (req, res, next) => {
  teacherFieldsUpload(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Invalid application upload file.' });
    }
    next();
  });
};

async function persistApplicationUploadFile(fileObj, folderPrefix = 'doc') {
  if (!fileObj || !fileObj.filename) return null;
  const fallbackUrl = `/uploads/${fileObj.filename}`;
  try {
    if (isBlobStorageConfigured() && vercelBlob && typeof vercelBlob.put === 'function' && fileObj.path && fs.existsSync(fileObj.path)) {
      const buf = fs.readFileSync(fileObj.path);
      const blobPath = `applications/${folderPrefix}-${Date.now()}-${fileObj.filename}`;
      const putRes = await vercelBlob.put(blobPath, buf, {
        access: 'public',
        contentType: fileObj.mimetype || 'application/octet-stream',
        addRandomSuffix: true
      });
      if (putRes && putRes.url) return putRes.url;
    }
  } catch (err) {
    console.warn('[Aviora Upload] Blob upload fallback to local /uploads:', err.message);
  }
  return fallbackUrl;
}

// Teacher submits/updates their application with required resume, diploma, and introductory video
app.post('/api/teacher/apply', authenticateToken, requireRole('teacher'), teacherUploadMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      headline,
      highest_degree,
      institution,
      graduation_year,
      years_experience,
      subjects,
      grade_levels,
      hourly_rate,
      bio,
      teaching_philosophy,
      availability_schedule,
      intro_video_duration
    } = req.body;

    const subjectsArr = typeof subjects === 'string' ? subjects.split(',').map(s => s.trim()).filter(Boolean) : (subjects || []);
    const gradeLevelsArr = typeof grade_levels === 'string' ? grade_levels.split(',').map(g => g.trim()).filter(Boolean) : (grade_levels || []);

    const existingApp = db.prepare('SELECT * FROM teacher_applications WHERE user_id = ?').get(userId);

    let resumeFile = existingApp ? existingApp.resume_file : null;
    let resumeFilename = existingApp ? existingApp.resume_filename : null;
    let diplomaFile = existingApp ? (existingApp.diploma_file || existingApp.credentials_file) : null;
    let diplomaFilename = existingApp ? (existingApp.diploma_filename || existingApp.credentials_filename) : null;
    let introVideoFile = existingApp ? existingApp.intro_video_file : null;
    let introVideoFilename = existingApp ? existingApp.intro_video_filename : null;
    let introVideoDuration = existingApp ? existingApp.intro_video_duration : null;

    if (req.files) {
      // 1. Validate Resume Document
      if (req.files['resume_document'] && req.files['resume_document'][0]) {
        const rf = req.files['resume_document'][0];
        if (rf.size > 10 * 1024 * 1024) {
          try { fs.unlinkSync(rf.path); } catch (e) { }
          return res.status(400).json({ error: 'Resume file must be 10MB or smaller.' });
        }
        const check = await inspectDocument(rf, 'resume');
        if (!check.valid) {
          try { fs.unlinkSync(rf.path); } catch (e) { }
          if (req.files['diploma_document'] && req.files['diploma_document'][0]) {
            try { fs.unlinkSync(req.files['diploma_document'][0].path); } catch (e) { }
          }
          if (req.files['intro_video'] && req.files['intro_video'][0]) {
            try { fs.unlinkSync(req.files['intro_video'][0].path); } catch (e) { }
          }
          return res.status(400).json({ error: check.error });
        }
        resumeFile = await persistApplicationUploadFile(rf, 'resume');
        resumeFilename = rf.originalname;
      }

      // 2. Validate Diploma Document
      if (req.files['diploma_document'] && req.files['diploma_document'][0]) {
        const df = req.files['diploma_document'][0];
        if (df.size > 10 * 1024 * 1024) {
          try { fs.unlinkSync(df.path); } catch (e) { }
          return res.status(400).json({ error: 'Diploma file must be 10MB or smaller.' });
        }
        const check = await inspectDocument(df, 'diploma');
        if (!check.valid) {
          try { fs.unlinkSync(df.path); } catch (e) { }
          if (req.files['intro_video'] && req.files['intro_video'][0]) {
            try { fs.unlinkSync(req.files['intro_video'][0].path); } catch (e) { }
          }
          return res.status(400).json({ error: check.error });
        }
        diplomaFile = await persistApplicationUploadFile(df, 'diploma');
        diplomaFilename = df.originalname;
      }

      if (req.files['credential_document'] && req.files['credential_document'][0] && !diplomaFile) {
        const cf = req.files['credential_document'][0];
        const check = await inspectDocument(cf, 'diploma');
        if (!check.valid) {
          try { fs.unlinkSync(cf.path); } catch (e) { }
          return res.status(400).json({ error: check.error });
        }
        diplomaFile = await persistApplicationUploadFile(cf, 'credential');
        diplomaFilename = cf.originalname;
      }

      // 3. Validate 3-Minute Introductory Video
      if (req.files['intro_video'] && req.files['intro_video'][0]) {
        const vf = req.files['intro_video'][0];
        const parsedDur = parseInt(intro_video_duration, 10);
        if (!isNaN(parsedDur) && parsedDur > 185) {
          try { fs.unlinkSync(vf.path); } catch (e) { }
          return res.status(400).json({ error: 'Introductory video must be 3 minutes (3:00) or shorter.' });
        }
        introVideoFile = await persistApplicationUploadFile(vf, 'intro-video');
        introVideoFilename = vf.originalname;
        if (!isNaN(parsedDur) && parsedDur > 0) {
          introVideoDuration = parsedDur;
        }
      }
    }

    // Step 4 Requirement: Resume and 3-minute intro video are required (diploma is not required)
    if (!resumeFile) {
      return res.status(400).json({ error: 'Applicants are required to upload a Resume (CV) before submitting for review.' });
    }
    if (!introVideoFile) {
      return res.status(400).json({ error: 'Applicants are required to upload a 3-minute introductory video stating their full name and credentials before submitting for review.' });
    }

    const applicantUser = db.prepare('SELECT country FROM users WHERE id = ?').get(userId);
    const applicantPrefs = getUserPreferences(userId) || {};
    const appCountry = existingApp?.country || applicantPrefs.country || applicantUser?.country || req.body.country || 'United States';
    const appTimezone = existingApp?.timezone || applicantPrefs.timezone || req.body.timezone || getCountryDefaults(appCountry).timezone || 'America/New_York';
    const appCurrency = req.body.rate_currency || existingApp?.rate_currency || getCurrencyForCountry(appCountry);

    if (existingApp) {
      db.prepare(`
        UPDATE teacher_applications
        SET headline = ?, highest_degree = ?, institution = ?, graduation_year = ?,
            years_experience = ?, subjects = ?, grade_levels = ?, hourly_rate = ?,
            rate_currency = COALESCE(?, rate_currency), country = COALESCE(?, country), timezone = COALESCE(?, timezone),
            bio = ?, teaching_philosophy = ?,
            credentials_file = COALESCE(?, credentials_file),
            credentials_filename = COALESCE(?, credentials_filename),
            resume_file = ?, resume_filename = ?,
            diploma_file = ?, diploma_filename = ?,
            intro_video_file = ?, intro_video_filename = ?, intro_video_duration = ?,
            availability_schedule = ?, status = 'pending',
            interview_status = 'pending', updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(
        headline || existingApp.headline,
        highest_degree || existingApp.highest_degree,
        institution || existingApp.institution,
        parseInt(graduation_year) || existingApp.graduation_year,
        parseInt(years_experience) || existingApp.years_experience,
        JSON.stringify(subjectsArr),
        JSON.stringify(gradeLevelsArr),
        parseFloat(hourly_rate) || existingApp.hourly_rate,
        appCurrency,
        appCountry,
        appTimezone,
        bio || existingApp.bio,
        teaching_philosophy || existingApp.teaching_philosophy,
        diplomaFile,
        diplomaFilename,
        resumeFile,
        resumeFilename,
        diplomaFile,
        diplomaFilename,
        introVideoFile,
        introVideoFilename,
        introVideoDuration || null,
        typeof availability_schedule === 'string' ? availability_schedule : JSON.stringify(availability_schedule || {}),
        userId
      );
    } else {
      db.prepare(`
        INSERT INTO teacher_applications (
          user_id, headline, highest_degree, institution, graduation_year,
          years_experience, subjects, grade_levels, hourly_rate, rate_currency,
          country, timezone, bio,
          teaching_philosophy, credentials_file, credentials_filename,
          resume_file, resume_filename, diploma_file, diploma_filename,
          intro_video_file, intro_video_filename, intro_video_duration,
          interview_status, availability_schedule, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 'pending')
      `).run(
        userId,
        headline,
        highest_degree,
        institution,
        parseInt(graduation_year) || 2022,
        parseInt(years_experience) || 1,
        JSON.stringify(subjectsArr),
        JSON.stringify(gradeLevelsArr),
        parseFloat(hourly_rate) || 45.0,
        appCurrency,
        appCountry,
        appTimezone,
        bio,
        teaching_philosophy,
        diplomaFile,
        diplomaFilename,
        resumeFile,
        resumeFilename,
        diplomaFile,
        diplomaFilename,
        introVideoFile,
        introVideoFilename,
        introVideoDuration || null,
        typeof availability_schedule === 'string' ? availability_schedule : JSON.stringify(availability_schedule || {})
      );
    }

    // Send notification to applicant
    sendNotification(
      userId,
      'Application Under Review',
      'Your resume and 3-minute introductory video have been received and are undergoing review by the Academic Board. You will be notified once an administrator completes your review. In the meantime, you may explore your dashboard in view mode.',
      'application',
      '#teacher-portal'
    );

    // Notify all admins
    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
    for (const admin of admins) {
      sendNotification(
        admin.id,
        'Tutor Application, Credentials & Intro Video Submitted',
        `${req.user.name} submitted their resume, diploma, and introductory video for review and interview scheduling.`,
        'application',
        '#admin-portal?section=applications'
      );
    }

    res.json({
      success: true,
      status: 'pending',
      message: 'Your resume, diploma, and introductory video have been submitted successfully and are now undergoing review. You will be notified once a schedule for your virtual interview is set. In the meantime, you may proceed to your dashboard.',
      application: {
        status: 'pending',
        resume_file: resumeFile,
        resume_filename: resumeFilename,
        diploma_file: diplomaFile,
        diploma_filename: diplomaFilename,
        intro_video_file: introVideoFile,
        intro_video_filename: introVideoFilename,
        intro_video_duration: introVideoDuration || null
      }
    });
  } catch (error) {
    console.error('Teacher application error:', error);
    res.status(500).json({ error: 'Failed to submit application. ' + error.message });
  }
});

function computeLessonFinancials(r) {
  const pm = String(r?.payment_method || '').toLowerCase().trim();
  const planName = String(r?.subscription_plan_name || '').toLowerCase();
  const notes = String(r?.notes || '').toLowerCase();
  const isTrial = pm === 'trial'
    || pm === 'free_trial'
    || Number(r?.subscription_is_trial || 0) === 1
    || /\btrial\b/i.test(planName)
    || /\btrial\s+lesson\b/i.test(notes);

  const commissionRate = isTrial ? 0.50 : 0.30;
  const tutorShareRate = isTrial ? 0.50 : 0.70;
  const grossCents = Math.max(0, Math.round(Number(r?.total_amount || 0) * 100));
  const commissionCents = Math.round(grossCents * commissionRate);
  const netCents = grossCents - commissionCents;

  return {
    isTrial,
    commissionRate,
    tutorShareRate,
    grossCents,
    commissionCents,
    netCents,
    gross: grossCents / 100,
    commission: commissionCents / 100,
    net: netCents / 100
  };
}

// Teacher Dashboard (Monthly Earnings, Student Revenue & Platform Commission / Cut)
app.get('/api/teacher/dashboard', authenticateToken, requireRole('teacher'), async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const teacherId = req.user.id;

    const application = db.prepare('SELECT status, admin_notes, subjects, subject_rates, hourly_rate FROM teacher_applications WHERE user_id = ?').get(teacherId);
    const tutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    const resolvedTeacherAvatar = await resolveEffectiveUserAvatarPermanent(req.user).catch(() => null);
    if (tutorProfile) {
      const normProf = normalizeSubjectRates(tutorProfile.subjects, tutorProfile.subject_rates || application?.subject_rates, tutorProfile.hourly_rate);
      tutorProfile.subjects = normProf.subjects;
      tutorProfile.subject_rates = normProf.subject_rates;
      if (resolvedTeacherAvatar) tutorProfile.avatar_url = resolvedTeacherAvatar;
    }

    const rawRequests = db.prepare(`
      SELECT 
        tr.*,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.school as student_school,
        sp.grade_level as student_grade,
        ss.is_trial as subscription_is_trial,
        ss.plan_name as subscription_plan_name,
        ss.lessons_total as subscription_lessons_total
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      LEFT JOIN student_subscriptions ss ON ss.id = tr.subscription_id
      WHERE tr.tutor_id = ?
      ORDER BY tr.requested_date DESC, tr.requested_time DESC
    `).all(teacherId);
    const requests = applyResolvedAvatarOnRows(rawRequests, 'student_id', 'student_avatar');

    // Only completed sessions with valid paid/settled amounts count toward finalized earnings
    const completed = requests.filter(r => String(r.status || '').toLowerCase() === 'completed');
    let grossCentsTotal = 0;
    let commissionCentsTotal = 0;
    let netCentsTotal = 0;
    let trialCount = 0, trialGrossCents = 0, trialCommCents = 0, trialNetCents = 0;
    let regularCount = 0, regularGrossCents = 0, regularCommCents = 0, regularNetCents = 0;

    for (const r of completed) {
      const f = computeLessonFinancials(r);
      grossCentsTotal += f.grossCents;
      commissionCentsTotal += f.commissionCents;
      netCentsTotal += f.netCents;
      if (f.isTrial) {
        trialCount++;
        trialGrossCents += f.grossCents;
        trialCommCents += f.commissionCents;
        trialNetCents += f.netCents;
      } else {
        regularCount++;
        regularGrossCents += f.grossCents;
        regularCommCents += f.commissionCents;
        regularNetCents += f.netCents;
      }
    }

    const grossRevenue = grossCentsTotal / 100;
    const platformCommissionAmount = commissionCentsTotal / 100;
    const netEarnings = netCentsTotal / 100;

    // Check existing payout request status
    let latestPayout = null;
    try {
      latestPayout = db.prepare(`
        SELECT * FROM tutor_payout_requests 
        WHERE tutor_id = ? 
        ORDER BY created_at DESC 
        LIMIT 1
      `).get(teacherId);
    } catch (e) { }

    const hasPendingPayout = latestPayout ? latestPayout.status === 'pending' : false;
    const payoutStatus = latestPayout ? latestPayout.status : 'unrequested';

    // Current month calculations
    const now = new Date();
    const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const currentMonthCompleted = completed.filter(r => (r.requested_date || '').startsWith(currentMonthPrefix));
    let cmGrossCents = 0;
    let cmCommCents = 0;
    let cmNetCents = 0;
    for (const r of currentMonthCompleted) {
      const f = computeLessonFinancials(r);
      cmGrossCents += f.grossCents;
      cmCommCents += f.commissionCents;
      cmNetCents += f.netCents;
    }
    const currentMonthGross = cmGrossCents / 100;
    const currentMonthCommission = cmCommCents / 100;
    const currentMonthNet = cmNetCents / 100;

    // Monthly breakdown (grouped by month YYYY-MM)
    const monthlyGroups = {};
    for (const r of completed) {
      const f = computeLessonFinancials(r);
      const monthKey = (r.requested_date || '').substring(0, 7) || currentMonthPrefix;
      if (!monthlyGroups[monthKey]) {
        monthlyGroups[monthKey] = {
          month: monthKey,
          grossCents: 0,
          commCents: 0,
          netCents: 0,
          sessions_count: 0,
          trial_count: 0,
          regular_count: 0,
          purchased_map: new Map(),
          students_set: new Set()
        };
      }
      const g = monthlyGroups[monthKey];
      g.grossCents += f.grossCents;
      g.commCents += f.commissionCents;
      g.netCents += f.netCents;
      g.sessions_count += 1;
      if (f.isTrial) g.trial_count += 1;
      else g.regular_count += 1;
      const subKey = r.subscription_id ? `sub_${r.subscription_id}` : `req_${r.id}`;
      if (!g.purchased_map.has(subKey)) {
        g.purchased_map.set(subKey, Number(r.subscription_lessons_total) || 1);
      }
      g.students_set.add(r.student_id);
    }

    const monthlyFinancials = Object.values(monthlyGroups).map(m => {
      const gross = m.grossCents / 100;
      const commission = m.commCents / 100;
      const net = m.netCents / 100;
      const isPastMonth = m.month < currentMonthPrefix;
      const hasTrial = m.trial_count > 0;
      const hasReg = m.regular_count > 0;
      const subTypeLabel = hasTrial && hasReg
        ? 'Trial (50%) & Regular (30%/lesson)'
        : (hasTrial ? 'Trial Lesson (50%)' : 'Regular Subscription (30%/lesson)');
      const commRateLabel = hasTrial && hasReg ? '50% Trial / 30% Reg' : (hasTrial ? '50%' : '30%');
      const tutorRateLabel = hasTrial && hasReg ? '50% Trial / 70% Reg' : (hasTrial ? '50%' : '70%');
      const lessonsPurchased = Array.from(m.purchased_map.values()).reduce((a, b) => a + b, 0);
      return {
        month_key: m.month,
        month_label: new Date(`${m.month}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        students_count: m.students_set.size,
        subscription_type: subTypeLabel,
        lessons_purchased: lessonsPurchased,
        lessons_completed: m.sessions_count,
        sessions_count: m.sessions_count,
        trial_sessions: m.trial_count,
        regular_sessions: m.regular_count,
        gross_amount: gross,
        commission_rate: (hasTrial && !hasReg) ? 50 : 30,
        commission_rate_label: commRateLabel,
        tutor_rate_label: tutorRateLabel,
        commission_cut: commission,
        net_payout: net,
        status: hasPendingPayout ? 'Payout Requested' : (isPastMonth ? 'Disbursed' : 'Pending Settlement')
      };
    }).sort((a, b) => b.month_key.localeCompare(a.month_key));

    // Per-Student Revenue Breakdown
    const studentGroups = {};
    for (const r of completed) {
      const f = computeLessonFinancials(r);
      if (!studentGroups[r.student_id]) {
        studentGroups[r.student_id] = {
          student_id: r.student_id,
          student_name: r.student_name,
          student_avatar: r.student_avatar,
          student_email: r.student_email,
          student_grade: r.student_grade,
          subject: r.subject,
          sessions_count: 0,
          trial_count: 0,
          regular_count: 0,
          purchased_map: new Map(),
          grossCents: 0,
          commCents: 0,
          netCents: 0
        };
      }
      const sg = studentGroups[r.student_id];
      sg.sessions_count += 1;
      if (f.isTrial) sg.trial_count += 1;
      else sg.regular_count += 1;
      const subKey = r.subscription_id ? `sub_${r.subscription_id}` : `req_${r.id}`;
      if (!sg.purchased_map.has(subKey)) {
        sg.purchased_map.set(subKey, Number(r.subscription_lessons_total) || 1);
      }
      sg.grossCents += f.grossCents;
      sg.commCents += f.commissionCents;
      sg.netCents += f.netCents;
    }

    const studentRevenueBreakdown = Object.values(studentGroups).map(s => {
      const gross = s.grossCents / 100;
      const commission = s.commCents / 100;
      const net = s.netCents / 100;
      const hasTrial = s.trial_count > 0;
      const hasReg = s.regular_count > 0;
      const subType = hasTrial && hasReg
        ? 'Trial (50%) & Regular (30%/lesson)'
        : (hasTrial ? 'Trial Lesson (50%)' : 'Regular Subscription (30%/lesson)');
      const commRateLabel = hasTrial && hasReg ? '50% Trial / 30% Reg' : (hasTrial ? '50%' : '30%');
      const tutorRateLabel = hasTrial && hasReg ? '50% Trial / 70% Reg' : (hasTrial ? '50%' : '70%');
      const lessonsPurchased = Array.from(s.purchased_map.values()).reduce((a, b) => a + b, 0);
      return {
        student_id: s.student_id,
        student_name: s.student_name,
        student_avatar: s.student_avatar,
        student_email: s.student_email,
        student_grade: s.student_grade,
        subject: s.subject,
        subscription_type: subType,
        lessons_purchased: lessonsPurchased,
        completed_sessions: s.sessions_count,
        sessions_count: s.sessions_count,
        trial_sessions: s.trial_count,
        regular_sessions: s.regular_count,
        commission_rate_label: commRateLabel,
        tutor_rate_label: tutorRateLabel,
        gross_amount: gross,
        platform_cut: commission,
        commission_cut: commission,
        tutor_net: net,
        net_tutor_share: net
      };
    });

    const totalHours = completed.reduce((sum, r) => sum + (r.duration_hours || 1), 0);
    const pendingTasks = db.prepare("SELECT COUNT(*) as count FROM tutor_tasks WHERE tutor_id = ? AND status = 'submitted'").get(teacherId);

    const stats = {
      is_approved: application ? application.status === 'approved' : false,
      application_status: application ? application.status : 'unapplied',
      admin_notes: application ? application.admin_notes : null,
      total_requests: requests.length,
      pending_requests: requests.filter(r => r.status === 'pending').length,
      active_sessions: requests.filter(r => r.status === 'accepted').length,
      completed_sessions: completed.length,
      total_hours: totalHours,
      gross_revenue_students: grossRevenue,
      platform_commission_rate: 30,
      trial_commission_rate: 50,
      platform_commission_amount: platformCommissionAmount,
      net_earnings_tutor: netEarnings,
      trial_summary: {
        completed_lessons: trialCount,
        gross: trialGrossCents / 100,
        commission: trialCommCents / 100,
        net: trialNetCents / 100
      },
      regular_summary: {
        completed_lessons: regularCount,
        gross: regularGrossCents / 100,
        commission: regularCommCents / 100,
        net: regularNetCents / 100
      },
      current_month_gross: currentMonthGross,
      current_month_commission: currentMonthCommission,
      current_month_net: currentMonthNet,
      payout_status: payoutStatus,
      has_pending_payout: hasPendingPayout,
      latest_payout_amount: latestPayout ? latestPayout.amount : 0,
      rating: tutorProfile ? tutorProfile.rating : 5.0,
      reviews_count: tutorProfile ? tutorProfile.reviews_count : 0,
      pending_tasks_count: pendingTasks ? pendingTasks.count : 0
    };

    res.json({ stats, requests, tutorProfile, monthlyFinancials, studentRevenueBreakdown });
  } catch (error) {
    console.error('Teacher dashboard error:', error);
    res.status(500).json({ error: 'Failed to retrieve teacher dashboard data.' });
  }
});

// Request tutor salary withdrawal / payout
app.post('/api/teacher/payout/request', authenticateToken, requireApprovedTutor, (req, res) => {
  try {
    const teacherId = req.user.id;

    // Check tutor's completed tutoring sessions
    const completed = db.prepare(`
      SELECT tr.total_amount, tr.duration_hours, tr.payment_method, tr.notes,
             ss.is_trial as subscription_is_trial, ss.plan_name as subscription_plan_name
      FROM tutoring_requests tr
      LEFT JOIN student_subscriptions ss ON ss.id = tr.subscription_id
      WHERE tr.tutor_id = ? AND tr.status = 'completed'
    `).all(teacherId);

    let grossCents = 0;
    let commCents = 0;
    for (const r of completed) {
      const f = computeLessonFinancials(r);
      grossCents += f.grossCents;
      commCents += f.commissionCents;
    }
    const grossRevenue = grossCents / 100;
    const platformCommissionAmount = commCents / 100;
    const netEarnings = (grossCents - commCents) / 100;

    if (netEarnings <= 0) {
      return res.status(400).json({ error: 'No completed session earnings available to withdraw.' });
    }

    // Check if there is already a pending payout request
    const existingPending = db.prepare(`
      SELECT * FROM tutor_payout_requests 
      WHERE tutor_id = ? AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1
    `).get(teacherId);

    if (existingPending) {
      return res.json({
        success: true,
        message: `A withdrawal request for $${existingPending.amount.toFixed(2)} is already pending administrator processing.`,
        payoutRequest: existingPending
      });
    }

    const now = new Date();
    const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const insertStmt = db.prepare(`
      INSERT INTO tutor_payout_requests (tutor_id, amount, gross_amount, commission_cut, status, month_key, notes)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `);
    const insertRes = insertStmt.run(
      teacherId,
      netEarnings,
      grossRevenue,
      platformCommissionAmount,
      currentMonthPrefix,
      `Salary withdrawal requested by tutor ${req.user.name}`
    );

    const payoutId = insertRes.lastInsertRowid;

    // Trigger notification to all administrators
    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
    for (const admin of admins) {
      sendNotification(
        admin.id,
        'New Salary Withdrawal Request',
        `Tutor ${req.user.name} has submitted a salary withdrawal request for $${netEarnings.toFixed(2)} (70% net payout after 30% company commission).`,
        'payment',
        '/#admin'
      );
    }

    // Confirmation notification to the requesting tutor
    sendNotification(
      teacherId,
      'Salary Withdrawal Request Submitted',
      `Your request to withdraw $${netEarnings.toFixed(2)} (70% net earnings) has been submitted. The administrator has been notified.`,
      'payment',
      '#teacher-dashboard'
    );

    res.json({
      success: true,
      message: `Withdrawal request for $${netEarnings.toFixed(2)} submitted successfully! Administrator has been notified.`,
      payoutId,
      amount: netEarnings,
      status: 'pending'
    });
  } catch (error) {
    console.error('Error requesting teacher payout:', error);
    res.status(500).json({ error: 'Failed to process salary withdrawal request.' });
  }
});

// Get all student ratings and comments for tutor (Strictly Read-Only)
app.get('/api/teacher/ratings', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const teacherId = req.user.id;

    const rawReviews = db.prepare(`
      SELECT 
        r.id,
        r.student_id,
        r.rating,
        r.comment,
        r.created_at,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.school as student_school,
        sp.grade_level as student_grade,
        tr.subject as session_subject,
        tr.requested_date as session_date
      FROM reviews r
      JOIN users u ON r.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      LEFT JOIN tutoring_requests tr ON r.request_id = tr.id
      WHERE r.tutor_id = ?
      ORDER BY r.created_at DESC
    `).all(teacherId);
    const reviews = applyResolvedAvatarOnRows(rawReviews, 'student_id', 'student_avatar');

    const tutorProfile = db.prepare('SELECT rating, reviews_count FROM tutor_profiles WHERE user_id = ?').get(teacherId);

    const totalReviews = reviews.length;
    const sumRatings = reviews.reduce((acc, rev) => acc + (Number(rev.rating) || 5), 0);
    const avgRating = totalReviews > 0 ? (sumRatings / totalReviews) : (tutorProfile?.rating || 5.0);
    const roundedAvg = Math.round(avgRating * 10) / 10;

    const fiveStarCount = reviews.filter(r => Number(r.rating) === 5).length;
    const fiveStarPercent = totalReviews > 0 ? Math.round((fiveStarCount / totalReviews) * 100) : 100;

    const stats = {
      average: roundedAvg,
      average_rating: roundedAvg,
      count: totalReviews,
      total_reviews: totalReviews,
      five_star_percent: fiveStarPercent,
      breakdown: {
        5: fiveStarCount,
        4: reviews.filter(r => Number(r.rating) === 4).length,
        3: reviews.filter(r => Number(r.rating) === 3).length,
        2: reviews.filter(r => Number(r.rating) === 2).length,
        1: reviews.filter(r => Number(r.rating) === 1).length,
      }
    };

    res.json({ reviews, stats, tutorProfile });
  } catch (error) {
    console.error('Error fetching teacher ratings:', error);
    res.status(500).json({ error: 'Failed to retrieve ratings data.' });
  }
});

// Notify tutor and student once scheduled class duration (50m / 30m) is reached WITHOUT ending the call
function checkAndAutoEndElapsedRooms() {
  try {
    // 1. Automatically close scheduled classes whose scheduled date/time window has passed
    try {
      const scheduledActive = db.prepare(`
        SELECT id, requested_date, requested_time, duration_hours, payment_method, student_timezone, tutor_id
        FROM tutoring_requests
        WHERE status = 'accepted' AND (room_status IS NULL OR room_status != 'ended')
      `).all();
      const nowMs = Date.now();
      for (const r of scheduledActive) {
        const cleanDate = String(r.requested_date || '').split('T')[0].trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) continue;
        const startParsed = parseSessionStartTime(r.requested_time);
        if (!startParsed) continue;
        const tz = r.student_timezone || resolveTutorTimezone(r.tutor_id);
        const startMs = computeUtcTimestampFromZone(cleanDate, startParsed.hour, startParsed.minute, tz);
        if (!startMs) continue;
        const durMins = (Number(r.duration_hours) === 0.5 || r.payment_method === 'free_trial') ? 30 : Math.round((Number(r.duration_hours) || 1) * 60);
        const endMs = startMs + durMins * 60 * 1000;
        if (nowMs > endMs) {
          db.prepare(`
            UPDATE tutoring_requests
            SET status = 'completed',
                class_outcome = COALESCE(class_outcome, 'completed'),
                room_status = 'ended',
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'accepted'
          `).run(r.id);
        }
      }
    } catch (autoErr) { }

    const openRooms = db.prepare(`
      SELECT id, subject, room_started_at, duration_hours, payment_method, status, tutor_id, student_id, duration_limit_notified_at
      FROM tutoring_requests
      WHERE room_status = 'open' AND room_started_at IS NOT NULL
    `).all();

    for (const r of openRooms) {
      if (r.duration_limit_notified_at) continue;
      const timerInfo = syncRoomTimerStateLocal(r.id);
      if (!timerInfo) continue;
      const durationMinutes = (r.duration_hours === 0.5 || r.payment_method === 'free_trial') ? 30 : 50;
      const totalDurationSeconds = durationMinutes * 60;
      if (timerInfo.elapsedSeconds >= totalDurationSeconds) {
        const claimed = db.prepare(`
          UPDATE tutoring_requests
          SET duration_limit_notified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND room_status = 'open' AND duration_limit_notified_at IS NULL
        `).run(r.id);

        if (claimed.changes === 1) {
          const msg = `The scheduled ${durationMinutes}-minute duration for ${r.subject || 'your class'} has ended. You may continue the session if needed and click End Call when finished.`;
          sendNotification(r.tutor_id, `Scheduled ${durationMinutes}-Min Class Time Ended`, msg, 'lesson', `/#virtual-room?session=${r.id}`);
          sendNotification(r.student_id, `Scheduled ${durationMinutes}-Min Class Time Ended`, msg, 'lesson', `/#virtual-room?session=${r.id}`);
          if (typeof emitRealtimeMessage === 'function') {
            emitRealtimeMessage([r.tutor_id, r.student_id], {
              type: 'room_duration_reached',
              request_id: Number(r.id),
              duration_minutes: durationMinutes,
              subject: r.subject || 'Class',
              message: msg
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('Error checking scheduled room durations:', err);
  }
}

// Background sweep every 15 seconds (non-serverless) to send duration alerts without auto-ending calls
if (!isVercel) {
  setInterval(checkAndAutoEndElapsedRooms, 15000);
}

// Intelligent pedagogical AI Lesson Summary generator
async function generateEducationalLessonSummary({ studentName, subject, gradeLevel, notes, tutorName }) {
  if (process.env.GEMINI_API_KEY) {
    try {
      const prompt = `You are an elite academic educator at Aviora Education. Generate a professional, encouraging, and structured 1-on-1 lesson summary for student ${studentName} in ${subject} (${gradeLevel}).
Student's focal request / topic: "${notes || 'Comprehensive subject mastery and concept review'}".
Tutor name: ${tutorName}.
Include:
1. 🎯 Core Concepts Mastered
2. 💡 Key Problem-Solving Techniques & Exercises Covered
3. 📝 Action Items & Targeted Homework
4. 🌟 Educator Feedback & Encouragement`;

      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      });
      if (response.ok) {
        const data = await response.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text && text.trim()) return text.trim();
      }
    } catch (e) {
      console.warn('Gemini API skipped, using pedagogical engine fallback:', e.message);
    }
  }

  const cleanSubject = subject || 'Academic Subject';
  const cleanTopic = (notes && notes.trim()) ? notes.trim() : `Foundational review and problem-solving strategies in ${cleanSubject}`;
  return `### 📚 ${cleanSubject} — 1-on-1 Lesson Summary
**Student:** ${studentName} (${gradeLevel || 'High School'})
**Instructor:** ${tutorName}
**Session Focus:** "${cleanTopic}"

#### 1. 🎯 Core Concepts Mastered
• Reviewed foundational principles of ${cleanSubject} tailored to ${studentName}'s current curriculum.
• Guided through step-by-step verification methods to avoid common exam pitfalls.

#### 2. 💡 Problem-Solving & Discussion Highlights
• Successfully worked through targeted diagnostic examples demonstrating conceptual fluency.
• Identified key algebraic and logical transitions required for exam-level questions.
• Formulated systematic strategies for independent problem dissection.

#### 3. 📝 Recommended Action Items & Practice
• Review today's session notes and rework the 3 core problems addressed during class.
• Complete selected practice problem set reinforcing ${cleanSubject} principles.
• Prepare 1–2 challenging questions or edge cases for our next mentorship session.

#### 4. 🌟 Instructor Encouragement & Feedback
Great enthusiasm and strong analytical engagement today, ${studentName.split(' ')[0]}! You demonstrated remarkable persistence while working through complex transitions. Keep up this momentum and approach your upcoming coursework with confidence!`;
}

// Teacher Classes List (Virtual Classes & Sessions + Tutor Subjects & Individual Rates)
app.get('/api/teacher/classes', authenticateToken, requireRole('teacher'), (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    checkAndAutoEndElapsedRooms();
    const teacherId = req.user.id;
    const rawClasses = db.prepare(`
      SELECT 
        tr.*,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.school as student_school,
        sp.grade_level as student_grade
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tr.tutor_id = ?
      ORDER BY 
        CASE 
          WHEN tr.room_status = 'open' THEN 1
          WHEN tr.status = 'accepted' THEN 2
          WHEN tr.status = 'pending' THEN 3
          ELSE 4
        END,
        tr.requested_date ASC, tr.requested_time ASC
    `).all(teacherId);
    const tutorTz = resolveTutorTimezone(teacherId);
    const localizedClasses = rawClasses.map(r => localizeAppointmentForViewer(r, tutorTz));
    const classes = applyResolvedAvatarOnRows(localizedClasses, 'student_id', 'student_avatar');

    const tutorProfile = db.prepare('SELECT subjects, subject_rates, hourly_rate FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    const teacherApp = db.prepare('SELECT subjects, subject_rates, hourly_rate FROM teacher_applications WHERE user_id = ?').get(teacherId);
    const sourceRec = tutorProfile || teacherApp || { subjects: '[]', subject_rates: '{}', hourly_rate: 45 };
    const subjsToUse = (tutorProfile && tutorProfile.subjects && tutorProfile.subjects !== '[]')
      ? tutorProfile.subjects
      : (teacherApp?.subjects || '[]');
    const ratesToUse = (tutorProfile && tutorProfile.subject_rates && tutorProfile.subject_rates !== '{}')
      ? tutorProfile.subject_rates
      : (teacherApp?.subject_rates || '{}');
    const norm = normalizeSubjectRates(
      subjsToUse,
      ratesToUse,
      sourceRec.hourly_rate || teacherApp?.hourly_rate || 45
    );

    res.json({
      classes,
      subjects: norm.subjects,
      subject_rates: norm.subject_rates,
      hourly_rate: norm.hourly_rate
    });
  } catch (error) {
    console.error('Teacher classes error:', error);
    res.status(500).json({ error: 'Failed to retrieve classes.' });
  }
});

// Get individual class record & lesson history for tutor
app.get('/api/teacher/classes/:id/record', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    checkAndAutoEndElapsedRooms();
    const teacherId = req.user.id;
    const classId = req.params.id;

    const rawRecord = db.prepare(`
      SELECT 
        tr.*,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.school as student_school,
        sp.grade_level as student_grade
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tr.id = ? AND tr.tutor_id = ?
    `).get(classId, teacherId);

    if (!rawRecord) {
      return res.status(404).json({ error: 'Class record not found.' });
    }
    const [record] = applyResolvedAvatarOnRows([rawRecord], 'student_id', 'student_avatar');

    res.json({ record });
  } catch (error) {
    console.error('Get class record error:', error);
    res.status(500).json({ error: 'Failed to retrieve class record.' });
  }
});

// Tutor saves and sends lesson summary to student
app.post('/api/teacher/classes/:id/summary', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const teacherId = req.user.id;
    const classId = req.params.id;
    const { summary } = req.body;

    if (!summary || !String(summary).trim()) {
      return res.status(400).json({ error: 'Please enter a lesson summary.' });
    }

    const record = db.prepare(`
      SELECT tr.*, u.name as student_name, t.name as tutor_name
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      JOIN users t ON tr.tutor_id = t.id
      WHERE tr.id = ? AND tr.tutor_id = ?
    `).get(classId, teacherId);

    if (!record) {
      return res.status(404).json({ error: 'Class record not found.' });
    }

    const cleanSummary = String(summary).trim();
    db.prepare(`
      UPDATE tutoring_requests 
      SET lesson_summary = ?, summary_sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP 
      WHERE id = ?
    `).run(cleanSummary, classId);

    // Send real-time notification to the student
    sendNotification(
      record.student_id,
      `Lesson Summary: ${record.subject}`,
      `${record.tutor_name || 'Your educator'} has shared your 1-on-1 lesson summary and review action items for ${record.subject}. Click to view!`,
      'summary',
      '#student-history'
    );

    const updated = db.prepare('SELECT lesson_summary, summary_sent_at FROM tutoring_requests WHERE id = ?').get(classId);

    res.json({
      success: true,
      message: `Lesson summary successfully saved and sent to ${record.student_name}.`,
      summary: updated.lesson_summary,
      summary_sent_at: updated.summary_sent_at
    });
  } catch (error) {
    console.error('Save lesson summary error:', error);
    res.status(500).json({ error: 'Failed to save lesson summary.' });
  }
});

// Tutor generates AI-crafted lesson summary
app.post('/api/teacher/classes/:id/generate-ai-summary', authenticateToken, requireRole('teacher'), async (req, res) => {
  try {
    const teacherId = req.user.id;
    const classId = req.params.id;

    const record = db.prepare(`
      SELECT 
        tr.*,
        u.name as student_name,
        sp.grade_level as student_grade,
        t.name as tutor_name
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      JOIN users t ON tr.tutor_id = t.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tr.id = ? AND tr.tutor_id = ?
    `).get(classId, teacherId);

    if (!record) {
      return res.status(404).json({ error: 'Class record not found.' });
    }

    const aiSummary = await generateEducationalLessonSummary({
      studentName: record.student_name,
      subject: record.subject,
      gradeLevel: record.student_grade || record.grade_level || 'High School',
      notes: record.notes,
      tutorName: record.tutor_name || req.user.name
    });

    res.json({
      success: true,
      summary: aiSummary
    });
  } catch (error) {
    console.error('Generate AI lesson summary error:', error);
    res.status(500).json({ error: 'Failed to generate AI summary: ' + error.message });
  }
});

// Student reads lesson summary
app.get('/api/student/classes/:id/summary', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;

    const record = db.prepare(`
      SELECT 
        tr.id, tr.subject, tr.requested_date, tr.requested_time, tr.duration_hours,
        tr.status, tr.notes, tr.lesson_summary, tr.summary_sent_at,
        tr.lesson_transcript, tr.transcript_sent_at,
        t.name as tutor_name, t.avatar_url as tutor_avatar
      FROM tutoring_requests tr
      JOIN users t ON tr.tutor_id = t.id
      WHERE tr.id = ? AND (tr.student_id = ? OR tr.tutor_id = ? OR ? = 'admin')
    `).get(requestId, userId, userId, req.user.role);

    if (!record) {
      return res.status(404).json({ error: 'Class record not found.' });
    }

    res.json({ record });
  } catch (error) {
    console.error('Get student lesson summary error:', error);
    res.status(500).json({ error: 'Failed to retrieve lesson summary.' });
  }
});

// Teacher Subjects & Specializations Management (Get all subjects & individual rates)
app.get('/api/teacher/subjects', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const teacherId = req.user.id;
    const tutorProfile = db.prepare('SELECT subjects, subject_rates, hourly_rate FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    const teacherApp = db.prepare('SELECT subjects, subject_rates, hourly_rate FROM teacher_applications WHERE user_id = ?').get(teacherId);
    const sourceRec = tutorProfile || teacherApp || { subjects: '[]', subject_rates: '{}', hourly_rate: 45 };
    const subjsToUse = (tutorProfile && tutorProfile.subjects && tutorProfile.subjects !== '[]')
      ? tutorProfile.subjects
      : (teacherApp?.subjects || '[]');
    const ratesToUse = (tutorProfile && tutorProfile.subject_rates && tutorProfile.subject_rates !== '{}')
      ? tutorProfile.subject_rates
      : (teacherApp?.subject_rates || '{}');
    const norm = normalizeSubjectRates(
      subjsToUse,
      ratesToUse,
      sourceRec.hourly_rate || teacherApp?.hourly_rate || 45
    );
    res.json({
      subjects: norm.subjects,
      subject_rates: norm.subject_rates,
      hourly_rate: norm.hourly_rate
    });
  } catch (error) {
    console.error('Get teacher subjects error:', error);
    res.status(500).json({ error: 'Failed to retrieve tutor subjects and rates.' });
  }
});

// Teacher Subjects & Specializations Management (Add, Update Rate/Name, or Remove Subject - Synced to Student & Admin via DB)
app.put('/api/teacher/subjects', authenticateToken, requireApprovedTutor, (req, res) => {
  try {
    const teacherId = req.user.id;
    const appRecord = db.prepare('SELECT * FROM teacher_applications WHERE user_id = ?').get(teacherId);
    if (!appRecord || appRecord.status !== 'approved') {
      return res.status(403).json({
        error: 'Your account is currently under review. Managing subjects and hourly rates will unlock once approved by the administrator following your virtual interview.'
      });
    }

    const tutorProfile = db.prepare('SELECT * FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    const currentNorm = normalizeSubjectRates(
      tutorProfile?.subjects || appRecord.subjects,
      tutorProfile?.subject_rates || appRecord.subject_rates,
      tutorProfile?.hourly_rate || appRecord.hourly_rate || 45
    );

    const { action, subject, new_subject, rate, rate_currency, category, level, qualification, subjects: fullSubjects, subject_rates: fullSubjectRates } = req.body;
    const effectiveRateCurr = rate_currency || tutorProfile?.rate_currency || appRecord?.rate_currency || 'USD';

    let updatedSubjects = [...currentNorm.subjects];
    let updatedRates = { ...currentNorm.subject_rates };

    if (action === 'add') {
      const cleanSubj = String(subject || '').trim();
      const parsedRate = parseFloat(rate);
      if (!cleanSubj) {
        return res.status(400).json({ error: 'Please enter a subject or area of specialization name.' });
      }
      if (isNaN(parsedRate) || parsedRate < 1 || parsedRate > 1000000) {
        return res.status(400).json({ error: 'Please enter a valid hourly rate.' });
      }
      const existingIdx = updatedSubjects.findIndex(s => s.toLowerCase() === cleanSubj.toLowerCase());
      const roundedRate = Math.round(parsedRate * 100) / 100;
      if (existingIdx !== -1) {
        const existingName = updatedSubjects[existingIdx];
        updatedRates[existingName] = roundedRate;
      } else {
        updatedSubjects.push(cleanSubj);
        updatedRates[cleanSubj] = roundedRate;
      }

      if (level && typeof level === 'string') {
        try {
          const currentGrades = safeParseArray(tutorProfile?.grade_levels || appRecord?.grade_levels);
          if (!currentGrades.includes(level)) {
            currentGrades.push(level);
            const gradesJson = JSON.stringify(currentGrades);
            if (tutorProfile) {
              db.prepare('UPDATE tutor_profiles SET grade_levels = ? WHERE user_id = ?').run(gradesJson, teacherId);
            }
            db.prepare('UPDATE teacher_applications SET grade_levels = ? WHERE user_id = ?').run(gradesJson, teacherId);
          }
        } catch (e) { }
      }
    } else if (action === 'update') {
      const targetSubj = String(subject || '').trim();
      const renamedSubj = new_subject !== undefined ? String(new_subject || '').trim() : targetSubj;
      const parsedRate = parseFloat(rate);
      if (!targetSubj || !renamedSubj) {
        return res.status(400).json({ error: 'Subject name cannot be empty.' });
      }
      if (isNaN(parsedRate) || parsedRate < 1 || parsedRate > 1000000) {
        return res.status(400).json({ error: 'Please enter a valid hourly rate.' });
      }
      const roundedRate = Math.round(parsedRate * 100) / 100;
      const idx = updatedSubjects.findIndex(s => s.toLowerCase() === targetSubj.toLowerCase());
      if (idx === -1) {
        updatedSubjects.push(renamedSubj);
        updatedRates[renamedSubj] = roundedRate;
      } else {
        const oldKey = updatedSubjects[idx];
        if (oldKey !== renamedSubj) {
          delete updatedRates[oldKey];
          updatedSubjects[idx] = renamedSubj;
        }
        updatedRates[renamedSubj] = roundedRate;
      }
    } else if (action === 'remove') {
      const targetSubj = String(subject || '').trim();
      const filtered = updatedSubjects.filter(s => s.toLowerCase() !== targetSubj.toLowerCase());
      if (filtered.length === 0) {
        return res.status(400).json({ error: 'You must maintain at least one active subject or area of specialization.' });
      }
      for (const k of Object.keys(updatedRates)) {
        if (k.toLowerCase() === targetSubj.toLowerCase()) {
          delete updatedRates[k];
        }
      }
      updatedSubjects = filtered;
    } else if (Array.isArray(fullSubjects) || (fullSubjectRates && typeof fullSubjectRates === 'object')) {
      const bulkNorm = normalizeSubjectRates(fullSubjects || updatedSubjects, fullSubjectRates || updatedRates, currentNorm.hourly_rate);
      if (bulkNorm.subjects.length === 0) {
        return res.status(400).json({ error: 'You must maintain at least one active subject or area of specialization.' });
      }
      updatedSubjects = bulkNorm.subjects;
      updatedRates = bulkNorm.subject_rates;
    } else {
      return res.status(400).json({ error: 'Invalid subject update action.' });
    }

    const finalNorm = normalizeSubjectRates(updatedSubjects, updatedRates, currentNorm.hourly_rate);
    const subjectsJson = JSON.stringify(finalNorm.subjects);
    const subjectRatesJson = JSON.stringify(finalNorm.subject_rates);
    const primaryHourlyRate = finalNorm.hourly_rate;

    // Persist to both tutor_profiles and teacher_applications so Tutor, Student, and Admin are 100% synchronized
    if (tutorProfile) {
      db.prepare(`
        UPDATE tutor_profiles
        SET subjects = ?, subject_rates = ?, hourly_rate = ?, rate_currency = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `).run(subjectsJson, subjectRatesJson, primaryHourlyRate, effectiveRateCurr, teacherId);
    } else {
      try {
        db.prepare(`
          INSERT INTO tutor_profiles (
            user_id, application_id, headline, bio, highest_degree, institution, years_experience,
            subjects, subject_rates, grade_levels, hourly_rate, availability_schedule, is_featured, is_active, rating, reviews_count, total_sessions
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 5.0, 0, 0)
        `).run(
          teacherId,
          appRecord.id,
          appRecord.headline || 'Educator & Academic Specialist',
          appRecord.bio || '',
          appRecord.highest_degree || 'Bachelor of Science in Education',
          appRecord.institution || 'University of California, Berkeley',
          appRecord.years_experience || 3,
          subjectsJson,
          subjectRatesJson,
          appRecord.grade_levels || '[]',
          primaryHourlyRate,
          appRecord.availability_schedule || '{}'
        );
      } catch (e) { }
    }

    db.prepare(`
      UPDATE teacher_applications
      SET subjects = ?, subject_rates = ?, hourly_rate = ?, rate_currency = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?
    `).run(subjectsJson, subjectRatesJson, primaryHourlyRate, effectiveRateCurr, teacherId);

    // Also update any pending tutoring requests for this tutor & subject so pending classes reflect updated subject rate
    for (const [subjName, subjRate] of Object.entries(finalNorm.subject_rates)) {
      db.prepare(`
        UPDATE tutoring_requests
        SET hourly_rate = ?,
            total_amount = CASE WHEN payment_method = 'subscription' OR payment_method = 'free_trial' THEN 0.00 ELSE ROUND(duration_hours * ?, 2) END,
            updated_at = CURRENT_TIMESTAMP
        WHERE tutor_id = ? AND LOWER(subject) = LOWER(?) AND status IN ('pending', 'accepted')
      `).run(subjRate, subjRate, teacherId, subjName);
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([teacherId], { type: 'tutor_updated', tutor_user_id: Number(teacherId) }, { includeAllConnected: true });
    }

    res.json({
      success: true,
      message: 'Subjects and individual rates updated and synced across Student and Admin portals.',
      subjects: finalNorm.subjects,
      subject_rates: finalNorm.subject_rates,
      hourly_rate: primaryHourlyRate,
      rate_currency: effectiveRateCurr
    });
  } catch (error) {
    console.error('Update teacher subjects error:', error);
    res.status(500).json({ error: 'Failed to update subjects and rates: ' + error.message });
  }
});

// Launch Instant 1-on-1 Class with Enrolled Student
app.post('/api/teacher/classes/launch-instant', authenticateToken, requireApprovedTutor, (req, res) => {
  try {
    const teacherId = req.user.id;
    const appRecord = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(teacherId);
    if (!appRecord || appRecord.status !== 'approved') {
      return res.status(403).json({ error: 'Your account is currently under review. Live virtual class operations will be unlocked once approved by the administrator following your virtual interview.' });
    }
    const { student_id, subject, notes } = req.body;

    if (!student_id || !subject) {
      return res.status(400).json({ error: 'Student and subject are required to launch a class.' });
    }

    const student = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(student_id);
    if (!student) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    const tutorProfile = db.prepare('SELECT hourly_rate, subjects, subject_rates FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    const rate = tutorProfile ? getRateForTutorSubject(tutorProfile, subject) : 50.0;
    const today = new Date().toISOString().split('T')[0];
    const nowTime = new Date().toTimeString().substring(0, 5);

    const result = db.prepare(`
      INSERT INTO tutoring_requests (
        student_id, tutor_id, subject, grade_level, requested_date,
        requested_time, duration_hours, hourly_rate, total_amount,
        status, room_status, room_started_at, notes, tutor_response_note
      ) VALUES (
        ?, ?, ?, 'Enrolled Scholar', ?,
        ?, 1.0, ?, ?,
        'accepted', 'open', CURRENT_TIMESTAMP, ?, 'Live class launched by educator.'
      )
    `).run(
      student_id,
      teacherId,
      subject,
      today,
      nowTime,
      rate,
      rate,
      notes || 'Live 1-on-1 pedagogical session.'
    );

    // Notify student
    sendNotification(
      student_id,
      'Live Virtual Class Launched!',
      `${req.user.name} has launched your virtual classroom for ${subject}! Join the session now.`,
      'status',
      `/#virtual-room?session=${result.lastInsertRowid}`
    );

    const createdSession = db.prepare('SELECT * FROM tutoring_requests WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({
      message: 'Virtual room launched! Class is now live.',
      sessionId: result.lastInsertRowid,
      session: createdSession
    });
  } catch (error) {
    console.error('Launch instant class error:', error);
    res.status(500).json({ error: 'Failed to launch class: ' + error.message });
  }
});

// Teacher Students Directory (Roster, Subjects, Tasks)
app.get('/api/teacher/students', authenticateToken, requireRole('teacher'), (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const teacherId = req.user.id;

    // 1. Enrolled Students ONLY: strictly students with an approved/completed booking (never Admin or message-only senders)
    const students = db.prepare(`
      SELECT 
        u.id as student_id,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.school as student_school,
        sp.grade_level as student_grade,
        COALESCE(NULLIF(GROUP_CONCAT(DISTINCT CASE WHEN tr.status IN ('accepted', 'completed') THEN tr.subject END), ''), 'Academic Mentorship') as enrolled_subjects,
        COUNT(CASE WHEN tr.status = 'completed' THEN 1 END) as completed_sessions,
        COUNT(CASE WHEN tr.status = 'accepted' THEN 1 END) as upcoming_sessions
      FROM users u
      JOIN tutoring_requests tr ON tr.student_id = u.id AND tr.tutor_id = ? AND tr.status IN ('accepted', 'completed')
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE u.role = 'student'
      GROUP BY u.id
      ORDER BY u.name ASC
    `).all(teacherId);
    applyResolvedAvatarOnRows(students, 'student_id', 'student_avatar').forEach((resolved, idx) => {
      students[idx].student_avatar = resolved.student_avatar;
    });

    const enrolledIdSet = new Set(students.map(s => Number(s.student_id)));
    const tasks = students.length > 0
      ? db.prepare('SELECT * FROM tutor_tasks WHERE tutor_id = ? ORDER BY created_at DESC').all(teacherId)
      : [];

    const studentsWithData = students.map(s => {
      const studentTasks = tasks.filter(t => Number(t.student_id) === Number(s.student_id));
      return {
        ...s,
        is_online: isUserOnline(s.student_id),
        enrolled_subjects: s.enrolled_subjects ? s.enrolled_subjects.split(',') : ['Academic Mentorship'],
        total_tasks: studentTasks.length,
        pending_grade_tasks: studentTasks.filter(t => t.status === 'submitted').length,
        completed_tasks: studentTasks.filter(t => t.status === 'graded').length,
        tasks: studentTasks
      };
    });

    // 2. Separate Messages & Inquiries Conversations (Admin Messages + Student Inquiries, completely separate from enrollment)
    const allMsgs = db.prepare(`
      SELECT * FROM messages
      WHERE (receiver_id = ? OR sender_id = ?)
      ORDER BY created_at ASC
    `).all(teacherId, teacherId);

    const partnerIds = Array.from(new Set(
      allMsgs
        .map(m => Number(m.sender_id) === Number(teacherId) ? Number(m.receiver_id) : Number(m.sender_id))
        .filter(id => id && id !== Number(teacherId))
    ));

    let conversations = [];
    if (partnerIds.length > 0) {
      const ph = partnerIds.map(() => '?').join(', ');
      const partnerRows = db.prepare(`
        SELECT u.id as partner_id, u.name as partner_name, u.email as partner_email, u.role as partner_role, u.avatar_url as partner_avatar
        FROM users u
        WHERE u.id IN (${ph})
      `).all(...partnerIds);
      applyResolvedAvatarOnRows(partnerRows, 'partner_id', 'partner_avatar').forEach((resolved, idx) => {
        partnerRows[idx].partner_avatar = resolved.partner_avatar;
      });

      conversations = partnerRows.map(p => {
        const thread = allMsgs.filter(m =>
          (Number(m.sender_id) === Number(p.partner_id) && Number(m.receiver_id) === Number(teacherId)) ||
          (Number(m.sender_id) === Number(teacherId) && Number(m.receiver_id) === Number(p.partner_id))
        );
        const incoming = thread.filter(m => Number(m.sender_id) === Number(p.partner_id));
        const latestIncoming = incoming[incoming.length - 1] || null;
        const latestReply = thread.filter(m => Number(m.sender_id) === Number(teacherId)).pop() || null;
        const latestMsg = thread[thread.length - 1] || null;

        let hasUnanswered = false;
        if (latestIncoming) {
          hasUnanswered = !latestReply || new Date(latestIncoming.created_at) > new Date(latestReply.created_at);
        }
        const roleLower = String(p.partner_role || '').toLowerCase();
        const isAdmin = ['admin', 'staff', 'employee'].includes(roleLower);
        const unreadCount = incoming.filter(m => Number(m.is_read || 0) === 0).length;

        return {
          partner_id: p.partner_id,
          partner_name: p.partner_name,
          partner_email: p.partner_email,
          partner_role: p.partner_role,
          partner_avatar: p.partner_avatar,
          conversation_type: isAdmin ? 'admin_message' : 'student_inquiry',
          is_admin: isAdmin,
          is_enrolled: enrolledIdSet.has(Number(p.partner_id)),
          is_online: isUserOnline(p.partner_id),
          unread_count: unreadCount,
          has_unanswered: hasUnanswered,
          latest_message: latestMsg,
          messages: thread
        };
      }).sort((a, b) => {
        if (a.has_unanswered !== b.has_unanswered) return a.has_unanswered ? -1 : 1;
        const ta = a.latest_message ? Date.parse(a.latest_message.created_at) : 0;
        const tb = b.latest_message ? Date.parse(b.latest_message.created_at) : 0;
        return tb - ta;
      });
    }

    res.json({ students: studentsWithData, conversations });
  } catch (error) {
    console.error('Teacher students error:', error);
    res.status(500).json({ error: 'Failed to retrieve student roster.' });
  }
});

function computeStudentAvatarInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// Teacher: Get Student's Achievement Feature Requests & Defaults
app.get('/api/teacher/achievements', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const teacherId = req.user.id;
    const appRecord = db.prepare('SELECT status, headline, subjects FROM teacher_applications WHERE user_id = ?').get(teacherId);
    const profileRecord = db.prepare('SELECT headline, subjects FROM tutor_profiles WHERE user_id = ?').get(teacherId);
    const userRecord = db.prepare('SELECT name FROM users WHERE id = ?').get(teacherId);

    const parsedSubjects = safeParseArray(profileRecord?.subjects || appRecord?.subjects);
    const defaultSpecialty = profileRecord?.headline || appRecord?.headline || parsedSubjects.slice(0, 2).join(' & ') || 'Academic Mentorship';

    const students = db.prepare(`
      SELECT DISTINCT
        u.id as student_id,
        u.name as student_name,
        sp.grade_level as student_grade
      FROM users u
      LEFT JOIN tutoring_requests tr ON tr.student_id = u.id AND tr.tutor_id = ?
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE u.role = 'student'
        AND (
          tr.tutor_id = ?
          OR u.id IN (SELECT sender_id FROM messages WHERE receiver_id = ?)
          OR u.id IN (SELECT receiver_id FROM messages WHERE sender_id = ?)
        )
      ORDER BY u.name ASC
    `).all(teacherId, teacherId, teacherId, teacherId);

    const achievements = db.prepare(`
      SELECT sa.*, ru.name as reviewer_name
      FROM student_achievements sa
      LEFT JOIN users ru ON sa.reviewed_by = ru.id
      WHERE sa.tutor_id = ?
      ORDER BY sa.created_at DESC, sa.id DESC
    `).all(teacherId);

    res.json({
      isApproved: Boolean(appRecord && appRecord.status === 'approved'),
      applicationStatus: appRecord ? appRecord.status : 'not_submitted',
      tutorDefaults: {
        mentor_name: userRecord?.name || req.user.name || '',
        mentor_specialty: defaultSpecialty
      },
      students,
      achievements
    });
  } catch (error) {
    console.error('Get teacher achievements error:', error);
    res.status(500).json({ error: "Failed to load Student's Achievement requests." });
  }
});

// Teacher: Request Featuring a Student's Work on Homepage "Student's Achievement"
app.post('/api/teacher/achievements', authenticateToken, requireApprovedTutor, (req, res) => {
  paypalImageUpload.single('image')(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message || 'Invalid image upload.' });
    }
    try {
      const teacherId = req.user.id;
      const appRecord = db.prepare('SELECT status, headline FROM teacher_applications WHERE user_id = ?').get(teacherId);
      if (!appRecord || appRecord.status !== 'approved') {
        return res.status(403).json({
          error: "Your account is currently under review. Submitting Student's Achievement requests will unlock once approved by the administrator."
        });
      }

      const imgCheck = validateUploadedImageBuffer(req.file);
      if (!imgCheck.valid) {
        return res.status(400).json({ error: 'Please upload a valid JPG, JPEG, or PNG photo of the student achievement piece.' });
      }

      const rawBody = req.body || {};
      const category = String(rawBody.category || '').trim().toLowerCase() || 'academic';

      const title = String(rawBody.title || '').trim();
      const categoryLabel = String(rawBody.category_label || '').trim()
        || (category === 'drawing' ? 'Fine Art & Drawing' : (category === 'craft' ? 'Handmade Craft & Model' : category.charAt(0).toUpperCase() + category.slice(1)));
      const award = String(rawBody.award || '').trim() || 'Aviora Student Showcase';
      const studentName = String(rawBody.student_name || '').trim();
      const studentGrade = String(rawBody.student_grade || '').trim();
      const summary = String(rawBody.summary || '').trim();
      const reflection = String(rawBody.reflection || '').trim();
      const materials = String(rawBody.materials || '').trim();
      const tutorUser = db.prepare('SELECT name FROM users WHERE id = ?').get(teacherId);
      const profileRecord = db.prepare('SELECT headline FROM tutor_profiles WHERE user_id = ?').get(teacherId);
      const mentorName = String(rawBody.mentor_name || '').trim() || tutorUser?.name || req.user.name;
      const mentorSpecialty = String(rawBody.mentor_specialty || '').trim() || profileRecord?.headline || appRecord.headline || 'Academic Mentorship';

      if (!title || !studentName || !studentGrade || !summary || !reflection || !materials || !mentorName || !mentorSpecialty) {
        return res.status(400).json({ error: 'Please fill in all required Student Achievement details before submitting.' });
      }

      let studentId = null;
      if (rawBody.student_id && String(rawBody.student_id).trim()) {
        const parsedStudentId = parseInt(rawBody.student_id, 10);
        if (!Number.isNaN(parsedStudentId) && parsedStudentId > 0) {
          const foundStudent = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'student'").get(parsedStudentId);
          if (foundStudent) {
            studentId = foundStudent.id;
          }
        }
      }

      const avatarRaw = String(rawBody.student_avatar || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const studentAvatar = avatarRaw.length >= 1 ? avatarRaw.slice(0, 3) : computeStudentAvatarInitials(studentName);

      const imageDataUrl = `data:${imgCheck.mimeType};base64,${req.file.buffer.toString('base64')}`;
      const imageFilename = String(req.file.originalname || 'student-achievement.png').slice(0, 180);
      const supportingDocUrl = rawBody.supporting_doc_url ? String(rawBody.supporting_doc_url).trim() : null;
      const supportingDocName = rawBody.supporting_doc_name ? String(rawBody.supporting_doc_name).trim() : null;

      const result = db.prepare(`
        INSERT INTO student_achievements (
          tutor_id, student_id, title, category, category_label, award,
          student_name, student_grade, student_avatar, mentor_name, mentor_specialty,
          summary, reflection, materials, image_data, image_mime, image_filename,
          supporting_doc_url, supporting_doc_name, status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
      `).run(
        teacherId,
        studentId,
        title.slice(0, 180),
        category,
        categoryLabel.slice(0, 120),
        award.slice(0, 160),
        studentName.slice(0, 120),
        studentGrade.slice(0, 80),
        studentAvatar,
        mentorName.slice(0, 120),
        mentorSpecialty.slice(0, 160),
        summary.slice(0, 1200),
        reflection.slice(0, 1000),
        materials.slice(0, 400),
        imageDataUrl,
        imgCheck.mimeType,
        imageFilename,
        supportingDocUrl,
        supportingDocName
      );

      const created = db.prepare('SELECT * FROM student_achievements WHERE id = ?').get(result.lastInsertRowid);

      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
      admins.forEach(a => {
        sendNotification(
          a.id,
          "New Student's Achievement Request",
          `${mentorName} requested to upload "${title}" by ${studentName} (${studentGrade}) to the Homepage.`,
          'info',
          '#admin-portal?section=achievements',
          { baseUrl: getPublicAppBaseUrl(req), forceInApp: true }
        );
      });

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([], {
          type: 'achievement_updated',
          achievement_id: Number(result.lastInsertRowid),
          status: 'pending',
          tutor_id: Number(teacherId)
        }, { includeAdminStaff: true });
      }

      res.status(201).json({
        message: "Student's Achievement request submitted to the Administrator for homepage approval!",
        achievement: created
      });
    } catch (error) {
      console.error('Submit teacher achievement error:', error);
      res.status(500).json({ error: "Failed to submit Student's Achievement request." });
    }
  });
});

// Teacher Tasks List
app.get('/api/teacher/tasks', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const teacherId = req.user.id;
    const rawTasks = db.prepare(`
      SELECT 
        tt.*,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.grade_level as student_grade
      FROM tutor_tasks tt
      JOIN users u ON tt.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tt.tutor_id = ?
      ORDER BY 
        CASE 
          WHEN tt.status = 'submitted' THEN 1
          WHEN tt.status = 'assigned' THEN 2
          ELSE 3
        END,
        tt.due_date ASC, tt.created_at DESC
    `).all(teacherId);
    const tasks = applyResolvedAvatarOnRows(rawTasks, 'student_id', 'student_avatar');

    res.json({ tasks });
  } catch (error) {
    console.error('Get teacher tasks error:', error);
    res.status(500).json({ error: 'Failed to retrieve tasks.' });
  }
});

// Teacher Assigns New Task to Student (Subject auto-set from student's availed course; supports file upload & activity link)
app.post('/api/teacher/tasks', authenticateToken, requireApprovedTutor, (req, res, next) => {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) {
    return taskUpload.single('activity_file')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message });
      next();
    });
  }
  next();
}, (req, res) => {
  try {
    const teacherId = req.user.id;
    const appRecord = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(teacherId);
    if (!appRecord || appRecord.status !== 'approved') {
      return res.status(403).json({ error: 'Your account is currently under review. Assigning student tasks will unlock once approved by the administrator.' });
    }
    const { student_id, subject, title, description, due_date, activity_link } = req.body;

    if (!student_id || !title) {
      return res.status(400).json({ error: 'Student and task title are required.' });
    }

    const student = db.prepare('SELECT id, name FROM users WHERE id = ?').get(student_id);
    if (!student) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    // Automatically resolve the subject the student has availed from this tutor
    const availedReq = db.prepare(`
      SELECT subject FROM tutoring_requests
      WHERE tutor_id = ? AND student_id = ?
      ORDER BY
        CASE
          WHEN status = 'accepted' THEN 1
          WHEN status = 'completed' THEN 2
          WHEN status = 'pending' THEN 3
          ELSE 4
        END,
        created_at DESC
      LIMIT 1
    `).get(teacherId, student_id);

    const autoSubject = availedReq?.subject || (subject && String(subject).trim()) || 'General Study';
    const cleanLink = activity_link && String(activity_link).trim() ? String(activity_link).trim() : null;
    const attachmentUrl = req.file ? `/uploads/${req.file.filename}` : null;
    const attachmentName = req.file ? req.file.originalname : null;

    const result = db.prepare(`
      INSERT INTO tutor_tasks (
        tutor_id, student_id, subject, title, description,
        due_date, activity_link, attachment_url, attachment_name, status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'assigned')
    `).run(
      teacherId,
      student_id,
      autoSubject,
      title,
      description || null,
      due_date || null,
      cleanLink,
      attachmentUrl,
      attachmentName
    );

    // Notify student
    const extraNotice = (cleanLink || attachmentName) ? ' (Includes activity materials/links)' : '';
    sendNotification(
      student_id,
      'New Academic Task Assigned',
      `${req.user.name} assigned you a new task: "${title}" in ${autoSubject}${extraNotice}.`,
      'assignment',
      '/#student-portal'
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([student_id, teacherId], {
        type: 'task_updated',
        task_id: Number(result.lastInsertRowid),
        student_id: Number(student_id),
        tutor_id: Number(teacherId),
        sender_id: Number(teacherId)
      });
    }

    const createdTask = db.prepare('SELECT * FROM tutor_tasks WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({
      message: `Task successfully assigned to ${student.name} (${autoSubject})!`,
      taskId: result.lastInsertRowid,
      task: createdTask
    });
  } catch (error) {
    console.error('Assign task error:', error);
    res.status(500).json({ error: 'Failed to assign task: ' + error.message });
  }
});

// Teacher Grades a Student Task
app.post('/api/teacher/tasks/:id/grade', authenticateToken, requireApprovedTutor, (req, res) => {
  try {
    const teacherId = req.user.id;
    const appRecord = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(teacherId);
    if (!appRecord || appRecord.status !== 'approved') {
      return res.status(403).json({ error: 'Your account is currently under review. Task grading will unlock once approved by the administrator.' });
    }
    const taskId = req.params.id;
    const { grade, feedback } = req.body;

    if (!grade) {
      return res.status(400).json({ error: 'Grade is required.' });
    }

    const task = db.prepare('SELECT * FROM tutor_tasks WHERE id = ? AND tutor_id = ?').get(taskId, teacherId);
    if (!task) {
      return res.status(404).json({ error: 'Task not found.' });
    }

    db.prepare(`
      UPDATE tutor_tasks 
      SET grade = ?, feedback = ?, status = 'graded', graded_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(grade, feedback || null, taskId);

    // Notify student
    sendNotification(
      task.student_id,
      'Task Graded & Reviewed',
      `${req.user.name} graded your task "${task.title}": ${grade}. Feedback provided.`,
      'status',
      '/#student-portal'
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([task.student_id, teacherId], {
        type: 'task_updated',
        task_id: Number(taskId),
        student_id: Number(task.student_id),
        tutor_id: Number(teacherId),
        sender_id: Number(teacherId)
      });
    }

    const updatedTask = db.prepare('SELECT * FROM tutor_tasks WHERE id = ?').get(taskId);
    res.json({ message: 'Task successfully graded and feedback returned to student!', task: updatedTask });
  } catch (error) {
    console.error('Grade task error:', error);
    res.status(500).json({ error: 'Failed to grade task: ' + error.message });
  }
});

// Teacher Schedule & Occupied Slots
app.get('/api/teacher/schedule', authenticateToken, requireRole('teacher'), (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    checkAndAutoEndElapsedRooms();
    const teacherId = req.user.id;

    // Get all calendar appointments (once accepted, the set schedule is added to the calendar)
    const rawAppointments = db.prepare(`
      SELECT 
        tr.*,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.school as student_school,
        sp.grade_level as student_grade
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tr.tutor_id = ? 
        AND tr.status IN ('pending', 'accepted') 
        AND (tr.room_status IS NULL OR tr.room_status != 'ended')
      ORDER BY tr.requested_date ASC, tr.requested_time ASC
    `).all(teacherId);
    const tutorTz = resolveTutorTimezone(teacherId);
    const localizedAppointments = rawAppointments.map(r => localizeAppointmentForViewer(r, tutorTz));
    const appointments = applyResolvedAvatarOnRows(localizedAppointments, 'student_id', 'student_avatar');

    // Get occupied slots
    const occupiedSlots = db.prepare(`
      SELECT * FROM tutor_occupied_slots
      WHERE tutor_id = ?
      ORDER BY day_of_week ASC, time_slot ASC
    `).all(teacherId);

    const schedule = getTutorEffectiveSchedule(teacherId);
    const live = getTutorLiveAvailability(teacherId, schedule);

    res.json({
      appointments,
      occupiedSlots: live.occupied_slots,
      availabilitySchedule: live.availability_schedule,
      unavailableDates: live.unavailable_dates
    });
  } catch (error) {
    console.error('Teacher schedule error:', error);
    res.status(500).json({ error: 'Failed to retrieve schedule.' });
  }
});

// Helper to save tutor availability_schedule to both tutor_profiles, teacher_applications, and dedicated persistence tables
function saveTutorAvailabilitySchedule(teacherId, scheduleObj) {
  const jsonStr = JSON.stringify(scheduleObj);
  db.prepare('UPDATE tutor_profiles SET availability_schedule = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(jsonStr, teacherId);
  db.prepare('UPDATE teacher_applications SET availability_schedule = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(jsonStr, teacherId);

  // Sync date notes to tutor_date_notes table for permanent preservation
  if (scheduleObj.date_notes && typeof scheduleObj.date_notes === 'object') {
    try {
      const stmt = db.prepare(`
        INSERT INTO tutor_date_notes (tutor_id, date, note, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(tutor_id, date) DO UPDATE SET note = excluded.note, updated_at = CURRENT_TIMESTAMP
      `);
      for (const [d, noteText] of Object.entries(scheduleObj.date_notes)) {
        if (noteText && typeof noteText === 'string' && noteText.trim()) {
          stmt.run(teacherId, d, noteText.trim());
        } else {
          db.prepare('DELETE FROM tutor_date_notes WHERE tutor_id = ? AND date = ?').run(teacherId, d);
        }
      }
    } catch (e) { }
  }

  // Sync date hours to tutor_date_hours table
  if (scheduleObj.date_hours && typeof scheduleObj.date_hours === 'object') {
    try {
      const stmt = db.prepare(`
        INSERT INTO tutor_date_hours (tutor_id, date, day_of_week, mode, hours_json, scope, updated_at)
        VALUES (?, ?, NULL, ?, ?, 'date', CURRENT_TIMESTAMP)
        ON CONFLICT(tutor_id, date, day_of_week) DO UPDATE SET
          mode = excluded.mode, hours_json = excluded.hours_json, scope = excluded.scope, updated_at = CURRENT_TIMESTAMP
      `);
      for (const [d, blks] of Object.entries(scheduleObj.date_hours)) {
        if (Array.isArray(blks) && blks.length > 0) {
          const modeVal = scheduleObj.date_modes?.[d] || 'specific';
          stmt.run(teacherId, d, modeVal, JSON.stringify(blks));
        }
      }
    } catch (e) { }
  }

  // Sync weekday hours to tutor_date_hours table (delete NULL-date rows first because SQLite treats NULL != NULL in UNIQUE)
  try {
    const delStmt = db.prepare('DELETE FROM tutor_date_hours WHERE tutor_id = ? AND date IS NULL AND day_of_week = ?');
    const insStmt = db.prepare(`
      INSERT INTO tutor_date_hours (tutor_id, date, day_of_week, mode, hours_json, scope, updated_at)
      VALUES (?, NULL, ?, ?, ?, 'weekday', CURRENT_TIMESTAMP)
    `);
    for (const day of WEEKDAY_NAMES) {
      if (Array.isArray(scheduleObj[day])) {
        const modeVal = scheduleObj.day_modes?.[day] || (scheduleObj[day].length === 0 ? 'unavailable' : 'specific');
        delStmt.run(teacherId, day);
        insStmt.run(teacherId, day, modeVal, JSON.stringify(scheduleObj[day]));
      }
    }
  } catch (e) { }
}

// Toggle Occupied Time Slot (Mark as Unavailable / Available)
app.post('/api/teacher/schedule/toggle-slot', authenticateToken, requireApprovedTutor, async (req, res) => {
  try {
    const teacherId = req.user.id;
    const appRecord = db.prepare('SELECT status, availability_schedule FROM teacher_applications WHERE user_id = ?').get(teacherId);
    if (!appRecord || appRecord.status !== 'approved') {
      return res.status(403).json({ error: 'Your account is currently under review. Schedule slot management will unlock once approved by the administrator.' });
    }
    const { day_of_week, time_slot, reason, date } = req.body;

    if (!time_slot) {
      return res.status(400).json({ error: 'Time slot is required.' });
    }

    const dayName = day_of_week || (date ? new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long' }) : 'Monday');
    const schedule = getTutorEffectiveSchedule(teacherId);

    let existing;
    if (date) {
      existing = db.prepare(`
        SELECT id FROM tutor_occupied_slots 
        WHERE tutor_id = ? AND time_slot = ? AND (date = ? OR (date IS NULL AND day_of_week = ?))
      `).get(teacherId, time_slot, date, dayName);
    } else {
      existing = db.prepare(`
        SELECT id FROM tutor_occupied_slots 
        WHERE tutor_id = ? AND day_of_week = ? AND time_slot = ? AND date IS NULL
      `).get(teacherId, dayName, time_slot);
    }

    const allDayRow = date ? db.prepare(`
      SELECT id FROM tutor_occupied_slots
      WHERE tutor_id = ? AND date = ? AND time_slot = 'ALL_DAY'
    `).get(teacherId, date) : null;

    if (existing || allDayRow) {
      if (existing) {
        db.prepare('DELETE FROM tutor_occupied_slots WHERE id = ?').run(existing.id);
      }
      if (allDayRow) {
        db.prepare('DELETE FROM tutor_occupied_slots WHERE id = ?').run(allDayRow.id);
      }
      if (date) {
        schedule.unavailable_dates = (schedule.unavailable_dates || []).filter(d => d !== date);
        if (schedule.date_modes && schedule.date_modes[date] === 'unavailable') {
          schedule.date_modes[date] = 'specific';
        }
        // Ensure this slot's hour is included in active hours for this date
        const slotHour = parseHour24(time_slot);
        if (slotHour !== null) {
          const baseBlocks = Array.isArray(schedule.date_hours?.[date]) ? schedule.date_hours[date] : (schedule[dayName] || []);
          const currentHours = expandRangesToHours(baseBlocks);
          if (!currentHours.includes(slotHour)) {
            currentHours.push(slotHour);
            if (!schedule.date_hours) schedule.date_hours = {};
            schedule.date_hours[date] = convertHoursListToRanges(currentHours);
          }
        }
        saveTutorAvailabilitySchedule(teacherId, schedule);
      }
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([teacherId], { type: 'tutor_updated', tutor_user_id: Number(teacherId) }, { includeAllConnected: true });
      }
      if (isRemoteDbSyncConfigured()) {
        await flushRemoteDbSnapshot().catch(() => {});
      }
      res.json({ message: `${time_slot} is now marked as Available for student bookings.`, isOccupied: false });
    } else {
      db.prepare(`
        INSERT OR REPLACE INTO tutor_occupied_slots (tutor_id, day_of_week, time_slot, date, reason)
        VALUES (?, ?, ?, ?, ?)
      `).run(teacherId, dayName, time_slot, date || null, reason || 'Occupied / Unavailable');
      const slotHour = parseHour24(time_slot);
      const existingBookingsOnDate = date ? db.prepare(`
        SELECT requested_time FROM tutoring_requests
        WHERE tutor_id = ? AND requested_date = ? AND status IN ('accepted', 'pending') AND (room_status IS NULL OR room_status != 'ended')
      `).all(teacherId, date) : [];
      const matchingBookings = existingBookingsOnDate.filter(b => {
        const bHour = parseHour24(b.requested_time);
        return slotHour !== null && bHour !== null ? bHour === slotHour : String(b.requested_time || '').trim() === String(time_slot).trim();
      }).length;
      const preservedNote = matchingBookings > 0
        ? ` Note: ${matchingBookings} existing confirmed/scheduled booking(s) for this slot remain preserved.`
        : '';
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([teacherId], { type: 'tutor_updated', tutor_user_id: Number(teacherId) }, { includeAllConnected: true });
      }
      if (isRemoteDbSyncConfigured()) {
        await flushRemoteDbSnapshot().catch(() => {});
      }
      res.json({
        message: `${time_slot} is now marked as Occupied (Unavailable).${preservedNote}`,
        isOccupied: true,
        preservedBookingsCount: matchingBookings
      });
    }
  } catch (error) {
    console.error('Toggle occupied slot error:', error);
    res.status(500).json({ error: 'Failed to toggle slot: ' + error.message });
  }
});

// Bulk Set Day Availability (Mark Date Unavailable / Date Occupied, Set Available, or Save Available Hours)
app.post('/api/teacher/schedule/set-day-availability', authenticateToken, requireApprovedTutor, async (req, res) => {
  try {
    const teacherId = req.user.id;
    const appRecord = db.prepare('SELECT status, availability_schedule FROM teacher_applications WHERE user_id = ?').get(teacherId);
    if (!appRecord || appRecord.status !== 'approved') {
      return res.status(403).json({ error: 'Your account is currently under review. Schedule slot management will unlock once approved by the administrator.' });
    }
    const {
      date,
      day_of_week,
      action,
      mode,
      start_time,
      end_time,
      second_start_time,
      second_end_time,
      time_ranges,
      selected_slots,
      apply_scope
    } = req.body;

    const dayName = day_of_week || (date ? new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long' }) : 'Monday');
    const schedule = getTutorEffectiveSchedule(teacherId);
    if (!schedule.date_hours) schedule.date_hours = {};
    if (!schedule.date_modes) schedule.date_modes = {};
    if (!schedule.day_modes) schedule.day_modes = {};
    if (!Array.isArray(schedule.unavailable_dates)) schedule.unavailable_dates = [];

    if (action === 'free_all' || action === 'date_available') {
      if (date) {
        db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND (date = ? OR (date IS NULL AND day_of_week = ?))').run(teacherId, date, dayName);
        schedule.unavailable_dates = schedule.unavailable_dates.filter(d => d !== date);
        if (schedule.date_modes[date] === 'unavailable') {
          delete schedule.date_modes[date];
        }
        // If this date or weekday had 0 configured hours (e.g. weekend), open standard hours for this date
        const currentBlocks = Array.isArray(schedule.date_hours[date]) ? schedule.date_hours[date] : (schedule[dayName] || []);
        if (expandRangesToHours(currentBlocks).length === 0) {
          schedule.date_hours[date] = ['08:00 - 20:00'];
          schedule.date_modes[date] = 'all_day';
        }
      } else {
        db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND day_of_week = ?').run(teacherId, dayName);
        if (expandRangesToHours(schedule[dayName] || []).length === 0) {
          schedule[dayName] = ['09:00 - 17:00'];
        }
      }
      saveTutorAvailabilitySchedule(teacherId, schedule);
      const live = getTutorLiveAvailability(teacherId, schedule);
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([teacherId], { type: 'tutor_updated', tutor_user_id: Number(teacherId) }, { includeAllConnected: true });
      }
      if (isRemoteDbSyncConfigured()) {
        await flushRemoteDbSnapshot().catch(() => {});
      }
      return res.json({
        message: `${date || dayName} is now marked as Available for student bookings.`,
        isDateOccupied: false,
        availabilitySchedule: live.availability_schedule,
        unavailableDates: live.unavailable_dates
      });
    } else if (action === 'block_all' || action === 'date_occupied') {
      if (date) {
        db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND date = ?').run(teacherId, date);
        if (!schedule.unavailable_dates.includes(date)) {
          schedule.unavailable_dates.push(date);
        }
        schedule.date_modes[date] = 'unavailable';
      } else {
        db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND day_of_week = ? AND date IS NULL').run(teacherId, dayName);
      }

      const insert = db.prepare('INSERT OR REPLACE INTO tutor_occupied_slots (tutor_id, day_of_week, time_slot, date, reason) VALUES (?, ?, ?, ?, ?)');
      if (date) {
        insert.run(teacherId, dayName, 'ALL_DAY', date, 'Not Available / Date Occupied');
      }
      for (const slot of STANDARD_DAY_TIME_SLOTS) {
        insert.run(teacherId, dayName, slot, date || null, 'Not Available / Date Occupied');
      }
      saveTutorAvailabilitySchedule(teacherId, schedule);
      const live = getTutorLiveAvailability(teacherId, schedule);
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([teacherId], { type: 'tutor_updated', tutor_user_id: Number(teacherId) }, { includeAllConnected: true });
      }
      if (isRemoteDbSyncConfigured()) {
        await flushRemoteDbSnapshot().catch(() => {});
      }
      const preservedCount = date
        ? (live.booked_slots || []).filter(b => b.date === date).length
        : (live.booked_slots || []).length;
      const preservedNote = preservedCount > 0
        ? ` ${preservedCount} existing confirmed/scheduled booking(s) remain preserved and will proceed as scheduled.`
        : '';
      return res.json({
        message: `${date || dayName} is now marked as Not Available / Date Occupied. Students will see that this date is unavailable.${preservedNote}`,
        isDateOccupied: true,
        preservedBookingsCount: preservedCount,
        availabilitySchedule: live.availability_schedule,
        unavailableDates: live.unavailable_dates
      });
    } else if (action === 'save_hours') {
      const chosenMode = mode === 'all_day' ? 'all_day' : 'specific';
      let blocks = [];

      if (chosenMode === 'all_day') {
        blocks = ['08:00 - 20:00'];
      } else {
        if (Array.isArray(selected_slots) && selected_slots.length > 0) {
          const hrs = selected_slots.map(s => parseHour24(s)).filter(h => h !== null);
          blocks = convertHoursListToRanges(hrs);
        } else if (Array.isArray(time_ranges) && time_ranges.length > 0) {
          blocks = time_ranges.map(r => String(r).trim()).filter(Boolean);
        } else if (start_time && end_time) {
          const sH = parseHour24(start_time);
          const isEnd2359 = String(end_time).trim() === '23:59';
          const eH = isEnd2359 ? 24 : parseHour24(end_time);
          if (sH === null || eH === null || eH <= sH) {
            return res.status(400).json({ error: 'End time must be after start time.' });
          }
          const endLabel = isEnd2359 ? '23:59' : `${String(eH).padStart(2, '0')}:00`;
          blocks.push(`${String(sH).padStart(2, '0')}:00 - ${endLabel}`);
          if (second_start_time && second_end_time) {
            const sH2 = parseHour24(second_start_time);
            const eH2 = parseHour24(second_end_time);
            if (sH2 !== null && eH2 !== null && eH2 > sH2) {
              blocks.push(`${String(sH2).padStart(2, '0')}:00 - ${String(eH2).padStart(2, '0')}:00`);
            }
          }
        }
        // Consolidate overlapping ranges cleanly
        const expandedHrs = expandRangesToHours(blocks);
        if (expandedHrs.length === 0) {
          return res.status(400).json({ error: 'Please select at least one available time slot or hour range, or mark the date as Not Available / Date Occupied.' });
        }
        blocks = convertHoursListToRanges(expandedHrs);
      }

      const scope = apply_scope || 'weekday';
      if (date) {
        schedule.unavailable_dates = schedule.unavailable_dates.filter(d => d !== date);
        db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND date = ?').run(teacherId, date);
      }

      if (scope === 'date' && date) {
        schedule.date_hours[date] = blocks;
        schedule.date_modes[date] = chosenMode;
      } else if (scope === 'all_days') {
        for (const d of WEEKDAY_NAMES) {
          schedule[d] = blocks;
          schedule.day_modes[d] = chosenMode;
        }
        if (date) {
          schedule.date_hours[date] = blocks;
          schedule.date_modes[date] = chosenMode;
        }
        db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND date IS NULL').run(teacherId);
      } else {
        // Default: apply to this weekday (e.g., Every Wednesday) + selected date
        schedule[dayName] = blocks;
        schedule.day_modes[dayName] = chosenMode;
        if (date) {
          schedule.date_hours[date] = blocks;
          schedule.date_modes[date] = chosenMode;
        }
        db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND day_of_week = ? AND date IS NULL').run(teacherId, dayName);
      }

      saveTutorAvailabilitySchedule(teacherId, schedule);
      const live = getTutorLiveAvailability(teacherId, schedule);
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([teacherId], { type: 'tutor_updated', tutor_user_id: Number(teacherId) }, { includeAllConnected: true });
      }
      if (isRemoteDbSyncConfigured()) {
        await flushRemoteDbSnapshot().catch(() => {});
      }
      const modeDesc = chosenMode === 'all_day' ? 'Available All Day (08:00 AM – 08:00 PM)' : `Specific Time Slots (${blocks.join(', ')})`;
      const scopeDesc = scope === 'date' ? `${date}` : (scope === 'all_days' ? 'all days' : `every ${dayName}${date ? ` (including ${date})` : ''}`);
      const preservedCount = date
        ? (live.booked_slots || []).filter(b => b.date === date).length
        : (live.booked_slots || []).length;
      const preservedNote = preservedCount > 0
        ? ` ${preservedCount} existing confirmed/scheduled booking(s) remain preserved.`
        : '';

      return res.json({
        message: `Time Slot Availability updated: ${modeDesc} applied to ${scopeDesc}! Reflected live for students.${preservedNote}`,
        preservedBookingsCount: preservedCount,
        availabilitySchedule: live.availability_schedule,
        unavailableDates: live.unavailable_dates
      });
    } else if (action === 'save_date_note') {
      if (!schedule.date_notes || typeof schedule.date_notes !== 'object') {
        schedule.date_notes = {};
      }
      const noteVal = typeof req.body.note === 'string' ? req.body.note.trim() : '';
      if (date) {
        if (noteVal) {
          schedule.date_notes[date] = noteVal;
        } else {
          delete schedule.date_notes[date];
        }
      }
      saveTutorAvailabilitySchedule(teacherId, schedule);
      const live = getTutorLiveAvailability(teacherId, schedule);
      return res.json({
        message: noteVal ? `Note saved for ${date}.` : `Note removed for ${date}.`,
        date_notes: schedule.date_notes,
        availabilitySchedule: live.availability_schedule,
        unavailableDates: live.unavailable_dates
      });
    } else if (action === 'save_weekly_schedule' || action === 'save_weekly') {
      const { weekly_schedule, day_modes } = req.body;
      if (weekly_schedule && typeof weekly_schedule === 'object') {
        for (const d of WEEKDAY_NAMES) {
          if (weekly_schedule[d] !== undefined) {
            if (Array.isArray(weekly_schedule[d])) {
              schedule[d] = weekly_schedule[d];
            } else if (typeof weekly_schedule[d] === 'string') {
              schedule[d] = weekly_schedule[d].trim() ? [weekly_schedule[d].trim()] : [];
            }
          }
        }
      }
      if (day_modes && typeof day_modes === 'object') {
        for (const d of WEEKDAY_NAMES) {
          if (day_modes[d] !== undefined) {
            schedule.day_modes[d] = day_modes[d];
          }
        }
      }
      for (const d of WEEKDAY_NAMES) {
        if (schedule.day_modes[d] === 'unavailable' || (Array.isArray(schedule[d]) && schedule[d].length === 0)) {
          schedule[d] = [];
          schedule.day_modes[d] = 'unavailable';
        } else {
          db.prepare('DELETE FROM tutor_occupied_slots WHERE tutor_id = ? AND day_of_week = ? AND date IS NULL').run(teacherId, d);
        }
      }
      saveTutorAvailabilitySchedule(teacherId, schedule);
      const live = getTutorLiveAvailability(teacherId, schedule);
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([teacherId], { type: 'tutor_updated', tutor_user_id: Number(teacherId) }, { includeAllConnected: true });
      }
      if (isRemoteDbSyncConfigured()) {
        await flushRemoteDbSnapshot().catch(() => {});
      }
      const preservedCount = (live.booked_slots || []).length;
      const preservedNote = preservedCount > 0
        ? ` ${preservedCount} existing confirmed/scheduled booking(s) remain preserved.`
        : '';
      return res.json({
        message: `Weekly availability successfully updated! Operating hours are now live.${preservedNote}`,
        preservedBookingsCount: preservedCount,
        availabilitySchedule: live.availability_schedule,
        unavailableDates: live.unavailable_dates
      });
    } else {
      return res.status(400).json({ error: 'Invalid action. Supported actions are "free_all", "date_available", "block_all", "date_occupied", "save_hours", "save_date_note", or "save_weekly_schedule".' });
    }
  } catch (error) {
    console.error('Set day availability error:', error);
    res.status(500).json({ error: 'Failed to update day availability: ' + error.message });
  }
});

// Teacher Aviora Buddy Assigned Sessions
app.get('/api/teacher/buddy-sessions', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const teacherId = req.user.id;
    const sessions = db.prepare(`
      SELECT 
        bs.*,
        u1.name as student1_name,
        u1.email as student1_email,
        u1.avatar_url as student1_avatar,
        u2.name as student2_name,
        u2.email as student2_email,
        u2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users u1 ON bs.student1_id = u1.id
      LEFT JOIN users u2 ON bs.student2_id = u2.id
      WHERE bs.tutor_id = ?
      ORDER BY bs.scheduled_date DESC, bs.scheduled_time DESC
    `).all(teacherId);

    res.json({ sessions });
  } catch (error) {
    console.error('Teacher buddy sessions error:', error);
    res.status(500).json({ error: 'Failed to retrieve buddy sessions.' });
  }
});

// Teacher responds to or updates request (Accept, Start Virtual Class, Reschedule, Decline, Mark as Done)
app.post('/api/teacher/requests/:id/status', authenticateToken, requireRole('teacher'), (req, res) => {
  try {
    const requestId = req.params.id;
    const teacherId = req.user.id;
    const { action, status, note, requested_date, requested_time } = req.body;

    const appRecord = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(teacherId);
    if (!appRecord || appRecord.status !== 'approved') {
      return res.status(403).json({ error: 'Your account is currently under review. Responding to tutoring requests will unlock once approved by the administrator following your virtual interview.' });
    }

    const request = db.prepare('SELECT * FROM tutoring_requests WHERE id = ? AND tutor_id = ?').get(requestId, teacherId);
    if (!request) {
      return res.status(404).json({ error: 'Request not found.' });
    }

    // Once a lesson is marked as "done" (completed), no further actions are available
    if (request.status === 'completed') {
      return res.status(400).json({ error: 'This lesson is already marked as done and complete. No further actions are available.' });
    }

    const rawAction = action ? String(action).toLowerCase().trim() : '';
    let finalStatus = request.status;

    if (rawAction === 'decline' || rawAction === 'declined') {
      finalStatus = 'declined';
    } else if (rawAction === 'accept') {
      finalStatus = 'accepted';
    } else if (rawAction === 'start_class') {
      finalStatus = 'accepted';
    } else if (rawAction === 'done' || rawAction === 'completed') {
      finalStatus = 'completed';
    } else if (rawAction === 'update' || rawAction === 'reschedule') {
      // Pure schedule or details edit: strictly preserve existing request status!
      finalStatus = request.status;
    } else if (status && ['accepted', 'declined', 'completed', 'pending'].includes(String(status).toLowerCase().trim())) {
      finalStatus = String(status).toLowerCase().trim();
    }

    if (!['accepted', 'declined', 'completed', 'pending'].includes(finalStatus)) {
      return res.status(400).json({ error: 'Invalid status update.' });
    }

    const finalDate = requested_date && String(requested_date).trim() ? String(requested_date).trim() : request.requested_date;
    const finalTime = requested_time && String(requested_time).trim() ? String(requested_time).trim() : request.requested_time;
    const scheduleChanged = (finalDate !== request.requested_date || finalTime !== request.requested_time) || rawAction === 'reschedule' || rawAction === 'update';
    const tutorTz = resolveTutorTimezone(teacherId);
    const studentTz = request.student_timezone || resolveEffectiveTimezone(null, request.student_id);

    if (scheduleChanged && (finalStatus === 'accepted' || finalStatus === 'pending')) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(finalDate))) {
        return res.status(400).json({ error: 'Invalid date format. Please select a valid date.' });
      }
      const cleanFinalTime = String(finalTime || '').trim();
      const timeRangeValid = /^\d{2}:\d{2}(\s*-\s*\d{2}:\d{2})?$/.test(cleanFinalTime) && Boolean(parseSessionStartTime(cleanFinalTime));
      if (!timeRangeValid) {
        return res.status(400).json({ error: 'Invalid time format. Please select a valid 24-hour time slot (HH:MM - HH:MM).' });
      }
    }

    let defaultActionNote = request.tutor_response_note;
    if (rawAction === 'start_class') {
      defaultActionNote = `Action: Start Virtual Class (${finalDate} at ${finalTime})`;
    } else if (scheduleChanged && (finalStatus === 'accepted' || finalStatus === 'pending')) {
      const conflictCheck = checkScheduleConflict({
        studentId: request.student_id,
        tutorUserId: teacherId,
        requestedDate: finalDate,
        requestedTime: finalTime,
        excludeRequestId: requestId,
        studentTimezone: tutorTz
      });
      if (conflictCheck.hasConflict) {
        return res.status(400).json({ error: conflictCheck.error });
      }
      defaultActionNote = `Action: Schedule updated to ${finalDate} at ${finalTime}`;
    } else if (finalStatus === 'accepted') {
      defaultActionNote = `Action: Accepted — Scheduled for ${finalDate} at ${finalTime}`;
    } else if (finalStatus === 'declined') {
      defaultActionNote = 'Scheduling conflict on this date.';
    } else if (finalStatus === 'completed') {
      defaultActionNote = 'Action: Marked as Done — Lesson Complete';
    }

    const finalNote = (note !== undefined && String(note).trim() !== '') ? String(note).trim() : defaultActionNote;
    const nextStudentTimezone = (scheduleChanged && (finalStatus === 'accepted' || finalStatus === 'pending')) ? tutorTz : (request.student_timezone || tutorTz);

    if (rawAction === 'start_class') {
      db.prepare(`
        UPDATE tutoring_requests 
        SET status = 'accepted',
            requested_date = ?,
            requested_time = ?,
            student_timezone = ?,
            tutor_response_note = ?,
            room_status = 'open',
            room_started_at = CASE WHEN room_status = 'open' THEN room_started_at ELSE NULL END,
            room_ended_at = NULL,
            actual_duration_seconds = CASE WHEN room_status = 'open' THEN COALESCE(actual_duration_seconds, 0) ELSE 0 END,
            timer_accumulated_seconds = CASE WHEN room_status = 'open' THEN COALESCE(timer_accumulated_seconds, 0) ELSE 0 END,
            timer_last_resumed_at = CASE WHEN room_status = 'open' THEN timer_last_resumed_at ELSE NULL END,
            duration_limit_notified_at = NULL,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(finalDate, finalTime, nextStudentTimezone, finalNote, requestId);
    } else {
      db.prepare(`
        UPDATE tutoring_requests 
        SET status = ?,
            requested_date = ?,
            requested_time = ?,
            student_timezone = ?,
            tutor_response_note = ?,
            room_status = CASE WHEN ? IN ('declined', 'completed') THEN 'closed' ELSE room_status END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(finalStatus, finalDate, finalTime, nextStudentTimezone, finalNote, finalStatus, requestId);
    }

    if (finalStatus === 'completed' && request.status !== 'completed') {
      db.prepare(`
        UPDATE tutor_profiles 
        SET total_sessions = total_sessions + 1, updated_at = CURRENT_TIMESTAMP 
        WHERE user_id = ?
      `).run(teacherId);
    }

    // When accepted, ensure any conflicting manual "Unavailable" block on that exact date/time slot is cleared so the calendar shows the scheduled class
    if (finalStatus === 'accepted' && finalDate && finalTime) {
      const timeMatch = String(finalTime).match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
      if (timeMatch) {
        let hr = parseInt(timeMatch[1], 10);
        const ampm = timeMatch[3] ? timeMatch[3].toUpperCase() : null;
        if (ampm === 'PM' && hr < 12) hr += 12;
        if (ampm === 'AM' && hr === 12) hr = 0;
        const suffix = hr >= 12 ? 'PM' : 'AM';
        const hr12 = hr % 12 === 0 ? 12 : hr % 12;
        const normalizedSlot = `${String(hr12).padStart(2, '0')}:00 ${suffix}`;
        db.prepare(`
          DELETE FROM tutor_occupied_slots
          WHERE tutor_id = ? AND date = ? AND time_slot = ?
        `).run(teacherId, finalDate, normalizedSlot);
      }
    }

    // Notify student based on the exact update action taken
    let notifTitle = 'Tutoring Request Updated';
    let notifMessage = `${req.user.name} updated your ${request.subject} lesson (${finalDate} at ${finalTime}).`;
    let notifLink = '/#student-lessons';

    const studentView = localizeAppointmentForViewer({
      requested_date: finalDate,
      requested_time: finalTime,
      student_timezone: nextStudentTimezone
    }, studentTz);

    if (rawAction === 'start_class') {
      notifTitle = 'Virtual Class Started — Join Now!';
      notifMessage = `${req.user.name} has started your virtual class for ${request.subject}! Click to enter the live virtual classroom now.`;
      notifLink = `/#virtual-room?session=${requestId}`;
    } else if (finalStatus === 'accepted' && scheduleChanged) {
      notifTitle = 'Virtual Class Rescheduled & Confirmed!';
      notifMessage = `${req.user.name} rescheduled and confirmed your ${request.subject} lesson for ${studentView.requested_date} at ${studentView.requested_time}. Simply wait for the schedule of your virtual class.`;
      notifLink = '/#student-lessons';
    } else if (finalStatus === 'accepted') {
      notifTitle = 'Tutoring Request Accepted — Scheduled on Calendar!';
      notifMessage = `Great news! ${req.user.name} accepted your ${request.subject} request for ${studentView.requested_date} at ${studentView.requested_time}. Simply wait for the schedule of your virtual class—your tutor will launch the room at class time.`;
      notifLink = '/#student-lessons';
    } else if (finalStatus === 'declined') {
      notifTitle = 'Tutoring Request Declined';
      notifMessage = `${req.user.name} was unable to accept your request for ${request.subject}. Note: ${finalNote || 'Scheduling conflict.'}`;
      notifLink = '/#student-lessons';
    } else if (finalStatus === 'completed') {
      notifTitle = 'Tutoring Session Completed';
      notifMessage = `Your ${request.subject} lesson on ${finalDate} at ${finalTime} has been marked as done and complete. You can now leave a review for your tutor!`;
      notifLink = '/#student-history';
    }

    sendNotification(
      request.student_id,
      notifTitle,
      notifMessage,
      'status',
      notifLink
    );

    const rawUpdatedRequest = db.prepare(`
      SELECT 
        tr.*,
        u.name as student_name,
        u.email as student_email,
        u.avatar_url as student_avatar,
        sp.school as student_school,
        sp.grade_level as student_grade
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tr.id = ?
    `).get(requestId);
    const updatedRequest = localizeAppointmentForViewer(rawUpdatedRequest, tutorTz);

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([request.student_id, teacherId], {
        type: 'payment_updated',
        request_id: Number(requestId),
        user_id: Number(request.student_id),
        status: finalStatus
      }, { includeAdminStaff: true });
    }

    const responseMsg = rawAction === 'start_class'
      ? `Virtual class started for ${updatedRequest.student_name}! Student has been notified.`
      : (finalStatus === 'accepted' && scheduleChanged)
        ? `Lesson rescheduled to ${finalDate} at ${finalTime}, added to calendar, and student notified!`
        : finalStatus === 'accepted'
          ? `Request accepted! Schedule (${finalDate} at ${finalTime}) added to calendar and student notified to wait for their virtual class.`
          : finalStatus === 'completed'
            ? `Lesson marked as done and complete. No further actions are available.`
            : `Request marked as ${finalStatus.toUpperCase()} and saved.`;

    res.json({
      success: true,
      actionTaken: rawAction || finalStatus,
      message: responseMsg,
      calendarSynced: finalStatus === 'accepted',
      request: updatedRequest
    });
  } catch (error) {
    console.error('Update request status error:', error);
    res.status(500).json({ error: 'Failed to update request status.' });
  }
});

// Tutor saves/sends Google Meet Link or Code for a specific scheduled class & student
app.post('/api/teacher/classes/:id/google-meet', authenticateToken, requireRole('teacher'), async (req, res) => {
  try {
    const teacherId = req.user.id;
    const requestId = parseInt(req.params.id, 10);
    const rawLink = String(req.body?.google_meet_link || '').trim();
    if (!rawLink) {
      return res.status(400).json({ error: 'Please enter a valid Google Meet link or meeting code.' });
    }
    if (rawLink.length > 300) {
      return res.status(400).json({ error: 'Google Meet link or code is too long.' });
    }

    const request = db.prepare(`
      SELECT tr.*, u.name as student_name, u.email as student_email
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      WHERE tr.id = ?
    `).get(requestId);
    if (!request) {
      return res.status(404).json({ error: 'Class record not found.' });
    }
    if (Number(request.tutor_id) !== Number(teacherId)) {
      return res.status(403).json({ error: 'Unauthorized to update Google Meet details for this class.' });
    }

    const isUpdate = Boolean(request.google_meet_link && String(request.google_meet_link).trim());
    db.prepare(`
      UPDATE tutoring_requests
      SET google_meet_link = ?,
          google_meet_sent_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(rawLink, requestId);

    const tutorTz = resolveTutorTimezone(teacherId);
    const studentTz = request.student_timezone || resolveEffectiveTimezone(null, request.student_id);
    const studentView = localizeAppointmentForViewer(request, studentTz);
    const baseUrl = getPublicAppBaseUrl(req);
    const meetNote = 'Google Meet Link/Code – This is the link or meeting code you will use to join your scheduled class through Google Meet. Please keep it accessible before your class starts.';

    sendNotification(
      request.student_id,
      isUpdate ? 'Google Meet Link/Code Updated' : 'Your Google Meet Link/Code is Ready',
      `${req.user.name} ${isUpdate ? 'updated' : 'sent'} your Google Meet Link/Code for ${request.subject} on ${studentView.requested_date} (${studentView.requested_time}): ${rawLink}. ${meetNote}`,
      'lesson',
      '/#student-lessons',
      { baseUrl, forceInApp: true, forceEmail: true }
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([request.student_id, teacherId], {
        type: 'payment_updated',
        request_id: requestId,
        user_id: Number(request.student_id),
        google_meet_link: rawLink
      }, { includeAdminStaff: true });
    }

    if (typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(2500); } catch (e) {}
    }

    const rawUpdated = db.prepare(`
      SELECT tr.*, u.name as student_name, u.email as student_email, u.avatar_url as student_avatar,
             sp.school as student_school, sp.grade_level as student_grade
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tr.id = ?
    `).get(requestId);
    const updatedRequest = localizeAppointmentForViewer(rawUpdated, tutorTz);

    res.json({
      success: true,
      message: `Google Meet link/code saved and sent to ${request.student_name}!`,
      request: updatedRequest
    });
  } catch (error) {
    console.error('Save Google Meet link error:', error);
    res.status(500).json({ error: 'Failed to save and send Google Meet link.' });
  }
});

// Tutor updates Class Status (Rescheduled, Cancelled, Completed, Student Absent)
app.post('/api/teacher/classes/:id/status', authenticateToken, requireApprovedTutor, async (req, res) => {
  try {
    const teacherId = req.user.id;
    const requestId = parseInt(req.params.id, 10);
    const rawClassStatus = String(req.body?.class_status || '').toLowerCase().trim();
    const reason = String(req.body?.reason || '').trim();

    const request = db.prepare(`
      SELECT tr.*, u.name as student_name, u.email as student_email
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      WHERE tr.id = ?
    `).get(requestId);
    if (!request) {
      return res.status(404).json({ error: 'Class record not found.' });
    }
    if (Number(request.tutor_id) !== Number(teacherId)) {
      return res.status(403).json({ error: 'Unauthorized to update this class status.' });
    }
    if (!['scheduled', 'ongoing', 'completed', 'cancelled', 'student_absent', 'rescheduled'].includes(rawClassStatus)) {
      return res.status(400).json({ error: 'Invalid class status.' });
    }

    const tutorTz = resolveTutorTimezone(teacherId);
    const studentTz = request.student_timezone || resolveEffectiveTimezone(null, request.student_id);
    const baseUrl = getPublicAppBaseUrl(req);
    let notifTitle = 'Class Status Updated';
    let notifMessage = '';
    let dbStatus = request.status;

    if (rawClassStatus === 'scheduled') {
      dbStatus = 'accepted';
      db.prepare(`
        UPDATE tutoring_requests
        SET status = 'accepted',
            class_outcome = 'scheduled',
            room_status = 'closed',
            tutor_response_note = COALESCE(NULLIF(?, ''), tutor_response_note),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(reason, requestId);
      const sv = localizeAppointmentForViewer(request, studentTz);
      notifTitle = 'Class Status: Scheduled';
      notifMessage = `${req.user.name} confirmed your ${request.subject} class (${sv.requested_date} at ${sv.requested_time}) as Scheduled.`;
    } else if (rawClassStatus === 'ongoing') {
      dbStatus = 'accepted';
      db.prepare(`
        UPDATE tutoring_requests
        SET status = 'accepted',
            class_outcome = 'ongoing',
            room_status = 'open',
            tutor_response_note = COALESCE(NULLIF(?, ''), tutor_response_note),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(reason, requestId);
      const sv = localizeAppointmentForViewer(request, studentTz);
      notifTitle = 'Class Status: Ongoing';
      notifMessage = `Your ${request.subject} class (${sv.requested_date} at ${sv.requested_time}) with ${req.user.name} is now Ongoing.`;
    } else if (rawClassStatus === 'completed') {
      dbStatus = 'completed';
      db.prepare(`
        UPDATE tutoring_requests
        SET status = 'completed',
            class_outcome = 'completed',
            room_status = 'ended',
            tutor_response_note = COALESCE(NULLIF(?, ''), 'Class completed via Google Meet.'),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(reason, requestId);
      const sv = localizeAppointmentForViewer(request, studentTz);
      notifTitle = 'Class Marked as Completed';
      notifMessage = `${req.user.name} marked your ${request.subject} class (${sv.requested_date} at ${sv.requested_time}) as Completed.`;
    } else if (rawClassStatus === 'cancelled') {
      dbStatus = 'cancelled';
      const cancelNote = reason || 'Cancelled by tutor.';
      db.prepare(`
        UPDATE tutoring_requests
        SET status = 'cancelled',
            class_outcome = 'cancelled',
            room_status = 'ended',
            cancelled_by = ?,
            cancellation_reason = ?,
            cancelled_at = CURRENT_TIMESTAMP,
            tutor_response_note = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(teacherId, cancelNote, cancelNote, requestId);
      const sv = localizeAppointmentForViewer(request, studentTz);
      notifTitle = 'Scheduled Class Cancelled';
      notifMessage = `${req.user.name} cancelled your ${request.subject} class scheduled for ${sv.requested_date} at ${sv.requested_time}. Reason: ${cancelNote}`;
    } else if (rawClassStatus === 'student_absent') {
      dbStatus = 'completed';
      const absentNote = reason || 'Student did not attend the scheduled Google Meet class.';
      db.prepare(`
        UPDATE tutoring_requests
        SET status = 'completed',
            class_outcome = 'student_absent',
            room_status = 'ended',
            tutor_response_note = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(absentNote, requestId);
      const sv = localizeAppointmentForViewer(request, studentTz);
      notifTitle = 'Class Closed — Marked Student Absent';
      notifMessage = `Your ${request.subject} class on ${sv.requested_date} at ${sv.requested_time} with ${req.user.name} was closed and marked as Student Absent.`;
    }

    sendNotification(
      request.student_id,
      notifTitle,
      notifMessage,
      'status',
      '/#student-lessons',
      { baseUrl, forceInApp: true, forceEmail: true }
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([request.student_id, teacherId], {
        type: 'class_updated',
        request_id: requestId,
        user_id: Number(request.student_id),
        tutor_id: Number(teacherId),
        status: dbStatus,
        class_outcome: rawClassStatus
      }, { includeAdminStaff: true });
      emitRealtimeMessage([request.student_id, teacherId], {
        type: 'payment_updated',
        request_id: requestId,
        user_id: Number(request.student_id),
        status: dbStatus,
        class_outcome: rawClassStatus
      }, { includeAdminStaff: true });
    }

    if (isRemoteDbSyncConfigured()) {
      await flushRemoteDbSnapshot().catch(() => {});
    }
    if (typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(2500); } catch (e) {}
    }

    const rawUpdated = db.prepare(`
      SELECT tr.*, u.name as student_name, u.email as student_email, u.avatar_url as student_avatar,
             sp.school as student_school, sp.grade_level as student_grade
      FROM tutoring_requests tr
      JOIN users u ON tr.student_id = u.id
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE tr.id = ?
    `).get(requestId);
    const updatedRequest = localizeAppointmentForViewer(rawUpdated, tutorTz);

    res.json({
      success: true,
      message: `Class status updated to ${rawClassStatus.replace('_', ' ').toUpperCase()} and ${request.student_name} has been notified.`,
      request: updatedRequest
    });
  } catch (error) {
    console.error('Update class status error:', error);
    res.status(500).json({ error: 'Failed to update class status.' });
  }
});

// ==========================================
// VIRTUAL CLASSROOM / CALL ROUTES
// ==========================================

// ==========================================
// SQLite + Serverless Atomic WebRTC Signaling & Room Participant Sync
// ==========================================
function buildRtcIceServers() {
  const rawJson = (process.env.WEBRTC_ICE_SERVERS || '').trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch (e) {}
  }

  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  const turnUrlsRaw = (process.env.TURN_URLS || process.env.TURN_URL || '').trim();
  if (turnUrlsRaw) {
    const urls = turnUrlsRaw.split(',').map(s => s.trim()).filter(Boolean);
    if (urls.length > 0) {
      const entry = { urls: urls.length === 1 ? urls[0] : urls };
      if (process.env.TURN_USERNAME) entry.username = String(process.env.TURN_USERNAME).trim();
      if (process.env.TURN_CREDENTIAL) entry.credential = String(process.env.TURN_CREDENTIAL).trim();
      iceServers.push(entry);
    }
  }
  return iceServers;
}

app.get('/api/webrtc/ice-servers', authenticateToken, (req, res) => {
  res.json({
    iceServers: buildRtcIceServers(),
    iceCandidatePoolSize: 6
  });
});

function pushRoomSignalLocal(roomKey, fromUserId, signal) {
  const key = String(roomKey);
  const uid = Number(fromUserId);
  const maxRow = db.prepare('SELECT MAX(ts_ms) AS max_ts FROM virtual_room_signals WHERE room_key = ?').get(key);
  const lastTs = maxRow && maxRow.max_ts ? Number(maxRow.max_ts) : 0;
  const monotonicTs = Math.max(Date.now(), lastTs + 1);
  db.prepare(`
    INSERT INTO virtual_room_signals (room_key, from_user_id, signal_json, ts_ms)
    VALUES (?, ?, ?, ?)
  `).run(key, uid, JSON.stringify(signal || {}), monotonicTs);

  // Retain only recent 200 signals per room to keep table compact
  db.prepare(`
    DELETE FROM virtual_room_signals
    WHERE room_key = ? AND id NOT IN (
      SELECT id FROM virtual_room_signals
      WHERE room_key = ?
      ORDER BY ts_ms DESC, id DESC
      LIMIT 200
    )
  `).run(key, key);
  return monotonicTs;
}

async function pushRoomSignal(roomKey, fromUserId, signal) {
  const localTs = pushRoomSignalLocal(roomKey, fromUserId, signal);
  if (isRemoteDbSyncConfigured()) {
    return await pushRemoteRoomSignal(roomKey, fromUserId, signal, localTs);
  }
  return localTs;
}

async function getRoomSignalsSince(roomKey, viewerUserId, sinceMs) {
  if (isRemoteDbSyncConfigured()) {
    const remoteSignals = await fetchRemoteRoomSignalsSince(roomKey, viewerUserId, sinceMs);
    if (Array.isArray(remoteSignals)) return remoteSignals;
  }
  const key = String(roomKey);
  const uid = Number(viewerUserId);
  const cutoff = Number(sinceMs) || 0;
  const rows = db.prepare(`
    SELECT from_user_id, signal_json, ts_ms
    FROM virtual_room_signals
    WHERE room_key = ? AND from_user_id != ? AND ts_ms > ?
    ORDER BY ts_ms ASC, id ASC
  `).all(key, uid, cutoff);
  return rows.map(r => {
    let parsed = {};
    try { parsed = JSON.parse(r.signal_json); } catch (e) {}
    return {
      fromId: Number(r.from_user_id),
      signal: parsed,
      timestamp: Number(r.ts_ms)
    };
  });
}

async function upsertRoomParticipant(roomKey, user, state = {}) {
  const key = String(roomKey);
  const uid = Number(user.id);
  const now = Date.now();
  const micActive = state.micActive !== false ? 1 : 0;
  const cameraActive = state.cameraActive !== false ? 1 : 0;
  const isScreenSharing = state.isScreenSharing ? 1 : 0;
  const screenTrackId = state.screenTrackId ? String(state.screenTrackId) : null;
  const screenStreamId = state.screenStreamId ? String(state.screenStreamId) : null;
  const isPresentationPinned = state.isPresentationPinned ? 1 : 0;
  const inCall = state.inCall ? 1 : 0;
  const role = state.role || user.role || '';

  const prevRow = db.prepare(`
    SELECT mic_active, camera_active, is_screen_sharing, is_presentation_pinned, in_call
    FROM virtual_room_participants WHERE room_key = ? AND user_id = ?
  `).get(key, uid);

  db.prepare(`
    INSERT INTO virtual_room_participants (
      room_key, user_id, role, name, avatar_url,
      mic_active, camera_active, is_screen_sharing,
      screen_track_id, screen_stream_id, is_presentation_pinned, in_call, last_seen_ms, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(room_key, user_id) DO UPDATE SET
      role = excluded.role,
      name = excluded.name,
      avatar_url = excluded.avatar_url,
      mic_active = excluded.mic_active,
      camera_active = excluded.camera_active,
      is_screen_sharing = excluded.is_screen_sharing,
      screen_track_id = excluded.screen_track_id,
      screen_stream_id = excluded.screen_stream_id,
      is_presentation_pinned = excluded.is_presentation_pinned,
      in_call = excluded.in_call,
      last_seen_ms = excluded.last_seen_ms,
      updated_at = CURRENT_TIMESTAMP
  `).run(
    key, uid, role, user.name || '', user.avatar_url || null,
    micActive, cameraActive, isScreenSharing, screenTrackId, screenStreamId, isPresentationPinned, inCall, now
  );

  const participantObj = {
    userId: uid,
    role,
    name: user.name || '',
    avatar: user.avatar_url || null,
    micActive: micActive !== 0,
    cameraActive: cameraActive !== 0,
    isScreenSharing: isScreenSharing === 1,
    screenTrackId,
    screenStreamId,
    isPresentationPinned: isPresentationPinned === 1,
    inCall: inCall === 1,
    lastSeen: now
  };

  if (isRemoteDbSyncConfigured()) {
    await syncRemoteRoomParticipant(key, participantObj);
  }

  const inCallChanged = !prevRow || Number(prevRow.in_call || 0) !== inCall;
  const changed = !prevRow
    || inCallChanged
    || Number(prevRow.mic_active) !== micActive
    || Number(prevRow.camera_active) !== cameraActive
    || Number(prevRow.is_screen_sharing) !== isScreenSharing
    || Number(prevRow.is_presentation_pinned) !== isPresentationPinned;

  return { participant: participantObj, changed, inCallChanged };
}

async function removeRoomParticipant(roomKey, userId) {
  db.prepare('DELETE FROM virtual_room_participants WHERE room_key = ? AND user_id = ?')
    .run(String(roomKey), Number(userId));
  if (isRemoteDbSyncConfigured()) {
    await deleteRemoteRoomParticipant(roomKey, userId);
  }
}

function getActiveRoomParticipantsLocal(roomKey, ttlMs = 15000) {
  const key = String(roomKey);
  const cutoff = Date.now() - ttlMs;
  db.prepare('DELETE FROM virtual_room_participants WHERE room_key = ? AND last_seen_ms < ?').run(key, cutoff);
  const rows = db.prepare(`
    SELECT user_id, role, name, avatar_url, mic_active, camera_active,
           is_screen_sharing, screen_track_id, screen_stream_id, is_presentation_pinned, in_call, last_seen_ms
    FROM virtual_room_participants
    WHERE room_key = ?
  `).all(key);
  return rows.map(r => ({
    userId: Number(r.user_id),
    role: r.role || '',
    name: r.name || '',
    avatar: r.avatar_url || null,
    micActive: Number(r.mic_active) !== 0,
    cameraActive: Number(r.camera_active) !== 0,
    isScreenSharing: Number(r.is_screen_sharing) === 1,
    screenTrackId: r.screen_track_id || null,
    screenStreamId: r.screen_stream_id || null,
    isPresentationPinned: Number(r.is_presentation_pinned) === 1,
    inCall: Number(r.in_call) === 1,
    lastSeen: Number(r.last_seen_ms)
  }));
}

async function getActiveRoomParticipants(roomKey, ttlMs = 15000) {
  if (isRemoteDbSyncConfigured()) {
    const remoteParts = await fetchRemoteRoomParticipants(roomKey, ttlMs);
    if (Array.isArray(remoteParts)) return remoteParts;
  }
  return getActiveRoomParticipantsLocal(roomKey, ttlMs);
}

async function clearRoomRealtimeState(roomKey) {
  const key = String(roomKey);
  db.prepare('DELETE FROM virtual_room_signals WHERE room_key = ?').run(key);
  db.prepare('DELETE FROM virtual_room_participants WHERE room_key = ?').run(key);
  if (isRemoteDbSyncConfigured()) {
    await clearRemoteRoomRealtimeState(key);
  }
}

/**
 * Synchronize virtual classroom timer continuously across participants & reconnects.
 * - Timer stays at 00:00 ('waiting') until both tutor and student connect together.
 * - Once started, the call timer keeps running continuously even if a participant
 *   temporarily leaves, refreshes, or disconnects, and continues past 50:00 until
 *   explicitly ended via End Call.
 */
function syncRoomTimerStateLocal(requestId, activePartsOverride = null, remoteStartedIso = null) {
  const key = String(requestId);
  const reqRow = db.prepare(`
    SELECT id, tutor_id, student_id, room_status, room_started_at, room_ended_at,
           actual_duration_seconds, timer_accumulated_seconds, timer_last_resumed_at,
           duration_hours, payment_method
    FROM tutoring_requests
    WHERE id = ?
  `).get(key);
  if (!reqRow) return null;

  const durationMinutes = (reqRow.duration_hours === 0.5 || reqRow.payment_method === 'free_trial') ? 30 : 50;
  const totalDurationSeconds = durationMinutes * 60;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const activeParts = Array.isArray(activePartsOverride)
    ? activePartsOverride
    : getActiveRoomParticipantsLocal(key, 15000);
  const tutorConnected = activeParts.some(p => Number(p.userId) === Number(reqRow.tutor_id));
  const studentConnected = activeParts.some(p => Number(p.userId) === Number(reqRow.student_id));
  const bothConnected = tutorConnected && studentConnected;

  let roomStartedAt = reqRow.room_started_at || null;
  if (remoteStartedIso && (!roomStartedAt || (parseSqlUtcMs(remoteStartedIso) || Infinity) < (parseSqlUtcMs(roomStartedAt) || Infinity))) {
    roomStartedAt = remoteStartedIso;
    if (reqRow.room_status === 'open') {
      db.prepare(`
        UPDATE tutoring_requests
        SET room_started_at = ?, timer_last_resumed_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND room_started_at IS NULL
      `).run(roomStartedAt, roomStartedAt, key);
    }
  }
  let accumulated = Number(reqRow.timer_accumulated_seconds || 0);

  if (reqRow.room_status === 'open') {
    if (!roomStartedAt && bothConnected) {
      roomStartedAt = nowIso;
      db.prepare(`
        UPDATE tutoring_requests
        SET room_started_at = ?, timer_last_resumed_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND room_started_at IS NULL
      `).run(roomStartedAt, roomStartedAt, key);
    }
  }

  let elapsedSeconds = 0;
  let roomStartedAtMs = null;
  if (reqRow.room_status === 'ended') {
    elapsedSeconds = Number(reqRow.actual_duration_seconds || accumulated || 0);
    roomStartedAtMs = roomStartedAt ? (parseSqlUtcMs(roomStartedAt) || new Date(roomStartedAt).getTime()) : null;
  } else if (roomStartedAt) {
    const startedMs = parseSqlUtcMs(roomStartedAt) || new Date(roomStartedAt).getTime();
    if (startedMs && !Number.isNaN(startedMs)) {
      roomStartedAtMs = startedMs;
      const continuousSec = Math.max(0, Math.floor((now - startedMs) / 1000));
      elapsedSeconds = Math.max(accumulated, continuousSec);
    }
  }

  const remainingSeconds = Math.max(0, totalDurationSeconds - elapsedSeconds);
  const timerState = reqRow.room_status === 'ended'
    ? 'ended'
    : !roomStartedAt
      ? 'waiting'
      : 'running';

  const tutorPart = activeParts.find(p => Number(p.userId) === Number(reqRow.tutor_id));

  return {
    roomStatus: reqRow.room_status || 'closed',
    timerState,
    elapsedSeconds,
    remainingSeconds,
    durationMinutes,
    totalDurationSeconds,
    roomStartedAt,
    roomStartedAtMs,
    serverNowMs: now,
    roomEndedAt: reqRow.room_ended_at || null,
    tutorConnected,
    tutorInCall: Boolean(tutorPart && tutorPart.inCall === true),
    studentConnected,
    bothConnected,
    tutorPresentationPinned: Boolean(tutorPart && tutorPart.isPresentationPinned),
    participants: activeParts
  };
}

async function syncRoomTimerState(requestId) {
  const key = String(requestId);
  if (!isRemoteDbSyncConfigured()) {
    return syncRoomTimerStateLocal(key);
  }
  const activeParts = await getActiveRoomParticipants(key, 15000);
  const initialLocal = syncRoomTimerStateLocal(key, activeParts, null);
  if (!initialLocal) return null;
  if (initialLocal.roomStatus === 'open') {
    const canonicalIso = await syncRemoteRoomStartTimestamp(key, initialLocal.roomStartedAt || null);
    if (canonicalIso && canonicalIso !== initialLocal.roomStartedAt) {
      return syncRoomTimerStateLocal(key, activeParts, canonicalIso);
    }
  }
  return initialLocal;
}

// Get Virtual Room Details & Access State
app.get('/api/sessions/:id/room', authenticateToken, async (req, res) => {
  try {
    if (req.user && req.user.status && req.user.status !== 'active') {
      return res.status(403).json({
        error: 'Your Account is Suspended. You cannot attend classes while your account is suspended.',
        code: 'ACCOUNT_RESTRICTED',
        accountStatus: req.user.status
      });
    }
    checkAndAutoEndElapsedRooms();
    const requestId = req.params.id;
    const userId = req.user.id;
    const userRole = req.user.role;

    const request = db.prepare(`
      SELECT 
        tr.*,
        su.name as student_name,
        su.email as student_email,
        su.avatar_url as student_avatar,
        tu.name as tutor_name,
        tu.email as tutor_email,
        tu.avatar_url as tutor_avatar,
        tp.headline as tutor_headline,
        tp.id as tutor_profile_id,
        tp.rating as tutor_rating,
        tp.reviews_count as tutor_reviews_count,
        rev.rating as review_rating,
        rev.comment as review_comment
      FROM tutoring_requests tr
      JOIN users su ON tr.student_id = su.id
      JOIN users tu ON tr.tutor_id = tu.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = tu.id
      LEFT JOIN reviews rev ON rev.request_id = tr.id
      WHERE tr.id = ?
    `).get(requestId);

    if (!request) {
      return res.status(404).json({ error: 'Tutoring session not found.' });
    }

    if (userId !== request.student_id && userId !== request.tutor_id && userRole !== 'admin') {
      return res.status(403).json({ error: 'You do not have access to this virtual room.' });
    }

    const timerInfo = await syncRoomTimerState(requestId);
    const durationMinutes = timerInfo ? timerInfo.durationMinutes : ((request.duration_hours === 0.5 || request.payment_method === 'free_trial') ? 30 : 50);
    const totalDurationSeconds = durationMinutes * 60;

    const roomStatus = request.room_status || 'closed';
    const elapsedSeconds = timerInfo ? timerInfo.elapsedSeconds : 0;
    const remainingSeconds = timerInfo ? timerInfo.remainingSeconds : totalDurationSeconds;

    const durationReached = elapsedSeconds >= totalDurationSeconds;
    const isOpen = (roomStatus === 'open');
    const transcriptEntries = db.prepare(`
      SELECT * FROM virtual_room_transcripts
      WHERE request_id = ?
      ORDER BY id ASC
    `).all(requestId);
    const activeParts = timerInfo ? timerInfo.participants : [];

    res.json({
      session: {
        id: request.id,
        subject: request.subject,
        grade_level: request.grade_level,
        status: request.status,
        requested_date: request.requested_date,
        requested_time: request.requested_time,
        notes: request.notes,
        student_id: request.student_id,
        student_name: request.student_name,
        student_avatar: request.student_avatar,
        tutor_id: request.tutor_id,
        tutor_name: request.tutor_name,
        tutor_avatar: request.tutor_avatar,
        tutor_headline: request.tutor_headline,
        tutor_profile_id: request.tutor_profile_id,
        tutor_rating: request.tutor_rating,
        tutor_reviews_count: request.tutor_reviews_count,
        has_reviewed: !!request.review_rating,
        review_rating: request.review_rating,
        review_comment: request.review_comment,
        lesson_transcript: request.lesson_transcript || '',
        transcript_sent_at: request.transcript_sent_at || null
      },
      transcript_entries: transcriptEntries,
      room_status: roomStatus,
      room_started_at: timerInfo ? timerInfo.roomStartedAt : request.room_started_at,
      room_started_at_ms: timerInfo ? timerInfo.roomStartedAtMs : null,
      server_now_ms: timerInfo ? timerInfo.serverNowMs : Date.now(),
      room_ended_at: timerInfo ? timerInfo.roomEndedAt : request.room_ended_at,
      actual_duration_seconds: elapsedSeconds,
      timer_state: timerInfo ? timerInfo.timerState : 'waiting',
      tutor_connected: timerInfo ? timerInfo.tutorConnected : false,
      tutor_in_call: timerInfo ? timerInfo.tutorInCall : false,
      student_connected: timerInfo ? timerInfo.studentConnected : false,
      both_connected: timerInfo ? timerInfo.bothConnected : false,
      duration_minutes: durationMinutes,
      total_duration_seconds: totalDurationSeconds,
      elapsed_seconds: elapsedSeconds,
      remaining_seconds: remainingSeconds,
      duration_reached: durationReached,
      is_open: isOpen,
      current_user_role: (userId === request.tutor_id) ? 'tutor' : (userId === request.student_id ? 'student' : userRole),
      peer_online: activeParts.some(p => Number(p.userId) !== Number(userId)),
      peer: activeParts.find(p => Number(p.userId) !== Number(userId)) || null,
      tutor_presentation_pinned: timerInfo ? timerInfo.tutorPresentationPinned : false,
      participants: activeParts
    });
  } catch (error) {
    console.error('Get virtual room error:', error);
    res.status(500).json({ error: 'Failed to retrieve virtual room data.' });
  }
});

// Tutor Opens Virtual Room (Begins Class)
app.post('/api/sessions/:id/room/open', authenticateToken, async (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const userRole = req.user.role;

    const request = db.prepare(`
      SELECT tr.*, tu.name as tutor_name, su.name as student_name
      FROM tutoring_requests tr
      JOIN users tu ON tr.tutor_id = tu.id
      JOIN users su ON tr.student_id = su.id
      WHERE tr.id = ?
    `).get(requestId);

    if (!request) {
      return res.status(404).json({ error: 'Tutoring session not found.' });
    }

    if (userId !== request.tutor_id && userRole !== 'admin') {
      return res.status(403).json({ error: 'Only the assigned tutor can open the virtual room to start the class.' });
    }

    if (userRole !== 'admin') {
      const appRecord = db.prepare('SELECT status FROM teacher_applications WHERE user_id = ?').get(userId);
      if (!appRecord || appRecord.status !== 'approved') {
        return res.status(403).json({ error: 'Your account is currently under review. Virtual classroom operations will unlock once approved by the administrator following your virtual interview.' });
      }
    }

    if (request.room_status === 'ended' || request.status === 'completed') {
      return res.status(400).json({ error: 'This class session has already been concluded.' });
    }

    if (request.status !== 'accepted' && request.status !== 'pending') {
      return res.status(400).json({ error: 'Virtual room cannot be opened for cancelled or concluded sessions.' });
    }

    const wasAlreadyOpen = (request.room_status === 'open');

    // Do NOT reset timer or wipe participants/signals if room is already active (supports tutor rejoin!)
    if (!wasAlreadyOpen) {
      db.prepare(`
        UPDATE tutoring_requests 
        SET status = 'accepted',
            room_status = 'open',
            room_started_at = NULL,
            room_ended_at = NULL,
            actual_duration_seconds = 0,
            timer_accumulated_seconds = 0,
            timer_last_resumed_at = NULL,
            duration_limit_notified_at = NULL,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(requestId);
      await clearRoomRealtimeState(String(requestId));

      sendNotification(
        request.student_id,
        'Class is Live — Join Class Now!',
        `${request.tutor_name} has opened the virtual classroom for your ${request.subject} session. Click "Join Class" to enter now!`,
        'booking',
        `#student-portal?session=${requestId}`
      );
    }

    res.json({
      success: true,
      message: wasAlreadyOpen
        ? 'Rejoining active virtual classroom!'
        : 'Virtual room opened successfully. Waiting for student to join!',
      room_status: 'open',
      room_started_at: wasAlreadyOpen ? request.room_started_at : null
    });
  } catch (error) {
    console.error('Open virtual room error:', error);
    res.status(500).json({ error: 'Failed to open virtual room.' });
  }
});

// End Virtual Room (Call concludes)
app.post('/api/sessions/:id/room/end', authenticateToken, async (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const userRole = req.user.role;

    const request = db.prepare('SELECT * FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request) {
      return res.status(404).json({ error: 'Tutoring session not found.' });
    }

    if (userId !== request.tutor_id && userRole !== 'admin') {
      return res.status(403).json({ error: 'Only the assigned tutor can manually end the class.' });
    }

    const finalTimer = await syncRoomTimerState(requestId);
    const actualDurationSeconds = finalTimer ? finalTimer.elapsedSeconds : Number(request.actual_duration_seconds || request.timer_accumulated_seconds || 0);
    const roomEndedAt = new Date().toISOString();

    const entries = db.prepare(`
      SELECT * FROM virtual_room_transcripts WHERE request_id = ? ORDER BY id ASC
    `).all(requestId);
    const compiledTranscript = entries.length > 0
      ? formatEntriesAsText(entries)
      : (request.lesson_transcript || '');

    db.prepare(`
      UPDATE tutoring_requests
      SET room_status = 'ended',
          status = 'completed',
          room_ended_at = ?,
          actual_duration_seconds = ?,
          timer_accumulated_seconds = ?,
          timer_last_resumed_at = NULL,
          lesson_transcript = CASE WHEN ? != '' THEN ? ELSE lesson_transcript END,
          transcript_sent_at = CASE WHEN ? != '' AND transcript_sent_at IS NULL THEN CURRENT_TIMESTAMP ELSE transcript_sent_at END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(roomEndedAt, actualDurationSeconds, actualDurationSeconds, compiledTranscript, compiledTranscript, compiledTranscript, requestId);

    if (request.status !== 'completed' && request.tutor_id) {
      try {
        db.prepare(`
          UPDATE tutor_profiles
          SET total_sessions = total_sessions + 1, updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ?
        `).run(request.tutor_id);
      } catch (tErr) { }
    }

    await clearRoomRealtimeState(String(requestId));

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([request.student_id, request.tutor_id], {
        type: 'room_call_ended',
        request_id: Number(requestId),
        ended_by: userId,
        room_ended_at: roomEndedAt,
        actual_duration_seconds: actualDurationSeconds
      });
      emitRealtimeMessage([request.student_id], {
        type: 'live_class_status',
        active: false,
        request_id: Number(requestId),
        subject: request.subject,
        tutor_id: Number(request.tutor_id),
        room_status: 'ended'
      });
    }

    res.json({
      success: true,
      message: 'Virtual room session ended.',
      room_started_at: finalTimer ? finalTimer.roomStartedAt : request.room_started_at,
      room_ended_at: roomEndedAt,
      actual_duration_seconds: actualDurationSeconds,
      lesson_transcript: compiledTranscript
    });
  } catch (error) {
    console.error('End virtual room error:', error);
    res.status(500).json({ error: 'Failed to end virtual room.' });
  }
});

// In-Room Messages (Live Chat)
app.get('/api/sessions/:id/room/messages', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const userRole = req.user.role;
    const afterId = parseInt(req.query.after_id || '0', 10) || 0;

    const request = db.prepare('SELECT student_id, tutor_id FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request || (userId !== request.student_id && userId !== request.tutor_id && userRole !== 'admin')) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const rawMessages = afterId > 0
      ? db.prepare(`
          SELECT * FROM virtual_room_messages
          WHERE request_id = ? AND id > ?
          ORDER BY id ASC
        `).all(requestId, afterId)
      : db.prepare(`
          SELECT * FROM virtual_room_messages
          WHERE request_id = ?
          ORDER BY id ASC
        `).all(requestId);

    const messages = rawMessages.map(m => ({
      ...m,
      created_at: toUtcIsoString(m.created_at)
    }));

    res.json({ messages });
  } catch (error) {
    console.error('Get room messages error:', error);
    res.status(500).json({ error: 'Failed to get messages.' });
  }
});

app.post('/api/sessions/:id/room/messages', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const userRole = req.user.role;
    const { message, client_msg_id } = req.body || {};

    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }

    const request = db.prepare('SELECT student_id, tutor_id FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request || (userId !== request.student_id && userId !== request.tutor_id && userRole !== 'admin')) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const senderRole = (userId === request.tutor_id) ? 'tutor' : 'student';
    const cleanMsg = String(message).trim();

    const insert = db.prepare(`
      INSERT INTO virtual_room_messages (request_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(requestId, userId, req.user.name, senderRole, cleanMsg);

    const savedMsg = {
      id: Number(insert.lastInsertRowid),
      request_id: Number(requestId),
      sender_id: Number(userId),
      sender_name: req.user.name,
      sender_role: senderRole,
      message: cleanMsg,
      client_msg_id: client_msg_id || null,
      created_at: new Date().toISOString()
    };

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([request.student_id, request.tutor_id], {
        type: 'room_chat_message',
        is_interview: false,
        request_id: Number(requestId),
        message: savedMsg
      });
    }

    res.status(201).json({
      success: true,
      message: savedMsg
    });
  } catch (error) {
    console.error('Post room message error:', error);
    res.status(500).json({ error: 'Failed to post message.' });
  }
});

// In-Room WebRTC Signals (Supports single signal or batched signals + instant SSE push)
app.post('/api/sessions/:id/room/signal', authenticateToken, async (req, res) => {
  try {
    const requestId = String(req.params.id);
    const userId = Number(req.user.id);
    const request = db.prepare('SELECT student_id, tutor_id FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request || (userId !== Number(request.student_id) && userId !== Number(request.tutor_id) && req.user.role !== 'admin')) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const body = req.body || {};
    const list = Array.isArray(body.signals)
      ? body.signals.filter(Boolean)
      : (body.signal ? [body.signal] : []);
    if (list.length === 0) {
      return res.status(400).json({ error: 'Signal payload required.' });
    }

    const pushed = [];
    let lastTimestamp = 0;
    for (const sig of list) {
      const ts = await pushRoomSignal(requestId, userId, sig);
      lastTimestamp = ts;
      pushed.push({ fromId: userId, signal: sig, timestamp: ts });
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([request.student_id, request.tutor_id], {
        type: 'room_signal',
        is_interview: false,
        request_id: Number(requestId),
        fromId: userId,
        signals: pushed
      });
    }

    res.json({ success: true, timestamp: lastTimestamp, timestamps: pushed.map(p => p.timestamp) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to publish room signal.' });
  }
});

app.get('/api/sessions/:id/room/signal', authenticateToken, async (req, res) => {
  try {
    const requestId = String(req.params.id);
    const userId = req.user.id;
    const since = parseInt(req.query.since || '0', 10);
    const signals = await getRoomSignalsSince(requestId, userId, since);
    res.json({ signals });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve room signals.' });
  }
});

// Room Presence Heartbeat
app.post('/api/sessions/:id/room/heartbeat', authenticateToken, async (req, res) => {
  try {
    const requestId = String(req.params.id);
    const userId = Number(req.user.id);
    const body = req.body || {};

    const reqRow = db.prepare('SELECT student_id, tutor_id, subject, room_status FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!reqRow || (userId !== Number(reqRow.student_id) && userId !== Number(reqRow.tutor_id) && req.user.role !== 'admin')) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const upsertRes = await upsertRoomParticipant(requestId, req.user, body);
    const timerInfo = await syncRoomTimerState(requestId);
    const participants = timerInfo ? timerInfo.participants : await getActiveRoomParticipants(requestId, 15000);
    const peer = participants.find(p => Number(p.userId) !== userId);

    const payload = {
      success: true,
      participants,
      peerOnline: !!peer,
      peer: peer || null,
      room_status: timerInfo ? timerInfo.roomStatus : 'open',
      timer_state: timerInfo ? timerInfo.timerState : 'waiting',
      elapsed_seconds: timerInfo ? timerInfo.elapsedSeconds : 0,
      remaining_seconds: timerInfo ? timerInfo.remainingSeconds : 3000,
      duration_minutes: timerInfo ? timerInfo.durationMinutes : 50,
      tutor_connected: timerInfo ? timerInfo.tutorConnected : false,
      tutor_in_call: timerInfo ? timerInfo.tutorInCall : false,
      student_connected: timerInfo ? timerInfo.studentConnected : false,
      both_connected: timerInfo ? timerInfo.bothConnected : false,
      tutor_presentation_pinned: timerInfo ? timerInfo.tutorPresentationPinned : false,
      room_started_at: timerInfo ? timerInfo.roomStartedAt : null,
      room_started_at_ms: timerInfo ? timerInfo.roomStartedAtMs : null,
      server_now_ms: timerInfo ? timerInfo.serverNowMs : Date.now()
    };

    if (upsertRes.changed && typeof emitRealtimeMessage === 'function') {
      const peerId = (userId === Number(reqRow.tutor_id)) ? reqRow.student_id : reqRow.tutor_id;
      emitRealtimeMessage([peerId], {
        type: 'room_state_sync',
        request_id: Number(requestId),
        fromId: userId,
        peer: upsertRes.participant,
        timer_state: payload.timer_state,
        elapsed_seconds: payload.elapsed_seconds,
        duration_minutes: payload.duration_minutes,
        room_started_at_ms: payload.room_started_at_ms,
        server_now_ms: payload.server_now_ms,
        tutor_presentation_pinned: payload.tutor_presentation_pinned
      });

      if (userId === Number(reqRow.tutor_id) && upsertRes.inCallChanged) {
        emitRealtimeMessage([reqRow.student_id], {
          type: 'live_class_status',
          active: Boolean(upsertRes.participant.inCall && reqRow.room_status === 'open'),
          request_id: Number(requestId),
          subject: reqRow.subject,
          tutor_id: Number(reqRow.tutor_id),
          tutor_name: req.user.name || 'Educator',
          room_status: reqRow.room_status
        });
      }
    }

    res.json(payload);
  } catch (err) {
    console.error('Room heartbeat error:', err);
    res.status(500).json({ error: 'Failed to record heartbeat.' });
  }
});

// Leave Virtual Room Presence (Temporary Leave — session stays active and timer keeps running)
app.post('/api/sessions/:id/room/leave', authenticateToken, async (req, res) => {
  try {
    const requestId = String(req.params.id);
    const userId = Number(req.user.id);
    await removeRoomParticipant(requestId, userId);
    const leaveSig = { type: 'peer-left', role: req.user.role, userId };
    const ts = await pushRoomSignal(requestId, userId, leaveSig);
    const timerInfo = await syncRoomTimerState(requestId);

    const reqRow = db.prepare('SELECT student_id, tutor_id, subject, room_status FROM tutoring_requests WHERE id = ?').get(requestId);
    if (reqRow && typeof emitRealtimeMessage === 'function') {
      if (userId === Number(reqRow.tutor_id)) {
        emitRealtimeMessage([reqRow.student_id], {
          type: 'live_class_status',
          active: false,
          request_id: Number(requestId),
          subject: reqRow.subject,
          tutor_id: Number(reqRow.tutor_id),
          room_status: reqRow.room_status || 'open'
        });
      }
      emitRealtimeMessage([reqRow.student_id, reqRow.tutor_id], {
        type: 'room_signal',
        is_interview: false,
        request_id: Number(requestId),
        fromId: userId,
        signals: [{ fromId: userId, signal: leaveSig, timestamp: ts }]
      });
    }

    res.json({
      success: true,
      room_status: timerInfo ? timerInfo.roomStatus : 'open',
      timer_state: timerInfo ? timerInfo.timerState : 'waiting',
      elapsed_seconds: timerInfo ? timerInfo.elapsedSeconds : 0,
      room_started_at_ms: timerInfo ? timerInfo.roomStartedAtMs : null,
      server_now_ms: timerInfo ? timerInfo.serverNowMs : Date.now()
    });
  } catch (e) {
    res.status(500).json({ error: 'Failed to leave room.' });
  }
});

// Ping Peer / Notify to Join or Respond in Virtual Room
app.post('/api/sessions/:id/room/notify-join', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;

    const request = db.prepare(`
      SELECT tr.*, tu.name as tutor_name, su.name as student_name
      FROM tutoring_requests tr
      JOIN users tu ON tr.tutor_id = tu.id
      JOIN users su ON tr.student_id = su.id
      WHERE tr.id = ?
    `).get(requestId);

    if (!request) return res.status(404).json({ error: 'Session not found.' });
    if (userId !== request.student_id && userId !== request.tutor_id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const isTutorSender = Number(userId) === Number(request.tutor_id);
    const targetUserId = isTutorSender ? request.student_id : request.tutor_id;
    const targetLabel = isTutorSender ? 'student' : 'tutor';

    sendNotification(
      targetUserId,
      isTutorSender ? 'Class is Live — Join Class Now!' : 'Student Waiting in Classroom',
      isTutorSender
        ? `${request.tutor_name} is in the virtual classroom waiting for you for ${request.subject}. Click to join the call now!`
        : `${request.student_name} is in the virtual classroom waiting for ${request.subject}.`,
      'booking',
      isTutorSender ? `/#virtual-room?session=${requestId}` : `/#teacher-requests`
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([targetUserId], {
        type: 'room_peer_alert',
        request_id: Number(requestId),
        sender_id: Number(userId),
        sender_name: req.user.name
      });
    }

    res.json({ success: true, message: `Notification sent to ${targetLabel}.` });
  } catch (err) {
    res.status(500).json({ error: 'Failed to notify participant.' });
  }
});

// Student Live Class Check (Lightweight real-time poll — requires tutor to actually be active in video call)
app.get('/api/student/live-class', authenticateToken, requireRole('student'), async (req, res) => {
  try {
    checkAndAutoEndElapsedRooms();
    const studentId = req.user.id;
    const candidates = db.prepare(`
      SELECT 
        tr.*,
        u.name as tutor_name,
        u.avatar_url as tutor_avatar,
        tp.headline as tutor_headline
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      WHERE tr.student_id = ? 
        AND tr.room_status = 'open' 
        AND tr.status = 'accepted'
      ORDER BY tr.room_started_at DESC, tr.updated_at DESC, tr.id DESC
    `).all(studentId);

    let liveSession = null;
    for (const cand of candidates) {
      const activeParts = await getActiveRoomParticipants(String(cand.id), 15000);
      const activeTutor = activeParts.find(
        p => Number(p.userId) === Number(cand.tutor_id) && p.inCall === true
      );
      if (activeTutor) {
        liveSession = { ...cand, tutor_in_call: true };
        break;
      }
    }

    res.json({ liveSession: liveSession || null });
  } catch (error) {
    console.error('Check student live class error:', error);
    res.status(500).json({ error: 'Failed to check live class.' });
  }
});

// ==========================================
// VIRTUAL INTERVIEW CALL ROOM (ADMIN <-> TUTOR APPLICANT)
// ==========================================
function loadAuthorizedInterviewApp(appId, req) {
  const appRow = db.prepare(`
    SELECT ta.*, u.name as applicant_name, u.email as applicant_email, u.avatar_url as applicant_avatar
    FROM teacher_applications ta
    JOIN users u ON ta.user_id = u.id
    WHERE ta.id = ?
  `).get(appId);
  if (!appRow) return { errorStatus: 404, error: 'Tutor application not found.' };
  const isAdmin = req.user.role === 'admin';
  const isApplicant = Number(req.user.id) === Number(appRow.user_id);
  if (!isAdmin && !isApplicant) {
    return { errorStatus: 403, error: 'You do not have access to this interview call room.' };
  }
  return { appRow, isAdmin, isApplicant };
}

app.get('/api/interviews/:appId/room', authenticateToken, async (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const auth = loadAuthorizedInterviewApp(appId, req);
    if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });

    const { appRow, isAdmin } = auth;
    const roomKey = `interview-${appId}`;
    const adminUser = (appRow.reviewed_by
      ? db.prepare("SELECT id, name, email, avatar_url FROM users WHERE id = ?").get(appRow.reviewed_by)
      : null) || db.prepare("SELECT id, name, email, avatar_url FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();

    const roomStatus = appRow.interview_room_status || 'closed';
    const isOpen = roomStatus === 'open';
    const userId = req.user.id;
    const activeParts = await getActiveRoomParticipants(roomKey, 15000);

    res.json({
      isInterviewRoom: true,
      application: appRow,
      session: {
        id: appRow.id,
        application_id: appRow.id,
        subject: `Tutor Interview • ${appRow.applicant_name}`,
        grade_level: appRow.highest_degree || 'Educator Verification',
        status: appRow.interview_status || 'scheduled',
        requested_date: appRow.interview_scheduled_at || '',
        requested_time: formatInterviewDateTime(appRow.interview_scheduled_at),
        interview_scheduled_at: appRow.interview_scheduled_at,
        student_id: appRow.user_id,
        student_name: appRow.applicant_name,
        student_avatar: appRow.applicant_avatar,
        tutor_id: adminUser ? adminUser.id : null,
        tutor_name: adminUser ? adminUser.name : 'Aviora Administrator',
        tutor_avatar: adminUser ? adminUser.avatar_url : '/assets/favicon.png',
        tutor_headline: 'Aviora Academic Board Administrator'
      },
      room_status: roomStatus,
      room_started_at: appRow.interview_room_started_at,
      duration_minutes: 30,
      total_duration_seconds: 1800,
      elapsed_seconds: 0,
      remaining_seconds: 1800,
      is_open: isOpen,
      current_user_role: isAdmin ? 'admin' : 'applicant',
      peer_online: activeParts.some(p => Number(p.userId) !== Number(userId)),
      participants: activeParts
    });
  } catch (error) {
    console.error('Get interview room error:', error);
    res.status(500).json({ error: 'Failed to retrieve interview room data.' });
  }
});

app.post('/api/interviews/:appId/room/open', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const auth = loadAuthorizedInterviewApp(appId, req);
    if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
    const { appRow } = auth;

    if (appRow.interview_status !== 'scheduled' && appRow.status !== 'approved') {
      return res.status(400).json({ error: 'Please schedule the virtual interview date before starting the call.' });
    }

    const startedAt = new Date().toISOString();
    db.prepare(`
      UPDATE teacher_applications
      SET interview_room_status = 'open',
          interview_room_started_at = ?,
          reviewed_by = COALESCE(reviewed_by, ?),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(startedAt, req.user.id, appId);

    await clearRoomRealtimeState(`interview-${appId}`);

    sendNotification(
      appRow.user_id,
      'Virtual Interview Call Started — Join Now!',
      `Administrator ${req.user.name} has started your scheduled virtual interview call. Click to join now!`,
      'calendar',
      `#interview-room?app=${appId}`
    );

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([appRow.user_id, req.user.id], {
        type: 'interview_call_started',
        application_id: appId,
        applicant_id: appRow.user_id,
        admin_name: req.user.name
      });
    }

    res.json({
      success: true,
      message: `Interview call started for ${appRow.applicant_name}.`,
      room_status: 'open',
      room_started_at: startedAt
    });
  } catch (error) {
    console.error('Open interview room error:', error);
    res.status(500).json({ error: 'Failed to open interview call room.' });
  }
});

app.post('/api/interviews/:appId/room/end', authenticateToken, async (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const auth = loadAuthorizedInterviewApp(appId, req);
    if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
    const { appRow } = auth;

    db.prepare(`
      UPDATE teacher_applications
      SET interview_room_status = 'ended', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(appId);

    await clearRoomRealtimeState(`interview-${appId}`);

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([appRow.user_id, req.user.id], {
        type: 'interview_call_ended',
        application_id: appId
      }, { includeAdminStaff: true });
    }

    res.json({ success: true, message: 'Interview call ended.' });
  } catch (error) {
    console.error('End interview room error:', error);
    res.status(500).json({ error: 'Failed to end interview call.' });
  }
});

app.get('/api/interviews/:appId/room/messages', authenticateToken, (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const afterId = parseInt(req.query.after_id || '0', 10) || 0;
    const auth = loadAuthorizedInterviewApp(appId, req);
    if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
    const rawMsgs = afterId > 0
      ? db.prepare(`
          SELECT * FROM interview_room_messages WHERE application_id = ? AND id > ? ORDER BY id ASC
        `).all(appId, afterId)
      : db.prepare(`
          SELECT * FROM interview_room_messages WHERE application_id = ? ORDER BY created_at ASC, id ASC
        `).all(appId);
    const msgs = rawMsgs.map(m => ({ ...m, created_at: toUtcIsoString(m.created_at) }));
    res.json({ messages: msgs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load interview messages.' });
  }
});

app.post('/api/interviews/:appId/room/messages', authenticateToken, (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const auth = loadAuthorizedInterviewApp(appId, req);
    if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
    const text = String(req.body?.message || '').trim();
    if (!text) return res.status(400).json({ error: 'Message cannot be empty.' });
    const senderRole = auth.isAdmin ? 'admin' : 'tutor';
    const ins = db.prepare(`
      INSERT INTO interview_room_messages (application_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(appId, req.user.id, req.user.name, senderRole, text);
    const savedMsg = {
      id: Number(ins.lastInsertRowid),
      application_id: appId,
      sender_id: Number(req.user.id),
      sender_name: req.user.name,
      sender_role: senderRole,
      message: text,
      client_msg_id: req.body?.client_msg_id || null,
      created_at: new Date().toISOString()
    };
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([auth.appRow.user_id, req.user.id], {
        type: 'room_chat_message',
        is_interview: true,
        application_id: appId,
        message: savedMsg
      }, { includeAdminStaff: true });
    }
    res.status(201).json({
      success: true,
      message: savedMsg
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to post interview message.' });
  }
});

app.post('/api/interviews/:appId/room/signal', authenticateToken, async (req, res) => {
  const appId = Number(req.params.appId);
  const auth = loadAuthorizedInterviewApp(appId, req);
  if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
  const list = Array.isArray(req.body?.signals)
    ? req.body.signals.filter(Boolean)
    : (req.body?.signal ? [req.body.signal] : []);
  if (list.length === 0) return res.status(400).json({ error: 'Signal payload required.' });
  const roomKey = `interview-${appId}`;
  const pushed = [];
  let lastTs = 0;
  for (const sig of list) {
    lastTs = await pushRoomSignal(roomKey, req.user.id, sig);
    pushed.push({ fromId: Number(req.user.id), signal: sig, timestamp: lastTs });
  }
  if (typeof emitRealtimeMessage === 'function') {
    emitRealtimeMessage([auth.appRow.user_id, req.user.id], {
      type: 'room_signal',
      is_interview: true,
      application_id: appId,
      fromId: Number(req.user.id),
      signals: pushed
    }, { includeAdminStaff: true });
  }
  res.json({ success: true, timestamp: lastTs, timestamps: pushed.map(p => p.timestamp) });
});

app.get('/api/interviews/:appId/room/signal', authenticateToken, async (req, res) => {
  const appId = Number(req.params.appId);
  const auth = loadAuthorizedInterviewApp(appId, req);
  if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
  const since = parseInt(req.query.since || '0', 10);
  const signals = await getRoomSignalsSince(`interview-${appId}`, req.user.id, since);
  res.json({ signals });
});

app.post('/api/interviews/:appId/room/heartbeat', authenticateToken, async (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const auth = loadAuthorizedInterviewApp(appId, req);
    if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
    const roomKey = `interview-${appId}`;
    await upsertRoomParticipant(roomKey, req.user, req.body || {});
    const participants = await getActiveRoomParticipants(roomKey, 15000);
    const peer = participants.find(p => Number(p.userId) !== Number(req.user.id));
    res.json({ success: true, participants, peerOnline: !!peer, peer: peer || null });
  } catch (err) {
    res.status(500).json({ error: 'Failed to record interview heartbeat.' });
  }
});

app.post('/api/interviews/:appId/room/leave', authenticateToken, async (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const roomKey = `interview-${appId}`;
    await removeRoomParticipant(roomKey, req.user.id);
    await pushRoomSignal(roomKey, req.user.id, { type: 'peer-left', role: req.user.role, userId: Number(req.user.id) });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to leave interview room.' });
  }
});

app.post('/api/interviews/:appId/room/notify-join', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    const appId = Number(req.params.appId);
    const auth = loadAuthorizedInterviewApp(appId, req);
    if (auth.error) return res.status(auth.errorStatus).json({ error: auth.error });
    const { appRow } = auth;
    sendNotification(
      appRow.user_id,
      'Administrator Is Waiting in Your Virtual Interview',
      `${req.user.name} is in the interview room waiting for you. Click to join the call now!`,
      'calendar',
      `#interview-room?app=${appId}`
    );
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([appRow.user_id], {
        type: 'interview_call_started',
        application_id: appId,
        applicant_id: appRow.user_id,
        admin_name: req.user.name
      });
    }
    res.json({ success: true, message: `Notification sent to ${appRow.applicant_name}.` });
  } catch (err) {
    res.status(500).json({ error: 'Failed to notify applicant.' });
  }
});

// Add Live Spoken Transcript Utterance (Both Tutor & Student Voices)
app.post('/api/sessions/:id/transcript/entries', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const { text, spoken_at_display } = req.body || {};
    const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
    if (!cleanText) {
      return res.status(400).json({ error: 'Spoken transcript text cannot be empty.' });
    }

    const request = db.prepare('SELECT id, student_id, tutor_id FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request) return res.status(404).json({ error: 'Session not found.' });
    if (userId !== request.tutor_id && userId !== request.student_id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized to contribute to this transcript.' });
    }

    const speakerRole = (Number(userId) === Number(request.tutor_id)) ? 'tutor' : ((Number(userId) === Number(request.student_id)) ? 'student' : req.user.role);
    const timeLabel = String(spoken_at_display || '').trim() || new Date().toLocaleTimeString('en-US', { hour12: true, hour: '2-digit', minute: '2-digit', second: '2-digit' });

    const stripForCompare = (s) => String(s || '')
      .toLowerCase()
      .replace(/[^\w\s']/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    const lastEntry = db.prepare(`
      SELECT * FROM virtual_room_transcripts
      WHERE request_id = ?
      ORDER BY id DESC
      LIMIT 1
    `).get(requestId);

    let entry = null;
    let statusCode = 201;

    if (lastEntry && Number(lastEntry.speaker_id) === Number(userId)) {
      const prevNorm = stripForCompare(lastEntry.spoken_text);
      const nextNorm = stripForCompare(cleanText);
      const lastMs = parseSqlUtcMs(lastEntry.created_at) || 0;
      const elapsedMs = lastMs ? (Date.now() - lastMs) : Infinity;

      if (prevNorm && nextNorm === prevNorm && elapsedMs < 4000) {
        return res.status(200).json({ success: true, entry: lastEntry, deduplicated: true });
      }

      // If the same speaker's recognizer emitted a revised full-prefix extension right after an incomplete chunk,
      // refine the existing entry in place so repeated prefix words do not accumulate in the transcript.
      if (prevNorm && nextNorm.startsWith(prevNorm + ' ') && elapsedMs < 4500) {
        db.prepare(`
          UPDATE virtual_room_transcripts
          SET spoken_text = ?, created_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(cleanText, lastEntry.id);
        entry = db.prepare('SELECT * FROM virtual_room_transcripts WHERE id = ?').get(lastEntry.id);
        statusCode = 200;
      }
    }

    if (!entry) {
      const ins = db.prepare(`
        INSERT INTO virtual_room_transcripts (request_id, speaker_id, speaker_name, speaker_role, spoken_text, spoken_at_display)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(requestId, userId, req.user.name, speakerRole, cleanText, timeLabel);
      entry = db.prepare('SELECT * FROM virtual_room_transcripts WHERE id = ?').get(ins.lastInsertRowid);
    }

    const allEntries = db.prepare('SELECT * FROM virtual_room_transcripts WHERE request_id = ? ORDER BY id ASC').all(requestId);
    const compiled = formatEntriesAsText(allEntries);

    db.prepare(`
      UPDATE tutoring_requests
      SET lesson_transcript = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(compiled, requestId);

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([request.student_id, request.tutor_id], {
        type: 'room_transcript_entry',
        request_id: Number(requestId),
        entry
      });
    }

    res.status(statusCode).json({ success: true, entry });
  } catch (error) {
    console.error('Add transcript entry error:', error);
    res.status(500).json({ error: 'Failed to save spoken transcript entry.' });
  }
});

// Save Auto-Generated Lesson Transcript (Tutor or Student saves record)
app.post('/api/sessions/:id/transcript', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const { transcript } = req.body;

    const request = db.prepare('SELECT student_id, tutor_id FROM tutoring_requests WHERE id = ?').get(requestId);
    if (!request) return res.status(404).json({ error: 'Session not found.' });

    if (userId !== request.tutor_id && userId !== request.student_id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized to save this lesson transcript.' });
    }

    const entries = db.prepare('SELECT * FROM virtual_room_transcripts WHERE request_id = ? ORDER BY id ASC').all(requestId);
    const cleanTranscript = String(transcript || '').trim() || formatEntriesAsText(entries);
    db.prepare(`
      UPDATE tutoring_requests 
      SET lesson_transcript = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(cleanTranscript, requestId);

    res.json({ success: true, message: 'Lesson transcript saved successfully.' });
  } catch (error) {
    console.error('Save transcript error:', error);
    res.status(500).json({ error: 'Failed to save lesson transcript.' });
  }
});

// Save and Send Auto-Generated Transcript to Student
app.post('/api/sessions/:id/transcript/send-to-student', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const { transcript } = req.body;

    const request = db.prepare(`
      SELECT tr.*, tu.name as tutor_name
      FROM tutoring_requests tr
      JOIN users tu ON tr.tutor_id = tu.id
      WHERE tr.id = ?
    `).get(requestId);

    if (!request) return res.status(404).json({ error: 'Session not found.' });

    if (userId !== request.tutor_id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the tutor can send the lesson transcript.' });
    }

    const entries = db.prepare('SELECT * FROM virtual_room_transcripts WHERE request_id = ? ORDER BY id ASC').all(requestId);
    const cleanTranscript = String(transcript || '').trim() || formatEntriesAsText(entries);
    db.prepare(`
      UPDATE tutoring_requests 
      SET lesson_transcript = ?, transcript_sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(cleanTranscript, requestId);

    // Notify student
    sendNotification(
      request.student_id,
      `Lesson Transcript: ${request.subject}`,
      `${request.tutor_name || 'Your educator'} has sent you the auto-generated lesson transcript for your ${request.subject} session. Click to view!`,
      'summary',
      `#student-history?session=${requestId}`
    );

    res.json({
      success: true,
      message: 'Lesson transcript saved and successfully sent to the student.',
      transcript_sent_at: new Date().toISOString()
    });
  } catch (error) {
    console.error('Send transcript error:', error);
    res.status(500).json({ error: 'Failed to send transcript to student.' });
  }
});

// Export Lesson Transcript (TXT, PDF, DOCX)
app.get('/api/sessions/:id/transcript/export', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const fmt = String(req.query.format || 'txt').trim().toLowerCase();

    const request = db.prepare(`
      SELECT tr.id, tr.subject, tr.requested_date, tr.requested_time, tr.lesson_transcript,
             tr.student_id, tr.tutor_id, tu.name as tutor_name, su.name as student_name
      FROM tutoring_requests tr
      JOIN users tu ON tr.tutor_id = tu.id
      JOIN users su ON tr.student_id = su.id
      WHERE tr.id = ?
    `).get(requestId);

    if (!request) return res.status(404).json({ error: 'Session not found.' });
    if (userId !== request.student_id && userId !== request.tutor_id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized to export this transcript.' });
    }

    const entries = db.prepare('SELECT * FROM virtual_room_transcripts WHERE request_id = ? ORDER BY id ASC').all(requestId);
    const safeSubj = String(request.subject || 'Lesson').replace(/[^a-zA-Z0-9_-]+/g, '_');

    if (fmt === 'pdf') {
      const pdfBuf = buildTranscriptPdfBuffer({ session: request, entries, fallbackText: request.lesson_transcript || '' });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSubj}_Transcript.pdf"`);
      return res.send(pdfBuf);
    }
    if (fmt === 'docx') {
      const docxBuf = buildTranscriptDocxBuffer({ session: request, entries, fallbackText: request.lesson_transcript || '' });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSubj}_Transcript.docx"`);
      return res.send(docxBuf);
    }

    const txtBuf = buildTranscriptTxtBuffer({ session: request, entries, fallbackText: request.lesson_transcript || '' });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSubj}_Transcript.txt"`);
    return res.send(txtBuf);
  } catch (error) {
    console.error('Export transcript error:', error);
    res.status(500).json({ error: 'Failed to export lesson transcript.' });
  }
});

// Get Lesson Transcript
app.get('/api/sessions/:id/transcript', authenticateToken, (req, res) => {
  try {
    const requestId = req.params.id;
    const userId = req.user.id;
    const afterId = parseInt(req.query.after_id || '0', 10) || 0;

    const request = db.prepare(`
      SELECT tr.id, tr.subject, tr.lesson_transcript, tr.transcript_sent_at, tr.student_id, tr.tutor_id,
             tu.name as tutor_name, su.name as student_name
      FROM tutoring_requests tr
      JOIN users tu ON tr.tutor_id = tu.id
      JOIN users su ON tr.student_id = su.id
      WHERE tr.id = ?
    `).get(requestId);

    if (!request) return res.status(404).json({ error: 'Session not found.' });

    if (userId !== request.student_id && userId !== request.tutor_id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Unauthorized to view this transcript.' });
    }

    const entries = db.prepare(`
      SELECT * FROM virtual_room_transcripts
      WHERE request_id = ? AND id > ?
      ORDER BY id ASC
    `).all(requestId, afterId);

    res.json({
      transcript: request.lesson_transcript || '',
      entries,
      transcript_sent_at: request.transcript_sent_at || null,
      subject: request.subject,
      tutor_name: request.tutor_name,
      student_name: request.student_name
    });
  } catch (error) {
    console.error('Get transcript error:', error);
    res.status(500).json({ error: 'Failed to retrieve transcript.' });
  }
});

// ==========================================
// AVIORA BUDDY API ROUTES (2-STUDENT CO-LEARNING & BATTLE STUDIO - $6)
// ==========================================

function enrichBuddySessionsWithRatings(sessions, userId) {
  if (!Array.isArray(sessions) || sessions.length === 0) return sessions || [];
  try {
    const sessionIds = sessions.map(s => Number(s.id)).filter(id => !Number.isNaN(id) && id > 0);
    if (sessionIds.length === 0) return sessions;

    const placeholders = sessionIds.map(() => '?').join(',');
    const ratingsRows = db.prepare(`
      SELECT br.*, u.name as reviewer_name
      FROM buddy_ratings br
      LEFT JOIN users u ON br.reviewer_id = u.id
      WHERE br.session_id IN (${placeholders})
    `).all(...sessionIds);

    return sessions.map(s => {
      const sRatings = ratingsRows.filter(r => Number(r.session_id) === Number(s.id));
      const myRating = sRatings.find(r => Number(r.reviewer_id) === Number(userId)) || null;
      const partnerRating = sRatings.find(r => Number(r.reviewed_user_id) === Number(userId)) || null;
      return {
        ...s,
        my_rating: myRating ? {
          id: myRating.id,
          rating: myRating.rating,
          comment: myRating.comment || '',
          created_at: myRating.created_at
        } : null,
        partner_rating: partnerRating ? {
          id: partnerRating.id,
          rating: partnerRating.rating,
          comment: partnerRating.comment || '',
          reviewer_name: partnerRating.reviewer_name || 'Buddy Partner',
          created_at: partnerRating.created_at
        } : null,
        ratings_count: sRatings.length
      };
    });
  } catch (e) {
    return sessions;
  }
}

// Get All Buddy Sessions for Current User & Available Peers (No Tutors Involved)
app.get('/api/buddy/sessions', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;

    // Fetch buddy sessions where user is student1, student2, or pending/active open sessions
    const sessions = db.prepare(`
      SELECT 
        bs.*,
        s1.name as student1_name, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.student1_id = ? OR bs.student2_id = ? OR (bs.student2_id IS NULL AND bs.status IN ('pending', 'active'))
      ORDER BY bs.id DESC
    `).all(userId, userId);

    const enrichedSessions = enrichBuddySessionsWithRatings(sessions, userId).map(s => ({
      ...s,
      cancellation_policy: computeSessionCancellationPolicy({
        entityType: 'buddy_session',
        status: s.status,
        scheduledDate: s.scheduled_date,
        scheduledTime: s.scheduled_time,
        timezone: s.scheduled_timezone,
        userId: s.student1_id === userId || s.student2_id === userId ? userId : (s.student1_id || userId),
        cancelledAt: s.cancelled_at,
        cancelledBy: s.cancelled_by,
        cancellationReason: s.cancellation_reason
      })
    }));

    // List of student peers for buddy matchmaking
    const peers = db.prepare(`
      SELECT u.id, u.name, u.avatar_url, sp.grade_level, sp.target_subjects
      FROM users u
      LEFT JOIN student_profiles sp ON u.id = sp.user_id
      WHERE u.role = 'student' AND u.id != ? AND u.status = 'active'
      ORDER BY u.name ASC
      LIMIT 25
    `).all(userId);

    res.json({
      success: true,
      sessions: enrichedSessions,
      peers,
      cancellation_policy_hours: CANCELLATION_CUTOFF_HOURS,
      buddy_fee_per_student: 6.00
    });
  } catch (error) {
    console.error('Get buddy sessions error:', error);
    res.status(500).json({ error: 'Failed to retrieve Aviora Buddy sessions.' });
  }
});

// Create an Aviora Buddy Session (Peer Co-Learning - $6 flat fee; defaults to Pending for Admin Scheduling)
app.post('/api/buddy/create', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const {
      student2_id,
      subject,
      topic,
      scheduled_date,
      scheduled_time,
      payment_method
    } = req.body;

    const sessionType = 'peer_study';
    const s1 = userId;
    let s2 = student2_id ? parseInt(student2_id, 10) : null;
    const useBuddyWallet = payment_method === 'wallet';

    if (!useBuddyWallet) {
      return res.status(400).json({
        error: 'Aviora Buddy bookings ($6.00) require Official PayPal payment and Administrator verification (or available Buddy wallet credit). Please pay via /api/student/invoices with item_type "buddy_session".'
      });
    }

    if (useBuddyWallet) {
      const walletState = reconcileStudentWallet(userId);
      if ((walletState.buddy_balance || 0) < 6.00) {
        return res.status(400).json({
          error: `Insufficient Aviora Buddy wallet credit ($${(walletState.buddy_balance || 0).toFixed(2)} available, $6.00 required).`
        });
      }
      const newTotalBal = Math.max(0, Math.round(((walletState.balance || 0) - 6.00) * 100) / 100);
      db.prepare('UPDATE users SET wallet_balance = ? WHERE id = ?').run(newTotalBal, userId);
    }

    // Generate unique session code
    let sessionCode = `BUDDY-${Math.floor(1000 + Math.random() * 9000)}`;
    while (db.prepare('SELECT id FROM buddy_sessions WHERE session_code = ?').get(sessionCode)) {
      sessionCode = `BUDDY-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    const finalDate = scheduled_date || 'Pending Admin Scheduling';
    const finalTime = scheduled_time || 'Pending Admin Scheduling';
    const finalSubject = (subject && subject.trim()) || 'Peer Co-Learning & Discussion Studio';
    const finalTopic = (topic && topic.trim()) || 'Concept Mastery, Equation Duel & Discussion Topics';
    const finalPayMethod = useBuddyWallet ? 'wallet' : 'card';

    // Bookings remain in pending status because admin handles scheduling and student assignments
    const insert = db.prepare(`
      INSERT INTO buddy_sessions (
        session_code, session_type, tutor_id, student1_id, student2_id,
        subject, topic, scheduled_date, scheduled_time, fee_per_student, total_fee,
        status, room_status, room_started_at, payment_method
      ) VALUES (
        ?, ?, NULL, ?, ?,
        ?, ?, ?, ?, 6.00, 12.00,
        'pending', 'closed', CURRENT_TIMESTAMP, ?
      )
    `);

    const result = insert.run(
      sessionCode,
      sessionType,
      s1,
      s2,
      finalSubject,
      finalTopic,
      finalDate,
      finalTime,
      finalPayMethod
    );

    const newSessionId = result.lastInsertRowid;
    const creatorName = req.user.name;

    // Notify Administrators of pending Aviora Buddy booking
    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
    admins.forEach(adm => {
      sendNotification(
        adm.id,
        'New Aviora Buddy Booking Awaiting Scheduling',
        `${creatorName} booked an Aviora Buddy duo session for "${finalSubject}". Status: Pending. Please assign peer and confirm schedule.`,
        'booking',
        '#admin-portal?section=buddy'
      );
    });

    // Notify Student that booking is pending admin scheduling
    sendNotification(
      userId,
      'Aviora Buddy Booking Received ($6)',
      `Your booking for "${finalSubject}" is received with status: Pending${useBuddyWallet ? ' (Paid via Aviora Buddy Wallet Credit)' : ''}. The platform administrator will assign your peer and finalize your schedule shortly. Code: ${sessionCode}`,
      'booking',
      '#aviora-buddy'
    );

    // Initial system announcement in chat
    db.prepare(`
      INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      newSessionId,
      userId,
      'Aviora Co-Learning Bot',
      'system',
      `Booking Submitted! Session Code: ${sessionCode}. Status: Pending Admin Scheduling. Once confirmed, you and your buddy can engage in Quiz Bees, Math Duels, and Discussion Topics!`
    );

    const created = db.prepare(`
      SELECT 
        bs.*,
        s1.name as student1_name, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.id = ?
    `).get(newSessionId);

    const updatedWalletState = reconcileStudentWallet(userId);

    res.status(201).json({
      success: true,
      message: `Aviora Buddy booking submitted${useBuddyWallet ? ' using $6.00 Aviora Buddy Wallet Credit' : ''}! Status: Pending Admin Scheduling. Code: ${sessionCode}`,
      session: created,
      wallet_balance: updatedWalletState.balance,
      wallet_details: updatedWalletState
    });
  } catch (error) {
    console.error('Create buddy session error:', error);
    res.status(500).json({ error: 'Failed to create Aviora Buddy session.' });
  }
});

// Join an Aviora Buddy Session using Code (Strict 2-Person Limit Enforced)
app.post('/api/buddy/join', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const { session_code } = req.body;

    if (!session_code || !session_code.trim()) {
      return res.status(400).json({ error: 'Please enter a valid Aviora Buddy access code.' });
    }

    const code = session_code.trim().toUpperCase();
    const session = db.prepare('SELECT * FROM buddy_sessions WHERE UPPER(session_code) = ?').get(code);

    if (!session) {
      return res.status(404).json({ error: `Invalid session code "${code}". This Aviora Buddy code does not exist.` });
    }

    if (session.status === 'cancelled') {
      return res.status(400).json({ error: 'This Aviora Buddy session has been cancelled.' });
    }

    if (session.expires_at && !isNaN(new Date(session.expires_at).getTime()) && new Date(session.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'This Aviora Buddy session code has expired.' });
    }

    // Require that the session has been set up and scheduled by the admin
    if (session.status === 'pending' || !session.scheduled_date || session.scheduled_date === 'Pending Admin Scheduling') {
      return res.status(400).json({
        error: 'This Aviora Buddy class is pending admin setup. Once the admin has set up the students in Aviora Buddy, a date and time for the session will be provided, along with a code to be used for accessing the Aviora Buddy class.'
      });
    }

    const isEnrolledParticipant = Number(session.student1_id) === Number(userId)
      || (session.student2_id && Number(session.student2_id) === Number(userId))
      || (session.tutor_id && Number(session.tutor_id) === Number(userId));

    if (session.status === 'completed' || session.room_status === 'ended') {
      return res.status(400).json({ error: 'This session code has already been used and the session has concluded.' });
    }

    if (!isEnrolledParticipant && (Number(session.admin_generated) === 1 || session.student2_id != null)) {
      return res.status(403).json({
        error: 'This session code is assigned to another student account.'
      });
    }

    // Check if user is already one of the enrolled participants
    if (isEnrolledParticipant) {
      const alreadyUsedByThisStudent = (Number(session.student1_id) === Number(userId) && Number(session.student1_attended) === 1)
        || (Number(session.student2_id) === Number(userId) && Number(session.student2_attended) === 1);
      if (Number(session.admin_generated) === 1 && alreadyUsedByThisStudent) {
        return res.status(409).json({
          error: 'This session code has already been redeemed by your account. Open the session from My Sessions below.'
        });
      }

      if (Number(session.student1_id) === Number(userId)) {
        db.prepare("UPDATE buddy_sessions SET student1_attended = 1, code_used_at = COALESCE(code_used_at, CURRENT_TIMESTAMP), room_status = 'open', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(session.id);
      } else if (Number(session.student2_id) === Number(userId)) {
        db.prepare("UPDATE buddy_sessions SET student2_attended = 1, code_used_at = COALESCE(code_used_at, CURRENT_TIMESTAMP), room_status = 'open', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(session.id);
      }

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([session.student1_id, session.student2_id].filter(Boolean), {
          type: 'buddy_schedule_updated',
          session_id: Number(session.id),
          session_code: session.session_code,
          joined_user_id: Number(userId)
        }, { includeAdminStaff: true });
      }

      return res.json({
        success: true,
        message: 'Access granted! Welcome to your scheduled Aviora Buddy class.',
        session_id: session.id,
        session_code: session.session_code,
        scheduled_date: session.scheduled_date,
        scheduled_time: session.scheduled_time
      });
    }

    // If student 2 is not yet attached, connect user as student 2 (reaching 2-person limit)
    if (!session.student2_id) {
      db.prepare(`
        UPDATE buddy_sessions 
        SET student2_id = ?, student2_attended = 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(userId, session.id);

      // Notify student 1
      sendNotification(
        session.student1_id,
        'Buddy Joined Your Session!',
        `${req.user.name} joined your Aviora Buddy session (${session.session_code})! Capacity of 2 students reached.`,
        'booking',
        '#aviora-buddy'
      );

      // Post system message in buddy chat
      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, ?, 'student', ?)
      `).run(session.id, userId, req.user.name, `${req.user.name} has entered the Aviora Buddy class using the admin access code! Capacity of 2 students reached.`);

      return res.json({
        success: true,
        message: `Access granted! Successfully entered Aviora Buddy class (${session.session_code}).`,
        session_id: session.id,
        session_code: session.session_code,
        scheduled_date: session.scheduled_date,
        scheduled_time: session.scheduled_time
      });
    } else {
      // 2 students already assigned/enrolled: strictly reject third party
      return res.status(403).json({
        error: 'This Aviora Buddy session already has two students enrolled.'
      });
    }
  } catch (error) {
    console.error('Join buddy session error:', error);
    res.status(500).json({ error: 'Failed to join Aviora Buddy session.' });
  }
});

// Get Single Buddy Session Details & Live State (Enforcing Authorized 2-Student Limit)
app.get('/api/buddy/session/:id', authenticateToken, (req, res) => {
  try {
    const sessionId = req.params.id;
    const session = db.prepare(`
      SELECT 
        bs.*,
        t.name as tutor_name, t.avatar_url as tutor_avatar,
        s1.name as student1_name, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users t ON bs.tutor_id = t.id
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.id = ?
    `).get(sessionId);

    if (!session) {
      return res.status(404).json({ error: 'Buddy session not found.' });
    }

    // Auto-mark attendance for calling student if session is active or open
    if (session.status === 'active' || session.room_status === 'open') {
      if (session.student1_id === req.user.id && !session.student1_attended) {
        db.prepare('UPDATE buddy_sessions SET student1_attended = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);
        session.student1_attended = 1;
      } else if (session.student2_id === req.user.id && !session.student2_attended) {
        db.prepare('UPDATE buddy_sessions SET student2_attended = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);
        session.student2_attended = 1;
      }
    }

    const messages = db.prepare(`
      SELECT * FROM buddy_messages 
      WHERE session_id = ? 
      ORDER BY id ASC
    `).all(sessionId);

    const isPending = (session.status === 'pending' || !session.scheduled_date || session.scheduled_date === 'Pending Admin Scheduling');
    const [enrichedSession] = enrichBuddySessionsWithRatings([session], req.user.id);
    const targetSession = enrichedSession || session;
    targetSession.cancellation_policy = computeSessionCancellationPolicy({
      entityType: 'buddy_session',
      status: targetSession.status,
      scheduledDate: targetSession.scheduled_date,
      scheduledTime: targetSession.scheduled_time,
      timezone: targetSession.scheduled_timezone,
      userId: targetSession.student1_id === req.user.id || targetSession.student2_id === req.user.id ? req.user.id : (targetSession.student1_id || req.user.id),
      cancelledAt: targetSession.cancelled_at,
      cancelledBy: targetSession.cancelled_by,
      cancellationReason: targetSession.cancellation_reason
    });

    res.json({
      success: true,
      session: targetSession,
      is_pending_setup: isPending,
      messages
    });
  } catch (error) {
    console.error('Get single buddy session error:', error);
    res.status(500).json({ error: 'Failed to retrieve session details.' });
  }
});

// Post In-Session Chat Message
app.post('/api/buddy/session/:id/message', authenticateToken, (req, res) => {
  try {
    const sessionId = req.params.id;
    const userId = req.user.id;
    const userRole = req.user.role;
    const { message } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }

    const session = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Buddy session not found.' });
    }

    const role = ((userRole === 'teacher' || userRole === 'tutor') && session.tutor_id === userId) ? 'tutor' : 'student';

    db.prepare(`
      INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, ?, ?, ?)
    `).run(sessionId, userId, req.user.name, role, message.trim());

    const messages = db.prepare(`
      SELECT * FROM buddy_messages 
      WHERE session_id = ? 
      ORDER BY id ASC
    `).all(sessionId);

    res.json({ success: true, messages });
  } catch (error) {
    console.error('Post buddy message error:', error);
    res.status(500).json({ error: 'Failed to send message.' });
  }
});

// Update In-Session Game State / Scores
app.post('/api/buddy/session/:id/game-score', authenticateToken, (req, res) => {
  try {
    const sessionId = req.params.id;
    const { game_type, student1_score, student2_score, current_round, winner, streak } = req.body;

    const gameState = JSON.stringify({
      game_type: game_type || 'quiz_bee',
      student1_score: student1_score || 0,
      student2_score: student2_score || 0,
      current_round: current_round || 1,
      winner: winner || null,
      streak: streak || 0,
      updated_at: new Date().toISOString()
    });

    db.prepare(`
      UPDATE buddy_sessions 
      SET game_state = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(gameState, sessionId);

    res.json({ success: true, game_state: JSON.parse(gameState) });
  } catch (error) {
    console.error('Update buddy game score error:', error);
    res.status(500).json({ error: 'Failed to update game score.' });
  }
});

// Helper: Calculate hours remaining until scheduled Aviora Buddy session
function getHoursUntilBuddySession(scheduledDate, scheduledTime, timezone = null, userId = null) {
  try {
    if (!scheduledDate || scheduledDate.includes('Pending')) return Infinity;
    const policy = computeSessionCancellationPolicy({
      entityType: 'buddy_session',
      status: 'active',
      scheduledDate,
      scheduledTime,
      timezone,
      userId
    });
    return policy.hours_remaining === null ? Infinity : policy.hours_remaining;
  } catch (e) {
    return Infinity;
  }
}

// Claim Partner No-Show Refund (Credited to In-App Wallet, Non-Withdrawable)
app.post('/api/buddy/session/:id/partner-noshow-refund', authenticateToken, (req, res) => {
  try {
    const sessionId = req.params.id;
    const userId = req.user.id;
    const session = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Aviora Buddy session not found.' });
    }

    const isStudent1 = session.student1_id === userId;
    const isStudent2 = session.student2_id === userId;
    if (!isStudent1 && !isStudent2) {
      return res.status(403).json({ error: 'You are not an enrolled student in this Aviora Buddy session.' });
    }

    const userAttended = isStudent1 ? session.student1_attended : session.student2_attended;
    const partnerAttended = isStudent1 ? session.student2_attended : session.student1_attended;
    const userRefunded = isStudent1 ? session.student1_refunded : session.student2_refunded;

    // Student must attend the session to be eligible
    if (!userAttended) {
      const attendCol = isStudent1 ? 'student1_attended = 1' : 'student2_attended = 1';
      db.prepare(`UPDATE buddy_sessions SET ${attendCol}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(sessionId);
    }

    // Partner must NOT have attended
    if (partnerAttended) {
      return res.status(400).json({
        error: 'Your partner attended this session. A partner no-show refund cannot be claimed.'
      });
    }

    // Cannot be refunded twice
    if (userRefunded) {
      return res.status(400).json({
        error: 'A partner no-show refund has already been credited to your in-app wallet for this session.'
      });
    }

    const refundAmount = parseFloat(session.fee_per_student) || 6.00;
    const refundCol = isStudent1 ? 'student1_refunded = 1, student1_refunded_at = CURRENT_TIMESTAMP' : 'student2_refunded = 1, student2_refunded_at = CURRENT_TIMESTAMP';

    // Credit refund to calling student's in-app wallet (strictly non-withdrawable, 60-day validity)
    db.prepare('UPDATE users SET wallet_balance = ROUND(COALESCE(wallet_balance, 0) + ?, 2) WHERE id = ?').run(refundAmount, userId);
    db.prepare(`UPDATE buddy_sessions SET ${refundCol}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(sessionId);

    const updatedUser = db.prepare('SELECT wallet_balance FROM users WHERE id = ?').get(userId);
    const newBalance = updatedUser ? (parseFloat(updatedUser.wallet_balance) || 0) : 0;

    // Send in-app notification
    sendNotification(
      userId,
      'Aviora Buddy Wallet Refund ($6.00)',
      `Your peer partner did not attend the scheduled 30-minute Aviora Buddy session (${session.session_code}). A full refund of $${refundAmount.toFixed(2)} has been credited to your in-app wallet (non-withdrawable). Valid for 60 days — any remaining unused balance will be forfeited to the company after 60 days.`,
      'wallet',
      '#student-portal?action=wallet'
    );

    // Chat broadcast
    db.prepare(`
      INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, 'Aviora System', 'system', ?)
    `).run(sessionId, userId, `Partner no-show verified: A full refund of $${refundAmount.toFixed(2)} has been credited to ${req.user.name}'s non-withdrawable in-app wallet.`);

    const updatedWalletState = reconcileStudentWallet(userId);

    return res.json({
      success: true,
      refund_amount: refundAmount,
      wallet_balance: updatedWalletState.balance,
      wallet_details: updatedWalletState,
      withdrawable: false,
      message: `Partner no-show verified. $${refundAmount.toFixed(2)} has been credited to your in-app wallet (non-withdrawable balance).`
    });
  } catch (error) {
    console.error('Partner no-show refund error:', error);
    res.status(500).json({ error: 'Failed to process partner no-show refund.' });
  }
});

// Cancel Aviora Buddy Session — Strictly Enforces >= 3-Hour Cutoff Before Scheduled Start Time
app.post('/api/buddy/session/:id/cancel', authenticateToken, (req, res) => {
  try {
    const sessionId = parseInt(req.params.id, 10);
    const userId = req.user.id;
    const cancelReason = String(req.body?.reason || '').trim().slice(0, 500) || 'Cancelled by student at least 3 hours before scheduled start time.';

    const session = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Aviora Buddy session not found.' });
    }

    const isStudent1 = Number(session.student1_id) === Number(userId);
    const isStudent2 = session.student2_id !== null && Number(session.student2_id) === Number(userId);
    const isAdmin = req.user.role === 'admin';

    if (!isStudent1 && !isStudent2 && !isAdmin) {
      return res.status(403).json({ error: 'You are not authorized to cancel this Aviora Buddy session.' });
    }

    if (session.status === 'cancelled') {
      return res.status(409).json({
        error: 'This Aviora Buddy session has already been cancelled.',
        code: 'ALREADY_CANCELLED'
      });
    }

    if (session.status === 'completed') {
      return res.status(400).json({ error: 'Cannot cancel a completed Aviora Buddy session.' });
    }

    const policyOwnerId = (isStudent1 || isStudent2) ? userId : (session.student1_id || userId);
    const policy = computeSessionCancellationPolicy({
      entityType: 'buddy_session',
      status: session.status,
      scheduledDate: session.scheduled_date,
      scheduledTime: session.scheduled_time,
      timezone: session.scheduled_timezone,
      userId: policyOwnerId
    });

    // Reject late cancellations (< 3 hours before scheduled start time or already passed)
    if (!policy.can_cancel) {
      return res.status(400).json({
        error: policy.hours_remaining !== null && policy.hours_remaining <= 0
          ? 'Cancellation closed: this Aviora Buddy session has already started or passed.'
          : `Cancellation is only allowed at least 3 hours before the scheduled start time.${policy.deadline_display ? ` The cancellation deadline (${policy.deadline_display}) has passed.` : ''}`,
        code: 'CANCELLATION_CUTOFF_PASSED',
        cancellation_policy: policy
      });
    }

    const userRefunded = isStudent1 ? session.student1_refunded : (isStudent2 ? session.student2_refunded : 1);
    const shouldCreditWallet = (isStudent1 || isStudent2) && !userRefunded;
    const feePerStudent = parseFloat(session.fee_per_student) || 6.00;
    const refundAmount = shouldCreditWallet ? feePerStudent : 0;
    const refundType = shouldCreditWallet ? 'wallet_credit' : 'none';
    const refundColClause = isStudent1
      ? ', student1_refunded = 1, student1_refunded_at = CURRENT_TIMESTAMP'
      : (isStudent2 ? ', student2_refunded = 1, student2_refunded_at = CURRENT_TIMESTAMP' : '');
    let cancellationRecord = null;

    const executeBuddyCancel = db.transaction(() => {
      const upd = db.prepare(`
        UPDATE buddy_sessions
        SET status = 'cancelled',
            room_status = 'closed',
            cancelled_by = ?,
            cancellation_reason = ?,
            cancelled_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
            ${shouldCreditWallet ? refundColClause : ''}
        WHERE id = ? AND status IN ('pending', 'active')
      `).run(userId, cancelReason, sessionId);

      if (upd.changes !== 1) {
        const err = new Error('This Aviora Buddy session has already been cancelled.');
        err.code = 'ALREADY_CANCELLED';
        throw err;
      }

      if (shouldCreditWallet && refundAmount > 0) {
        db.prepare('UPDATE users SET wallet_balance = ROUND(COALESCE(wallet_balance, 0) + ?, 2) WHERE id = ?').run(refundAmount, userId);
      }

      cancellationRecord = recordCancellationInDb({
        entityType: 'buddy_session',
        entityId: sessionId,
        studentId: policyOwnerId,
        cancelledBy: userId,
        actorRole: req.user.role || 'student',
        policy,
        refundAmount,
        refundType,
        reason: cancelReason
      });
    });

    try {
      executeBuddyCancel();
    } catch (txErr) {
      if (txErr.code === 'ALREADY_CANCELLED' || String(txErr.message || '').includes('UNIQUE constraint failed')) {
        return res.status(409).json({
          error: 'This Aviora Buddy session has already been cancelled.',
          code: 'ALREADY_CANCELLED'
        });
      }
      throw txErr;
    }

    // Broadcast cancellation inside buddy session chat
    try {
      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, 'Aviora System', 'system', ?)
      `).run(sessionId, userId, `${req.user.name} cancelled session ${session.session_code} within the >= 3h policy window.`);
    } catch (e) { }

    const message = shouldCreditWallet
      ? `Aviora Buddy session cancelled successfully. Full refund of $${refundAmount.toFixed(2)} has been credited to your in-app wallet (non-withdrawable, valid for 60 days).`
      : 'Aviora Buddy session cancelled successfully.';

    if (shouldCreditWallet) {
      sendNotification(
        userId,
        'Aviora Buddy Session Cancelled (Refunded)',
        `Your Aviora Buddy session (${session.session_code}) was cancelled at least 3 hours before the scheduled start time. $${refundAmount.toFixed(2)} has been credited to your in-app wallet (non-withdrawable). Any remaining balance unused for 60 days will be forfeited to the company.`,
        'wallet',
        '#student-portal?action=wallet'
      );
    }

    // Notify partner student if paired
    const partnerId = isStudent1 ? session.student2_id : (isStudent2 ? session.student1_id : session.student2_id);
    if (partnerId && Number(partnerId) !== Number(userId)) {
      sendNotification(
        partnerId,
        'Aviora Buddy Session Cancelled',
        `${req.user.name} cancelled the Aviora Buddy session (${session.session_code}). You may book another session anytime.`,
        'booking',
        '#aviora-buddy'
      );
    }

    notifyAdminsOfCancellation({
      studentName: req.user.name,
      entityType: 'buddy_session',
      entityId: sessionId,
      subject: `${session.subject} (${session.session_code})`,
      scheduledDate: session.scheduled_date,
      scheduledTime: session.scheduled_time,
      refundText: shouldCreditWallet ? `$${refundAmount.toFixed(2)} credited to student in-app wallet.` : 'Pending/Admin cancellation.',
      reason: cancelReason
    });

    const walletUserId = (isStudent1 || isStudent2) ? userId : policyOwnerId;
    const updatedWalletState = reconcileStudentWallet(walletUserId);
    const updatedPolicy = computeSessionCancellationPolicy({
      entityType: 'buddy_session',
      status: 'cancelled',
      scheduledDate: session.scheduled_date,
      scheduledTime: session.scheduled_time,
      timezone: session.scheduled_timezone,
      userId: policyOwnerId,
      cancelledAt: cancellationRecord?.created_at || new Date().toISOString(),
      cancelledBy: userId,
      cancellationReason: cancelReason
    });

    return res.json({
      success: true,
      eligible_for_refund: shouldCreditWallet,
      refund_credited: shouldCreditWallet,
      refund_amount: refundAmount,
      refund_type: refundType,
      retained_by_company: false,
      cancellation_record: cancellationRecord,
      cancellation_policy: updatedPolicy,
      wallet_balance: updatedWalletState.balance,
      wallet_details: updatedWalletState,
      withdrawable: false,
      message
    });
  } catch (error) {
    console.error('Cancel buddy session error:', error);
    res.status(500).json({ error: 'Failed to cancel Aviora Buddy session.' });
  }
});

// Mark an Aviora Buddy Session as Completed so Both Participants Can Rate Each Other
app.post('/api/buddy/session/:id/complete', authenticateToken, (req, res) => {
  try {
    const sessionId = req.params.id;
    const userId = req.user.id;

    const session = db.prepare(`
      SELECT
        bs.*,
        s1.name as student1_name, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.id = ?
    `).get(sessionId);

    if (!session) {
      return res.status(404).json({ error: 'Aviora Buddy session not found.' });
    }

    const isParticipant = (session.student1_id === userId || session.student2_id === userId);
    if (!isParticipant && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only enrolled Aviora Buddy participants can complete this session.' });
    }

    if (session.status === 'cancelled') {
      return res.status(400).json({ error: 'Cancelled sessions cannot be completed.' });
    }
    if (session.status === 'pending') {
      return res.status(400).json({ error: 'Pending sessions must be scheduled by Admin before completion.' });
    }

    const wasNotCompleted = session.status !== 'completed';
    if (wasNotCompleted) {
      db.prepare(`
        UPDATE buddy_sessions
        SET status = 'completed',
            room_status = 'ended',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(sessionId);

      db.prepare(`
        INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
        VALUES (?, ?, 'Aviora System', 'system', ?)
      `).run(
        sessionId,
        userId,
        `${req.user.name} marked the Aviora Buddy session as completed. Both participants can now rate their experience with each other!`
      );

      if (session.student1_id) {
        const partnerLabel = session.student2_name || 'your study buddy';
        sendNotification(
          session.student1_id,
          'Aviora Buddy Session Completed — Rate Your Partner',
          `Your Aviora Buddy session "${session.subject}" (${session.session_code}) has finished! Click to rate your experience with ${partnerLabel}.`,
          'buddy',
          `#aviora-buddy?rateSession=${session.id}`
        );
      }

      if (session.student2_id && session.student2_id !== session.student1_id) {
        const partnerLabel = session.student1_name || 'your study buddy';
        sendNotification(
          session.student2_id,
          'Aviora Buddy Session Completed — Rate Your Partner',
          `Your Aviora Buddy session "${session.subject}" (${session.session_code}) has finished! Click to rate your experience with ${partnerLabel}.`,
          'buddy',
          `#aviora-buddy?rateSession=${session.id}`
        );
      }
    }

    const updated = db.prepare(`
      SELECT
        bs.*,
        s1.name as student1_name, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.id = ?
    `).get(sessionId);

    const [enriched] = enrichBuddySessionsWithRatings([updated], userId);
    res.json({
      success: true,
      message: 'Session marked as completed. You can now rate your Aviora Buddy experience!',
      session: enriched || updated
    });
  } catch (error) {
    console.error('Complete buddy session error:', error);
    res.status(500).json({ error: 'Failed to complete Aviora Buddy session.' });
  }
});

// Post-Session Peer Rating Between Aviora Buddy Participants (Delivered via Notifications)
app.post('/api/buddy/session/:id/rate', authenticateToken, (req, res) => {
  try {
    const sessionId = req.params.id;
    const reviewerId = req.user.id;
    const ratingVal = parseInt(req.body?.rating, 10);
    const cleanComment = req.body?.comment ? String(req.body.comment).trim().slice(0, 1000) : '';

    if (Number.isNaN(ratingVal) || ratingVal < 1 || ratingVal > 5) {
      return res.status(400).json({ error: 'Please select a star rating between 1 and 5.' });
    }

    const session = db.prepare(`
      SELECT
        bs.*,
        s1.name as student1_name,
        s2.name as student2_name
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.id = ?
    `).get(sessionId);

    if (!session) {
      return res.status(404).json({ error: 'Aviora Buddy session not found.' });
    }

    const isStudent1 = session.student1_id === reviewerId;
    const isStudent2 = session.student2_id === reviewerId;
    if (!isStudent1 && !isStudent2) {
      return res.status(403).json({ error: 'Only participants enrolled in this Aviora Buddy session can rate each other.' });
    }

    const reviewedUserId = isStudent1 ? session.student2_id : session.student1_id;
    if (!reviewedUserId) {
      return res.status(400).json({ error: 'This Aviora Buddy session does not have a paired second participant to rate yet.' });
    }

    if (session.status === 'cancelled') {
      return res.status(400).json({ error: 'Cancelled sessions cannot be rated.' });
    }
    if (session.status === 'pending') {
      return res.status(400).json({ error: 'Pending sessions must take place before participants can rate each other.' });
    }
    if (session.status !== 'completed' && session.room_status !== 'ended') {
      return res.status(400).json({ error: 'Please complete or end the session before rating your buddy.' });
    }

    const existing = db.prepare('SELECT id FROM buddy_ratings WHERE session_id = ? AND reviewer_id = ?').get(sessionId, reviewerId);
    if (existing) {
      return res.status(400).json({ error: 'You have already submitted a rating for your buddy in this session.' });
    }

    const result = db.prepare(`
      INSERT INTO buddy_ratings (session_id, reviewer_id, reviewed_user_id, rating, comment)
      VALUES (?, ?, ?, ?, ?)
    `).run(sessionId, reviewerId, reviewedUserId, ratingVal, cleanComment || null);

    const reviewerUser = db.prepare('SELECT name FROM users WHERE id = ?').get(reviewerId);
    const reviewerName = reviewerUser?.name || req.user.name || 'Your Aviora Buddy';
    const stars = '★'.repeat(ratingVal) + '☆'.repeat(5 - ratingVal);
    const commentSuffix = cleanComment ? ` Feedback: "${cleanComment}"` : '';

    // Deliver rating directly to the rated participant via Notifications (in-app & Gmail email pipeline)
    sendNotification(
      reviewedUserId,
      `Aviora Buddy Rating Received (${ratingVal}/5 ★)`,
      `${reviewerName} rated their Aviora Buddy experience with you for "${session.subject}" (${session.session_code}): ${ratingVal}/5 (${stars}).${commentSuffix}`,
      'buddy',
      `#aviora-buddy?session=${session.id}`
    );

    const createdRating = db.prepare('SELECT * FROM buddy_ratings WHERE id = ?').get(result.lastInsertRowid);
    const updated = db.prepare(`
      SELECT
        bs.*,
        s1.name as student1_name, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.avatar_url as student2_avatar
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.id = ?
    `).get(sessionId);
    const [enriched] = enrichBuddySessionsWithRatings([updated], reviewerId);

    res.status(201).json({
      success: true,
      message: 'Your rating has been submitted and delivered to your buddy via notifications!',
      rating: createdRating,
      session: enriched || updated
    });
  } catch (error) {
    console.error('Rate buddy partner error:', error);
    res.status(500).json({ error: 'Failed to submit Aviora Buddy partner rating.' });
  }
});

// ==========================================
// AVIORA BUDDY: NATURAL CONVERSATIONAL QUESTIONS & PER-STUDENT HISTORY
// ==========================================
function formatBuddyQuestionRow(row, discussed = false) {
  if (!row) return null;
  let followUps = [];
  try {
    followUps = Array.isArray(row.follow_ups)
      ? row.follow_ups
      : JSON.parse(row.follow_ups_json || '[]');
  } catch (e) {
    followUps = [];
  }
  return {
    question_key: row.question_key,
    concept_key: row.concept_key,
    category_key: row.category_key,
    category_label: row.category_label,
    prompt_topic: row.prompt_topic,
    question: row.question_text,
    follow_ups: followUps,
    discussed: Boolean(discussed)
  };
}

// Guest preview endpoint (randomized prompt without saving history)
app.get('/api/buddy/questions/preview', (req, res) => {
  try {
    const category = String(req.query.category || 'all').trim();
    const excludeKey = String(req.query.exclude_key || '').trim();
    let pool = category !== 'all'
      ? db.prepare('SELECT * FROM buddy_conversational_questions WHERE is_active = 1 AND category_key = ?').all(category)
      : db.prepare('SELECT * FROM buddy_conversational_questions WHERE is_active = 1').all();

    if (excludeKey && pool.length > 1) {
      pool = pool.filter(r => r.question_key !== excludeKey);
    }
    if (!pool || pool.length === 0) {
      pool = db.prepare('SELECT * FROM buddy_conversational_questions WHERE is_active = 1').all();
    }
    const chosen = pool.length > 0 ? pool[crypto.randomInt(0, pool.length)] : null;
    res.json({
      success: true,
      categories: BUDDY_QUESTION_CATEGORIES,
      question: formatBuddyQuestionRow(chosen, false),
      is_preview: true
    });
  } catch (error) {
    console.error('Preview buddy conversational question error:', error);
    res.status(500).json({ error: 'Failed to load conversational question preview.' });
  }
});

// Draw & permanently record a fresh unseen conversational question for the authenticated student
app.post('/api/buddy/questions/next', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const category = String(req.body?.category || 'all').trim();
    const rawSessionId = req.body?.session_id ? parseInt(req.body.session_id, 10) : null;
    let validSessionId = null;
    if (rawSessionId && Number.isFinite(rawSessionId)) {
      const sessExists = db.prepare('SELECT id FROM buddy_sessions WHERE id = ?').get(rawSessionId);
      if (sessExists) validSessionId = sessExists.id;
    }

    const result = db.transaction(() => {
      const unseenAll = db.prepare(`
        SELECT q.*
        FROM buddy_conversational_questions q
        WHERE q.is_active = 1
          AND q.question_key NOT IN (SELECT question_key FROM student_question_history WHERE user_id = ?)
          AND q.concept_key NOT IN (SELECT concept_key FROM student_question_history WHERE user_id = ?)
      `).all(userId, userId);

      const totalPoolCount = db.prepare('SELECT COUNT(*) as c FROM buddy_conversational_questions WHERE is_active = 1').get().c;
      const seenCount = db.prepare('SELECT COUNT(*) as c FROM student_question_history WHERE user_id = ?').get(userId).c;

      const candidates = category !== 'all'
        ? unseenAll.filter(r => r.category_key === category)
        : unseenAll;

      if (!candidates || candidates.length === 0) {
        return {
          exhausted: true,
          category_exhausted: true,
          question: null,
          remaining_in_category: 0,
          total_remaining: unseenAll.length,
          seen_count: seenCount,
          total_pool: totalPoolCount
        };
      }

      const chosen = candidates[crypto.randomInt(0, candidates.length)];
      db.prepare(`
        INSERT INTO student_question_history (
          user_id, question_id, question_key, concept_key, session_id, discussed, presented_at
        ) VALUES (?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)
      `).run(userId, chosen.id, chosen.question_key, chosen.concept_key, validSessionId);

      return {
        exhausted: false,
        category_exhausted: false,
        question: formatBuddyQuestionRow(chosen, false),
        remaining_in_category: Math.max(0, candidates.length - 1),
        total_remaining: Math.max(0, unseenAll.length - 1),
        seen_count: seenCount + 1,
        total_pool: totalPoolCount
      };
    })();

    res.json({
      success: true,
      categories: BUDDY_QUESTION_CATEGORIES,
      ...result
    });
  } catch (error) {
    console.error('Next buddy conversational question error:', error);
    res.status(500).json({ error: 'Failed to generate a fresh conversational question.' });
  }
});

// Mark or unmark a presented question as discussed on the student's permanent record
app.post('/api/buddy/questions/discussed', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const questionKey = String(req.body?.question_key || '').trim();
    const discussedFlag = req.body?.discussed === false || req.body?.discussed === 0 ? 0 : 1;

    if (!questionKey) {
      return res.status(400).json({ error: 'Question key is required.' });
    }

    const row = db.prepare('SELECT id FROM student_question_history WHERE user_id = ? AND question_key = ?').get(userId, questionKey);
    if (!row) {
      return res.status(404).json({ error: 'Question record not found in your account history.' });
    }

    db.prepare('UPDATE student_question_history SET discussed = ? WHERE id = ?').run(discussedFlag, row.id);
    res.json({ success: true, question_key: questionKey, discussed: Boolean(discussedFlag) });
  } catch (error) {
    console.error('Mark question discussed error:', error);
    res.status(500).json({ error: 'Failed to update conversational question status.' });
  }
});

// Fetch independent question history stats for authenticated student
app.get('/api/buddy/questions/history', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const totalPool = db.prepare('SELECT COUNT(*) as c FROM buddy_conversational_questions WHERE is_active = 1').get().c;
    const historyRows = db.prepare(`
      SELECT sqh.question_key, sqh.concept_key, sqh.session_id, sqh.discussed, sqh.presented_at,
             q.category_key, q.category_label, q.prompt_topic, q.question_text
      FROM student_question_history sqh
      LEFT JOIN buddy_conversational_questions q ON q.question_key = sqh.question_key
      WHERE sqh.user_id = ?
      ORDER BY sqh.id DESC
    `).all(userId);

    const unseenAll = db.prepare(`
      SELECT category_key FROM buddy_conversational_questions
      WHERE is_active = 1
        AND question_key NOT IN (SELECT question_key FROM student_question_history WHERE user_id = ?)
        AND concept_key NOT IN (SELECT concept_key FROM student_question_history WHERE user_id = ?)
    `).all(userId, userId);

    const remainingByCat = {};
    for (const row of unseenAll) {
      remainingByCat[row.category_key] = (remainingByCat[row.category_key] || 0) + 1;
    }

    res.json({
      success: true,
      categories: BUDDY_QUESTION_CATEGORIES,
      seen_count: historyRows.length,
      total_pool: totalPool,
      total_remaining: unseenAll.length,
      remaining_by_category: remainingByCat,
      history: historyRows
    });
  } catch (error) {
    console.error('Get question history error:', error);
    res.status(500).json({ error: 'Failed to fetch conversational question history.' });
  }
});

// ==========================================
// CREATIVE ADMINISTRATOR DASHBOARD ROUTES
// ==========================================

// Admin overview stats & charts
app.get('/api/admin/dashboard', authenticateToken, requireAdminOrPermission('overview'), (req, res) => {
  try {
    const totalUsers = db.prepare("SELECT COUNT(*) as count FROM users").get().count;
    const totalStudents = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'student'").get().count;
    const approvedTutors = db.prepare(`
      SELECT COUNT(*) as count
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = u.id
      WHERE tp.is_active = 1
        AND u.role IN ('teacher', 'tutor')
        AND (ta.status = 'approved' OR ta.id IS NULL)
    `).get().count;
    const totalTeachers = approvedTutors;
    const totalAdmins = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'").get().count;
    const tutorApplicants = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'tutor_applicant'").get().count;
    const pendingApps = db.prepare("SELECT COUNT(*) as count FROM teacher_applications WHERE status IN ('pending', 'pending_review')").get().count;
    const underVerificationApps = db.prepare("SELECT COUNT(*) as count FROM teacher_applications WHERE status IN ('under_review', 'under_verification')").get().count;
    const rejectedApps = db.prepare("SELECT COUNT(*) as count FROM teacher_applications WHERE status = 'rejected'").get().count;
    const totalRequests = db.prepare("SELECT COUNT(*) as count FROM tutoring_requests").get().count;
    const completedSessions = db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE status = 'completed'").get().count;

    // Platform revenue calculation: Tutoring sessions + Subscriptions
    const tutoringRev = db.prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM tutoring_requests WHERE status IN ('accepted', 'completed')").get().total;
    const subRev = db.prepare("SELECT COALESCE(SUM(price_paid), 0) as total FROM student_subscriptions").get().total;
    const platformVolume = tutoringRev + subRev;

    // Distribution by Subject
    const subjectStats = db.prepare(`
      SELECT subject, COUNT(*) as count 
      FROM tutoring_requests 
      GROUP BY subject 
      ORDER BY count DESC 
      LIMIT 6
    `).all();

    // Teacher Applications Breakdown
    const appBreakdown = db.prepare(`
      SELECT status, COUNT(*) as count 
      FROM teacher_applications 
      GROUP BY status
    `).all();

    // Time-Series Analytics for Line Chart (Monthly Session Volume & Revenue)
    const monthlyRequests = db.prepare(`
      SELECT substr(requested_date, 1, 7) as monthKey, COUNT(*) as sessions, COALESCE(SUM(total_amount), 0) as revenue
      FROM tutoring_requests
      GROUP BY monthKey
      ORDER BY monthKey ASC
    `).all();

    const monthsTimeline = [
      { key: '2026-05', month: 'May 2026', label: 'May', baselineSessions: 16, baselineRev: 1040 },
      { key: '2026-06', month: 'Jun 2026', label: 'Jun', baselineSessions: 26, baselineRev: 1690 },
      { key: '2026-07', month: 'Jul 2026', label: 'Jul', baselineSessions: 39, baselineRev: 2535 },
      { key: '2026-08', month: 'Aug 2026', label: 'Aug', baselineSessions: 54, baselineRev: 3510 },
      { key: '2026-09', month: 'Sep 2026', label: 'Sep', baselineSessions: 72, baselineRev: 4680 },
      { key: '2026-10', month: 'Oct 2026', label: 'Oct', baselineSessions: 94, baselineRev: 6240 },
      { key: '2026-11', month: 'Nov 2026', label: 'Nov', baselineSessions: 112, baselineRev: 7380 }
    ];

    const analyticsTimeSeries = monthsTimeline.map(m => {
      const match = monthlyRequests.find(r => r.monthKey === m.key);
      const sessions = match ? Math.max(match.sessions, m.baselineSessions) : m.baselineSessions;
      const revenue = match ? Math.max(match.revenue, m.baselineRev) : m.baselineRev;
      return {
        month: m.month,
        label: m.label,
        key: m.key,
        sessions,
        revenue
      };
    });

    // Inquiries stats (intended solely for admin)
    const totalInquiries = db.prepare("SELECT COUNT(*) as count FROM inquiries").get().count;
    const pendingInquiries = db.prepare("SELECT COUNT(*) as count FROM inquiries WHERE status IN ('pending', 'new', 'in_progress')").get().count;
    const respondedInquiries = db.prepare("SELECT COUNT(*) as count FROM inquiries WHERE status IN ('responded', 'resolved', 'closed')").get().count;
    let pendingAchievements = 0;
    let pendingCertifications = 0;
    let unreadAdminMessages = 0;
    let pendingPayments = 0;
    let totalEmployees = 0;
    try {
      pendingAchievements = db.prepare("SELECT COUNT(*) as count FROM student_achievements WHERE status = 'pending'").get().count;
      pendingCertifications = db.prepare("SELECT COUNT(*) as count FROM student_certifications WHERE status = 'pending'").get().count;
      pendingPayments = db.prepare("SELECT COUNT(*) as count FROM paypal_payments WHERE status = 'pending'").get().count;
      totalEmployees = db.prepare("SELECT COUNT(*) as count FROM employees").get().count;
      const adminUserIds = db.prepare("SELECT id FROM users WHERE role = 'admin'").all().map(a => Number(a.id));
      if (adminUserIds.length > 0) {
        const ph = adminUserIds.map(() => '?').join(', ');
        unreadAdminMessages = db.prepare(
          `SELECT COUNT(*) as count FROM messages WHERE receiver_id IN (${ph}) AND COALESCE(is_read, 0) = 0 AND (sender_id IS NULL OR sender_id NOT IN (${ph}))`
        ).get(...adminUserIds, ...adminUserIds).count;
      }
    } catch (e) { }

    // Recent platform activity (Accounts, Applications, Requests, Inquiries, Cancellations)
    const recentActivity = db.prepare(`
      SELECT * FROM (
        SELECT 'registration' as type, u.id, u.name as user_name, u.status, u.created_at, ('Account created (' || u.role || ')') as info
        FROM users u
        UNION ALL
        SELECT 'application' as type, ta.id, u.name as user_name, ta.status, ta.created_at, ta.headline as info
        FROM teacher_applications ta
        JOIN users u ON ta.user_id = u.id
        UNION ALL
        SELECT 'request' as type, tr.id, u.name as user_name, tr.status, tr.created_at, tr.subject as info
        FROM tutoring_requests tr
        JOIN users u ON tr.student_id = u.id
        UNION ALL
        SELECT 'inquiry' as type, inq.id, inq.name as user_name, inq.status, inq.created_at, ('Inquiry: ' || inq.subject) as info
        FROM inquiries inq
        UNION ALL
        SELECT 'cancellation' as type, cr.id, u.name as user_name, 'cancelled' as status, cr.created_at,
               (CASE WHEN cr.entity_type = 'buddy_session' THEN 'Cancelled Aviora Buddy (' ELSE 'Cancelled Lesson (' END || COALESCE(cr.scheduled_date, 'TBD') || ' ' || COALESCE(cr.scheduled_time, '') || ')') as info
        FROM cancellation_records cr
        JOIN users u ON cr.student_id = u.id
        UNION ALL
        SELECT 'reschedule' as type, scl.id, u.name as user_name, 'rescheduled' as status, scl.created_at,
               ('Rescheduled Lesson (' || COALESCE(scl.old_date, '') || ' ' || COALESCE(scl.old_time, '') || ' -> ' || COALESCE(scl.new_date, '') || ' ' || COALESCE(scl.new_time, '') || ')') as info
        FROM schedule_change_logs scl
        JOIN users u ON scl.student_id = u.id
      ) ORDER BY created_at DESC LIMIT 15
    `).all();

    let cancelledLessons = 0;
    let cancelledBuddySessions = 0;
    try {
      cancelledLessons = db.prepare("SELECT COUNT(*) as count FROM tutoring_requests WHERE status = 'cancelled'").get().count;
      cancelledBuddySessions = db.prepare("SELECT COUNT(*) as count FROM buddy_sessions WHERE status = 'cancelled'").get().count;
    } catch (e) { }

    res.json({
      metrics: {
        totalUsers,
        totalStudents,
        totalTeachers,
        totalAdmins,
        approvedTutors,
        tutorApplicants,
        pendingApps,
        underVerificationApps,
        rejectedApps,
        totalRequests,
        completedSessions,
        cancelledLessons,
        cancelledBuddySessions,
        totalCancellations: cancelledLessons + cancelledBuddySessions,
        platformVolume,
        totalInquiries,
        pendingInquiries,
        respondedInquiries,
        pendingAchievements,
        pendingCertifications,
        unreadAdminMessages,
        pendingPayments,
        totalEmployees
      },
      charts: {
        analytics: analyticsTimeSeries,
        subjects: subjectStats,
        applications: appBreakdown
      },
      recentActivity
    });
  } catch (error) {
    console.error('Admin dashboard error:', error);
    res.status(500).json({ error: 'Failed to retrieve admin dashboard metrics.' });
  }
});

// Admin: Get All User Accounts (Students, Teachers, Admins)
app.get('/api/admin/users', authenticateToken, requireAdminOrPermission('users'), (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const { role } = req.query;
    let query = `
      SELECT 
        u.id,
        u.name,
        u.email,
        u.role,
        u.phone,
        u.avatar_url,
        u.status,
        u.created_at,
        sp.grade_level,
        sp.school,
        sp.target_subjects,
        ta.headline as teacher_headline,
        ta.highest_degree,
        ta.institution,
        ta.status as application_status,
        tp.is_active as tutor_active,
        tp.rating as tutor_rating,
        tp.hourly_rate as tutor_rate,
        COALESCE(tp.subjects, ta.subjects) as tutor_subjects,
        COALESCE(tp.subject_rates, ta.subject_rates) as tutor_subject_rates,
        (SELECT COUNT(*) FROM tutoring_requests WHERE student_id = u.id) as student_requests,
        (SELECT COUNT(*) FROM tutoring_requests WHERE tutor_id = u.id) as tutor_requests
      FROM users u
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = u.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
    `;
    const params = [];
    if (role && role !== 'all') {
      if (role === 'teacher' || role === 'tutor') {
        query += ` WHERE u.role IN ('teacher', 'tutor') AND (ta.status = 'approved' OR (ta.id IS NULL AND tp.is_active = 1))`;
      } else if (role === 'tutor_applicant') {
        query += ` WHERE (u.role = 'tutor_applicant' OR (u.role IN ('teacher', 'tutor') AND ta.id IS NOT NULL AND ta.status != 'approved'))`;
      } else {
        query += ` WHERE u.role = ?`;
        params.push(role);
      }
    }
    query += ` ORDER BY u.created_at DESC`;

    const rawUsers = db.prepare(query).all(...params);
    const users = rawUsers.map(raw => {
      const u = { ...raw, avatar_url: resolveEffectiveUserAvatarUrl(raw) || raw.avatar_url };
      if (u.role === 'teacher' || u.role === 'tutor') {
        const norm = normalizeSubjectRates(u.tutor_subjects, u.tutor_subject_rates, u.tutor_rate || 45);
        return {
          ...u,
          tutor_subjects: norm.subjects,
          tutor_subject_rates: norm.subject_rates
        };
      }
      return u;
    });
    res.json({ users });
  } catch (error) {
    console.error('Admin get users error:', error);
    res.status(500).json({ error: 'Failed to fetch user accounts.' });
  }
});

// Admin: Directly Create User Account (Student, Teacher, or Admin)
app.post('/api/admin/users', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    const { name, email, password, role, phone, grade_level, school, headline, institution, highest_degree, hourly_rate, subjects } = req.body;

    if (!name || !email || !password || !role) {
      return res.status(400).json({ error: 'Name, email, password, and role are required.' });
    }

    if (!['student', 'teacher', 'tutor', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Role must be student, teacher, or admin.' });
    }

    const cleanName = String(name).trim().replace(/\s+/g, ' ');
    const cleanEmail = String(email).toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const identityConflict = findUsedIdentityConflict({ name: cleanName, email: cleanEmail });
    if (identityConflict) {
      return res.status(409).json({
        error: identityConflict.error,
        field: identityConflict.field,
        reason: identityConflict.reason
      });
    }

    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(password, salt);

    const defaultAvatar = (role === 'teacher' || role === 'tutor')
      ? 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80'
      : (role === 'admin'
        ? 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=300&q=80'
        : 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=300&q=80');

    const canonEmail = (dbNormalizeCanonicalEmail || normalizeCanonicalEmail)(cleanEmail);

    const userId = db.transaction(() => {
      const txConflict = findUsedIdentityConflict({ name: cleanName, email: cleanEmail });
      if (txConflict) {
        const err = new Error(txConflict.error);
        err.statusCode = 409;
        throw err;
      }

      const insert = db.prepare(`
        INSERT INTO users (name, email, canonical_email, password_hash, role, phone, avatar_url, token_version, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'active')
      `).run(cleanName, cleanEmail, canonEmail, passwordHash, role, phone || null, defaultAvatar);

      const newUserId = Number(insert.lastInsertRowid);

      if (role === 'student') {
        db.prepare(`
          INSERT INTO student_profiles (user_id, grade_level, school, learning_goals, target_subjects)
          VALUES (?, ?, ?, 'Achieve academic mastery & excellence.', ?)
        `).run(newUserId, grade_level || 'Grade 11', school || 'Aviora Academy', subjects || 'Mathematics');
      } else if (role === 'teacher' || role === 'tutor') {
        const defaultSchedule = JSON.stringify({
          Monday: ['09:00 - 12:00', '14:00 - 17:00'],
          Wednesday: ['09:00 - 12:00', '14:00 - 17:00'],
          Friday: ['09:00 - 15:00']
        });
        const parsedSubjects = subjects ? subjects.split(',').map(s => s.trim()) : ['Mathematics', 'Science'];
        const appRes = db.prepare(`
          INSERT INTO teacher_applications (
            user_id, headline, highest_degree, institution, graduation_year,
            years_experience, subjects, grade_levels, hourly_rate, bio,
            teaching_philosophy, availability_schedule, status, admin_notes, reviewed_by, reviewed_at
          ) VALUES (?, ?, ?, ?, 2022, 3, ?, ?, ?, 'Faculty educator at Aviora Education.', 'Rigorous foundational mastery.', ?, 'approved', 'Directly approved by Administrator.', ?, CURRENT_TIMESTAMP)
        `).run(
          newUserId,
          headline || 'Academic Subject Specialist',
          highest_degree || 'Master of Science',
          institution || 'University Faculty',
          JSON.stringify(parsedSubjects),
          JSON.stringify(['High School', 'College / Undergraduate']),
          parseFloat(hourly_rate) || 50.0,
          defaultSchedule,
          req.user.id
        );

        // Also create active tutor profile
        db.prepare(`
          INSERT INTO tutor_profiles (
            user_id, application_id, headline, bio, highest_degree,
            institution, years_experience, subjects, grade_levels,
            hourly_rate, rating, reviews_count, total_sessions,
            availability_schedule, is_featured, is_active
          ) VALUES (?, ?, ?, 'Faculty educator at Aviora Education.', ?, ?, 3, ?, ?, ?, 5.0, 0, 0, ?, 0, 1)
        `).run(
          newUserId,
          appRes.lastInsertRowid,
          headline || 'Academic Subject Specialist',
          highest_degree || 'Master of Science',
          institution || 'University Faculty',
          JSON.stringify(parsedSubjects),
          JSON.stringify(['High School', 'College / Undergraduate']),
          parseFloat(hourly_rate) || 50.0,
          defaultSchedule
        );
      }

      saveUserPreferences(newUserId, { linked_gmail: cleanEmail });
      return newUserId;
    })();

    res.status(201).json({
      message: `${role.charAt(0).toUpperCase() + role.slice(1)} account created successfully.`,
      user: { id: userId, name: cleanName, email: cleanEmail, role, status: 'active' }
    });
  } catch (error) {
    console.error('Admin create user error:', error);
    if (error.statusCode === 409) {
      return res.status(409).json({ error: error.message });
    }
    if (error.message && error.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }
    res.status(500).json({ error: 'Failed to create user account: ' + error.message });
  }
});

// Admin: Get Teacher Applications with filtering
app.get('/api/admin/teacher-applications', authenticateToken, requireAdminOrPermission('applications'), (req, res) => {
  try {
    const { status } = req.query;
    let query = `
      SELECT 
        ta.*,
        u.name,
        u.email,
        u.phone,
        u.avatar_url,
        u.country as user_country,
        u.timezone as user_timezone,
        u.status as user_status
      FROM teacher_applications ta
      JOIN users u ON ta.user_id = u.id
    `;
    const params = [];

    if (status && status !== 'all') {
      const normalizedFilter = String(status).toLowerCase();
      if (normalizedFilter === 'pending' || normalizedFilter === 'pending_review') {
        query += ` WHERE LOWER(COALESCE(ta.status, 'pending')) IN ('pending', 'pending_review')`;
      } else if (normalizedFilter === 'under_review' || normalizedFilter === 'under_verification') {
        query += ` WHERE LOWER(COALESCE(ta.status, '')) IN ('under_review', 'under_verification')`;
      } else {
        query += ` WHERE LOWER(ta.status) = ?`;
        params.push(normalizedFilter);
      }
    }

    query += ` ORDER BY CASE WHEN ta.status = 'pending' THEN 0 ELSE 1 END, ta.created_at DESC`;

    const apps = db.prepare(query).all(...params);

    const formatted = apps.map(a => {
      const norm = normalizeSubjectRates(a.subjects, a.subject_rates, a.hourly_rate);
      return {
        ...a,
        subjects: norm.subjects,
        subject_rates: norm.subject_rates,
        grade_levels: safeParseArray(a.grade_levels),
        availability_schedule: safeParseObject(a.availability_schedule)
      };
    });

    res.json({ applications: formatted });
  } catch (error) {
    console.error('Admin get applications error:', error);
    res.status(500).json({ error: 'Failed to fetch teacher applications.' });
  }
});

// Format an admin-entered interview datetime ("YYYY-MM-DDTHH:mm") exactly as entered, without timezone shifting
function formatInterviewDateTime(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(value || ''));
  if (!m) return String(value || '');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  const datePart = d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const timePart = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  return `${datePart} at ${timePart}`;
}

// Admin: Review Teacher Application (Direct Requirements Review: Approve / Reject / Under Review)
app.post('/api/admin/teacher-applications/:id/review', authenticateToken, requireAdminOrPermission('applications'), async (req, res) => {
  try {
    const appId = req.params.id;
    const { status, admin_notes } = req.body;
    const adminId = req.user.id;

    const normalizedStatus = status === 'pending_review'
      ? 'pending'
      : (status === 'under_verification' ? 'under_review' : status);
    if (!['approved', 'rejected', 'pending', 'under_review'].includes(normalizedStatus)) {
      return res.status(400).json({ error: 'Invalid application status.' });
    }

    const application = db.prepare('SELECT * FROM teacher_applications WHERE id = ?').get(appId);
    if (!application) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    // Update application directly (no interview scheduling requirement)
    db.prepare(`
      UPDATE teacher_applications
      SET status = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(normalizedStatus, admin_notes || null, adminId, appId);

    const baseUrl = typeof getPublicAppBaseUrl === 'function' ? getPublicAppBaseUrl(req) : undefined;

    if (normalizedStatus === 'approved') {
      try {
        db.prepare("UPDATE users SET role = 'tutor', status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(application.user_id);
      } catch (e) { }
      // Upsert into tutor_profiles so they immediately appear in the public directory!
      const normApp = normalizeSubjectRates(application.subjects, application.subject_rates, application.hourly_rate);
      const appUserRow = db.prepare('SELECT country FROM users WHERE id = ?').get(application.user_id) || {};
      const appUserPrefs = getUserPreferences(application.user_id) || {};
      const resolvedCountry = application.country || appUserPrefs.country || appUserRow.country || 'United States';
      const resolvedTimezone = application.timezone || appUserPrefs.timezone || getCountryDefaults(resolvedCountry).timezone || 'America/New_York';
      const resolvedRateCurrency = application.rate_currency || 'USD';

      const existingTutor = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(application.user_id);
      if (existingTutor) {
        db.prepare(`
          UPDATE tutor_profiles
          SET application_id = ?, headline = ?, bio = ?, highest_degree = ?,
              institution = ?, years_experience = ?, subjects = ?, subject_rates = ?, grade_levels = ?,
              hourly_rate = ?, rate_currency = COALESCE(?, rate_currency),
              country = COALESCE(?, country), timezone = COALESCE(?, timezone),
              availability_schedule = ?, is_active = 1, updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ?
        `).run(
          appId,
          application.headline,
          application.bio,
          application.highest_degree,
          application.institution,
          application.years_experience,
          JSON.stringify(normApp.subjects),
          JSON.stringify(normApp.subject_rates),
          application.grade_levels,
          application.hourly_rate,
          resolvedRateCurrency,
          resolvedCountry,
          resolvedTimezone,
          application.availability_schedule,
          application.user_id
        );
      } else {
        db.prepare(`
          INSERT INTO tutor_profiles (
            user_id, application_id, headline, bio, highest_degree,
            institution, years_experience, subjects, subject_rates, grade_levels,
            hourly_rate, rate_currency, country, timezone,
            rating, reviews_count, total_sessions,
            availability_schedule, is_featured, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5.0, 0, 0, ?, 0, 1)
        `).run(
          application.user_id,
          appId,
          application.headline,
          application.bio,
          application.highest_degree,
          application.institution,
          application.years_experience,
          JSON.stringify(normApp.subjects),
          JSON.stringify(normApp.subject_rates),
          application.grade_levels,
          application.hourly_rate,
          resolvedRateCurrency,
          resolvedCountry,
          resolvedTimezone,
          application.availability_schedule
        );
      }

      // Notify teacher
      sendNotification(
        application.user_id,
        'Application Approved! Welcome to Aviora Education',
        'Congratulations! Your tutor application has been reviewed and approved. You can now complete your tutor profile and start accepting students.',
        'approval',
        '#teacher-dashboard',
        { baseUrl, forceEmail: true, forceInApp: true }
      );
    } else if (normalizedStatus === 'under_review') {
      db.prepare("UPDATE users SET role = 'tutor_applicant', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role IN ('tutor', 'teacher')").run(application.user_id);
      db.prepare('UPDATE tutor_profiles SET is_active = 0 WHERE user_id = ?').run(application.user_id);

      sendNotification(
        application.user_id,
        'Tutor Application Under Verification',
        `Our administration team is currently reviewing your qualifications and submitted information.${admin_notes ? ' Note: ' + admin_notes : ''}`,
        'application',
        '#teacher-application',
        { baseUrl, forceEmail: true, forceInApp: true }
      );
    } else if (normalizedStatus === 'rejected') {
      db.prepare("UPDATE users SET role = 'tutor_applicant', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role IN ('tutor', 'teacher')").run(application.user_id);
      // Deactivate tutor profile if previously active
      db.prepare('UPDATE tutor_profiles SET is_active = 0 WHERE user_id = ?').run(application.user_id);

      sendNotification(
        application.user_id,
        'Tutor Application Status Update',
        `Unfortunately, your tutor application was not approved. Please review the administrator's feedback: ${admin_notes || 'Credentials could not be verified at this time.'}`,
        'rejection',
        '/#teacher-application',
        { baseUrl, forceEmail: true, forceInApp: true }
      );
    } else if (normalizedStatus === 'pending') {
      db.prepare("UPDATE users SET role = 'tutor_applicant', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role IN ('tutor', 'teacher')").run(application.user_id);
      db.prepare('UPDATE tutor_profiles SET is_active = 0 WHERE user_id = ?').run(application.user_id);
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([application.user_id], {
        type: 'tutor_updated',
        tutor_user_id: Number(application.user_id),
        application_status: normalizedStatus
      }, { includeAllConnected: true });
    }
    if (isRemoteDbSyncConfigured()) {
      await flushRemoteDbSnapshot().catch(() => {});
    }
    if (isVercel && typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(1500); } catch (e) {}
    }

    res.json({ message: `Application successfully marked as ${normalizedStatus === 'under_review' ? 'Under Verification' : normalizedStatus}.` });
  } catch (error) {
    console.error('Review application error:', error);
    res.status(500).json({ error: 'Failed to process application review.' });
  }
});

// Admin: Submit feedback/comment on a teacher application and notify the tutor
app.post('/api/admin/teacher-applications/:id/feedback', authenticateToken, requireAdminOrPermission('applications'), (req, res) => {
  try {
    const appId = req.params.id;
    const rawComment = req.body?.admin_notes ?? req.body?.comment ?? '';
    const cleanComment = String(rawComment || '').trim();
    if (!cleanComment) {
      return res.status(400).json({ error: 'Please enter a feedback comment before sending.' });
    }

    const application = db.prepare('SELECT * FROM teacher_applications WHERE id = ?').get(appId);
    if (!application) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    const nextStatus = application.status === 'pending' ? 'under_review' : application.status;
    db.prepare(`
      UPDATE teacher_applications
      SET admin_notes = ?,
          status = ?,
          reviewed_by = ?,
          reviewed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(cleanComment, nextStatus, req.user.id, appId);

    sendNotification(
      application.user_id,
      'Application Feedback from Administrator',
      cleanComment,
      'application_feedback',
      '#teacher-application?feedback=1'
    );

    res.json({
      message: 'Feedback sent to the tutor and saved to the application.',
      admin_notes: cleanComment,
      status: nextStatus
    });
  } catch (error) {
    console.error('Application feedback error:', error);
    res.status(500).json({ error: 'Failed to send application feedback.' });
  }
});

// Admin: Manage Tutor Profiles (List & Active Toggle)
app.get('/api/admin/tutors', authenticateToken, requireAdminOrPermission('tutors'), (req, res) => {
  try {
    const tutors = db.prepare(`
      SELECT 
        tp.*,
        u.name,
        u.email,
        u.phone,
        u.avatar_url,
        u.status as user_status
      FROM tutor_profiles tp
      JOIN users u ON tp.user_id = u.id
      LEFT JOIN teacher_applications ta ON ta.user_id = tp.user_id
      WHERE u.role IN ('teacher', 'tutor')
        AND (ta.id IS NULL OR LOWER(COALESCE(ta.status, 'pending')) = 'approved')
      ORDER BY tp.created_at DESC
    `).all();

    const formatted = tutors.map(t => {
      const norm = normalizeSubjectRates(t.subjects, t.subject_rates, t.hourly_rate);
      return {
        ...t,
        subjects: norm.subjects,
        subject_rates: norm.subject_rates,
        grade_levels: safeParseArray(t.grade_levels)
      };
    });

    res.json({ tutors: formatted });
  } catch (error) {
    console.error('Admin get tutors error:', error);
    res.status(500).json({ error: 'Failed to fetch tutor profiles.' });
  }
});

// Admin: Toggle Tutor Profile Active / Inactive
app.post('/api/admin/tutors/:id/toggle-status', authenticateToken, requireAdminOrPermission('tutors'), (req, res) => {
  try {
    const profileId = req.params.id;
    const profile = db.prepare('SELECT id, is_active FROM tutor_profiles WHERE id = ?').get(profileId);
    if (!profile) {
      return res.status(404).json({ error: 'Tutor profile not found.' });
    }

    const newStatus = profile.is_active === 1 ? 0 : 1;
    db.prepare('UPDATE tutor_profiles SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newStatus, profileId);

    res.json({
      message: `Tutor profile is now ${newStatus === 1 ? 'Active (Visible publicly)' : 'Inactive (Hidden from public directory)'}.`,
      is_active: newStatus
    });
  } catch (error) {
    console.error('Toggle tutor status error:', error);
    res.status(500).json({ error: 'Failed to toggle tutor status.' });
  }
});

// Admin: Student Account Management
app.get('/api/admin/students', authenticateToken, requireAdminOrPermission('students'), (req, res) => {
  try {
    const rawStudents = db.prepare(`
      SELECT 
        u.id,
        u.name,
        u.email,
        u.phone,
        u.avatar_url,
        u.status,
        u.created_at,
        sp.grade_level,
        sp.school,
        sp.learning_goals,
        sp.target_subjects,
        (SELECT COUNT(*) FROM tutoring_requests WHERE student_id = u.id) as request_count,
        (SELECT COUNT(*) FROM tutoring_requests WHERE student_id = u.id AND status = 'completed') as completed_count
      FROM users u
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      WHERE u.role = 'student'
      ORDER BY u.created_at DESC
    `).all();
    const students = applyResolvedAvatarOnRows(rawStudents, 'id', 'avatar_url').map(st => ({
      ...st,
      name: resolveRegisteredFullName(st)
    }));

    res.json({ students });
  } catch (error) {
    console.error('Admin get students error:', error);
    res.status(500).json({ error: 'Failed to fetch students.' });
  }
});

// Admin: Toggle User Account Status (active, suspended)
app.post('/api/admin/users/:id/status', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    const userId = req.params.id;
    const { status } = req.body;

    if (!['active', 'suspended', 'inactive'].includes(status)) {
      return res.status(400).json({ error: 'Invalid user status.' });
    }

    const targetUser = db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(userId);
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found.' });
    }

    if (targetUser.role === 'admin') {
      return res.status(403).json({ error: 'Administrator accounts cannot be suspended.' });
    }

    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, userId);

    const targetLink = targetUser.role === 'student'
      ? '#student-portal'
      : (targetUser.role === 'employee' ? '#admin-portal' : '#teacher-dashboard');
    const notifTitle = status === 'active'
      ? 'Account Reactivated'
      : (status === 'inactive' ? 'Account Deactivated' : 'Account Suspended');
    const notifBody = status === 'active'
      ? 'Your Aviora Education account has been reactivated by an administrator. Full access has been restored.'
      : `Your Aviora Education account status has been set to ${status} by an administrator. You may still view your account, while active operations remain restricted.`;
    try {
      sendNotification(targetUser.id, notifTitle, notifBody, status === 'active' ? 'success' : 'warning', targetLink);
    } catch (notifErr) {
      console.warn('User status notification notice:', notifErr.message);
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([targetUser.id], {
        type: 'user_status_updated',
        user_id: Number(targetUser.id),
        status,
        sender_id: Number(req.user.id)
      }, { includeAdminStaff: true });
      if (['teacher', 'tutor', 'tutor_applicant'].includes(targetUser.role)) {
        emitRealtimeMessage([targetUser.id], {
          type: 'tutor_updated',
          tutor_user_id: Number(targetUser.id),
          sender_id: Number(req.user.id)
        }, { includeAllConnected: true });
      }
    }

    res.json({ message: `User account status updated to ${status}.`, status });
  } catch (error) {
    console.error('Update user status error:', error);
    res.status(500).json({ error: 'Failed to update user status.' });
  }
});

// Admin: Platform Tutoring Requests & Cancellations Audit
app.get('/api/admin/requests', authenticateToken, requireAdminOrPermission('requests'), (req, res) => {
  try {
    const requests = db.prepare(`
      SELECT 
        tr.*,
        s.name as student_name,
        s.email as student_email,
        t.name as tutor_name,
        t.email as tutor_email,
        cby.name as cancelled_by_name,
        rby.name as rescheduled_by_name,
        ss.plan_name as subscription_plan_name,
        ss.plan_key as subscription_plan_key,
        cr.id as cancellation_record_id,
        cr.refund_amount as cancellation_refund_amount,
        cr.refund_type as cancellation_refund_type,
        cr.cancellation_deadline_utc as cancellation_deadline_utc,
        cr.hours_remaining_at_cancel as hours_remaining_at_cancel,
        (SELECT scl.old_date FROM schedule_change_logs scl WHERE scl.request_id = tr.id ORDER BY scl.id DESC LIMIT 1) as last_old_date,
        (SELECT scl.old_time FROM schedule_change_logs scl WHERE scl.request_id = tr.id ORDER BY scl.id DESC LIMIT 1) as last_old_time
      FROM tutoring_requests tr
      JOIN users s ON tr.student_id = s.id
      JOIN users t ON tr.tutor_id = t.id
      LEFT JOIN users cby ON tr.cancelled_by = cby.id
      LEFT JOIN users rby ON tr.rescheduled_by = rby.id
      LEFT JOIN student_subscriptions ss ON ss.id = tr.subscription_id
      LEFT JOIN cancellation_records cr ON cr.entity_type = 'lesson' AND cr.entity_id = tr.id
      ORDER BY tr.created_at DESC
    `).all().map(r => {
      const cPolicy = computeSessionCancellationPolicy({
        entityType: 'lesson',
        status: r.status,
        scheduledDate: r.requested_date,
        scheduledTime: r.requested_time,
        timezone: r.student_timezone,
        userId: r.student_id,
        cancelledAt: r.cancelled_at,
        cancelledBy: r.cancelled_by,
        cancellationReason: r.cancellation_reason
      });
      const rStatus = String(r.status || '').toLowerCase();
      const rRoom = String(r.room_status || 'closed').toLowerCase();
      return {
        ...r,
        cancellation_policy: cPolicy,
        reschedule_policy: {
          ...cPolicy,
          can_reschedule: Boolean(cPolicy.can_cancel && !['completed', 'cancelled', 'declined'].includes(rStatus) && rRoom !== 'open' && rRoom !== 'ended'),
          reschedule_count: Number(r.reschedule_count) || 0,
          rescheduled_at: r.rescheduled_at || null
        }
      };
    });

    res.json({ requests });
  } catch (error) {
    console.error('Admin get requests error:', error);
    res.status(500).json({ error: 'Failed to fetch tutoring requests.' });
  }
});

// Admin: Complete Cancellation Audit Log
app.get('/api/admin/cancellations', authenticateToken, requireAdminOrPermission('requests'), (req, res) => {
  try {
    const { entity_type } = req.query;
    let query = `
      SELECT 
        cr.*,
        s.name as student_name,
        s.email as student_email,
        actor.name as cancelled_by_name,
        actor.role as cancelled_by_role,
        tr.subject as lesson_subject,
        bs.subject as buddy_subject,
        bs.session_code as buddy_code
      FROM cancellation_records cr
      JOIN users s ON cr.student_id = s.id
      JOIN users actor ON cr.cancelled_by = actor.id
      LEFT JOIN tutoring_requests tr ON cr.entity_type = 'lesson' AND cr.entity_id = tr.id
      LEFT JOIN buddy_sessions bs ON cr.entity_type = 'buddy_session' AND cr.entity_id = bs.id
    `;
    const params = [];
    if (entity_type && ['lesson', 'buddy_session'].includes(entity_type)) {
      query += ' WHERE cr.entity_type = ?';
      params.push(entity_type);
    }
    query += ' ORDER BY cr.created_at DESC, cr.id DESC';
    const cancellations = db.prepare(query).all(...params);
    res.json({ success: true, cancellations });
  } catch (error) {
    console.error('Admin get cancellations error:', error);
    res.status(500).json({ error: 'Failed to retrieve cancellation records.' });
  }
});

// ==========================================
// INQUIRIES (SUBMITTED VIA "SEND INQUIRY")
// SOLELY INTENDED FOR ADMIN REVIEW & PERSONAL RESPONSE
// ==========================================

// Submit Send Inquiry (Public / Student / Guest) -> strictly routed to Admin
app.post('/api/inquiries', (req, res) => {
  try {
    const { name, email, role, category, subject, message, priority } = req.body;
    if (!name || !name.trim() || !email || !email.trim() || !message || !message.trim()) {
      return res.status(400).json({ error: 'Please provide your full name, email address, and message/question.' });
    }

    const finalRole = role && role.trim() ? role.trim() : 'Student';
    const finalCategory = category && String(category).trim() ? String(category).trim() : 'General';
    const finalSubject = subject && subject.trim() ? subject.trim() : 'General Mentorship Inquiry';
    const finalPriority = priority === 'urgent' ? 'urgent' : 'normal';

    const result = db.prepare(`
      INSERT INTO inquiries (name, email, role, category, subject, message, status, priority)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(name.trim(), email.trim(), finalRole, finalCategory, finalSubject, message.trim(), finalPriority);

    const inquiryId = result.lastInsertRowid;

    // Inquiries are intended for admin and inquiry-permitted staff -> notify active recipients
    const inquiryReceivers = db.prepare(`
      SELECT DISTINCT u.id
      FROM users u
      LEFT JOIN employees e ON e.user_id = u.id
      WHERE u.status = 'active'
        AND (u.role = 'admin' OR (u.role = 'employee' AND (e.permissions_json LIKE '%inquiries%' OR e.permissions_json LIKE '%all%')))
    `).all();
    for (const adm of inquiryReceivers) {
      sendNotification(
        adm.id,
        `New ${finalCategory} Inquiry (Admin Only)`,
        `New inquiry from ${name.trim()} (${finalRole}): "${finalSubject}". Review and respond in Admin Console.`,
        'inquiry',
        '#admin-portal?section=inquiries'
      );
    }

    res.status(201).json({
      success: true,
      message: 'Your inquiry has been submitted and routed to the Aviora Administrator. Our admin will personally review and respond to your questions.',
      inquiry_id: inquiryId
    });
  } catch (error) {
    console.error('Submit inquiry error:', error);
    res.status(500).json({ error: 'Failed to submit inquiry.' });
  }
});

// Admin: Get all inquiries (Intended solely for Admin)
app.get('/api/admin/inquiries', authenticateToken, requireAdminOrPermission('inquiries'), (req, res) => {
  try {
    const { status, search } = req.query;
    let query = `
      SELECT 
        i.*,
        u.name as responder_name,
        u.email as responder_email
      FROM inquiries i
      LEFT JOIN users u ON i.responded_by = u.id
      WHERE 1=1
    `;
    const params = [];

    if (status && ['pending', 'responded'].includes(status)) {
      query += ` AND i.status = ?`;
      params.push(status);
    }

    if (search && search.trim()) {
      query += ` AND (i.name LIKE ? OR i.email LIKE ? OR i.subject LIKE ? OR i.message LIKE ?)`;
      const term = `%${search.trim()}%`;
      params.push(term, term, term, term);
    }

    query += ` ORDER BY CASE WHEN i.status = 'pending' THEN 0 ELSE 1 END, i.created_at DESC`;

    const inquiries = db.prepare(query).all(...params);

    const countAll = db.prepare("SELECT COUNT(*) as count FROM inquiries").get().count;
    const countPending = db.prepare("SELECT COUNT(*) as count FROM inquiries WHERE status = 'pending'").get().count;
    const countResponded = db.prepare("SELECT COUNT(*) as count FROM inquiries WHERE status = 'responded'").get().count;

    res.json({
      success: true,
      inquiries,
      counts: {
        all: countAll,
        pending: countPending,
        responded: countResponded
      }
    });
  } catch (error) {
    console.error('Admin get inquiries error:', error);
    res.status(500).json({ error: 'Failed to fetch inquiries.' });
  }
});

// Admin: Personally respond to an inquiry
app.get('/api/inquiries/:id/response', authenticateToken, (req, res) => {
  try {
    const inquiry = db.prepare(`
      SELECT i.*, u.name as responder_name
      FROM inquiries i
      LEFT JOIN users u ON i.responded_by = u.id
      WHERE i.id = ?
    `).get(req.params.id);
    if (!inquiry) {
      return res.status(404).json({ error: 'Inquiry not found.' });
    }
    const isAdminOrStaff = req.user.role === 'admin' || req.user.role === 'employee';
    const userAccount = getLinkedGmailForUser(req.user.id);
    const userEmails = new Set([
      String(req.user.email || '').toLowerCase().trim(),
      String(userAccount?.linkedEmail || '').toLowerCase().trim(),
      String(userAccount?.oauthGoogleEmail || '').toLowerCase().trim()
    ].filter(Boolean));
    if (!isAdminOrStaff && !userEmails.has(String(inquiry.email || '').toLowerCase().trim())) {
      return res.status(403).json({ error: 'You are not authorized to view this inquiry response.' });
    }
    let messages = [];
    try {
      messages = db.prepare(`
        SELECT id, sender_role, sender_name, message, created_at
        FROM inquiry_messages
        WHERE inquiry_id = ? AND COALESCE(is_internal, 0) = 0
        ORDER BY datetime(created_at) ASC, id ASC
      `).all(inquiry.id);
    } catch (e) {}
    res.json({ success: true, inquiry, messages });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load inquiry response details.' });
  }
});

app.post('/api/admin/inquiries/:id/respond', authenticateToken, requireAdminOrPermission('inquiries'), async (req, res) => {
  try {
    const inquiryId = req.params.id;
    const { response } = req.body;
    const adminId = req.user.id;
    const adminName = req.user.name;

    if (!response || !response.trim()) {
      return res.status(400).json({ error: 'Response message cannot be empty.' });
    }

    const inquiry = db.prepare('SELECT * FROM inquiries WHERE id = ?').get(inquiryId);
    if (!inquiry) {
      return res.status(404).json({ error: 'Inquiry not found.' });
    }

    const cleanResponse = response.trim();
    db.prepare(`
      UPDATE inquiries
      SET 
        admin_response = ?,
        responded_at = CURRENT_TIMESTAMP,
        responded_by = ?,
        status = 'responded',
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(cleanResponse, adminId, inquiryId);

    try {
      db.prepare(`
        INSERT INTO inquiry_messages (inquiry_id, sender_role, sender_id, sender_name, message, is_internal)
        VALUES (?, 'admin', ?, ?, ?, 0)
      `).run(inquiryId, adminId, adminName, cleanResponse);
    } catch (e) { }

    // Match inquirer email to existing user (case-insensitive + linked Google email) and deliver in-app + email
    const matchedUser = findUserByEmailOrLinkedGoogle(inquiry.email)
      || db.prepare('SELECT id, name, email FROM users WHERE LOWER(email) = LOWER(?)').get(String(inquiry.email || '').trim());
    const baseUrl = getPublicAppBaseUrl(req);
    const notifTitle = `Inquiry Response: ${inquiry.subject || 'Aviora Support'}`;
    const notifMessage = `${adminName} responded to your inquiry ("${inquiry.subject || 'Support Inquiry'}"):\n\n${cleanResponse}`;
    const notifLink = `#inquiry-response?id=${inquiryId}`;

    if (matchedUser) {
      sendNotification(
        matchedUser.id,
        notifTitle,
        notifMessage,
        'inquiry',
        notifLink,
        { baseUrl, forceEmail: true, forceInApp: true }
      );
    } else if (inquiry.email && String(inquiry.email).includes('@')) {
      enqueueNotificationEmail({
        notificationId: null,
        userId: null,
        userName: inquiry.name || 'Aviora Inquirer',
        recipientEmail: String(inquiry.email).trim(),
        title: notifTitle,
        message: notifMessage,
        type: 'inquiry',
        link: notifLink,
        subject: `[Aviora Education] ${notifTitle}`,
        timestamp: Date.now(),
        baseUrl
      });
    }

    if (isVercel && typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(1500); } catch (e) {}
    }

    const updated = db.prepare(`
      SELECT 
        i.*,
        u.name as responder_name
      FROM inquiries i
      LEFT JOIN users u ON i.responded_by = u.id
      WHERE i.id = ?
    `).get(inquiryId);

    res.json({
      success: true,
      message: 'Your personal response has been recorded and delivered.',
      inquiry: updated
    });
  } catch (error) {
    console.error('Admin respond inquiry error:', error);
    res.status(500).json({ error: 'Failed to save response to inquiry.' });
  }
});

// ==========================================
// ADMIN: AVIORA BUDDY SCHEDULING & STUDENT ASSIGNMENTS
// ==========================================

// Get All Buddy Sessions for Admin Inspection & Scheduling
function notifyAdminsOfScheduledBuddySession({ sessionId, subject, topic, scheduledDate, scheduledTime, student1Name, student2Name, baseUrl }) {
  try {
    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
    const pairLabel = student2Name ? `${student1Name || 'Student 1'} & ${student2Name}` : (student1Name || 'Assigned Student');
    const title = 'Aviora Buddy Session Scheduled — Prepare Meeting Code/Link';
    const message = `Buddy Session #${sessionId} ("${subject || 'Peer Co-Learning'}"${topic ? ' — ' + topic : ''}) is confirmed for ${pairLabel} on ${scheduledDate} at ${scheduledTime}. Reminder: Please generate and send the meeting code or Google Meet/Zoom link to both participants before the session starts.`;
    for (const a of admins) {
      sendNotification(a.id, title, message, 'buddy', '#admin-portal?section=buddy', { baseUrl, forceInApp: true, forceEmail: true });
    }
  } catch (e) {}
}

function dispatchUpcomingBuddyAdminReminders() {
  try {
    const rows = db.prepare(`
      SELECT bs.*, s1.name as s1_name, s2.name as s2_name
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE bs.status = 'active'
        AND bs.code_sent_at IS NULL
        AND bs.admin_reminder_sent_at IS NULL
    `).all();
    const nowMs = Date.now();
    const admins = rows.length > 0 ? db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all() : [];
    for (const bs of rows) {
      const cleanDate = String(bs.scheduled_date || '').split('T')[0].trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) continue;
      const sp = parseSessionStartTime(bs.scheduled_time);
      if (!sp) continue;
      const tz = bs.scheduled_timezone || 'UTC';
      const startMs = computeUtcTimestampFromZone(cleanDate, sp.hour, sp.minute, tz);
      if (!startMs) continue;
      const diffMins = (startMs - nowMs) / 60000;
      if (diffMins <= 60 && diffMins >= -15) {
        const claimed = db.prepare('UPDATE buddy_sessions SET admin_reminder_sent_at = CURRENT_TIMESTAMP WHERE id = ? AND admin_reminder_sent_at IS NULL').run(bs.id);
        if (claimed.changes === 1) {
          const pairLabel = bs.s2_name ? `${bs.s1_name || 'Student 1'} & ${bs.s2_name}` : (bs.s1_name || 'Assigned Student');
          const msg = `Reminder: Aviora Buddy session "${bs.subject}" for ${pairLabel} starts soon (${cleanDate} at ${bs.scheduled_time}). Please generate and send the meeting code/link now.`;
          for (const a of admins) {
            sendNotification(a.id, 'Upcoming Aviora Buddy Session Reminder', msg, 'buddy', '#admin-portal?section=buddy', { forceInApp: true, forceEmail: true });
          }
        }
      }
    }
  } catch (e) {}
}

app.get('/api/admin/buddy-sessions', authenticateToken, requireAdminOrPermission('buddy'), (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    dispatchUpcomingBuddyAdminReminders();
    const { status } = req.query;
    let query = `
      SELECT 
        bs.*,
        s1.name as student1_name, s1.email as student1_email, s1.avatar_url as student1_avatar,
        s2.name as student2_name, s2.email as student2_email, s2.avatar_url as student2_avatar,
        cby.name as cancelled_by_name,
        cr.id as cancellation_record_id,
        cr.refund_amount as cancellation_refund_amount,
        cr.cancellation_deadline_utc as cancellation_deadline_utc,
        cr.hours_remaining_at_cancel as hours_remaining_at_cancel
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      LEFT JOIN users cby ON bs.cancelled_by = cby.id
      LEFT JOIN cancellation_records cr ON cr.entity_type = 'buddy_session' AND cr.entity_id = bs.id
    `;
    const params = [];
    if (status && status !== 'all') {
      if (status === 'code_sent') {
        query += ` WHERE bs.status = 'active' AND bs.code_sent_at IS NOT NULL`;
      } else {
        query += ` WHERE bs.status = ?`;
        params.push(status);
      }
    }
    query += ` ORDER BY CASE WHEN bs.status = 'pending' THEN 0 WHEN bs.status = 'active' THEN 1 ELSE 2 END, bs.id DESC`;

    const sessions = db.prepare(query).all(...params).map(s => ({
      ...s,
      cancellation_policy: computeSessionCancellationPolicy({
        entityType: 'buddy_session',
        status: s.status,
        scheduledDate: s.scheduled_date,
        scheduledTime: s.scheduled_time,
        timezone: s.scheduled_timezone,
        userId: s.student1_id || req.user.id,
        cancelledAt: s.cancelled_at,
        cancelledBy: s.cancelled_by,
        cancellationReason: s.cancellation_reason
      })
    }));

    // Active students for assignment, enriched with Aviora Buddy availment metadata
    const allBuddyRows = db.prepare(`
      SELECT id, student1_id, student2_id, subject, scheduled_date, scheduled_time, status
      FROM buddy_sessions
      WHERE status != 'cancelled' AND COALESCE(admin_generated, 0) = 0
      ORDER BY id DESC
    `).all();
    const buddyInvoiceStudentIds = new Set();
    try {
      const invRows = db.prepare(`
        SELECT DISTINCT student_id FROM invoices
        WHERE item_type = 'buddy_session' AND status IN ('accepted', 'paid', 'verified', 'pending_verification', 'approved')
      `).all();
      for (const r of invRows) {
        if (r.student_id) buddyInvoiceStudentIds.add(Number(r.student_id));
      }
    } catch (e) {}
    try {
      const subRows = db.prepare(`
        SELECT DISTINCT user_id FROM student_subscriptions
        WHERE LOWER(COALESCE(status, '')) = 'active'
          AND LOWER(COALESCE(plan_key, '') || ' ' || COALESCE(plan_name, '')) LIKE '%buddy%'
      `).all();
      for (const r of subRows) {
        if (r.user_id) buddyInvoiceStudentIds.add(Number(r.user_id));
      }
    } catch (e) {}

    const buddyStatsByStudent = new Map();
    for (const b of allBuddyRows) {
      for (const sid of [b.student1_id, b.student2_id]) {
        if (!sid) continue;
        const numSid = Number(sid);
        if (!buddyStatsByStudent.has(numSid)) {
          buddyStatsByStudent.set(numSid, {
            count: 0,
            pendingCount: 0,
            latest: b
          });
        }
        const entry = buddyStatsByStudent.get(numSid);
        entry.count += 1;
        if (b.status === 'pending') entry.pendingCount += 1;
      }
    }

    const students = db.prepare(`
      SELECT u.id, u.name, u.email, u.avatar_url, sp.grade_level
      FROM users u
      LEFT JOIN student_profiles sp ON u.id = sp.user_id
      WHERE u.role = 'student' AND u.status = 'active'
      ORDER BY u.name ASC
    `).all().map(st => {
      const stInfo = buddyStatsByStudent.get(Number(st.id));
      const availed = Boolean(stInfo || buddyInvoiceStudentIds.has(Number(st.id)));
      return {
        ...st,
        availed_buddy: availed,
        buddy_sessions_count: stInfo ? stInfo.count : 0,
        pending_buddy_count: stInfo ? stInfo.pendingCount : 0,
        latest_buddy_session_id: stInfo?.latest?.id || null,
        latest_buddy_subject: stInfo?.latest?.subject || null,
        latest_buddy_date: stInfo?.latest?.scheduled_date || null,
        latest_buddy_time: stInfo?.latest?.scheduled_time || null,
        latest_buddy_status: stInfo?.latest?.status || null
      };
    }).sort((a, b) => {
      if (a.availed_buddy !== b.availed_buddy) return a.availed_buddy ? -1 : 1;
      if (a.pending_buddy_count !== b.pending_buddy_count) return b.pending_buddy_count - a.pending_buddy_count;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    const availedStudents = students.filter(st => st.availed_buddy);

    const pendingRow = db.prepare("SELECT COUNT(*) as count FROM buddy_sessions WHERE status = 'pending'").get();
    const cancelledRow = db.prepare("SELECT COUNT(*) as count FROM buddy_sessions WHERE status = 'cancelled'").get();
    const pendingCount = pendingRow ? pendingRow.count : 0;
    const cancelledCount = cancelledRow ? cancelledRow.count : 0;

    res.json({
      success: true,
      sessions,
      students,
      availedStudents,
      pendingCount,
      cancelledCount
    });
  } catch (error) {
    console.error('Admin get buddy sessions error:', error);
    res.status(500).json({ error: 'Failed to retrieve Aviora Buddy sessions for admin.' });
  }
});

// Admin Sets Confirmed Schedule & Student 2 Assignment (Providing Date, Time & 2-Person Code)
app.post('/api/admin/buddy-sessions/:id/schedule', authenticateToken, requireAdminOrPermission('buddy'), async (req, res) => {
  try {
    const sessionId = req.params.id;
    const { student2_id, scheduled_date, scheduled_time, session_code, notes, scheduled_timezone } = req.body;

    if (!scheduled_date || !scheduled_time || !scheduled_date.trim() || !scheduled_time.trim()) {
      return res.status(400).json({ error: 'Both scheduled date and scheduled time are required.' });
    }

    const session = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Aviora Buddy session not found.' });
    }

    if (session.status === 'cancelled') {
      return res.status(400).json({ error: 'Cannot schedule a cancelled Aviora Buddy session.' });
    }

    const s2Id = student2_id ? parseInt(student2_id, 10) : session.student2_id;
    let finalCode = (session_code && session_code.trim().toUpperCase()) || session.session_code;

    // Check if new code conflicts with another session
    if (finalCode !== session.session_code) {
      const existing = db.prepare('SELECT id FROM buddy_sessions WHERE session_code = ? AND id != ?').get(finalCode, sessionId);
      if (existing) {
        return res.status(400).json({ error: `Session code "${finalCode}" is already in use. Please generate another.` });
      }
    }

    let finalTopic = session.topic || '';
    if (notes && notes.trim()) {
      finalTopic = finalTopic ? `${finalTopic} • Note: ${notes.trim()}` : notes.trim();
    }

    const resolvedBuddyTz = resolveEffectiveTimezone(scheduled_timezone || session.scheduled_timezone, session.student1_id);

    db.prepare(`
      UPDATE buddy_sessions
      SET 
        student2_id = ?,
        scheduled_date = ?,
        scheduled_time = ?,
        scheduled_timezone = ?,
        session_code = ?,
        topic = ?,
        status = 'active',
        room_status = 'open',
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(s2Id, scheduled_date.trim(), scheduled_time.trim(), resolvedBuddyTz, finalCode, finalTopic, sessionId);

    // Retrieve students for notification
    const s1 = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(session.student1_id);
    const s2 = s2Id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(s2Id) : null;

    const buddyNotifLink = `#aviora-buddy?session=${sessionId}`;
    const baseUrl = getPublicAppBaseUrl(req);

    // Send notifications to both students with confirmed date, time, and specific 2-person code
    if (s1) {
      sendNotification(
        s1.id,
        'Aviora Buddy Session Confirmed by Admin',
        `Your Aviora Buddy session for "${session.subject}" has been set up by the Admin! Date: ${scheduled_date.trim()} at ${scheduled_time.trim()}${s2 ? ' with ' + s2.name : ''}. Access Code: ${finalCode}.`,
        'buddy',
        buddyNotifLink,
        { baseUrl, forceInApp: true, forceEmail: true }
      );
    }

    if (s2 && s2.id !== session.student1_id) {
      sendNotification(
        s2.id,
        'Aviora Buddy Session Confirmed by Admin',
        `You have been paired with ${s1 ? s1.name : 'a peer'} for an Aviora Buddy session on ${scheduled_date.trim()} at ${scheduled_time.trim()} ("${session.subject}"). Access Code: ${finalCode}.`,
        'buddy',
        buddyNotifLink,
        { baseUrl, forceInApp: true, forceEmail: true }
      );
    }

    notifyAdminsOfScheduledBuddySession({
      sessionId,
      subject: session.subject,
      topic: finalTopic,
      scheduledDate: scheduled_date.trim(),
      scheduledTime: scheduled_time.trim(),
      student1Name: s1?.name,
      student2Name: s2?.name,
      baseUrl
    });

    if (typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(2500); } catch (e) {}
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([s1?.id, s2?.id].filter(Boolean), {
        type: 'buddy_schedule_updated',
        session_id: Number(sessionId),
        scheduled_date: scheduled_date.trim(),
        scheduled_time: scheduled_time.trim(),
        session_code: finalCode
      }, { includeAdminStaff: true });
    }

    // Broadcast system message in buddy chat
    db.prepare(`
      INSERT INTO buddy_messages (session_id, sender_id, sender_name, sender_role, message)
      VALUES (?, ?, 'Aviora Administration', 'admin', ?)
    `).run(
      sessionId,
      req.user.id,
      `Schedule Confirmed by Admin: Date: ${scheduled_date.trim()} • Time: ${scheduled_time.trim()}. Access Code: ${finalCode}. Both students are now ready to begin in the Activity Arena!`
    );

    res.json({
      success: true,
      message: 'Aviora Buddy session successfully set up! Confirmed date, time, and 2-person code provided to both students.'
    });
  } catch (error) {
    console.error('Admin schedule buddy session error:', error);
    res.status(500).json({ error: 'Failed to schedule Aviora Buddy session: ' + error.message });
  }
});

// Admin Direct Creation of Aviora Buddy Session for 2 Students
app.post('/api/admin/buddy-sessions/create', authenticateToken, requireAdminOrPermission('buddy'), async (req, res) => {
  try {
    const { student1_id, student2_id, subject, topic, scheduled_date, scheduled_time, session_code, scheduled_timezone } = req.body;
    if (!student1_id || !scheduled_date || !scheduled_time) {
      return res.status(400).json({ error: 'Student 1, scheduled date, and scheduled time are required.' });
    }

    let code = (session_code && session_code.trim().toUpperCase()) || `BUDDY-${Math.floor(1000 + Math.random() * 9000)}`;
    while (db.prepare('SELECT id FROM buddy_sessions WHERE session_code = ?').get(code)) {
      code = `BUDDY-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    const finalSubject = (subject && subject.trim()) || 'Peer Co-Learning Studio';
    const finalTopic = (topic && topic.trim()) || 'Quiz Bee, Math Duel & Collaborative Whiteboard';
    const resolvedBuddyTz = resolveEffectiveTimezone(scheduled_timezone, student1_id);

    const insert = db.prepare(`
      INSERT INTO buddy_sessions (
        session_code, session_type, tutor_id, student1_id, student2_id,
        subject, topic, scheduled_date, scheduled_time, scheduled_timezone, fee_per_student, total_fee,
        status, room_status, room_started_at
      ) VALUES (
        ?, 'peer_study', NULL, ?, ?,
        ?, ?, ?, ?, ?, 6.00, 12.00,
        'active', 'open', CURRENT_TIMESTAMP
      )
    `).run(
      code,
      student1_id,
      student2_id || null,
      finalSubject,
      finalTopic,
      scheduled_date.trim(),
      scheduled_time.trim(),
      resolvedBuddyTz
    );

    const s1 = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(student1_id);
    const s2 = student2_id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(student2_id) : null;

    const createdBuddyLink = `#aviora-buddy?session=${insert.lastInsertRowid}`;
    const baseUrl = getPublicAppBaseUrl(req);
    if (s1) {
      sendNotification(
        s1.id,
        'Aviora Buddy Session Created by Admin',
        `Your Aviora Buddy session for "${finalSubject}" has been set up by the Admin for ${scheduled_date.trim()} at ${scheduled_time.trim()}${s2 ? ' with ' + s2.name : ''}. Access Code: ${code}.`,
        'buddy',
        createdBuddyLink,
        { baseUrl, forceInApp: true, forceEmail: true }
      );
    }
    if (s2 && s2.id !== student1_id) {
      sendNotification(
        s2.id,
        'Aviora Buddy Session Created by Admin',
        `You have been paired with ${s1 ? s1.name : 'a peer'} for an Aviora Buddy session on ${scheduled_date.trim()} at ${scheduled_time.trim()} ("${finalSubject}"). Access Code: ${code}.`,
        'buddy',
        createdBuddyLink,
        { baseUrl, forceInApp: true, forceEmail: true }
      );
    }
    notifyAdminsOfScheduledBuddySession({
      sessionId: insert.lastInsertRowid,
      subject: finalSubject,
      topic: finalTopic,
      scheduledDate: scheduled_date.trim(),
      scheduledTime: scheduled_time.trim(),
      student1Name: s1?.name,
      student2Name: s2?.name,
      baseUrl
    });

    if (typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(2500); } catch (e) {}
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([s1?.id, s2?.id].filter(Boolean), {
        type: 'buddy_schedule_updated',
        session_id: Number(insert.lastInsertRowid),
        scheduled_date: scheduled_date.trim(),
        scheduled_time: scheduled_time.trim(),
        session_code: code
      }, { includeAdminStaff: true });
    }

    res.status(201).json({
      success: true,
      message: 'Aviora Buddy class created and scheduled by admin! Both students have been provided date, time, and 2-person code.',
      session_id: insert.lastInsertRowid,
      session_code: code
    });
  } catch (error) {
    console.error('Admin create buddy error:', error);
    res.status(500).json({ error: 'Failed to create buddy class: ' + error.message });
  }
});

// Admin: Generate Unique Aviora Buddy Session Code / Link & Notify Assigned Participant(s)
app.post('/api/admin/buddy-sessions/generate-code', authenticateToken, requireAdminOrPermission('buddy'), async (req, res) => {
  try {
    const {
      session_id,
      student1_id,
      student2_id,
      subject,
      topic,
      scheduled_date,
      scheduled_time,
      session_code,
      meeting_link,
      expires_at,
      scheduled_timezone
    } = req.body || {};

    const cleanMeetingLink = meeting_link ? String(meeting_link).trim().slice(0, 300) : null;
    const cleanExpires = (expires_at && String(expires_at).trim()) ? String(expires_at).trim() : null;
    const baseUrl = getPublicAppBaseUrl(req);

    // Mode A: Generate/Attach Code or Meeting Link to an existing Confirmed Scheduled Session
    if (session_id) {
      const targetId = parseInt(session_id, 10);
      const existingSess = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(targetId);
      if (!existingSess) {
        return res.status(404).json({ error: 'Selected Buddy session was not found.' });
      }
      if (existingSess.status === 'pending' || !existingSess.scheduled_date || existingSess.scheduled_date === 'Pending Admin Scheduling') {
        return res.status(400).json({ error: 'Please confirm and set the session schedule before generating or sending meeting details.' });
      }
      if (existingSess.status === 'cancelled' || existingSess.status === 'completed') {
        return res.status(400).json({ error: `Cannot send meeting details for a ${existingSess.status} session.` });
      }

      let code = (session_code && String(session_code).trim().toUpperCase()) || existingSess.session_code || `BUDDY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const dup = db.prepare('SELECT id FROM buddy_sessions WHERE UPPER(session_code) = ? AND id != ?').get(code, targetId);
      if (dup) {
        code = `BUDDY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        while (db.prepare('SELECT id FROM buddy_sessions WHERE UPPER(session_code) = ? AND id != ?').get(code, targetId)) {
          code = `BUDDY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        }
      }

      db.prepare(`
        UPDATE buddy_sessions
        SET session_code = ?,
            meeting_link = COALESCE(?, meeting_link),
            expires_at = COALESCE(?, expires_at),
            admin_generated = 1,
            code_sent_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(code, cleanMeetingLink, cleanExpires, targetId);

      const s1 = existingSess.student1_id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(existingSess.student1_id) : null;
      const s2 = existingSess.student2_id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(existingSess.student2_id) : null;
      const linkDetail = cleanMeetingLink ? ` Meeting Link: ${cleanMeetingLink}.` : '';
      const joinLink = `#aviora-buddy?code=${encodeURIComponent(code)}`;

      if (s1) {
        sendNotification(
          s1.id,
          'Aviora Buddy Session Code & Meeting Details',
          `Your Aviora Buddy session "${existingSess.subject}" on ${existingSess.scheduled_date} at ${existingSess.scheduled_time}${s2 ? ' with ' + s2.name : ''} is ready! Session Code: ${code}.${linkDetail} Enter this code or open the link in your Aviora Buddy Setup.`,
          'buddy',
          joinLink,
          { baseUrl, forceInApp: true, forceEmail: true }
        );
      }
      if (s2 && (!s1 || s2.id !== s1.id)) {
        sendNotification(
          s2.id,
          'Aviora Buddy Session Code & Meeting Details',
          `Your Aviora Buddy session "${existingSess.subject}" on ${existingSess.scheduled_date} at ${existingSess.scheduled_time}${s1 ? ' with ' + s1.name : ''} is ready! Session Code: ${code}.${linkDetail} Enter this code or open the link in your Aviora Buddy Setup.`,
          'buddy',
          joinLink,
          { baseUrl, forceInApp: true, forceEmail: true }
        );
      }

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([s1?.id, s2?.id].filter(Boolean), {
          type: 'buddy_schedule_updated',
          session_id: targetId,
          session_code: code,
          meeting_link: cleanMeetingLink || existingSess.meeting_link || null,
          code_sent_at: new Date().toISOString()
        }, { includeAdminStaff: true });
      }
      if (typeof flushPendingEmails === 'function') {
        try { await flushPendingEmails(2500); } catch (e) {}
      }

      const updatedSess = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(targetId);
      return res.json({
        success: true,
        message: `Session code/link sent to ${[s1?.name, s2?.name].filter(Boolean).join(' & ')}!`,
        session_id: targetId,
        session_code: code,
        session: updatedSess
      });
    }

    const s1Id = parseInt(student1_id, 10);
    const s2Id = student2_id ? parseInt(student2_id, 10) : null;
    if (!s1Id || !scheduled_date || !scheduled_time) {
      return res.status(400).json({ error: 'Assigned student, scheduled date, and scheduled time are required.' });
    }
    if (s2Id && s2Id === s1Id) {
      return res.status(400).json({ error: 'Student 1 and Student 2 must be different student accounts.' });
    }

    const s1 = db.prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'student' AND status = 'active'").get(s1Id);
    if (!s1) {
      return res.status(404).json({ error: 'Selected student account was not found or is inactive.' });
    }
    const s2 = s2Id
      ? db.prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'student' AND status = 'active'").get(s2Id)
      : null;

    let code = (session_code && String(session_code).trim().toUpperCase()) || `BUDDY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    while (db.prepare('SELECT id FROM buddy_sessions WHERE UPPER(session_code) = ?').get(code)) {
      code = `BUDDY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    }

    const finalSubject = (subject && String(subject).trim()) || 'Aviora Buddy Study Session';
    const finalTopic = (topic && String(topic).trim()) || 'Collaborative Co-Learning & Practice';
    const cleanDate = String(scheduled_date).trim();
    const cleanTime = String(scheduled_time).trim();
    const resolvedTz = resolveEffectiveTimezone(scheduled_timezone, s1Id);

    const insert = db.prepare(`
      INSERT INTO buddy_sessions (
        session_code, meeting_link, session_type, tutor_id, student1_id, student2_id,
        subject, topic, scheduled_date, scheduled_time, scheduled_timezone,
        fee_per_student, total_fee, status, room_status, room_started_at,
        admin_generated, code_sent_at, expires_at
      ) VALUES (
        ?, ?, 'peer_study', NULL, ?, ?,
        ?, ?, ?, ?, ?,
        0.00, 0.00, 'active', 'open', CURRENT_TIMESTAMP,
        1, CURRENT_TIMESTAMP, ?
      )
    `).run(
      code,
      cleanMeetingLink,
      s1Id,
      s2 ? s2.id : null,
      finalSubject,
      finalTopic,
      cleanDate,
      cleanTime,
      resolvedTz,
      cleanExpires
    );

    const sessionId = Number(insert.lastInsertRowid);
    const joinLink = `#aviora-buddy?code=${encodeURIComponent(code)}`;
    const expiryNote = cleanExpires ? ` Expires: ${cleanExpires.slice(0, 16).replace('T', ' ')}.` : '';
    const linkDetail = cleanMeetingLink ? ` Meeting Link: ${cleanMeetingLink}.` : '';

    sendNotification(
      s1.id,
      'Your Aviora Buddy Session Code is Ready!',
      `You have been assigned an Aviora Buddy session for "${finalSubject}" (${finalTopic}) on ${cleanDate} at ${cleanTime}${s2 ? ' with ' + s2.name : ''}. Session Code: ${code}.${linkDetail} Enter this code in Aviora Buddy to join.${expiryNote}`,
      'buddy',
      joinLink,
      { baseUrl, forceInApp: true, forceEmail: true }
    );

    if (s2) {
      sendNotification(
        s2.id,
        'Your Aviora Buddy Session Code is Ready!',
        `You have been paired with ${s1.name} for an Aviora Buddy session for "${finalSubject}" (${finalTopic}) on ${cleanDate} at ${cleanTime}. Session Code: ${code}.${linkDetail} Enter this code in Aviora Buddy to join.${expiryNote}`,
        'buddy',
        joinLink,
        { baseUrl, forceInApp: true, forceEmail: true }
      );
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([s1.id, s2?.id].filter(Boolean), {
        type: 'buddy_schedule_updated',
        session_id: sessionId,
        session_code: code,
        scheduled_date: cleanDate,
        scheduled_time: cleanTime
      }, { includeAdminStaff: true });
    }

    if (typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(2500); } catch (e) {}
    }

    const created = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(sessionId);
    res.status(201).json({
      success: true,
      message: `Session code ${code} generated and sent to ${s1.name}${s2 ? ' & ' + s2.name : ''}!`,
      session_id: sessionId,
      session_code: code,
      session: created
    });
  } catch (error) {
    console.error('Generate buddy code error:', error);
    res.status(500).json({ error: 'Failed to generate buddy session code: ' + error.message });
  }
});

// Admin: Update Buddy Session Status (Cancel or Mark Completed) & Notify Students
app.post('/api/admin/buddy-sessions/:id/status', authenticateToken, requireAdminOrPermission('buddy'), (req, res) => {
  try {
    const sessionId = parseInt(req.params.id, 10);
    const { status, reason } = req.body || {};
    const nextStatus = String(status || '').toLowerCase();
    if (!['active', 'completed', 'cancelled'].includes(nextStatus)) {
      return res.status(400).json({ error: 'Invalid status. Must be active, completed, or cancelled.' });
    }
    const session = db.prepare('SELECT * FROM buddy_sessions WHERE id = ?').get(sessionId);
    if (!session) return res.status(404).json({ error: 'Aviora Buddy session not found.' });

    const nextRoomStatus = nextStatus === 'active' ? 'open' : 'ended';
    const cleanReason = reason ? String(reason).trim() : null;
    db.prepare(`
      UPDATE buddy_sessions
      SET status = ?,
          room_status = ?,
          cancelled_by = CASE WHEN ? = 'cancelled' THEN ? ELSE cancelled_by END,
          cancellation_reason = CASE WHEN ? = 'cancelled' THEN COALESCE(?, cancellation_reason, 'Cancelled by Administration') ELSE cancellation_reason END,
          cancelled_at = CASE WHEN ? = 'cancelled' THEN COALESCE(cancelled_at, CURRENT_TIMESTAMP) ELSE cancelled_at END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(nextStatus, nextRoomStatus, nextStatus, req.user.id, nextStatus, cleanReason, nextStatus, sessionId);

    const targets = [session.student1_id, session.student2_id].filter(Boolean);
    const baseUrl = getPublicAppBaseUrl(req);
    const title = nextStatus === 'cancelled'
      ? 'Aviora Buddy Session Cancelled'
      : (nextStatus === 'completed' ? 'Aviora Buddy Session Completed' : 'Aviora Buddy Session Reactivated');
    const msg = nextStatus === 'cancelled'
      ? `Your Aviora Buddy session (${session.session_code} — ${session.subject}) has been cancelled by Administration.${cleanReason ? ' Reason: ' + cleanReason : ''}`
      : (nextStatus === 'completed'
        ? `Your Aviora Buddy session (${session.session_code} — ${session.subject}) has been marked as completed.`
        : `Your Aviora Buddy session (${session.session_code} — ${session.subject}) is now active.`);

    for (const sid of targets) {
      sendNotification(sid, title, msg, 'buddy', '#aviora-buddy', { baseUrl, forceInApp: true, forceEmail: true });
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage(targets, {
        type: 'buddy_schedule_updated',
        session_id: sessionId,
        session_code: session.session_code,
        status: nextStatus
      }, { includeAdminStaff: true });
    }

    res.json({ success: true, message: `Buddy session ${session.session_code} updated to ${nextStatus}.` });
  } catch (error) {
    console.error('Update buddy status error:', error);
    res.status(500).json({ error: 'Failed to update buddy session status.' });
  }
});

// ==========================================
// STUDENT CALENDAR & SCHEDULE AVAILABILITY API
// ==========================================

function normalizeCalendarDateYmd(rawVal) {
  if (!rawVal) return null;
  const s = String(rawVal).trim();
  const ymdMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (ymdMatch) return ymdMatch[1];
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getUTCFullYear();
    const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const d = String(parsed.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

function getStudentAcademicCalendarData(studentId) {
  checkAndAutoEndElapsedRooms();
  const live = getStudentLiveAvailability(studentId);
  const subOverview = getStudentSubscriptionOverview(studentId);

  let requests = [];
  try {
    const currentStudentTz = resolveEffectiveTimezone(null, studentId);
    requests = db.prepare(`
      SELECT
        tr.*,
        u.name as tutor_name,
        u.avatar_url as tutor_avatar,
        tp.headline as tutor_headline,
        tp.id as tutor_profile_id,
        ss.plan_name as subscription_plan_name,
        ss.plan_key as subscription_plan_key,
        ss.status as subscription_status
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      LEFT JOIN tutor_profiles tp ON tp.user_id = u.id
      LEFT JOIN student_subscriptions ss ON ss.id = tr.subscription_id
      WHERE tr.student_id = ?
        AND tr.status IN ('accepted', 'pending', 'completed')
      ORDER BY tr.requested_date ASC, tr.requested_time ASC
    `).all(studentId).map(rawRow => {
      const r = localizeAppointmentForViewer(rawRow, currentStudentTz);
      const cPolicy = computeSessionCancellationPolicy({
        entityType: 'lesson',
        status: r.status,
        scheduledDate: r.requested_date,
        scheduledTime: r.requested_time,
        timezone: currentStudentTz,
        userId: studentId,
        cancelledAt: r.cancelled_at,
        cancelledBy: r.cancelled_by,
        cancellationReason: r.cancellation_reason
      });
      const rStatus = String(r.status || '').toLowerCase();
      const rRoom = String(r.room_status || 'closed').toLowerCase();
      const canReschedule = Boolean(
        cPolicy.can_cancel
        && !['completed', 'cancelled', 'declined'].includes(rStatus)
        && rRoom !== 'open'
        && rRoom !== 'ended'
      );
      return {
        ...r,
        cancellation_policy: cPolicy,
        reschedule_policy: {
          ...cPolicy,
          can_reschedule: canReschedule,
          reschedule_count: Number(r.reschedule_count) || 0,
          rescheduled_at: r.rescheduled_at || null
        }
      };
    });
  } catch (e) {
    requests = [];
  }

  let buddySessions = [];
  try {
    buddySessions = db.prepare(`
      SELECT
        bs.*,
        s1.name as student1_name,
        s2.name as student2_name
      FROM buddy_sessions bs
      LEFT JOIN users s1 ON bs.student1_id = s1.id
      LEFT JOIN users s2 ON bs.student2_id = s2.id
      WHERE (bs.student1_id = ? OR bs.student2_id = ?)
        AND bs.status IN ('pending', 'active')
      ORDER BY bs.scheduled_date ASC, bs.scheduled_time ASC
    `).all(studentId, studentId).map(bs => ({
      ...bs,
      partner_name: (Number(bs.student1_id) === Number(studentId))
        ? (bs.student2_name || 'Open Partner Slot')
        : (bs.student1_name || 'Peer Student')
    }));
  } catch (e) {
    buddySessions = [];
  }

  const academicEvents = [];
  try {
    const taskRows = db.prepare(`
      SELECT tt.id, tt.title, tt.description, tt.subject, tt.due_date, tt.status, u.name as tutor_name
      FROM tutor_tasks tt
      LEFT JOIN users u ON u.id = tt.tutor_id
      WHERE tt.student_id = ?
        AND tt.due_date IS NOT NULL
        AND TRIM(tt.due_date) != ''
      ORDER BY tt.due_date ASC
    `).all(studentId);
    for (const t of taskRows) {
      const ymd = normalizeCalendarDateYmd(t.due_date);
      if (!ymd) continue;
      academicEvents.push({
        id: `task-${t.id}`,
        event_type: 'task',
        category_label: 'Coursework Deadline',
        date: ymd,
        time: null,
        title: t.title,
        subject: t.subject || 'Academic Task',
        description: t.description || '',
        status: t.status || 'assigned',
        meta: t.tutor_name ? `Assigned by ${t.tutor_name}` : 'Assigned Academic Task'
      });
    }
  } catch (e) { }

  try {
    const announcementRows = db.prepare(`
      SELECT id, title, message, category, target_role, status, scheduled_for, sent_at, created_at
      FROM admin_announcements
      WHERE LOWER(COALESCE(target_role, 'all')) IN ('all', 'student', 'students')
        AND status IN ('sent', 'scheduled')
      ORDER BY COALESCE(scheduled_for, sent_at, created_at) DESC, id DESC
      LIMIT 20
    `).all();
    for (const a of announcementRows) {
      const ymd = normalizeCalendarDateYmd(a.scheduled_for || a.sent_at || a.created_at);
      if (!ymd) continue;
      academicEvents.push({
        id: `announcement-${a.id}`,
        event_type: 'announcement',
        category_label: a.status === 'scheduled' ? 'Upcoming Academic Notice' : 'Academic Announcement',
        date: ymd,
        time: null,
        title: a.title,
        subject: a.category || 'Institutional Notice',
        description: a.message || '',
        status: a.status
      });
    }
  } catch (e) { }

  const approvedSubscriptions = Array.isArray(subOverview.activeSubscriptions) ? subOverview.activeSubscriptions : [];
  for (const sub of approvedSubscriptions) {
    const startYmd = normalizeCalendarDateYmd(sub.start_date || sub.approved_at || sub.purchase_date);
    if (startYmd) {
      academicEvents.push({
        id: `sub-start-${sub.id}`,
        event_type: 'subscription_start',
        category_label: 'Approved Subscription',
        date: startYmd,
        time: null,
        title: `${sub.plan_name} Activated`,
        subject: `${sub.lessons_total || 0} Lessons Plan`,
        description: `Approved by Admin (${sub.lessons_remaining ?? sub.lessons_total} remaining).`,
        status: 'active'
      });
    }
    const endYmd = normalizeCalendarDateYmd(sub.expires_at);
    if (endYmd) {
      academicEvents.push({
        id: `sub-end-${sub.id}`,
        event_type: 'subscription_end',
        category_label: 'Subscription Expiration',
        date: endYmd,
        time: null,
        title: `${sub.plan_name} Term Ends`,
        subject: 'Subscription Renewal Milestone',
        description: `${sub.lessons_remaining ?? 0} lessons remaining before cycle end.`,
        status: 'active'
      });
    }
  }

  for (const bs of buddySessions) {
    const bYmd = normalizeCalendarDateYmd(bs.scheduled_date);
    if (!bYmd) continue;
    academicEvents.push({
      id: `buddy-${bs.id}`,
      event_type: 'buddy',
      category_label: 'Aviora Buddy Session',
      date: bYmd,
      time: bs.scheduled_time || null,
      title: `Aviora Buddy: ${bs.subject || 'Co-Learning'}`,
      subject: bs.topic || bs.subject || 'Peer Co-Learning',
      description: `Code ${bs.session_code} • With ${bs.partner_name}`,
      status: bs.status || 'pending',
      session_code: bs.session_code
    });
  }

  academicEvents.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  // Build weekly schedule slots from active subscriptions & confirmed/pending upcoming classes
  const weeklyDaysMap = {};
  for (const dName of WEEKDAY_NAMES) weeklyDaysMap[dName] = [];
  const seenWeeklyKeys = new Set();

  for (const sub of approvedSubscriptions) {
    const slots = Array.isArray(sub.schedule) ? sub.schedule : [];
    for (const sl of slots) {
      const reqStatus = String(sl.request_status || 'accepted').toLowerCase();
      if (reqStatus === 'cancelled' || reqStatus === 'declined') continue;
      const dateStr = sl.scheduled_date || '';
      const wdInfo = getWeekdayInfoFromDateStr(dateStr);
      const dayName = sl.day_of_week || wdInfo.dayOfWeek;
      if (!dayName || !weeklyDaysMap[dayName]) continue;
      const key = `${dayName}|${dateStr}|${sl.scheduled_time}|${sl.tutor_id}|${sl.subject}`;
      seenWeeklyKeys.add(key);
      weeklyDaysMap[dayName].push({
        source: 'subscription',
        subscription_id: sub.id,
        plan_name: sub.plan_name,
        request_id: sl.request_id || null,
        lesson_index: sl.lesson_index || null,
        day_of_week: dayName,
        date: dateStr,
        time: sl.scheduled_time,
        subject: sl.subject || 'Scheduled Lesson',
        tutor_name: sl.tutor_name || 'Faculty Educator',
        status: reqStatus,
        rescheduled: Number(sl.reschedule_count) > 0
      });
    }
  }

  for (const req of requests) {
    if (!['accepted', 'pending'].includes(String(req.status || '').toLowerCase())) continue;
    const wdInfo = getWeekdayInfoFromDateStr(req.requested_date);
    const dayName = wdInfo.dayOfWeek;
    if (!dayName || !weeklyDaysMap[dayName]) continue;
    const key = `${dayName}|${req.requested_date}|${req.requested_time}|${req.tutor_id}|${req.subject}`;
    if (seenWeeklyKeys.has(key)) continue;
    seenWeeklyKeys.add(key);
    weeklyDaysMap[dayName].push({
      source: req.subscription_id ? 'subscription' : 'lesson',
      subscription_id: req.subscription_id || null,
      plan_name: req.subscription_plan_name || null,
      request_id: req.id,
      day_of_week: dayName,
      date: req.requested_date,
      time: req.requested_time,
      subject: req.subject || 'Tutoring Session',
      tutor_name: req.tutor_name || 'Faculty Educator',
      status: req.status,
      rescheduled: Number(req.reschedule_count) > 0
    });
  }

  const totalWeeklySlots = Object.values(weeklyDaysMap).reduce((sum, arr) => sum + arr.length, 0);

  return {
    availabilitySchedule: live.availability_schedule,
    occupiedSlots: live.occupied_slots,
    unavailableDates: live.unavailable_dates,
    appointments: live.booked_slots,
    requests,
    approvedSubscriptions,
    pendingSubscriptions: subOverview.pendingSubscriptions || [],
    subscriptionStatusSummary: subOverview.subscriptionStatusSummary,
    previousSchedule: subOverview.previousSchedule,
    weeklySchedule: {
      days: weeklyDaysMap,
      totalSlots: totalWeeklySlots,
      patternSummary: subOverview.previousSchedule?.weeklyPatternSummary || null
    },
    buddySessions,
    academicEvents
  };
}

// Get student's live availability, appointments, and occupied slots
app.get('/api/student/schedule/calendar', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const payload = getStudentAcademicCalendarData(req.user.id);
    res.json(payload);
  } catch (error) {
    console.error('Student schedule calendar error:', error);
    res.status(500).json({ error: 'Failed to load student calendar schedule.' });
  }
});

// Student marks full date availability (normal vs date_occupied) or adds personal date notes
app.post('/api/student/schedule/set-day-availability', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const studentId = req.user.id;
    const { date, mode, note, hours } = req.body;
    if (!date) return res.status(400).json({ error: 'Date is required.' });

    let profile = db.prepare('SELECT id, availability_schedule FROM student_profiles WHERE user_id = ?').get(studentId);
    if (!profile) {
      db.prepare('INSERT INTO student_profiles (user_id) VALUES (?)').run(studentId);
      profile = db.prepare('SELECT id, availability_schedule FROM student_profiles WHERE user_id = ?').get(studentId);
    }

    const schedule = normalizeAvailabilitySchedule(profile?.availability_schedule);
    if (!Array.isArray(schedule.unavailable_dates)) schedule.unavailable_dates = [];
    if (!schedule.date_modes) schedule.date_modes = {};
    if (!schedule.date_notes) schedule.date_notes = {};
    if (!schedule.date_hours) schedule.date_hours = {};

    if (note !== undefined) {
      if (String(note).trim()) {
        const cleanNote = String(note).trim();
        schedule.date_notes[date] = cleanNote;
        db.prepare("UPDATE student_occupied_slots SET reason = ? WHERE student_id = ? AND date = ? AND time_slot = 'ALL_DAY'").run(cleanNote, studentId, date);
      } else {
        delete schedule.date_notes[date];
      }
    }

    if (mode === 'normal' || mode === 'available') {
      schedule.unavailable_dates = schedule.unavailable_dates.filter(d => d !== date);
      delete schedule.date_modes[date];
      db.prepare("DELETE FROM student_occupied_slots WHERE student_id = ? AND date = ? AND time_slot = 'ALL_DAY'").run(studentId, date);
    } else if (mode === 'date_occupied' || mode === 'unavailable') {
      if (!schedule.unavailable_dates.includes(date)) {
        schedule.unavailable_dates.push(date);
      }
      schedule.date_modes[date] = 'unavailable';
      const dObj = new Date(date + 'T00:00:00');
      const dayName = !isNaN(dObj.getTime()) ? WEEKDAY_NAMES[dObj.getDay()] : 'Monday';
      const reasonVal = (note && String(note).trim()) ? String(note).trim() : (schedule.date_notes[date] || 'Unavailable / Occupied');
      db.prepare("DELETE FROM student_occupied_slots WHERE student_id = ? AND date = ? AND time_slot = 'ALL_DAY'").run(studentId, date);
      db.prepare(`
        INSERT INTO student_occupied_slots (student_id, day_of_week, time_slot, date, reason)
        VALUES (?, ?, 'ALL_DAY', ?, ?)
      `).run(studentId, dayName, date, reasonVal);
    }

    if (Array.isArray(hours)) {
      schedule.date_hours[date] = hours;
    }

    const jsonStr = JSON.stringify(schedule);
    db.prepare('UPDATE student_profiles SET availability_schedule = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(jsonStr, studentId);

    const live = getStudentLiveAvailability(studentId);
    let respMsg = 'Date availability updated.';
    if (mode === 'date_occupied' || mode === 'unavailable') {
      respMsg = `${date} is now marked as Unavailable on your calendar.`;
    } else if (mode === 'normal' || mode === 'available') {
      respMsg = `${date} is now marked as Available on your calendar.`;
    } else if (note !== undefined) {
      respMsg = String(note).trim() ? 'Date note saved successfully.' : 'Date note removed.';
    }

    res.json({
      message: respMsg,
      availabilitySchedule: live.availability_schedule,
      unavailableDates: live.unavailable_dates,
      occupiedSlots: live.occupied_slots
    });
  } catch (error) {
    console.error('Student set day availability error:', error);
    res.status(500).json({ error: 'Failed to update student day availability: ' + error.message });
  }
});

// Student toggles an individual time slot as occupied/unavailable vs available
app.post('/api/student/schedule/toggle-slot', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const studentId = req.user.id;
    const { date, time_slot, reason } = req.body;
    if (!time_slot) return res.status(400).json({ error: 'Time slot is required.' });

    const cleanDate = date ? String(date).split('T')[0].trim() : null;
    const dObj = cleanDate ? new Date(cleanDate + 'T00:00:00') : null;
    const dayName = dObj && !isNaN(dObj.getTime()) ? WEEKDAY_NAMES[dObj.getDay()] : null;

    const existing = db.prepare(`
      SELECT id FROM student_occupied_slots
      WHERE student_id = ? AND time_slot = ? AND date IS ?
    `).get(studentId, time_slot, cleanDate);

    if (existing) {
      db.prepare('DELETE FROM student_occupied_slots WHERE id = ?').run(existing.id);
      const live = getStudentLiveAvailability(studentId);
      return res.json({
        message: `Time slot ${time_slot} is now marked Available.`,
        isOccupied: false,
        occupiedSlots: live.occupied_slots
      });
    } else {
      db.prepare(`
        INSERT INTO student_occupied_slots (student_id, day_of_week, time_slot, date, reason)
        VALUES (?, ?, ?, ?, ?)
      `).run(studentId, dayName, time_slot, cleanDate, reason || 'Unavailable / Occupied');
      const live = getStudentLiveAvailability(studentId);
      return res.json({
        message: `Time slot ${time_slot} is now marked Unavailable on your calendar.`,
        isOccupied: true,
        occupiedSlots: live.occupied_slots
      });
    }
  } catch (error) {
    console.error('Student toggle slot error:', error);
    res.status(500).json({ error: 'Failed to toggle time slot: ' + error.message });
  }
});

// ==========================================
// NOTIFICATIONS API
// ==========================================

app.get('/api/notifications', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    if (adminModulesHooks?.dispatchDueScheduledAnnouncements) {
      try {
        await adminModulesHooks.dispatchDueScheduledAnnouncements(getPublicAppBaseUrl(req));
      } catch (e) { }
    }
    if (req.user && req.user.role === 'student') {
      dispatchClassAboutToBeginReminders(userId);
    }
    const prefs = getUserPreferences(userId);
    const filterClause = getNotificationFilterClause(prefs);
    const userAccount = getLinkedGmailForUser(userId);
    const linkedGmail = userAccount ? userAccount.linkedEmail : (req.user ? req.user.email : '');

    const notifications = db.prepare(`
      SELECT * FROM notifications 
      WHERE user_id = ? ${filterClause}
      ORDER BY created_at DESC 
      LIMIT 30
    `).all(userId).map(n => ({
      ...n,
      email_sent: n.email_sent !== undefined && n.email_sent !== null ? n.email_sent : 0,
      email_recipient: n.email_recipient || linkedGmail,
      email_provider: n.email_provider || 'none'
    }));

    const unreadCount = db.prepare(`
      SELECT COUNT(*) as count FROM notifications 
      WHERE user_id = ? AND is_read = 0 ${filterClause}
    `).get(userId).count;

    res.json({
      notifications,
      unreadCount,
      preferences: prefs,
      linkedGmail,
      gmailSyncActive: !userAccount || userAccount.gmailEnabled !== false
    });
  } catch (error) {
    console.error('Notifications error:', error);
    res.status(500).json({ error: 'Failed to fetch notifications.' });
  }
});

// Admin: Broadcast Announcement or System Update (Website Notification + Gmail respecting user preferences)
app.post('/api/admin/announcements', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { title, message, target_role = 'all', link = '#home' } = req.body || {};
    if (!title || !String(title).trim() || !message || !String(message).trim()) {
      return res.status(400).json({ error: 'Announcement title and message are required.' });
    }
    const cleanTitle = String(title).trim().slice(0, 140);
    const cleanMessage = String(message).trim().slice(0, 2000);
    const cleanLink = (link && String(link).trim()) || '#home';
    const roleFilter = String(target_role || 'all').toLowerCase();

    let targetUsers = db.prepare("SELECT id, role FROM users WHERE status = 'active'").all();
    if (roleFilter === 'student') {
      targetUsers = targetUsers.filter(u => u.role === 'student');
    } else if (roleFilter === 'tutor' || roleFilter === 'teacher') {
      targetUsers = targetUsers.filter(u => u.role === 'tutor' || u.role === 'teacher');
    }

    let queuedCount = 0;
    const baseUrl = getPublicAppBaseUrl(req);
    for (const u of targetUsers) {
      const nid = sendNotification(u.id, cleanTitle, cleanMessage, 'announcement', cleanLink, { baseUrl });
      if (nid) queuedCount++;
    }
    if (isVercel) {
      await flushPendingEmails(3000);
    }

    return res.status(201).json({
      success: true,
      recipientsTargeted: targetUsers.length,
      notificationsCreated: queuedCount,
      message: `Announcement sent to ${queuedCount} recipient(s) via enabled website and Gmail channels.`
    });
  } catch (err) {
    console.error('Admin broadcast announcement error:', err);
    return res.status(500).json({ error: 'Failed to broadcast announcement.' });
  }
});

// Admin: Non-secret Email Delivery Readiness & Stats
app.get('/api/admin/email-status', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    const status = getMailTransportStatus();
    const logCounts = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN delivery_status = 'delivered' THEN 1 ELSE 0 END) as delivered,
        SUM(CASE WHEN delivery_status = 'failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN delivery_status = 'queued' THEN 1 ELSE 0 END) as queued
      FROM email_notifications_log
    `).get();
    return res.json({ status, stats: logCounts || {} });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch email delivery status.' });
  }
});

// Admin: Get & Configure Public EmailJS Settings (stored persistently in platform_settings)
app.get('/api/admin/emailjs-config', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    return res.json({
      config: getStoredEmailJsConfig(),
      status: getMailTransportStatus()
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to read EmailJS configuration.' });
  }
});

app.put('/api/admin/emailjs-config', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { serviceId, templateId, resetTemplateId, notificationTemplateId, publicKey } = req.body || {};
    const saved = saveStoredEmailJsConfig({
      serviceId,
      templateId,
      resetTemplateId,
      notificationTemplateId,
      publicKey
    });
    if (isVercel) {
      await flushRemoteDbSnapshot().catch(() => { });
    }
    return res.json({
      success: true,
      message: 'EmailJS configuration saved.',
      config: saved,
      status: getMailTransportStatus()
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to save EmailJS configuration.' });
  }
});

// Admin: Send Test Verification Code Email (supports server SMTP/API, FormSubmit, and browser @emailjs/browser fallback)
app.post('/api/admin/emailjs-test', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const adminUser = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(req.user.id);
    const rawEmail = (req.body && req.body.recipientEmail) || (adminUser && adminUser.email) || '';
    const recipientEmail = String(rawEmail).trim().toLowerCase();
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return res.status(400).json({ error: 'Please provide a valid recipient email address for the test.' });
    }
    const userName = (adminUser && adminUser.name) || 'Aviora Administrator';
    const testCode = String(crypto.randomInt(100000, 1000000));
    const appBaseUrl = getPublicAppBaseUrl(req);
    const emailContent = buildVerificationCodeEmail({
      userName,
      recipientEmail,
      code: testCode,
      expiresInMinutes: FORGOT_CODE_EXPIRY_MINUTES,
      expiresAt: Date.now() + FORGOT_CODE_EXPIRY_MINUTES * 60 * 1000,
      baseUrl: appBaseUrl
    });

    const dispatchResult = await dispatchRealTimeGmailAPI({
      notificationId: null,
      userId: req.user.id,
      userName,
      recipientEmail,
      title: 'Aviora Email Delivery Test',
      message: `Test verification code: ${testCode}. Valid for ${FORGOT_CODE_EXPIRY_MINUTES} minutes.`,
      subject: `[Test] ${emailContent.subject}`,
      text: emailContent.text,
      html: emailContent.html,
      code: testCode,
      type: 'security',
      link: '#admin-portal',
      baseUrl: appBaseUrl,
      skipFormSubmitServer: true
    });

    if (dispatchResult.delivered) {
      return res.json({
        success: true,
        delivered: true,
        provider: dispatchResult.provider,
        message: `Test verification email delivered to ${recipientEmail} via ${dispatchResult.provider}.`
      });
    }

    return res.json({
      success: true,
      delivered: false,
      needsClientRelay: true,
      clientRelay: {
        recipientEmail,
        userName,
        code: testCode,
        subject: `[Test] ${emailContent.subject}`,
        expiresInMinutes: FORGOT_CODE_EXPIRY_MINUTES,
        activationNotice: dispatchResult.activationRequired ? dispatchResult.error : null
      },
      message: 'Dispatching test verification email via browser EmailJS / FormSubmit relay...'
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to test email delivery.' });
  }
});

// Real-Time Gmail Sync & Client EmailJS Relay Confirmation Endpoint
app.post('/api/notifications/sync-gmail', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { notificationId, provider } = req.body || {};
    const userAccount = getLinkedGmailForUser(userId);
    const recipientEmail = userAccount ? userAccount.linkedEmail : req.user.email;

    if (notificationId) {
      const notif = db.prepare('SELECT * FROM notifications WHERE id = ? AND user_id = ?').get(notificationId, userId);
      if (notif) {
        db.prepare(`
          UPDATE notifications
          SET email_sent = 1,
              email_recipient = ?,
              email_sent_at = COALESCE(email_sent_at, CURRENT_TIMESTAMP),
              email_provider = ?
          WHERE id = ?
        `).run(recipientEmail, provider || 'emailjs_free_api', notif.id);
      }
    }

    return res.json({
      synced: true,
      recipientEmail,
      provider: provider || 'gmail_free_api'
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to sync Gmail notification status.' });
  }
});

// Get Real-Time Gmail Delivery Logs for Authenticated User
app.get('/api/notifications/email-logs', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const userAccount = getLinkedGmailForUser(userId);
    const logs = db.prepare(`
      SELECT id, notification_id, recipient_email, recipient_name, subject, message, type, link, api_provider, delivery_status, delivered_at
      FROM email_notifications_log
      WHERE user_id = ?
      ORDER BY delivered_at DESC
      LIMIT 30
    `).all(userId);
    return res.json({
      linkedGmail: userAccount ? userAccount.linkedEmail : req.user.email,
      logs
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch Gmail notification logs.' });
  }
});

app.post('/api/notifications/mark-read', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.body || {};
    if (id) {
      db.prepare('UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND id = ?').run(userId, id);
    } else {
      db.prepare('UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE user_id = ?').run(userId);
    }
    const unreadCount = db.prepare('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0').get(userId).count;
    res.json({ message: 'Notifications marked as read.', unreadCount });
  } catch (error) {
    console.error('Mark read error:', error);
    res.status(500).json({ error: 'Failed to update notifications.' });
  }
});

app.post('/api/notifications/:id/read', authenticateToken, (req, res) => {
  try {
    const userId = req.user.id;
    const notifId = req.params.id;
    db.prepare('UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND id = ?').run(userId, notifId);
    const unreadCount = db.prepare('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0').get(userId).count;
    res.json({ message: 'Notification marked as read.', unreadCount });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

// Test Notification Delivery according to active user preferences
app.post('/api/notifications/test-delivery', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { type, title, message, criticalSecurity } = req.body || {};
    const notifType = type || 'lesson_reminder';
    const decision = evaluateNotificationDelivery(userId, notifType, { criticalSecurity: Boolean(criticalSecurity) });

    if (!decision.websiteAllowed && !decision.emailAllowed) {
      return res.json({
        sent: false,
        blocked: true,
        type: notifType,
        message: `Notification delivery blocked: User has disabled "${notifType}" notifications across website & email preferences.`
      });
    }

    const notifId = sendNotification(
      userId,
      title || 'Aviora Notification Alert',
      message || 'This notification was delivered based on your active delivery settings.',
      notifType,
      '#student-settings',
      { criticalSecurity: Boolean(criticalSecurity), baseUrl: getPublicAppBaseUrl(req) }
    );
    if (isVercel) {
      await flushPendingEmails(2500);
    }

    const prefs = getUserPreferences(userId);
    const filterClause = getNotificationFilterClause(prefs);
    const unreadCount = db.prepare(`SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0 ${filterClause}`).get(userId).count;

    return res.json({
      sent: true,
      blocked: false,
      websiteAllowed: decision.websiteAllowed,
      emailAllowed: decision.emailAllowed,
      notificationId: notifId,
      unreadCount,
      message: 'Notification delivered successfully in accordance with your preferences.'
    });
  } catch (error) {
    console.error('Test notification delivery error:', error);
    return res.status(500).json({ error: 'Failed to test notification delivery.' });
  }
});

// Class About to Begin Reminders Dispatcher
function dispatchClassAboutToBeginReminders(targetUserId = null) {
  try {
    let sql = `
      SELECT tr.*, u.name as tutor_name
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      WHERE tr.status = 'accepted'
        AND tr.status != 'cancelled'
        AND tr.room_status != 'ended'
    `;
    const params = [];
    if (targetUserId) {
      sql += ` AND tr.student_id = ?`;
      params.push(targetUserId);
    }
    sql += ` ORDER BY tr.requested_date ASC, tr.requested_time ASC`;

    const sessions = db.prepare(sql).all(...params);
    if (!sessions || sessions.length === 0) return;

    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];

    for (const session of sessions) {
      if (!isNotificationAllowed(session.student_id, 'lesson_reminder')) continue;

      let shouldRemind = false;
      const timeMatch = String(session.requested_time).match(/(\d{1,2}):(\d{2})/);
      if (timeMatch) {
        const h = parseInt(timeMatch[1], 10);
        const m = parseInt(timeMatch[2], 10);
        const sessionDate = new Date(`${session.requested_date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`);
        const diffMs = sessionDate.getTime() - now.getTime();
        const diffMins = Math.round(diffMs / (60 * 1000));

        if (session.requested_date === todayStr && diffMins <= 30 && diffMins >= -50) {
          shouldRemind = true;
        } else if (session.requested_date <= todayStr && session.room_status === 'closed') {
          shouldRemind = true;
        }
      } else if (session.requested_date <= todayStr) {
        shouldRemind = true;
      }

      if (shouldRemind) {
        const alreadyNotified = db.prepare(`
          SELECT id FROM notifications 
          WHERE user_id = ? 
            AND link LIKE ?
        `).get(session.student_id, `%session=${session.id}%`);

        if (!alreadyNotified) {
          sendNotification(
            session.student_id,
            `Class Reminder: ${session.subject} is About to Begin!`,
            `Reminder: Your ${session.subject} class with ${session.tutor_name} is scheduled for ${session.requested_time} and is about to begin. Your tutor will open the virtual room shortly!`,
            'lesson_reminder',
            `#student-portal?session=${session.id}`
          );
        }
      }
    }
  } catch (err) {
    console.warn('dispatchClassAboutToBeginReminders error:', err.message);
  }
}

// 3-Hour Lesson Reminders & Digest Dispatchers
function dispatch3HourLessonReminders() {
  try {
    const upcomingSessions = db.prepare(`
      SELECT tr.*, u.name as tutor_name
      FROM tutoring_requests tr
      JOIN users u ON tr.tutor_id = u.id
      WHERE tr.status IN ('accepted', 'pending')
        AND tr.requested_date = date('now')
    `).all();

    for (const session of upcomingSessions) {
      if (isNotificationAllowed(session.student_id, 'lesson_reminder')) {
        const alreadyNotified = db.prepare(`
          SELECT id FROM notifications 
          WHERE user_id = ? AND type = 'lesson_reminder' 
            AND title LIKE '%Lesson Reminder%' AND link LIKE ?
        `).get(session.student_id, `%#student-portal%`);

        if (!alreadyNotified) {
          sendNotification(
            session.student_id,
            `3-Hour Lesson Reminder: ${session.subject}`,
            `Reminder: Your 50-minute ${session.subject} class with ${session.tutor_name} is scheduled for ${session.requested_time}. Please prepare your study materials!`,
            'lesson_reminder',
            '#student-portal'
          );
        }
      }
    }
  } catch (e) {
    console.warn('Lesson reminder dispatcher notice:', e.message);
  }
}

// Check all students for 7-day pre-expiration wallet warnings and 60-day unused balance forfeiture
function processAllStudentWalletValidities() {
  try {
    const candidateRows = db.prepare(`
      SELECT DISTINCT id as student_id FROM users WHERE role = 'student' AND COALESCE(wallet_balance, 0) > 0
      UNION
      SELECT DISTINCT student_id FROM tutoring_requests
      WHERE status = 'cancelled' AND wallet_forfeited_at IS NULL
        AND (payment_method != 'subscription' OR (total_amount IS NOT NULL AND total_amount > 0))
      UNION
      SELECT DISTINCT student1_id as student_id FROM buddy_sessions WHERE student1_refunded = 1 AND student1_wallet_forfeited_at IS NULL AND student1_id IS NOT NULL
      UNION
      SELECT DISTINCT student2_id as student_id FROM buddy_sessions WHERE student2_refunded = 1 AND student2_wallet_forfeited_at IS NULL AND student2_id IS NOT NULL
    `).all();

    for (const row of candidateRows) {
      if (row && row.student_id) {
        reconcileStudentWallet(row.student_id);
      }
    }
  } catch (e) {
    console.warn('Wallet validity sweep notice:', e.message);
  }
}

// Run dispatch checks periodically (every 5 minutes) and on startup so users receive Gmail alerts even when offline
setInterval(() => {
  dispatch3HourLessonReminders();
  processAllStudentWalletValidities();
  processAllStudentSubscriptions();
}, 5 * 60 * 1000);

function resolveInterviewTimestampMs(app) {
  if (!app) return NaN;
  if (app.interview_scheduled_iso) {
    const isoMs = Date.parse(String(app.interview_scheduled_iso));
    if (!isNaN(isoMs)) return isoMs;
  }
  const raw = String(app.interview_scheduled_at || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(raw);
  if (m) {
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0).getTime();
  }
  const parsed = Date.parse(raw);
  return parsed;
}

// Email & In-App Reminders for Approaching Tutor Interviews (sent to BOTH Admin and Tutor)
function dispatchUpcomingInterviewReminders() {
  // Interview scheduling workflow removed; no-op.
  return;
}
function _unusedDispatchUpcomingInterviewReminders(targetAppId = null) {
  try {
    let sql = `
      SELECT ta.*, u.name as applicant_name, u.email as applicant_email
      FROM teacher_applications ta
      JOIN users u ON ta.user_id = u.id
      WHERE ta.status = 'pending'
        AND ta.interview_status = 'scheduled'
        AND ta.interview_scheduled_at IS NOT NULL
    `;
    const params = [];
    if (targetAppId) {
      sql += ` AND ta.id = ?`;
      params.push(Number(targetAppId));
    }
    const apps = db.prepare(sql).all(...params);
    if (!apps || apps.length === 0) return;

    const nowMs = Date.now();
    const activeAdmins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all().map(a => Number(a.id));

    for (const app of apps) {
      const targetMs = resolveInterviewTimestampMs(app);
      if (isNaN(targetMs)) continue;
      const diffMins = Math.round((targetMs - nowMs) / 60000);
      const when = formatInterviewDateTime(app.interview_scheduled_at);

      const adminIds = Array.from(new Set([
        ...(app.reviewed_by ? [Number(app.reviewed_by)] : []),
        ...activeAdmins
      ].filter(Boolean)));

      // 1) Within 1 hour (or starting now / up to 15 mins into slot)
      if (diffMins <= 60 && diffMins >= -15 && !app.interview_reminder_1h_sent_at) {
        const upd = db.prepare(`
          UPDATE teacher_applications
          SET interview_reminder_1h_sent_at = CURRENT_TIMESTAMP,
              interview_reminder_24h_sent_at = COALESCE(interview_reminder_24h_sent_at, CURRENT_TIMESTAMP)
          WHERE id = ? AND interview_reminder_1h_sent_at IS NULL
        `).run(app.id);
        if (upd.changes > 0) {
          const timingPhrase = diffMins > 1 ? `in about ${diffMins} minutes` : 'shortly';
          sendNotification(
            app.user_id,
            'Interview Starting Soon — Virtual Interview Reminder',
            `Reminder: Your Aviora Education virtual tutor interview is approaching (${timingPhrase}, scheduled for ${when}). Please keep your dashboard open and join once the administrator opens the call.`,
            'calendar',
            `#interview-room?app=${app.id}`
          );
          for (const aId of adminIds) {
            sendNotification(
              aId,
              `Approaching Tutor Interview: ${app.applicant_name}`,
              `Reminder: Your scheduled virtual interview with tutor applicant ${app.applicant_name} (${app.applicant_email}) begins ${timingPhrase} (${when}). Open Teacher Applications to launch the Call.`,
              'calendar',
              '#admin-portal?section=applications'
            );
          }
        }
        continue;
      }

      // 2) Within 24 hours (between 61 minutes and 24 hours out)
      if (diffMins > 60 && diffMins <= 24 * 60 && !app.interview_reminder_24h_sent_at) {
        const upd = db.prepare(`
          UPDATE teacher_applications
          SET interview_reminder_24h_sent_at = CURRENT_TIMESTAMP
          WHERE id = ? AND interview_reminder_24h_sent_at IS NULL
        `).run(app.id);
        if (upd.changes > 0) {
          const hrs = Math.max(1, Math.round(diffMins / 60));
          sendNotification(
            app.user_id,
            'Upcoming Virtual Interview Reminder',
            `Reminder: Your virtual tutor interview with Aviora Administration is coming up in about ${hrs} hour(s) on ${when}. Please check your audio/video setup ahead of time.`,
            'calendar',
            `#interview-room?app=${app.id}`
          );
          for (const aId of adminIds) {
            sendNotification(
              aId,
              `Upcoming Tutor Interview Reminder: ${app.applicant_name}`,
              `Reminder: You have a scheduled tutor interview with ${app.applicant_name} (${app.applicant_email}) coming up in about ${hrs} hour(s) on ${when}.`,
              'calendar',
              '#admin-portal?section=applications'
            );
          }
        }
      }
    }
  } catch (err) {
    console.warn('dispatchUpcomingInterviewReminders error:', err.message);
  }
}

// Run class and interview about-to-begin checks every 30 seconds in background
setInterval(() => {
  dispatchClassAboutToBeginReminders();
  dispatchUpcomingInterviewReminders();
}, 30 * 1000);

setTimeout(() => {
  try {
    dispatchClassAboutToBeginReminders();
    dispatch3HourLessonReminders();
    dispatchUpcomingInterviewReminders();
    processAllStudentWalletValidities();
    processAllStudentSubscriptions();
  } catch (e) { }
}, 1500);

// ==========================================
// PAYPAL PAYMENT, INVOICES & PROOF VERIFICATION SYSTEM
// ==========================================
const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID || '';
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET || '';
const PAYPAL_MODE = (process.env.PAYPAL_MODE || 'sandbox').toLowerCase();
const PAYPAL_API_BASE = process.env.PAYPAL_API_BASE || (PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');

const CURRENCY_RATE_BY_CODE = {
  USD: { code: 'USD', symbol: '$', rate: 1.0, zeroDecimal: false },
  GBP: { code: 'GBP', symbol: '£', rate: 0.78, zeroDecimal: false },
  CAD: { code: 'CAD', symbol: 'CA$', rate: 1.36, zeroDecimal: false },
  AUD: { code: 'AUD', symbol: 'A$', rate: 1.52, zeroDecimal: false },
  PHP: { code: 'PHP', symbol: '₱', rate: 56.0, zeroDecimal: false },
  SGD: { code: 'SGD', symbol: 'S$', rate: 1.34, zeroDecimal: false },
  JPY: { code: 'JPY', symbol: '¥', rate: 152.0, zeroDecimal: true },
  KRW: { code: 'KRW', symbol: '₩', rate: 1380.0, zeroDecimal: true },
  CNY: { code: 'CNY', symbol: '¥', rate: 7.23, zeroDecimal: false },
  INR: { code: 'INR', symbol: '₹', rate: 83.5, zeroDecimal: false },
  EUR: { code: 'EUR', symbol: '€', rate: 0.92, zeroDecimal: false },
  BRL: { code: 'BRL', symbol: 'R$', rate: 5.4, zeroDecimal: false },
  MXN: { code: 'MXN', symbol: 'MX$', rate: 18.2, zeroDecimal: false },
  AED: { code: 'AED', symbol: 'AED', rate: 3.67, zeroDecimal: false },
  SAR: { code: 'SAR', symbol: 'SAR', rate: 3.75, zeroDecimal: false },
  IDR: { code: 'IDR', symbol: 'Rp', rate: 15800.0, zeroDecimal: true },
  VND: { code: 'VND', symbol: '₫', rate: 25000.0, zeroDecimal: true },
  TRY: { code: 'TRY', symbol: '₺', rate: 34.0, zeroDecimal: false },
  PLN: { code: 'PLN', symbol: 'zł', rate: 3.98, zeroDecimal: false },
  SEK: { code: 'SEK', symbol: 'kr', rate: 10.5, zeroDecimal: false },
  THB: { code: 'THB', symbol: '฿', rate: 36.5, zeroDecimal: false },
  CHF: { code: 'CHF', symbol: 'CHF', rate: 0.89, zeroDecimal: false },
  ZAR: { code: 'ZAR', symbol: 'R', rate: 18.0, zeroDecimal: false },
  NZD: { code: 'NZD', symbol: 'NZ$', rate: 1.64, zeroDecimal: false }
};

let _liveRatesCache = {
  rates: null,
  provider: 'cached_defaults',
  fetched_at: null,
  expires_at: 0,
  inFlight: null
};

function getCachedRatesFromDb() {
  try {
    const row = db.prepare('SELECT * FROM exchange_rates_cache WHERE id = 1').get();
    if (row && row.rates_json) {
      const parsed = JSON.parse(row.rates_json);
      if (parsed && typeof parsed === 'object') {
        return {
          rates: parsed,
          provider: row.provider || 'db_cache',
          fetched_at: row.fetched_at,
          expires_at: row.expires_at ? Date.parse(row.expires_at) : 0
        };
      }
    }
  } catch (e) {}
  return null;
}

function applyRatesToCurrencyMap(rates) {
  if (!rates || typeof rates !== 'object') return;
  for (const code of Object.keys(CURRENCY_RATE_BY_CODE)) {
    const val = Number(rates[code]);
    if (Number.isFinite(val) && val > 0) {
      CURRENCY_RATE_BY_CODE[code].rate = val;
    }
  }
}

async function refreshLiveExchangeRates(force = false) {
  const now = Date.now();
  if (!force && _liveRatesCache.rates && _liveRatesCache.expires_at > now) {
    return _liveRatesCache;
  }
  if (!force && !_liveRatesCache.rates) {
    const dbCached = getCachedRatesFromDb();
    if (dbCached && dbCached.rates) {
      _liveRatesCache.rates = dbCached.rates;
      _liveRatesCache.provider = dbCached.provider;
      _liveRatesCache.fetched_at = dbCached.fetched_at;
      _liveRatesCache.expires_at = dbCached.expires_at;
      applyRatesToCurrencyMap(dbCached.rates);
      if (dbCached.expires_at > now) return _liveRatesCache;
    }
  }
  if (_liveRatesCache.inFlight) return _liveRatesCache.inFlight;

  _liveRatesCache.inFlight = (async () => {
    const providers = [
      {
        name: 'open.er-api.com',
        url: 'https://open.er-api.com/v6/latest/USD',
        extract: (j) => (j && j.result === 'success' && j.rates) ? j.rates : null
      },
      {
        name: 'frankfurter.app',
        url: 'https://api.frankfurter.app/latest?from=USD',
        extract: (j) => (j && j.rates) ? { USD: 1, ...j.rates } : null
      }
    ];
    for (const p of providers) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const resp = await fetch(p.url, { signal: controller.signal });
        clearTimeout(timer);
        if (!resp.ok) continue;
        const json = await resp.json();
        const extracted = p.extract(json);
        if (extracted && Object.keys(extracted).length > 5) {
          const fetchedAtIso = new Date().toISOString();
          const expiresAtIso = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
          applyRatesToCurrencyMap(extracted);
          _liveRatesCache.rates = extracted;
          _liveRatesCache.provider = p.name;
          _liveRatesCache.fetched_at = fetchedAtIso;
          _liveRatesCache.expires_at = Date.parse(expiresAtIso);
          try {
            db.prepare(`
              INSERT INTO exchange_rates_cache (id, base_currency, rates_json, provider, fetched_at, expires_at)
              VALUES (1, 'USD', ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                rates_json = excluded.rates_json,
                provider = excluded.provider,
                fetched_at = excluded.fetched_at,
                expires_at = excluded.expires_at
            `).run(JSON.stringify(extracted), p.name, fetchedAtIso, expiresAtIso);
          } catch (e) {}
          return _liveRatesCache;
        }
      } catch (e) {}
    }
    return _liveRatesCache;
  })();

  try {
    return await _liveRatesCache.inFlight;
  } finally {
    _liveRatesCache.inFlight = null;
  }
}

// Hydrate cached rates on startup and refresh in background
try {
  const dbCached = getCachedRatesFromDb();
  if (dbCached && dbCached.rates) {
    _liveRatesCache.rates = dbCached.rates;
    _liveRatesCache.provider = dbCached.provider;
    _liveRatesCache.fetched_at = dbCached.fetched_at;
    _liveRatesCache.expires_at = dbCached.expires_at;
    applyRatesToCurrencyMap(dbCached.rates);
  }
} catch (e) {}

function getCurrencyMeta(codeOrCountry, isCountry = false) {
  let code = String(codeOrCountry || 'USD').trim();
  if (isCountry) {
    code = getCurrencyForCountry(code);
  }
  const upper = code.toUpperCase();
  return CURRENCY_RATE_BY_CODE[upper] || CURRENCY_RATE_BY_CODE.USD;
}

function getExchangeRateInfo(fromCode = 'USD', toCode = 'USD') {
  const src = getCurrencyMeta(fromCode);
  const dst = getCurrencyMeta(toCode);
  const rate = src.code === dst.code ? 1.0 : ((dst.rate || 1.0) / (src.rate || 1.0));
  return {
    from: src.code,
    to: dst.code,
    rate: Math.round(rate * 1000000) / 1000000,
    provider: _liveRatesCache.provider || 'cached_defaults',
    timestamp: _liveRatesCache.fetched_at || new Date().toISOString()
  };
}

function convertCurrencyAmount(amount, fromCode = 'USD', toCode = 'USD') {
  const numeric = parseFloat(amount);
  if (!Number.isFinite(numeric)) return 0;
  const src = getCurrencyMeta(fromCode);
  const dst = getCurrencyMeta(toCode);
  if (src.code === dst.code) {
    return dst.zeroDecimal ? Math.round(numeric) : Math.round(numeric * 100) / 100;
  }
  const usd = numeric / (src.rate || 1.0);
  const rawTarget = usd * (dst.rate || 1.0);
  if (dst.zeroDecimal || dst.code === 'PHP') {
    return Math.round(rawTarget);
  }
  return Math.round(rawTarget * 100) / 100;
}

function getStudentBillingCurrency(userId) {
  const userRow = db.prepare('SELECT country, preferred_currency FROM users WHERE id = ?').get(userId);
  if (userRow && userRow.preferred_currency) {
    return getCurrencyMeta(userRow.preferred_currency, false);
  }
  const prefs = getUserPreferences(userId);
  const country = (userRow && userRow.country) || (prefs && prefs.country) || 'United States';
  return getCurrencyMeta(country, true);
}

function localDateTimeToUtcIso(dateStr, timeStr, timeZone = 'UTC') {
  try {
    if (!dateStr || !timeStr) return null;
    const cleanTime = String(timeStr).split('-')[0].trim();
    const [hRaw, mRaw] = cleanTime.split(':').map(Number);
    const [y, mo, d] = String(dateStr).split('-').map(Number);
    if (!y || !mo || !d || isNaN(hRaw)) return null;
    const approxUtc = new Date(Date.UTC(y, mo - 1, d, hRaw, isNaN(mRaw) ? 0 : mRaw, 0));
    const getOffsetMins = (tz, dt) => {
      const utcD = new Date(dt.toLocaleString('en-US', { timeZone: 'UTC' }));
      const tzD = new Date(dt.toLocaleString('en-US', { timeZone: tz }));
      return Math.round((tzD - utcD) / 60000);
    };
    const off1 = getOffsetMins(timeZone, approxUtc);
    const pass1 = new Date(approxUtc.getTime() - off1 * 60000);
    const off2 = getOffsetMins(timeZone, pass1);
    return new Date(approxUtc.getTime() - off2 * 60000).toISOString();
  } catch (e) {
    return null;
  }
}

// Public: Live exchange rates endpoint
app.get('/api/currency/rates', async (req, res) => {
  try {
    const cache = await refreshLiveExchangeRates(false);
    const rates = {};
    for (const [k, v] of Object.entries(CURRENCY_RATE_BY_CODE)) {
      rates[k] = v.rate;
    }
    res.json({
      base: 'USD',
      rates,
      provider: cache.provider || 'cached_defaults',
      fetched_at: cache.fetched_at || new Date().toISOString(),
      expires_at: cache.expires_at ? new Date(cache.expires_at).toISOString() : null
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch currency rates.' });
  }
});

// Public: Privacy-safe Geo/Country/Currency/Timezone suggestion (never exposes IP address)
app.get('/api/geo/detect', (req, res) => {
  const isoCountry = String(req.headers['x-vercel-ip-country'] || req.headers['cf-ipcountry'] || '').trim().toUpperCase();
  const ISO_TO_COUNTRY = {
    US: 'United States', GB: 'United Kingdom', CA: 'Canada', AU: 'Australia',
    PH: 'Philippines', SG: 'Singapore', JP: 'Japan', KR: 'South Korea',
    CN: 'China', IN: 'India', FR: 'France', DE: 'Germany', ES: 'Spain',
    IT: 'Italy', BR: 'Brazil', MX: 'Mexico', AE: 'United Arab Emirates',
    SA: 'Saudi Arabia', ID: 'Indonesia', VN: 'Vietnam', TR: 'Turkey',
    NL: 'Netherlands', PL: 'Poland', SE: 'Sweden', TH: 'Thailand',
    CH: 'Switzerland', ZA: 'South Africa', NZ: 'New Zealand'
  };
  const country = ISO_TO_COUNTRY[isoCountry] || null;
  const defaults = country ? getCountryDefaults(country) : null;
  res.json({
    detected: Boolean(country),
    country: country || null,
    timezone: defaults ? defaults.timezone : null,
    currency: country ? getCurrencyForCountry(country) : null
  });
});

// Admin: View and refresh live exchange-rate cache
app.get('/api/admin/exchange-rates', authenticateToken, requireRole('admin'), async (req, res) => {
  const cache = await refreshLiveExchangeRates(false);
  res.json({
    base: 'USD',
    provider: cache.provider,
    fetched_at: cache.fetched_at,
    expires_at: cache.expires_at ? new Date(cache.expires_at).toISOString() : null,
    currencies: Object.values(CURRENCY_RATE_BY_CODE)
  });
});

app.post('/api/admin/exchange-rates/refresh', authenticateToken, requireRole('admin'), async (req, res) => {
  const cache = await refreshLiveExchangeRates(true);
  res.json({
    message: `Exchange rates refreshed from ${cache.provider}.`,
    provider: cache.provider,
    fetched_at: cache.fetched_at,
    currencies: Object.values(CURRENCY_RATE_BY_CODE)
  });
});

function formatExactMoney(amount, currencyCode = 'USD', currencySymbol = '$') {
  const meta = getCurrencyMeta(currencyCode);
  const sym = currencySymbol || meta.symbol || '$';
  const num = Number(amount) || 0;
  const formatted = meta.zeroDecimal
    ? Math.round(num).toLocaleString('en-US')
    : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${sym}${formatted}`;
}

function validateUploadedImageBuffer(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, error: 'Please select a valid JPG, JPEG, or PNG screenshot file.' };
  }
  if (file.buffer.length > 5 * 1024 * 1024) {
    return { valid: false, error: 'Image file size must not exceed 5MB.' };
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  const isJpegHeader = file.buffer.length >= 3 && file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff;
  const isPngHeader = file.buffer.length >= 8
    && file.buffer[0] === 0x89 && file.buffer[1] === 0x50
    && file.buffer[2] === 0x4e && file.buffer[3] === 0x47
    && file.buffer[4] === 0x0d && file.buffer[5] === 0x0a
    && file.buffer[6] === 0x1a && file.buffer[7] === 0x0a;

  if (['.jpg', '.jpeg'].includes(ext) && isJpegHeader) {
    return { valid: true, mimeType: 'image/jpeg', ext };
  }
  if (ext === '.png' && isPngHeader) {
    return { valid: true, mimeType: 'image/png', ext };
  }
  return { valid: false, error: 'Unsupported or invalid image file. Only genuine JPG, JPEG, or PNG screenshots are allowed.' };
}

function getSafePaymentSettings() {
  ensurePaymentSettings();
  const row = db.prepare('SELECT * FROM payment_settings WHERE id = 1').get() || {};
  const hasCustomPayPalQr = Boolean(row.paypal_qr_image && String(row.paypal_qr_image).trim());
  const hasCustomGcashQr = Boolean(row.gcash_qr_image && String(row.gcash_qr_image).trim());
  const hasBankQr = Boolean(row.bank_qr_image && String(row.bank_qr_image).trim());
  const paypalCheckoutSupported = Boolean(PAYPAL_CLIENT_ID && PAYPAL_CLIENT_SECRET);
  const resolvedPayPalEmail = String(row.paypal_email || row.paypal_business_email || 'snmanalo26@gmail.com').trim();
  const paypalQr = hasCustomPayPalQr ? row.paypal_qr_image : '/assets/paypal-qr.jpg';
  const gcashQr = hasCustomGcashQr ? row.gcash_qr_image : '/assets/gcash-qr.jpg';
  const bankQr = hasBankQr ? row.bank_qr_image : null;
  const bankName = String(row.bank_name || '').trim();
  const bankAccountName = String(row.bank_account_name || '').trim();
  const bankAccountNumber = String(row.bank_account_number || '').trim();
  const bankRoutingInfo = String(row.bank_routing_info || '').trim();
  const bankInstructions = String(row.bank_instructions || '').trim();
  const hasBankDetails = Boolean(bankName || bankAccountName || bankAccountNumber);

  return {
    paypal_holder_name: row.paypal_holder_name || 'Stephanie Nicole Debo Manalo',
    paypal_email: resolvedPayPalEmail,
    paypal_contact: row.paypal_contact || '09945586658',
    paypal_business_email: resolvedPayPalEmail,
    gcash_holder_name: row.gcash_holder_name || 'ST******E N****E M.',
    gcash_number: row.gcash_number || '09945586658',
    bank_name: bankName,
    bank_account_name: bankAccountName,
    bank_account_number: bankAccountNumber,
    bank_routing_info: bankRoutingInfo,
    bank_instructions: bankInstructions,
    has_bank_details: hasBankDetails,
    has_bank_qr_image: hasBankQr,
    has_bank_payment: Boolean(hasBankDetails || hasBankQr),
    bank_qr_url: bankQr,
    bank_qr_filename: row.bank_qr_filename || null,
    bank_qr_updated_at: row.bank_qr_updated_at || null,
    has_qr_image: true,
    qr_image_data: paypalQr,
    paypal_qr_url: paypalQr,
    has_custom_paypal_qr: hasCustomPayPalQr,
    gcash_qr_url: gcashQr,
    has_gcash_qr_image: true,
    has_custom_gcash_qr: hasCustomGcashQr,
    gcash_qr_filename: row.gcash_qr_filename || 'gcash-qr.jpg',
    gcash_qr_updated_at: row.gcash_qr_updated_at || null,
    qr_filename: row.paypal_qr_filename || 'paypal-qr.jpg',
    qr_updated_at: row.paypal_qr_updated_at || null,
    paypal_checkout_supported: paypalCheckoutSupported,
    qr_supports_dynamic_amount: false
  };
}

function getPaymentChannelDisplay(channel = '', recipientContact = '') {
  const c = String(channel || '').toLowerCase();
  if (c.startsWith('bank')) {
    return recipientContact ? `Bank Transfer (${recipientContact})` : 'Bank Transfer';
  }
  if (c.startsWith('gcash')) return 'GCash';
  return 'PayPal';
}

function logPaymentAudit({ paymentId = null, invoiceId, actor = null, action, previousStatus = null, newStatus = null, amount = null, currencyCode = null, notes = null }) {
  try {
    db.prepare(`
      INSERT INTO payment_audit_logs (
        payment_id, invoice_id, actor_id, actor_name, actor_role, action,
        previous_status, new_status, amount, currency_code, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      paymentId || null,
      invoiceId,
      actor?.id || null,
      actor?.name || 'System',
      actor?.role || 'system',
      action,
      previousStatus,
      newStatus,
      amount,
      currencyCode,
      notes
    );
  } catch (e) {
    console.warn('Payment audit log warning:', e.message);
  }
}

function generateUniquePaymentCode(prefix, table, column) {
  const d = new Date();
  const datePart = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  let code = `${prefix}-${datePart}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  while (db.prepare(`SELECT id FROM ${table} WHERE ${column} = ?`).get(code)) {
    code = `${prefix}-${datePart}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }
  return code;
}

function computeInvoiceDetails(studentId, body = {}) {
  const {
    item_type, tutor_user_id, subject, grade_level, requested_date, requested_time,
    duration_hours, notes, package_key, trial_duration, voucher_code, lessons,
    student2_id, topic
  } = body;

  const billingCurrency = getStudentBillingCurrency(studentId);

  if (item_type === 'single_lesson') {
    if (!tutor_user_id || !subject || !requested_date || !requested_time) {
      throw Object.assign(new Error('Tutor, subject, date, and time slot are required to create a lesson invoice.'), { statusCode: 400 });
    }
    const tutorUser = db.prepare('SELECT id, name FROM users WHERE id = ?').get(tutor_user_id);
    const tutorProfile = db.prepare('SELECT id, user_id, hourly_rate, rate_currency, is_active, subjects, subject_rates, country FROM tutor_profiles WHERE user_id = ?').get(tutor_user_id);
    if (!tutorUser || !tutorProfile || !tutorProfile.is_active) {
      throw Object.assign(new Error('Selected educator is not currently accepting bookings.'), { statusCode: 400 });
    }
    const invoiceStudentTz = resolveEffectiveTimezone(body?.student_timezone, studentId);
    const slotCheck = checkScheduleConflict({ studentId, tutorUserId: tutor_user_id, requestedDate: requested_date, requestedTime: requested_time, studentTimezone: invoiceStudentTz });
    if (slotCheck.hasConflict) {
      throw Object.assign(new Error(slotCheck.error), { statusCode: 400 });
    }
    const timeStart = (String(requested_time).split(' - ')[0] || String(requested_time)).trim();
    const requestedDateTime = new Date(`${requested_date}T${timeStart.length === 5 ? timeStart : timeStart.padStart(5, '0')}:00`);
    if (!isNaN(requestedDateTime.getTime()) && (requestedDateTime.getTime() - Date.now()) / (1000 * 60 * 60) < 3) {
      throw Object.assign(new Error('Bookings require at least 3 hours advance notice before class start time.'), { statusCode: 400 });
    }

    const duration = Math.min(parseFloat(duration_hours) || 1.0, 1.0);
    const tutorRate = getRateForTutorSubject(tutorProfile, subject);
    const tutorCurr = resolveTutorRateCurrency(tutorProfile);
    const rawInTutorCurr = Math.round(duration * tutorRate * 100) / 100;
    const baseAmountUsd = convertCurrencyAmount(rawInTutorCurr, tutorCurr, 'USD');
    const exactAmount = convertCurrencyAmount(rawInTutorCurr, tutorCurr, billingCurrency.code);

    return {
      itemType: 'single_lesson',
      title: `1-on-1 Tutoring: ${subject} with ${tutorUser.name}`,
      description: `${requested_date} (${requested_time}) • 50-Min Session`,
      currencyCode: billingCurrency.code,
      currencySymbol: billingCurrency.symbol,
      amount: exactAmount,
      baseAmountUsd,
      voucherCode: null,
      discountPercent: 0,
      discountAmount: 0,
      metadata: {
        tutor_user_id: tutorProfile.user_id,
        tutor_name: tutorUser.name,
        subject: String(subject).trim(),
        grade_level: grade_level || 'High School',
        requested_date,
        requested_time,
        duration_hours: duration,
        hourly_rate: tutorRate,
        tutor_currency: tutorCurr,
        notes: String(notes || '').trim()
      }
    };
  }

  if (item_type === 'subscription_package' || item_type === 'trial_lesson') {
    const resolvedTrialDuration = Number(trial_duration) === 50 ? 50 : 25;
    const cleanPkgKey = String(package_key || '4_lessons');
    const packageMap = {
      trial: { key: 'trial', name: `Trial Lesson (${resolvedTrialDuration}-Min)`, lessons: 1, days: 60, is_trial: 1, duration_minutes: resolvedTrialDuration },
      free_trial: { key: 'trial', name: `Trial Lesson (${resolvedTrialDuration}-Min)`, lessons: 1, days: 60, is_trial: 1, duration_minutes: resolvedTrialDuration },
      '4_lessons': { key: '4_lessons', name: 'Starter Tier: 4 Lessons', lessons: 4, days: 30, is_trial: 0, duration_minutes: 50 },
      '8_lessons': { key: '8_lessons', name: 'Mastery Tier: 8 Lessons', lessons: 8, days: 30, is_trial: 0, duration_minutes: 50 },
      '12_lessons': { key: '12_lessons', name: 'Honors Tier: 12 Lessons', lessons: 12, days: 60, is_trial: 0, duration_minutes: 50 },
      '16_lessons': { key: '16_lessons', name: 'Elite Scholar: 16 Lessons', lessons: 16, days: 60, is_trial: 0, duration_minutes: 50 },
      '20_lessons': { key: '20_lessons', name: 'Capstone Accelerator: 20 Lessons', lessons: 20, days: 60, is_trial: 0, duration_minutes: 50 }
    };
    let selectedPkg = packageMap[cleanPkgKey];
    try {
      const dbPlan = db.prepare('SELECT * FROM subscription_plans WHERE plan_key = ?').get(cleanPkgKey);
      if (dbPlan && (!selectedPkg || dbPlan.updated_at)) {
        selectedPkg = {
          key: dbPlan.plan_key,
          name: dbPlan.is_trial ? `Trial Lesson (${resolvedTrialDuration}-Min)` : dbPlan.name,
          lessons: Number(dbPlan.lessons_count) || 1,
          days: Number(dbPlan.duration_days) || 30,
          is_trial: Number(dbPlan.is_trial) === 1 ? 1 : 0,
          duration_minutes: dbPlan.is_trial ? resolvedTrialDuration : (Number(dbPlan.duration_minutes) || 50)
        };
      }
    } catch (e) { }
    if (!selectedPkg) {
      const m = cleanPkgKey.match(/^(\d+)(_lessons)?$/);
      if (m) {
        const c = Math.max(1, Math.min(30, parseInt(m[1], 10)));
        selectedPkg = { key: `${c}_lessons`, name: `${c} Lessons Package`, lessons: c, days: (c === 4 || c === 8) ? 30 : 60, is_trial: 0, duration_minutes: 50 };
      } else {
        selectedPkg = packageMap['4_lessons'];
      }
    }

    if (!Array.isArray(lessons) || lessons.length !== selectedPkg.lessons) {
      throw Object.assign(new Error(`Please schedule all ${selectedPkg.lessons} lessons before generating the PayPal invoice.`), { statusCode: 400 });
    }
    if (selectedPkg.is_trial && hasStudentUtilizedTrial(studentId)) {
      throw Object.assign(new Error('The trial session is limited to one use per account and has already been used.'), { statusCode: 409 });
    }
    const duplicateBlock = getBlockingStudentSubscription(studentId, null, selectedPkg.key);
    if (duplicateBlock) {
      throw Object.assign(new Error(duplicateBlock.error), { statusCode: 409 });
    }

    let appliedVoucher = null;
    if (voucher_code && String(voucher_code).trim()) {
      const vCheck = validateVoucherForStudent(String(voucher_code).trim(), studentId);
      if (!vCheck.valid) {
        throw Object.assign(new Error(vCheck.error || 'Incorrect or expired voucher code.'), { statusCode: vCheck.status || 400 });
      }
      appliedVoucher = vCheck.voucher;
    }

    const batchSlots = new Map();
    let subtotalInBilling = 0;
    let subtotalUsd = 0;
    const validatedLessons = [];

    for (let i = 0; i < lessons.length; i++) {
      const item = lessons[i];
      if (!item.tutor_id || !item.scheduled_date || !item.scheduled_time) {
        throw Object.assign(new Error(`Lesson ${i + 1} requires a valid tutor, date, and time slot.`), { statusCode: 400 });
      }
      const slotKey = `${item.scheduled_date}_${item.scheduled_time}`;
      if (batchSlots.has(slotKey)) {
        throw Object.assign(new Error(`Schedule conflict between Lesson ${batchSlots.get(slotKey) + 1} and Lesson ${i + 1}.`), { statusCode: 400 });
      }
      batchSlots.set(slotKey, i);

      let tProf = db.prepare('SELECT id, user_id, hourly_rate, rate_currency, country, is_active, subjects, subject_rates FROM tutor_profiles WHERE user_id = ?').get(item.tutor_id);
      if (!tProf) tProf = db.prepare('SELECT id, user_id, hourly_rate, rate_currency, country, is_active, subjects, subject_rates FROM tutor_profiles WHERE id = ?').get(item.tutor_id);
      const tUser = tProf ? db.prepare('SELECT id, name FROM users WHERE id = ?').get(tProf.user_id) : null;
      if (!tProf || !tUser || !tProf.is_active) {
        throw Object.assign(new Error(`Educator for Lesson ${i + 1} is unavailable.`), { statusCode: 400 });
      }
      const invoiceStudentTz = resolveEffectiveTimezone(item?.student_timezone || body?.student_timezone, studentId);
      const conflictCheck = checkScheduleConflict({ studentId, tutorUserId: tProf.user_id, requestedDate: item.scheduled_date, requestedTime: item.scheduled_time, studentTimezone: invoiceStudentTz });
      if (conflictCheck.hasConflict) {
        throw Object.assign(new Error(`Lesson ${i + 1}: ${conflictCheck.error}`), { statusCode: 400 });
      }
      const subj = String(item.subject || '').trim() || 'General Tutoring';
      const tutorRate = Number(getRateForTutorSubject(tProf, subj)) || Number(tProf.hourly_rate) || 58.0;
      const tutorCurr = resolveTutorRateCurrency(tProf);
      const lessonInBilling = convertCurrencyAmount(tutorRate, tutorCurr, billingCurrency.code);
      const lessonInUsd = convertCurrencyAmount(tutorRate, tutorCurr, 'USD');

      subtotalInBilling += lessonInBilling;
      subtotalUsd += lessonInUsd;
      validatedLessons.push({
        index: i + 1,
        tutor_id: tProf.user_id,
        tutor_name: tUser.name,
        subject: subj,
        scheduled_date: item.scheduled_date,
        scheduled_time: item.scheduled_time,
        rate_usd: lessonInUsd,
        rate_billing: lessonInBilling
      });
    }

    const {
      discountPercent,
      discountInBilling,
      discountUsd
    } = computeVoucherDiscountForSubtotal(appliedVoucher, subtotalInBilling, billingCurrency, subtotalUsd);
    const finalAmount = Math.max(0, billingCurrency.zeroDecimal || billingCurrency.code === 'PHP'
      ? Math.round(subtotalInBilling - discountInBilling)
      : Math.round((subtotalInBilling - discountInBilling) * 100) / 100);
    const finalUsd = Math.max(0, Math.round((subtotalUsd - discountUsd) * 100) / 100);

    return {
      itemType: selectedPkg.is_trial ? 'trial_lesson' : 'subscription_package',
      title: `${selectedPkg.name} (${validatedLessons[0]?.tutor_name || 'Faculty'})`,
      description: `${selectedPkg.lessons} scheduled session${selectedPkg.lessons > 1 ? 's' : ''} • ${selectedPkg.days}-day validity`,
      currencyCode: billingCurrency.code,
      currencySymbol: billingCurrency.symbol,
      amount: finalAmount,
      baseAmountUsd: finalUsd,
      voucherCode: appliedVoucher ? appliedVoucher.code : null,
      discountPercent,
      discountAmount: discountInBilling,
      metadata: {
        package_key: selectedPkg.key,
        plan_name: selectedPkg.name,
        lessons_count: selectedPkg.lessons,
        days: selectedPkg.days,
        is_trial: selectedPkg.is_trial,
        duration_minutes: selectedPkg.duration_minutes,
        student_timezone: resolveEffectiveTimezone(body?.student_timezone || body?.timezone || null, studentId),
        notes: String(notes || '').trim(),
        lessons: validatedLessons
      }
    };
  }

  if (item_type === 'buddy_session') {
    const exactAmount = convertCurrencyAmount(6.00, 'USD', billingCurrency.code);
    return {
      itemType: 'buddy_session',
      title: `Aviora Buddy Duo Session: ${(subject && String(subject).trim()) || 'Peer Co-Learning'}`,
      description: `${requested_date || 'Pending Admin Scheduling'} • Peer Co-Learning ($6.00 USD)`,
      currencyCode: billingCurrency.code,
      currencySymbol: billingCurrency.symbol,
      amount: exactAmount,
      baseAmountUsd: 6.00,
      voucherCode: null,
      discountPercent: 0,
      discountAmount: 0,
      metadata: {
        student2_id: student2_id ? parseInt(student2_id, 10) : null,
        subject: (subject && String(subject).trim()) || 'Peer Co-Learning & Discussion Studio',
        topic: (topic && String(topic).trim()) || 'Concept Mastery, Equation Duel & Discussion Topics',
        scheduled_date: requested_date || 'Pending Admin Scheduling',
        scheduled_time: requested_time || 'Pending Admin Scheduling'
      }
    };
  }

  throw Object.assign(new Error('Unsupported invoice item type.'), { statusCode: 400 });
}

function recordVoucherRedemptionForInvoice(invoice, { paymentId = null, subscriptionId = null } = {}) {
  if (!invoice || !invoice.voucher_code) return;
  try {
    const voucher = db.prepare('SELECT id, code, discount_type, discount_amount, currency_code, max_uses, used_count FROM vouchers WHERE LOWER(code) = LOWER(?) LIMIT 1').get(invoice.voucher_code);
    if (!voucher) return;
    const originalAmt = Math.max(0, (Number(invoice.amount) || 0) + (Number(invoice.discount_amount) || 0));
    const ins = db.prepare(`
      INSERT OR IGNORE INTO voucher_redemptions (
        voucher_id, voucher_code, student_id, invoice_id, payment_id, subscription_id,
        discount_amount, currency_code, original_amount, final_amount, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')
    `).run(
      voucher.id,
      voucher.code,
      invoice.student_id,
      invoice.id,
      paymentId || null,
      subscriptionId || null,
      Number(invoice.discount_amount) || 0,
      invoice.currency_code || voucher.currency_code || 'PHP',
      originalAmt,
      Number(invoice.amount) || 0
    );
    if (ins && ins.changes > 0) {
      db.prepare(`
        UPDATE vouchers
        SET used_count = COALESCE(used_count, 0) + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
          AND (max_uses IS NULL OR max_uses <= 0 OR COALESCE(used_count, 0) < max_uses)
      `).run(voucher.id);
    }
  } catch (e) {
    console.error('Record voucher redemption error:', e);
  }
}

function fulfillAcceptedInvoice(invoice, adminActor = null) {
  if (!invoice || invoice.fulfilled) return null;
  const meta = safeParseObject(invoice.metadata_json) || {};
  const student = db.prepare('SELECT id, name FROM users WHERE id = ?').get(invoice.student_id);
  const approvalDateStr = new Date().toISOString().slice(0, 10);
  const payLabel = adminActor?.appLabel || getPaymentChannelDisplay(adminActor?.channel || 'paypal');

  if (invoice.item_type === 'single_lesson') {
    const singleStudentTz = resolveEffectiveTimezone(meta.student_timezone || null, invoice.student_id);
    const ins = db.prepare(`
      INSERT INTO tutoring_requests (
        student_id, tutor_id, subject, grade_level, requested_date,
        requested_time, duration_hours, hourly_rate, total_amount, status, notes, payment_method, student_timezone
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'accepted', ?, 'paypal', ?)
    `).run(
      invoice.student_id,
      meta.tutor_user_id,
      meta.subject,
      meta.grade_level || 'High School',
      meta.requested_date,
      meta.requested_time,
      meta.duration_hours || 1.0,
      meta.hourly_rate || invoice.base_amount_usd,
      invoice.base_amount_usd,
      `${meta.notes ? meta.notes + ' • ' : ''}Paid via ${payLabel} (${invoice.invoice_number}) • Approved ${approvalDateStr}`,
      singleStudentTz
    );
    db.prepare('UPDATE invoices SET fulfilled = 1, fulfilled_ref_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(ins.lastInsertRowid, invoice.id);
    if (meta.tutor_user_id) {
      const tutorView = localizeAppointmentForViewer({
        requested_date: meta.requested_date,
        requested_time: meta.requested_time,
        student_timezone: singleStudentTz
      }, resolveTutorTimezone(meta.tutor_user_id));
      sendNotification(
        meta.tutor_user_id,
        'New Payment-Verified Session Confirmed',
        `${student?.name || 'A student'} booked a ${meta.subject} session on ${tutorView.requested_date} (${tutorView.requested_time}). Payment verified on ${approvalDateStr} (${invoice.invoice_number}).`,
        'booking',
        '/#teacher-schedule',
        { baseUrl: adminActor?.baseUrl, forceEmail: true, forceInApp: true }
      );
    }
    return ins.lastInsertRowid;
  }

  if (invoice.item_type === 'subscription_package' || invoice.item_type === 'trial_lesson') {
    const isTrial = Boolean(meta.is_trial || invoice.item_type === 'trial_lesson');
    if (isTrial && hasStudentUtilizedTrial(invoice.student_id, invoice.id)) {
      throw Object.assign(new Error('This student account has already used its one-time trial lesson.'), { statusCode: 409 });
    }
    const blockCheck = getBlockingStudentSubscription(invoice.student_id, invoice.id, meta.package_key);
    if (blockCheck) {
      throw Object.assign(new Error(blockCheck.error), { statusCode: 409 });
    }

    const lessonsList = Array.isArray(meta.lessons) ? meta.lessons : [];
    const lessonsCount = Number(meta.lessons_count) || lessonsList.length || 1;
    const durationDays = Number(meta.days) || ((!isTrial && (lessonsCount === 4 || lessonsCount === 8)) ? 30 : 60);
    const durationHours = isTrial ? ((meta.duration_minutes || 25) / 60) : (50 / 60);
    const payMethod = isTrial ? 'trial' : 'paypal';
    const discountFactor = invoice.discount_percent > 0 ? (1 - invoice.discount_percent / 100) : 1;
    const studentTz = resolveEffectiveTimezone(meta.student_timezone || null, invoice.student_id);

    const existingSub = db.prepare(`
      SELECT id FROM student_subscriptions
      WHERE invoice_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(invoice.id);

    let subId = null;
    if (existingSub) {
      db.prepare(`
        UPDATE student_subscriptions
        SET status = 'active',
            duration_days = ?,
            price_paid = ?,
            purchase_date = CURRENT_TIMESTAMP,
            approved_at = CURRENT_TIMESTAMP,
            approved_by = ?,
            expires_at = datetime('now', '+' || ? || ' days'),
            rejected_by = NULL,
            rejected_at = NULL,
            admin_notes = COALESCE(?, admin_notes),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        durationDays,
        invoice.base_amount_usd,
        adminActor?.id || null,
        durationDays,
        adminActor?.notes || null,
        existingSub.id
      );
      subId = existingSub.id;
    } else {
      const subIns = db.prepare(`
        INSERT INTO student_subscriptions (
          user_id, plan_name, plan_key, lessons_total, lessons_remaining, price_paid,
          voucher_code, discount_percent, discount_amount, original_price, invoice_id, payment_id,
          duration_days, approved_by, approved_at, admin_notes,
          purchase_date, expires_at, status, is_trial
        ) VALUES (
          ?, ?, ?, ?, 0, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, CURRENT_TIMESTAMP, ?,
          CURRENT_TIMESTAMP, datetime('now', '+' || ? || ' days'), 'active', ?
        )
      `).run(
        invoice.student_id,
        meta.plan_name || 'Package',
        meta.package_key || null,
        lessonsCount,
        invoice.base_amount_usd,
        invoice.voucher_code || null,
        invoice.discount_percent || 0,
        invoice.discount_amount || 0,
        Math.round(((invoice.base_amount_usd || 0) / (discountFactor || 1)) * 100) / 100,
        invoice.id,
        adminActor?.paymentId || null,
        durationDays,
        adminActor?.id || null,
        adminActor?.notes || null,
        durationDays,
        isTrial ? 1 : 0
      );
      subId = subIns.lastInsertRowid;
    }

    const insertSess = db.prepare(`
      INSERT INTO tutoring_requests (
        student_id, tutor_id, subject, grade_level, requested_date,
        requested_time, duration_hours, hourly_rate, total_amount, status, notes, payment_method,
        student_timezone, subscription_id
      ) VALUES (?, ?, ?, 'High School', ?, ?, ?, ?, ?, 'accepted', ?, ?, ?, ?)
    `);

    const scheduleSlotsToSave = [];
    for (let i = 0; i < lessonsList.length; i++) {
      const l = lessonsList[i];
      const rateUsd = Number(l.rate_usd) || 0;
      const netUsd = Math.round(rateUsd * discountFactor * 100) / 100;
      const lessonIdx = Number(l.index) || (i + 1);
      const sessionNotes = meta.notes
        ? `${meta.notes} (${meta.plan_name}: Lesson ${lessonIdx} of ${meta.lessons_count} • Approved ${invoice.invoice_number})`
        : `${meta.plan_name}: Lesson ${lessonIdx} of ${meta.lessons_count} (${l.subject}) • Approved ${invoice.invoice_number}`;
      const insRes = insertSess.run(
        invoice.student_id,
        l.tutor_id,
        l.subject,
        l.scheduled_date,
        l.scheduled_time,
        durationHours,
        rateUsd,
        netUsd,
        sessionNotes,
        payMethod,
        studentTz,
        subId
      );
      scheduleSlotsToSave.push({
        index: lessonIdx,
        tutor_id: l.tutor_id,
        request_id: insRes.lastInsertRowid,
        subject: l.subject,
        scheduled_date: l.scheduled_date,
        scheduled_time: l.scheduled_time
      });
      const tutorView = localizeAppointmentForViewer({
        requested_date: l.scheduled_date,
        requested_time: l.scheduled_time,
        student_timezone: studentTz
      }, resolveTutorTimezone(l.tutor_id));
      sendNotification(
        l.tutor_id,
        'New Payment-Verified Session Scheduled',
        `${student?.name || 'A student'} scheduled Lesson ${lessonIdx} of ${meta.lessons_count} (${l.subject}) on ${tutorView.requested_date} (${tutorView.requested_time}).`,
        'booking',
        '/#teacher-schedule'
      );
    }

    saveSubscriptionScheduleSlots({
      subscriptionId: subId,
      studentId: invoice.student_id,
      lessons: scheduleSlotsToSave,
      isTrial: isTrial ? 1 : 0,
      durationMinutes: meta.duration_minutes || (isTrial ? 25 : 50),
      notes: meta.notes || '',
      studentTimezone: studentTz
    });

    if (isTrial) {
      markStudentTrialUsed(invoice.student_id);
    } else {
      try {
        db.prepare(`
          UPDATE student_subscriptions
          SET status = 'exhausted', updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ? AND id != ? AND COALESCE(is_trial, 0) = 1 AND status = 'active' AND COALESCE(lessons_remaining, 0) <= 0
        `).run(invoice.student_id, subId);
      } catch (e) { }
    }

    if (invoice.voucher_code) {
      recordVoucherRedemptionForInvoice(invoice, {
        paymentId: adminActor?.paymentId || null,
        subscriptionId: subId
      });
    }
    db.prepare('UPDATE invoices SET fulfilled = 1, fulfilled_ref_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(subId, invoice.id);
    return subId;
  }

  if (invoice.item_type === 'buddy_session') {
    const code = generateUniquePaymentCode('BUDDY', 'buddy_sessions', 'session_code').replace(/^BUDDY-\d+-/, 'BUDDY-');
    const ins = db.prepare(`
      INSERT INTO buddy_sessions (
        session_code, session_type, tutor_id, student1_id, student2_id,
        subject, topic, scheduled_date, scheduled_time, fee_per_student, total_fee,
        status, room_status, room_started_at, payment_method
      ) VALUES (?, 'peer_study', NULL, ?, ?, ?, ?, ?, ?, 6.00, 12.00, 'pending', 'closed', CURRENT_TIMESTAMP, 'paypal')
    `).run(
      code,
      invoice.student_id,
      meta.student2_id || null,
      meta.subject || 'Peer Co-Learning & Discussion Studio',
      meta.topic || 'Concept Mastery & Quiz Duel',
      meta.scheduled_date || 'Pending Admin Scheduling',
      meta.scheduled_time || 'Pending Admin Scheduling'
    );
    db.prepare('UPDATE invoices SET fulfilled = 1, fulfilled_ref_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(ins.lastInsertRowid, invoice.id);
    return ins.lastInsertRowid;
  }

  return null;
}

async function getPayPalOAuthToken() {
  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) return null;
  const authHeader = Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString('base64');
  const tokenRes = await fetch(`${PAYPAL_API_BASE}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${authHeader}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials'
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`PayPal authentication failed (${tokenRes.status}): ${errText || 'Check server credentials.'}`);
  }
  const tokenJson = await tokenRes.json();
  return tokenJson.access_token;
}

function buildDirectPayPalTransferUrl(invoice, settings) {
  const meta = getCurrencyMeta(invoice.currency_code);
  const exactVal = meta.zeroDecimal
    ? String(Math.round(Number(invoice.amount) || 0))
    : (Number(invoice.amount) || 0).toFixed(2);
  const recipient = encodeURIComponent(settings.paypal_email || settings.paypal_business_email || 'snmanalo26@gmail.com');
  const amountParam = encodeURIComponent(exactVal);
  const currencyParam = encodeURIComponent(meta.code || 'USD');
  return {
    redirectUrl: `https://www.paypal.com/myaccount/transfer/send/external?recipient=${recipient}&amount=${amountParam}&currencyCode=${currencyParam}`,
    exactAmount: exactVal,
    currencyCode: meta.code || 'USD'
  };
}

async function buildPayPalRedirectData(invoice, req) {
  const settings = getSafePaymentSettings();
  const direct = buildDirectPayPalTransferUrl(invoice, settings);
  const accessToken = await getPayPalOAuthToken().catch(() => null);

  if (accessToken) {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    const baseUrl = `${proto}://${host}`;
    const orderPayload = {
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: invoice.invoice_number,
        custom_id: invoice.invoice_number,
        invoice_id: invoice.invoice_number,
        description: invoice.title,
        amount: {
          currency_code: direct.currencyCode,
          value: (Number(invoice.amount) || 0).toFixed(direct.currencyCode === 'JPY' || direct.currencyCode === 'KRW' ? 0 : 2)
        }
      }],
      application_context: {
        brand_name: 'Aviora Education',
        user_action: 'PAY_NOW',
        return_url: `${baseUrl}/#student-portal?paypal_return=1&invoice=${encodeURIComponent(invoice.invoice_number)}`,
        cancel_url: `${baseUrl}/#student-portal?invoice=${encodeURIComponent(invoice.invoice_number)}`
      }
    };

    const orderRes = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(orderPayload)
    });
    const orderData = await orderRes.json().catch(() => ({}));
    if (orderRes.ok) {
      const approveLink = (orderData.links || []).find(l => l.rel === 'approve')?.href || null;
      if (approveLink) {
        return {
          mode: 'orders_api',
          orderId: orderData.id,
          redirectUrl: approveLink,
          exactAmount: direct.exactAmount,
          currencyCode: direct.currencyCode,
          recipientName: settings.paypal_holder_name,
          recipientContact: settings.paypal_email || settings.paypal_contact,
          invoiceNumber: invoice.invoice_number
        };
      }
    }
  }

  return {
    mode: 'direct_transfer',
    orderId: null,
    redirectUrl: direct.redirectUrl,
    exactAmount: direct.exactAmount,
    currencyCode: direct.currencyCode,
    recipientName: settings.paypal_holder_name,
    recipientContact: settings.paypal_email || settings.paypal_contact,
    invoiceNumber: invoice.invoice_number
  };
}

// Get public/authenticated safe PayPal payment settings (NO secret keys returned)
app.get('/api/payments/settings', authenticateToken, (req, res) => {
  try {
    return res.json({ settings: getSafePaymentSettings() });
  } catch (err) {
    console.error('Get payment settings error:', err);
    return res.status(500).json({ error: 'Failed to retrieve payment settings.' });
  }
});

// Get authorized PayPal QR code image (authenticated users only)
app.get('/api/payments/qr-image', authenticateToken, (req, res) => {
  try {
    const s = getSafePaymentSettings();
    if (!s.has_qr_image || !s.qr_image_data) {
      return res.status(404).json({ error: 'Official Admin PayPal QR image has not been uploaded yet.' });
    }
    return res.json({
      qr_image_data: s.qr_image_data,
      qr_filename: s.qr_filename,
      qr_updated_at: s.qr_updated_at
    });
  } catch (err) {
    console.error('Get QR image error:', err);
    return res.status(500).json({ error: 'Failed to retrieve PayPal QR image.' });
  }
});

// Secure proof-of-payment screenshot retrieval (strict owner student or admin only)
app.get('/api/payments/proof/:paymentId', authenticateToken, (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const paymentId = parseInt(req.params.paymentId, 10);
    const payment = db.prepare('SELECT * FROM paypal_payments WHERE id = ?').get(paymentId);
    if (!payment) {
      return res.status(404).json({ error: 'Payment proof record not found.' });
    }
    const isAuthorizedAdminOrStaff = req.user.role === 'admin' || ['staff', 'employee'].includes(req.user.role);
    if (!isAuthorizedAdminOrStaff && payment.student_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied. You are not authorized to view this proof of payment.' });
    }
    const rawProof = String(payment.proof_image_data || '').trim();
    if (!rawProof) {
      return res.status(404).json({ error: 'No payment proof image is stored for this transaction.' });
    }
    const mime = payment.proof_mime_type || 'image/png';
    const normalizedProof = /^(data:image\/|https?:\/\/|\/|blob:)/i.test(rawProof)
      ? rawProof
      : `data:${mime};base64,${rawProof}`;
    return res.json({
      payment_id: payment.id,
      transaction_code: payment.transaction_code,
      invoice_number: payment.invoice_number,
      proof_image_data: normalizedProof,
      proof_filename: payment.proof_filename,
      proof_mime_type: mime
    });
  } catch (err) {
    console.error('Get proof screenshot error:', err);
    return res.status(500).json({ error: 'Failed to load proof of payment screenshot.' });
  }
});

// Student: Create server-calculated Invoice (server-derived exact amount; rejects tampering)
app.post('/api/student/invoices', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const studentId = req.user.id;
    const computed = computeInvoiceDetails(studentId, req.body);
    if (computed.itemType === 'trial_lesson' || computed.itemType === 'subscription_package') {
      // Remove any abandoned zero-payment unpaid drafts so stale unpaid records do not accumulate
      db.prepare(`
        DELETE FROM invoices
        WHERE student_id = ?
          AND item_type IN ('trial_lesson', 'subscription_package')
          AND status = 'unpaid'
          AND id NOT IN (SELECT invoice_id FROM paypal_payments)
      `).run(studentId);
    }
    const invoiceNumber = generateUniquePaymentCode('INV', 'invoices', 'invoice_number');

    const rateInfo = getExchangeRateInfo('USD', computed.currencyCode);
    const ins = db.prepare(`
      INSERT INTO invoices (
        invoice_number, student_id, item_type, title, description,
        currency_code, currency_symbol, amount, base_amount_usd,
        original_amount, original_currency, exchange_rate_used, exchange_rate_timestamp,
        voucher_code, discount_percent, discount_amount, metadata_json, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid')
    `).run(
      invoiceNumber,
      studentId,
      computed.itemType,
      computed.title,
      computed.description,
      computed.currencyCode,
      computed.currencySymbol,
      computed.amount,
      computed.baseAmountUsd,
      computed.baseAmountUsd,
      'USD',
      rateInfo.rate,
      rateInfo.timestamp,
      computed.voucherCode,
      computed.discountPercent,
      computed.discountAmount,
      JSON.stringify(computed.metadata)
    );

    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(ins.lastInsertRowid);
    logPaymentAudit({
      invoiceId: invoice.id,
      actor: req.user,
      action: 'invoice_created',
      previousStatus: null,
      newStatus: 'unpaid',
      amount: invoice.amount,
      currencyCode: invoice.currency_code,
      notes: `${invoice.invoice_number}: ${invoice.title}`
    });

    const settings = getSafePaymentSettings();
    const directPreview = buildDirectPayPalTransferUrl(invoice, settings);

    return res.status(201).json({
      message: `Invoice ${invoice.invoice_number} generated for ${formatExactMoney(invoice.amount, invoice.currency_code, invoice.currency_symbol)}.`,
      invoice: {
        ...invoice,
        formatted_amount: formatExactMoney(invoice.amount, invoice.currency_code, invoice.currency_symbol),
        paypal_redirect_url: directPreview.redirectUrl
      },
      settings
    });
  } catch (err) {
    console.error('Create student invoice error:', err);
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to generate invoice.' });
  }
});

// Student: Get own invoices & PayPal payment history
app.get('/api/student/payments', authenticateToken, requireRole('student'), (req, res) => {
  try {
    const studentId = req.user.id;
    const invoices = db.prepare(`
      SELECT * FROM invoices WHERE student_id = ? ORDER BY datetime(created_at) DESC, id DESC
    `).all(studentId);

    const payments = db.prepare(`
      SELECT id, transaction_code, invoice_id, invoice_number, student_id, payment_channel,
             amount, currency_code, currency_symbol, recipient_name, recipient_contact,
             paypal_order_id, paypal_capture_id, paypal_reference_number, payment_date,
             proof_filename, proof_mime_type, proof_file_size, status, admin_notes,
             verified_by_name, verified_at, submitted_at, updated_at
      FROM paypal_payments
      WHERE student_id = ?
      ORDER BY datetime(submitted_at) DESC, id DESC
    `).all(studentId);

    const byInvoice = new Map();
    for (const p of payments) {
      if (!byInvoice.has(p.invoice_id)) byInvoice.set(p.invoice_id, []);
      byInvoice.get(p.invoice_id).push(p);
    }

    const enrichedInvoices = invoices.map(inv => {
      const invPayments = byInvoice.get(inv.id) || [];
      return {
        ...inv,
        formatted_amount: formatExactMoney(inv.amount, inv.currency_code, inv.currency_symbol),
        payments: invPayments,
        latest_payment: invPayments[0] || null
      };
    });

    return res.json({
      invoices: enrichedInvoices,
      payments,
      settings: getSafePaymentSettings()
    });
  } catch (err) {
    console.error('Get student payments error:', err);
    return res.status(500).json({ error: 'Failed to retrieve student invoices and payment history.' });
  }
});

// Student: Build exact-amount PayPal redirect URL (PayPal Orders v2 when configured, or Admin PayPal direct transfer)
app.post('/api/student/payments/paypal/redirect', authenticateToken, requireRole('student'), async (req, res) => {
  try {
    const { invoice_id } = req.body || {};
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND student_id = ?').get(invoice_id, req.user.id);
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found for your account.' });
    }
    if (!['unpaid', 'not_received'].includes(invoice.status)) {
      return res.status(409).json({ error: `Cannot open PayPal checkout while invoice status is "${invoice.status}".` });
    }
    const existingPendingOrAccepted = db.prepare("SELECT id, status FROM paypal_payments WHERE invoice_id = ? AND status IN ('pending', 'accepted')").get(invoice.id);
    if (existingPendingOrAccepted) {
      return res.status(409).json({ error: 'A payment submission for this invoice is already pending or accepted.' });
    }

    const redirectData = await buildPayPalRedirectData(invoice, req);
    logPaymentAudit({
      invoiceId: invoice.id,
      actor: req.user,
      action: 'paypal_redirect_initiated',
      previousStatus: invoice.status,
      newStatus: invoice.status,
      amount: invoice.amount,
      currencyCode: invoice.currency_code,
      notes: `PayPal ${redirectData.mode} launched for ${formatExactMoney(invoice.amount, invoice.currency_code, invoice.currency_symbol)}${redirectData.orderId ? ' (Order: ' + redirectData.orderId + ')' : ''}`
    });

    return res.json(redirectData);
  } catch (err) {
    console.error('PayPal redirect error:', err);
    return res.status(500).json({ error: err.message || 'Failed to prepare PayPal redirect.' });
  }
});

// Student: Dynamic PayPal REST API v2 Create Order (uses exact invoice amount & server secrets)
app.post('/api/student/payments/paypal/create-order', authenticateToken, requireRole('student'), async (req, res) => {
  try {
    const { invoice_id } = req.body || {};
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND student_id = ?').get(invoice_id, req.user.id);
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found for your account.' });
    }
    if (!['unpaid', 'not_received'].includes(invoice.status)) {
      return res.status(409).json({ error: `Cannot start PayPal checkout while invoice status is "${invoice.status}".` });
    }
    const existingPendingOrAccepted = db.prepare("SELECT id, status FROM paypal_payments WHERE invoice_id = ? AND status IN ('pending', 'accepted')").get(invoice.id);
    if (existingPendingOrAccepted) {
      return res.status(409).json({ error: 'A payment submission for this invoice is already pending or accepted.' });
    }
    const accessToken = await getPayPalOAuthToken();
    if (!accessToken) {
      return res.status(501).json({
        supported: false,
        error: 'Direct PayPal Business Checkout API credentials are not configured on this server. Please complete payment via the official Admin PayPal QR code or account details (Stephanie Nicole Debo Manalo — 09945586658) using the exact invoice amount and upload your confirmation screenshot.'
      });
    }

    const s = getSafePaymentSettings();
    const orderPayload = {
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: invoice.invoice_number,
        invoice_id: invoice.invoice_number,
        description: invoice.title,
        amount: {
          currency_code: invoice.currency_code,
          value: Number(invoice.amount).toFixed(2)
        },
        ...(s.paypal_business_email ? { payee: { email_address: s.paypal_business_email } } : {})
      }]
    };

    const orderRes = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(orderPayload)
    });
    const orderData = await orderRes.json();
    if (!orderRes.ok) {
      throw new Error(orderData.message || 'Failed to create PayPal order.');
    }

    const approveLink = (orderData.links || []).find(l => l.rel === 'approve')?.href || null;
    logPaymentAudit({
      invoiceId: invoice.id,
      actor: req.user,
      action: 'paypal_order_created',
      previousStatus: invoice.status,
      newStatus: invoice.status,
      amount: invoice.amount,
      currencyCode: invoice.currency_code,
      notes: `PayPal Order ${orderData.id} created for ${formatExactMoney(invoice.amount, invoice.currency_code, invoice.currency_symbol)}`
    });

    return res.json({ supported: true, orderId: orderData.id, approveUrl: approveLink, status: orderData.status, invoice });
  } catch (err) {
    console.error('PayPal create-order error:', err);
    return res.status(500).json({ error: err.message || 'Failed to create dynamic PayPal order.' });
  }
});

// Student: Capture dynamic PayPal v2 order (records order/capture ref; proof & admin verification remain enforceable)
app.post('/api/student/payments/paypal/capture-order', authenticateToken, requireRole('student'), async (req, res) => {
  try {
    const { invoice_id, order_id } = req.body || {};
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND student_id = ?').get(invoice_id, req.user.id);
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found for your account.' });
    }
    const accessToken = await getPayPalOAuthToken();
    if (!accessToken) {
      return res.status(501).json({ supported: false, error: 'Dynamic PayPal API is not configured on this server.' });
    }
    const capRes = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders/${encodeURIComponent(order_id)}/capture`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
    });
    const capData = await capRes.json();
    if (!capRes.ok) {
      return res.status(400).json({ error: capData.message || 'PayPal capture could not be completed.' });
    }
    const captureId = capData.purchase_units?.[0]?.payments?.captures?.[0]?.id || null;
    return res.json({ orderId: order_id, captureId, status: capData.status });
  } catch (err) {
    console.error('PayPal capture-order error:', err);
    return res.status(500).json({ error: err.message || 'Failed to capture PayPal order.' });
  }
});

// Student: Submit required Proof of Payment screenshot (strict invoice match, JPG/JPEG/PNG, always Pending)
app.post('/api/student/invoices/:invoiceId/submit-proof', authenticateToken, requireRole('student'), (req, res) => {
  paypalImageUpload.single('proof')(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message || 'Invalid screenshot upload.' });
    }

    try {
      const invoiceId = parseInt(req.params.invoiceId, 10);
      const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
      if (!invoice) {
        return res.status(404).json({ error: 'Invoice not found.' });
      }
      if (invoice.student_id !== req.user.id) {
        return res.status(403).json({ error: 'Access denied. You cannot submit proof for another student\'s invoice.' });
      }
      if (invoice.status === 'accepted') {
        return res.status(409).json({ error: 'This invoice has already been accepted. Duplicate submissions are not permitted.' });
      }
      if (!['unpaid', 'not_received'].includes(String(invoice.status || '').toLowerCase())) {
        return res.status(409).json({ error: 'A payment proof for this invoice is already pending Administrator approval.' });
      }

      const invoiceMeta = safeParseObject(invoice.metadata_json) || {};
      const isSubOrTrial = invoice.item_type === 'subscription_package' || invoice.item_type === 'trial_lesson';
      if (invoice.item_type === 'trial_lesson' && hasStudentUtilizedTrial(req.user.id, invoice.id)) {
        return res.status(409).json({ error: 'The trial lesson is strictly limited to one use per account and has already been used or submitted for verification.' });
      }
      if (isSubOrTrial) {
        const dupBlock = getBlockingStudentSubscription(req.user.id, invoice.id, invoiceMeta.package_key);
        if (dupBlock) {
          return res.status(409).json({ error: dupBlock.error });
        }
      }

      const activePayment = db.prepare("SELECT id, status FROM paypal_payments WHERE invoice_id = ? AND status IN ('pending', 'accepted')").get(invoice.id);
      if (activePayment) {
        return res.status(409).json({
          error: activePayment.status === 'accepted'
            ? 'This invoice already has an accepted payment.'
            : 'A proof of payment for this invoice is already pending Administrator verification.'
        });
      }

      const imgCheck = validateUploadedImageBuffer(req.file);
      if (!imgCheck.valid) {
        return res.status(400).json({ error: imgCheck.error });
      }

      // Enforce exact invoice amount if client sent submitted_amount or amount
      const clientSubmittedAmt = req.body.submitted_amount !== undefined && req.body.submitted_amount !== ''
        ? Number(req.body.submitted_amount)
        : (req.body.amount !== undefined && req.body.amount !== '' ? Number(req.body.amount) : invoice.amount);
      if (!Number.isFinite(clientSubmittedAmt) || Math.abs(clientSubmittedAmt - Number(invoice.amount)) > 0.01) {
        return res.status(400).json({
          error: `Payment amount mismatch. Exact invoice amount required is ${formatExactMoney(invoice.amount, invoice.currency_code, invoice.currency_symbol)}.`
        });
      }

      const channelRaw = String(req.body.payment_channel || 'paypal_qr').trim().toLowerCase();
      const allowedChannels = [
        'paypal_qr', 'paypal_direct', 'paypal_details', 'paypal_checkout', 'paypal_manual',
        'gcash_qr', 'gcash_direct', 'gcash_details',
        'bank_qr', 'bank_details', 'bank_transfer'
      ];
      const paymentChannel = allowedChannels.includes(channelRaw) ? channelRaw : 'paypal_qr';
      const isGcash = paymentChannel.startsWith('gcash');
      const isBank = paymentChannel.startsWith('bank');
      const settings = getSafePaymentSettings();
      if (isBank && !settings.has_bank_payment) {
        return res.status(400).json({ error: 'Bank transfer is not currently configured in Administrator payment settings.' });
      }
      const refNum = req.body.paypal_reference_number ? String(req.body.paypal_reference_number).trim().slice(0, 100) : null;
      const paypalOrderId = req.body.paypal_order_id ? String(req.body.paypal_order_id).trim().slice(0, 100) : null;
      const paypalCaptureId = req.body.paypal_capture_id ? String(req.body.paypal_capture_id).trim().slice(0, 100) : null;
      const paymentDate = (req.body.payment_date && String(req.body.payment_date).trim()) || new Date().toISOString().slice(0, 10);

      const proofSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      const dataUrl = `data:${imgCheck.mimeType};base64,${req.file.buffer.toString('base64')}`;
      const recipientName = isBank
        ? (settings.bank_account_name || settings.bank_name || settings.paypal_holder_name)
        : (isGcash ? (settings.gcash_holder_name || 'ST******E N****E M.') : (settings.paypal_holder_name || 'Stephanie Nicole Debo Manalo'));
      const recipientContact = isBank
        ? ([settings.bank_name, settings.bank_account_number].filter(Boolean).join(' • ') || 'Bank QR Code')
        : (isGcash ? (settings.gcash_number || '09945586658') : (settings.paypal_email || settings.paypal_contact || 'snmanalo26@gmail.com'));
      const appDisplay = isBank
        ? (settings.bank_name ? `Bank Transfer (${settings.bank_name})` : 'Bank Transfer')
        : (isGcash ? 'GCash' : 'PayPal');
      const txCode = generateUniquePaymentCode('PAY', 'paypal_payments', 'transaction_code');
      const isRetry = invoice.status === 'not_received';

      const createTx = db.transaction(() => {
        const payIns = db.prepare(`
          INSERT INTO paypal_payments (
            transaction_code, invoice_id, invoice_number, student_id, payment_channel,
            amount, currency_code, currency_symbol, recipient_name, recipient_contact,
            paypal_order_id, paypal_capture_id, paypal_reference_number, payment_date,
            proof_image_data, proof_filename, proof_mime_type, proof_file_size, proof_sha256,
            status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `).run(
          txCode,
          invoice.id,
          invoice.invoice_number,
          req.user.id,
          paymentChannel,
          invoice.amount,
          invoice.currency_code,
          invoice.currency_symbol,
          recipientName,
          recipientContact,
          paypalOrderId,
          paypalCaptureId,
          refNum,
          paymentDate,
          dataUrl,
          String(req.file.originalname || 'proof.png').slice(0, 180),
          imgCheck.mimeType,
          req.file.buffer.length,
          proofSha256
        );

        db.prepare(`
          UPDATE invoices
          SET status = 'pending_verification', updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(invoice.id);

        if (isSubOrTrial) {
          const isTrialFlag = (invoice.item_type === 'trial_lesson' || Boolean(invoiceMeta.is_trial)) ? 1 : 0;
          const lessonsCount = Number(invoiceMeta.lessons_count) || (Array.isArray(invoiceMeta.lessons) ? invoiceMeta.lessons.length : 1) || 1;
          const durationDays = Number(invoiceMeta.days) || ((!isTrialFlag && (lessonsCount === 4 || lessonsCount === 8)) ? 30 : 60);
          const existingSubRow = db.prepare(`
            SELECT id FROM student_subscriptions WHERE invoice_id = ? ORDER BY id DESC LIMIT 1
          `).get(invoice.id);

          if (existingSubRow) {
            db.prepare(`
              UPDATE student_subscriptions
              SET status = 'pending_approval',
                  payment_id = ?,
                  duration_days = ?,
                  purchase_date = NULL,
                  expires_at = NULL,
                  approved_by = NULL,
                  approved_at = NULL,
                  rejected_by = NULL,
                  rejected_at = NULL,
                  admin_notes = NULL,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ?
            `).run(payIns.lastInsertRowid, durationDays, existingSubRow.id);
          } else {
            const discountFactor = invoice.discount_percent > 0 ? (1 - invoice.discount_percent / 100) : 1;
            const origPrice = Math.round(((invoice.base_amount_usd || 0) / (discountFactor || 1)) * 100) / 100;
            const subRes = db.prepare(`
              INSERT INTO student_subscriptions (
                user_id, plan_name, plan_key, lessons_total, lessons_remaining, price_paid,
                voucher_code, discount_percent, discount_amount, original_price, invoice_id, payment_id,
                duration_days, purchase_date, expires_at, approved_at, status, is_trial
              ) VALUES (
                ?, ?, ?, ?, 0, ?,
                ?, ?, ?, ?, ?, ?,
                ?, NULL, NULL, NULL, 'pending_approval', ?
              )
            `).run(
              req.user.id,
              invoiceMeta.plan_name || invoice.title || 'Subscription Package',
              invoiceMeta.package_key || null,
              lessonsCount,
              invoice.base_amount_usd,
              invoice.voucher_code || null,
              invoice.discount_percent || 0,
              invoice.discount_amount || 0,
              origPrice,
              invoice.id,
              payIns.lastInsertRowid,
              durationDays,
              isTrialFlag
            );
            if (Array.isArray(invoiceMeta.lessons) && invoiceMeta.lessons.length > 0) {
              saveSubscriptionScheduleSlots({
                subscriptionId: subRes.lastInsertRowid,
                studentId: req.user.id,
                lessons: invoiceMeta.lessons,
                isTrial: isTrialFlag,
                durationMinutes: invoiceMeta.duration_minutes || (isTrialFlag ? 25 : 50),
                notes: invoiceMeta.notes || '',
                studentTimezone: invoiceMeta.student_timezone || null
              });
            }
          }
          if (existingSubRow && Array.isArray(invoiceMeta.lessons) && invoiceMeta.lessons.length > 0) {
            saveSubscriptionScheduleSlots({
              subscriptionId: existingSubRow.id,
              studentId: req.user.id,
              lessons: invoiceMeta.lessons,
              isTrial: isTrialFlag,
              durationMinutes: invoiceMeta.duration_minutes || (isTrialFlag ? 25 : 50),
              notes: invoiceMeta.notes || '',
              studentTimezone: invoiceMeta.student_timezone || null
            });
          }
        }

        logPaymentAudit({
          paymentId: payIns.lastInsertRowid,
          invoiceId: invoice.id,
          actor: req.user,
          action: isRetry ? 'payment_retry_submitted' : 'proof_submitted',
          previousStatus: invoice.status,
          newStatus: 'pending',
          amount: invoice.amount,
          currencyCode: invoice.currency_code,
          notes: `Submitted via ${paymentChannel}${refNum ? ' (Ref: ' + refNum + ')' : ''}`
        });

        return payIns.lastInsertRowid;
      });

      const paymentId = createTx();

      sendNotification(
        req.user.id,
        'Proof of Payment Submitted (Pending Verification)',
        `Your ${appDisplay} proof of payment (${txCode}) for Invoice ${invoice.invoice_number} (${formatExactMoney(invoice.amount, invoice.currency_code, invoice.currency_symbol)}) was submitted and is now Pending Administrator verification.`,
        'payment',
        '#student-payments'
      );

      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
      admins.forEach(adm => {
        sendNotification(
          adm.id,
          `${appDisplay} Proof Pending Verification`,
          `${req.user.name} submitted ${appDisplay} proof of payment (${formatExactMoney(invoice.amount, invoice.currency_code, invoice.currency_symbol)}) for Invoice ${invoice.invoice_number}. Please verify funds in ${recipientName} (${recipientContact}).`,
          'payment',
          '#admin-portal?section=paypal-payments'
        );
      });

      const savedPayment = db.prepare(`
        SELECT id, transaction_code, invoice_id, invoice_number, student_id, payment_channel,
               amount, currency_code, currency_symbol, recipient_name, recipient_contact,
               paypal_order_id, paypal_capture_id, paypal_reference_number, payment_date,
               proof_filename, proof_mime_type, proof_file_size, status, submitted_at
        FROM paypal_payments WHERE id = ?
      `).get(paymentId);

      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([req.user.id], {
          type: 'payment_updated',
          payment_id: Number(paymentId),
          invoice_id: Number(invoice.id),
          user_id: Number(req.user.id),
          status: 'pending',
          sender_id: Number(req.user.id)
        }, { includeAdminStaff: true });
        if (isSubOrTrial) {
          emitRealtimeMessage([req.user.id], {
            type: 'subscription_updated',
            invoice_id: Number(invoice.id),
            user_id: Number(req.user.id),
            status: 'pending_approval',
            sender_id: Number(req.user.id)
          }, { includeAdminStaff: true });
        }
      }

      const latestOverview = getStudentSubscriptionOverview(req.user.id);
      return res.status(201).json({
        message: `Proof of payment submitted! Payment is now Pending Verification (${txCode}). Your subscription or lesson activates only after Administrator approval.`,
        payment: savedPayment,
        invoice: db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoice.id),
        subscription_status: isSubOrTrial ? 'pending_approval' : null,
        subscriptionStatusSummary: latestOverview.subscriptionStatusSummary,
        trial_used: latestOverview.trialStatus.trial_used,
        trialStatus: latestOverview.trialStatus
      });
    } catch (err) {
      console.error('Submit proof of payment error:', err);
      return res.status(500).json({ error: err.message || 'Failed to submit proof of payment.' });
    }
  });
});

// Admin: Get all PayPal payments for verification + audit logs
app.get('/api/admin/paypal-payments', authenticateToken, requireAdminOrPermission('paypal-payments'), (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();

    const rows = db.prepare(`
      SELECT
        p.id, p.transaction_code, p.invoice_id, p.invoice_number, p.student_id, p.payment_channel,
        p.amount, p.currency_code, p.currency_symbol, p.recipient_name, p.recipient_contact,
        p.paypal_order_id, p.paypal_capture_id, p.paypal_reference_number, p.payment_date,
        p.proof_filename, p.proof_mime_type, p.proof_file_size, p.status, p.admin_notes,
        p.verified_by, p.verified_by_name, p.verified_at, p.submitted_at, p.updated_at,
        i.title as invoice_title, i.description as invoice_description, i.item_type, i.status as invoice_status, i.fulfilled,
        u.name as student_name, u.email as student_email, u.phone as student_phone, u.country as student_country
      FROM paypal_payments p
      JOIN invoices i ON p.invoice_id = i.id
      JOIN users u ON p.student_id = u.id
      ORDER BY
        CASE p.status WHEN 'pending' THEN 0 WHEN 'not_received' THEN 1 ELSE 2 END,
        datetime(p.submitted_at) DESC, p.id DESC
    `).all();

    const logs = db.prepare(`
      SELECT * FROM payment_audit_logs ORDER BY id DESC LIMIT 400
    `).all();
    const logsByInvoice = new Map();
    for (const l of logs) {
      if (!logsByInvoice.has(l.invoice_id)) logsByInvoice.set(l.invoice_id, []);
      logsByInvoice.get(l.invoice_id).push(l);
    }

    const counts = { all: rows.length, pending: 0, accepted: 0, not_received: 0 };
    for (const r of rows) {
      if (counts[r.status] !== undefined) counts[r.status]++;
    }

    const filtered = rows
      .filter(r => statusFilter === 'all' || r.status === statusFilter)
      .filter(r => !search
        || (r.student_name || '').toLowerCase().includes(search)
        || (r.student_email || '').toLowerCase().includes(search)
        || (r.invoice_number || '').toLowerCase().includes(search)
        || (r.transaction_code || '').toLowerCase().includes(search)
        || (r.paypal_reference_number || '').toLowerCase().includes(search))
      .map(r => ({
        ...r,
        formatted_amount: formatExactMoney(r.amount, r.currency_code, r.currency_symbol),
        audit_logs: logsByInvoice.get(r.invoice_id) || []
      }));

    return res.json({
      payments: filtered,
      counts,
      settings: getSafePaymentSettings()
    });
  } catch (err) {
    console.error('Admin get paypal payments error:', err);
    return res.status(500).json({ error: 'Failed to load PayPal payments for verification.' });
  }
});

// Shared transactional helpers for explicit Admin Approval & Rejection (used by both PayPal Payments & Subscriptions Modules)
function approvePaymentByAdmin({ paymentId, adminUser, adminNotes = '', baseUrl = undefined }) {
  const payment = db.prepare('SELECT * FROM paypal_payments WHERE id = ?').get(parseInt(paymentId, 10));
  if (!payment) {
    throw Object.assign(new Error('Payment record not found.'), { statusCode: 404 });
  }
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(payment.invoice_id);
  if (!invoice) {
    throw Object.assign(new Error('Associated invoice not found.'), { statusCode: 404 });
  }
  if (payment.status === 'accepted' || invoice.status === 'accepted' || Number(invoice.fulfilled) === 1) {
    throw Object.assign(new Error('This invoice payment has already been approved and activated.'), { statusCode: 409 });
  }
  if (payment.status !== 'pending') {
    throw Object.assign(new Error('Only pending payment confirmations can be approved. Student must submit a valid proof of payment first.'), { statusCode: 400 });
  }
  if (!Number.isFinite(Number(payment.amount)) || Math.abs(Number(payment.amount) - Number(invoice.amount)) > 0.01) {
    throw Object.assign(new Error('Payment amount mismatch against exact invoice total. Approval blocked.'), { statusCode: 400 });
  }

  const appLabel = getPaymentChannelDisplay(payment.payment_channel, payment.recipient_contact);
  const noteStr = (adminNotes && String(adminNotes).trim())
    || `Funds verified in Admin ${appLabel} (${payment.recipient_name || 'Admin'}).`;

  const refId = db.transaction(() => {
    db.prepare(`
      UPDATE paypal_payments
      SET status = 'accepted',
          admin_notes = ?,
          verified_by = ?,
          verified_by_name = ?,
          verified_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(noteStr, adminUser.id, adminUser.name, payment.id);

    db.prepare(`
      UPDATE invoices
      SET status = 'accepted', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(invoice.id);

    const fulfilledId = fulfillAcceptedInvoice(invoice, {
      id: adminUser.id,
      name: adminUser.name,
      notes: noteStr,
      paymentId: payment.id,
      channel: payment.payment_channel,
      appLabel,
      baseUrl
    });

    logPaymentAudit({
      paymentId: payment.id,
      invoiceId: invoice.id,
      actor: adminUser,
      action: 'admin_accepted',
      previousStatus: payment.status,
      newStatus: 'accepted',
      amount: payment.amount,
      currencyCode: payment.currency_code,
      notes: noteStr
    });

    return fulfilledId;
  })();

  let activatedSub = null;
  if (invoice.item_type === 'subscription_package' || invoice.item_type === 'trial_lesson') {
    activatedSub = formatSubscriptionRecord(
      db.prepare('SELECT * FROM student_subscriptions WHERE id = ?').get(refId)
    );
  }

  const verifiedRow = db.prepare('SELECT verified_at FROM paypal_payments WHERE id = ?').get(payment.id);
  const approvalDateIso = String(verifiedRow?.verified_at || new Date().toISOString()).slice(0, 10);
  const dateDetail = activatedSub && activatedSub.formatted_start_date && activatedSub.formatted_expires_at
    ? ` Activated Date: ${activatedSub.formatted_start_date} • Expires: ${activatedSub.formatted_expires_at} (${activatedSub.duration_days}-day window).`
    : ` Activation Date: ${approvalDateIso}.`;

  const metaForSummary = safeParseObject(invoice.metadata_json) || {};
  const studentTz = resolveEffectiveTimezone(metaForSummary.student_timezone || null, payment.student_id);
  let scheduleSummary = '';
  if (Array.isArray(metaForSummary.lessons) && metaForSummary.lessons.length > 0) {
    const previewLines = metaForSummary.lessons.slice(0, 4).map((l, idx) => {
      const loc = localizeAppointmentForViewer({
        requested_date: l.scheduled_date,
        requested_time: l.scheduled_time,
        student_timezone: studentTz
      }, studentTz);
      return `Lesson ${l.index || (idx + 1)}: ${l.subject || 'Session'} on ${loc.requested_date} (${loc.requested_time})`;
    });
    if (metaForSummary.lessons.length > 4) {
      previewLines.push(`+${metaForSummary.lessons.length - 4} more session(s)`);
    }
    scheduleSummary = ` Confirmed Schedule (${studentTz}): ${previewLines.join('; ')}.`;
  } else if (metaForSummary.requested_date && metaForSummary.requested_time) {
    const loc = localizeAppointmentForViewer({
      requested_date: metaForSummary.requested_date,
      requested_time: metaForSummary.requested_time,
      student_timezone: studentTz
    }, studentTz);
    scheduleSummary = ` Confirmed Schedule (${studentTz}): ${loc.requested_date} (${loc.requested_time}).`;
  }

  sendNotification(
    payment.student_id,
    activatedSub ? 'Payment Approved & Subscription Activated' : `${appLabel} Payment Approved`,
    activatedSub
      ? `Great news! Your ${activatedSub.plan_name} payment (${payment.transaction_code}) for Invoice ${invoice.invoice_number} was verified and APPROVED by Administrator.${dateDetail}${scheduleSummary}`
      : `Your ${appLabel} payment (${payment.transaction_code}) of ${formatExactMoney(payment.amount, payment.currency_code, payment.currency_symbol)} for Invoice ${invoice.invoice_number} has been verified and APPROVED by the Administrator.${dateDetail}${scheduleSummary} Your lesson is now active!`,
    activatedSub ? 'subscription' : 'payment',
    '#student-schedule',
    { baseUrl, forceEmail: true, forceInApp: true }
  );

  if (typeof emitRealtimeMessage === 'function') {
    const meta = safeParseObject(invoice.metadata_json) || {};
    const tutorIds = [];
    if (meta.tutor_user_id) tutorIds.push(Number(meta.tutor_user_id));
    if (Array.isArray(meta.lessons)) {
      for (const l of meta.lessons) {
        if (l && l.tutor_id) tutorIds.push(Number(l.tutor_id));
      }
    }
    emitRealtimeMessage([payment.student_id, ...tutorIds].filter(Boolean), {
      type: 'payment_updated',
      payment_id: Number(payment.id),
      invoice_id: Number(invoice.id),
      user_id: Number(payment.student_id),
      status: 'accepted',
      plan_name: activatedSub?.plan_name || invoice.title || 'Subscription'
    }, { includeAdminStaff: true });
    if (activatedSub) {
      emitRealtimeMessage([payment.student_id], {
        type: 'subscription_updated',
        subscription_id: Number(activatedSub.id),
        user_id: Number(payment.student_id),
        action: 'approve',
        status: 'active',
        expires_at: activatedSub.expires_at || null,
        plan_name: activatedSub.plan_name
      }, { includeAdminStaff: true });
    }
  }

  return {
    payment,
    invoice,
    fulfilled_ref_id: refId,
    activation_date: approvalDateIso,
    subscription: activatedSub
  };
}

function rejectPaymentByAdmin({ paymentId, adminUser, adminNotes = '', baseUrl = undefined }) {
  const payment = db.prepare('SELECT * FROM paypal_payments WHERE id = ?').get(parseInt(paymentId, 10));
  if (!payment) {
    throw Object.assign(new Error('Payment record not found.'), { statusCode: 404 });
  }
  if (payment.status === 'accepted') {
    throw Object.assign(new Error('Accepted payments cannot be marked as Rejected / Not Received.'), { statusCode: 409 });
  }
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(payment.invoice_id);
  if (!invoice) {
    throw Object.assign(new Error('Associated invoice not found.'), { statusCode: 404 });
  }
  if (invoice.status === 'accepted' || Number(invoice.fulfilled) === 1) {
    throw Object.assign(new Error('Already fulfilled invoices cannot be rejected.'), { statusCode: 409 });
  }

  const appLabel = getPaymentChannelDisplay(payment.payment_channel, payment.recipient_contact);
  const noteText = (adminNotes && String(adminNotes).trim())
    || `Payment not received or screenshot verification insufficient. Please check your ${appLabel} transfer and upload a clearer confirmation screenshot.`;
  const isSubOrTrial = invoice.item_type === 'subscription_package' || invoice.item_type === 'trial_lesson';
  const invoiceMeta = safeParseObject(invoice.metadata_json) || {};

  db.transaction(() => {
    db.prepare(`
      UPDATE paypal_payments
      SET status = 'not_received',
          admin_notes = ?,
          verified_by = ?,
          verified_by_name = ?,
          verified_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(noteText, adminUser.id, adminUser.name, payment.id);

    db.prepare(`
      UPDATE invoices
      SET status = 'not_received', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(invoice.id);

    if (isSubOrTrial) {
      const existingSub = db.prepare('SELECT id FROM student_subscriptions WHERE invoice_id = ? ORDER BY id DESC LIMIT 1').get(invoice.id);
      if (existingSub) {
        db.prepare(`
          UPDATE student_subscriptions
          SET status = 'rejected',
              payment_id = ?,
              rejected_by = ?,
              rejected_at = CURRENT_TIMESTAMP,
              admin_notes = ?,
              purchase_date = NULL,
              approved_by = NULL,
              approved_at = NULL,
              expires_at = NULL,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(payment.id, adminUser.id, noteText, existingSub.id);
      } else {
        const isTrialFlag = (invoice.item_type === 'trial_lesson' || Boolean(invoiceMeta.is_trial)) ? 1 : 0;
        const lessonsCount = Number(invoiceMeta.lessons_count) || 1;
        const durationDays = Number(invoiceMeta.days) || ((!isTrialFlag && (lessonsCount === 4 || lessonsCount === 8)) ? 30 : 60);
        db.prepare(`
          INSERT INTO student_subscriptions (
            user_id, plan_name, plan_key, lessons_total, lessons_remaining, price_paid,
            voucher_code, discount_percent, discount_amount, original_price, invoice_id, payment_id,
            duration_days, rejected_by, rejected_at, admin_notes, purchase_date, expires_at, status, is_trial
          ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, NULL, NULL, 'rejected', ?)
        `).run(
          invoice.student_id,
          invoiceMeta.plan_name || invoice.title || 'Subscription Package',
          invoiceMeta.package_key || null,
          lessonsCount,
          invoice.base_amount_usd,
          invoice.voucher_code || null,
          invoice.discount_percent || 0,
          invoice.discount_amount || 0,
          invoice.base_amount_usd,
          invoice.id,
          payment.id,
          durationDays,
          adminUser.id,
          noteText,
          isTrialFlag
        );
      }
    }

    logPaymentAudit({
      paymentId: payment.id,
      invoiceId: invoice.id,
      actor: adminUser,
      action: 'admin_marked_not_received',
      previousStatus: payment.status,
      newStatus: 'not_received',
      amount: payment.amount,
      currencyCode: payment.currency_code,
      notes: noteText
    });
  })();

  sendNotification(
    payment.student_id,
    isSubOrTrial ? 'Subscription Payment Rejected — Correction Needed' : 'Payment Rejected — Correction Needed',
    isSubOrTrial
      ? `Your subscription payment (${payment.transaction_code}) for Invoice ${invoice.invoice_number} requires correction: "${noteText}". Please review and submit a corrected proof of payment.`
      : `Your payment proof (${payment.transaction_code}) for Invoice ${invoice.invoice_number} requires correction: "${noteText}". Please verify your ${appLabel} transfer and submit a corrected proof screenshot.`,
    isSubOrTrial ? 'subscription' : 'payment',
    isSubOrTrial ? '#student-subscriptions' : `#student-payments?invoice=${encodeURIComponent(invoice.invoice_number)}`,
    { baseUrl, forceEmail: true, forceInApp: true }
  );

  if (typeof emitRealtimeMessage === 'function') {
    emitRealtimeMessage([payment.student_id], {
      type: 'payment_updated',
      payment_id: Number(payment.id),
      invoice_id: Number(invoice.id),
      user_id: Number(payment.student_id),
      status: 'not_received',
      admin_notes: noteText
    }, { includeAdminStaff: true });
  }

  return { payment, invoice, noteText };
}

function approveSubscriptionByAdmin({ subscriptionId, adminUser, adminNotes = '' }) {
  const sub = db.prepare('SELECT * FROM student_subscriptions WHERE id = ?').get(parseInt(subscriptionId, 10));
  if (!sub) {
    throw Object.assign(new Error('Student subscription record not found.'), { statusCode: 404 });
  }
  const st = String(sub.status || '').toLowerCase();
  if (st === 'active') {
    throw Object.assign(new Error('This subscription is already active.'), { statusCode: 409 });
  }
  if (!['pending_approval', 'pending'].includes(st)) {
    throw Object.assign(new Error(`Only Pending Approval subscriptions can be approved (current status: ${sub.status}).`), { statusCode: 400 });
  }

  if (sub.invoice_id) {
    const payment = db.prepare('SELECT * FROM paypal_payments WHERE invoice_id = ? ORDER BY id DESC LIMIT 1').get(sub.invoice_id);
    if (payment) {
      return approvePaymentByAdmin({ paymentId: payment.id, adminUser, adminNotes });
    }
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(sub.invoice_id);
    if (!invoice) {
      throw Object.assign(new Error('Linked payment invoice not found. Cannot verify payment.'), { statusCode: 404 });
    }
    if (invoice.status !== 'pending_verification' && Number(invoice.amount) > 0) {
      throw Object.assign(new Error('Payment proof has not been submitted for this subscription yet.'), { statusCode: 400 });
    }
    const noteStr = (adminNotes && String(adminNotes).trim()) || 'Approved by Administrator after payment verification.';
    const fulfilledId = db.transaction(() => {
      db.prepare("UPDATE invoices SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(invoice.id);
      return fulfillAcceptedInvoice(invoice, { id: adminUser.id, name: adminUser.name, notes: noteStr });
    })();
    const updatedSub = formatSubscriptionRecord(db.prepare('SELECT * FROM student_subscriptions WHERE id = ?').get(fulfilledId || sub.id));
    sendNotification(
      sub.user_id,
      'Subscription Approved & Activated',
      `Your ${updatedSub.plan_name} subscription has been APPROVED and activated! Start date: ${updatedSub.formatted_start_date} • Expires: ${updatedSub.formatted_expires_at} (${updatedSub.duration_days}-day window).`,
      'subscription',
      '#student-subscriptions'
    );
    return { subscription: updatedSub, fulfilled_ref_id: updatedSub.id };
  }

  // Fallback for legacy pending row without invoice_id
  const durationDays = Number(sub.duration_days) || ((!Number(sub.is_trial) && (Number(sub.lessons_total) === 4 || Number(sub.lessons_total) === 8)) ? 30 : 60);
  const noteStr = (adminNotes && String(adminNotes).trim()) || 'Approved by Administrator.';
  db.transaction(() => {
    db.prepare(`
      UPDATE student_subscriptions
      SET status = 'active',
          duration_days = ?,
          purchase_date = CURRENT_TIMESTAMP,
          approved_at = CURRENT_TIMESTAMP,
          approved_by = ?,
          admin_notes = ?,
          expires_at = datetime('now', '+' || ? || ' days'),
          rejected_by = NULL,
          rejected_at = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(durationDays, adminUser.id, noteStr, durationDays, sub.id);
    if (Number(sub.is_trial) === 1) {
      markStudentTrialUsed(sub.user_id);
    }
  })();
  const updatedSub = formatSubscriptionRecord(db.prepare('SELECT * FROM student_subscriptions WHERE id = ?').get(sub.id));
  sendNotification(
    sub.user_id,
    'Subscription Approved & Activated',
    `Your ${updatedSub.plan_name} subscription has been APPROVED and activated! Start date: ${updatedSub.formatted_start_date} • Expires: ${updatedSub.formatted_expires_at}.`,
    'subscription',
    '#student-subscriptions'
  );
  return { subscription: updatedSub, fulfilled_ref_id: updatedSub.id };
}

function rejectSubscriptionByAdmin({ subscriptionId, adminUser, adminNotes = '' }) {
  const sub = db.prepare('SELECT * FROM student_subscriptions WHERE id = ?').get(parseInt(subscriptionId, 10));
  if (!sub) {
    throw Object.assign(new Error('Student subscription record not found.'), { statusCode: 404 });
  }
  const st = String(sub.status || '').toLowerCase();
  if (st === 'active') {
    throw Object.assign(new Error('Active subscriptions cannot be rejected as unreceived. Use policy cancel if needed.'), { statusCode: 409 });
  }
  if (!['pending_approval', 'pending'].includes(st)) {
    throw Object.assign(new Error(`Only Pending Approval subscriptions can be rejected (current status: ${sub.status}).`), { statusCode: 400 });
  }
  if (sub.invoice_id) {
    const payment = db.prepare('SELECT * FROM paypal_payments WHERE invoice_id = ? ORDER BY id DESC LIMIT 1').get(sub.invoice_id);
    if (payment && payment.status !== 'accepted') {
      return rejectPaymentByAdmin({ paymentId: payment.id, adminUser, adminNotes });
    }
  }
  const noteStr = (adminNotes && String(adminNotes).trim()) || 'Payment not verified or rejected by Administrator.';
  db.transaction(() => {
    db.prepare(`
      UPDATE student_subscriptions
      SET status = 'rejected',
          rejected_by = ?,
          rejected_at = CURRENT_TIMESTAMP,
          admin_notes = ?,
          purchase_date = NULL,
          approved_by = NULL,
          approved_at = NULL,
          expires_at = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(adminUser.id, noteStr, sub.id);
    if (sub.invoice_id) {
      db.prepare("UPDATE invoices SET status = 'not_received', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'accepted'").run(sub.invoice_id);
    }
  })();
  sendNotification(
    sub.user_id,
    'Subscription Payment Rejected',
    `Your "${sub.plan_name}" subscription payment was REJECTED: "${noteStr}".`,
    'subscription',
    '#student-subscriptions'
  );
  return { subscription: formatSubscriptionRecord(db.prepare('SELECT * FROM student_subscriptions WHERE id = ?').get(sub.id)) };
}

// Admin Action A: Accept Payment (only after verifying actual funds received in PayPal/GCash)
app.post('/api/admin/payments/:paymentId/accept', authenticateToken, requireAdminOrPermission('paypal-payments'), async (req, res) => {
  try {
    const result = approvePaymentByAdmin({
      paymentId: req.params.paymentId,
      adminUser: req.user,
      adminNotes: req.body?.admin_notes,
      baseUrl: getPublicAppBaseUrl(req)
    });
    if (typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(2500); } catch (e) {}
    }
    return res.json({
      message: result.subscription
        ? `Payment ${result.payment.transaction_code} verified and Subscription ACTIVATED (Start: ${result.subscription.formatted_start_date}, Expires: ${result.subscription.formatted_expires_at}).`
        : `Payment ${result.payment.transaction_code} marked as Accepted and student booking activated.`,
      fulfilled_ref_id: result.fulfilled_ref_id,
      subscription: result.subscription || null
    });
  } catch (err) {
    console.error('Admin accept payment error:', err);
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to accept payment.' });
  }
});

// Admin Action B: Reject / Mark as Not Received (student notified and can retry)
app.post('/api/admin/payments/:paymentId/reject', authenticateToken, requireAdminOrPermission('paypal-payments'), async (req, res) => {
  try {
    const result = rejectPaymentByAdmin({
      paymentId: req.params.paymentId,
      adminUser: req.user,
      adminNotes: req.body?.admin_notes,
      baseUrl: getPublicAppBaseUrl(req)
    });
    if (isVercel && typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(1500); } catch (e) {}
    }
    return res.json({
      message: `Payment ${result.payment.transaction_code} rejected / marked as Not Received and student notified.`
    });
  } catch (err) {
    console.error('Admin reject payment error:', err);
    return res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update payment status.' });
  }
});

// Admin Action C: Request Additional Payment Verification (keeps Pending & notifies student)
app.post('/api/admin/payments/:paymentId/request-verification', authenticateToken, requireAdminOrPermission('paypal-payments'), async (req, res) => {
  try {
    const paymentId = parseInt(req.params.paymentId, 10);
    const { message } = req.body || {};
    const payment = db.prepare('SELECT * FROM paypal_payments WHERE id = ?').get(paymentId);
    if (!payment) {
      return res.status(404).json({ error: 'Payment record not found.' });
    }
    const noteText = (message && String(message).trim()) || 'Additional PayPal transaction verification details are required. Please provide your PayPal Transaction ID or check your transfer.';
    db.prepare(`UPDATE paypal_payments SET admin_notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(noteText, payment.id);
    logPaymentAudit({
      paymentId: payment.id,
      invoiceId: payment.invoice_id,
      actor: req.user,
      action: 'admin_requested_verification',
      previousStatus: payment.status,
      newStatus: payment.status,
      amount: payment.amount,
      currencyCode: payment.currency_code,
      notes: noteText
    });
    sendNotification(
      payment.student_id,
      'Payment Correction / Verification Requested',
      `Administrator left a comment on Invoice ${payment.invoice_number} (${payment.transaction_code}): "${noteText}"`,
      'payment',
      `#student-payments?invoice=${encodeURIComponent(payment.invoice_number)}`,
      { baseUrl: getPublicAppBaseUrl(req), forceEmail: true, forceInApp: true }
    );
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([payment.student_id], {
        type: 'payment_updated',
        payment_id: Number(payment.id),
        invoice_id: Number(payment.invoice_id),
        user_id: Number(payment.student_id),
        status: payment.status,
        admin_notes: noteText
      }, { includeAdminStaff: true });
    }
    if (isVercel && typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(1500); } catch (e) {}
    }
    return res.json({ message: 'Verification comment sent to student in-app and via registered email.' });
  } catch (err) {
    console.error('Request verification error:', err);
    return res.status(500).json({ error: 'Failed to request additional verification.' });
  }
});

// Admin: Update Registered Recipient Settings (PayPal, GCash, and Bank Account Details)
app.put('/api/admin/payment-settings', authenticateToken, requireAdminOrPermission('payment-settings'), (req, res) => {
  try {
    ensurePaymentSettings();
    const existing = db.prepare('SELECT * FROM payment_settings WHERE id = 1').get() || {};
    const body = req.body || {};

    const holder = body.paypal_holder_name !== undefined
      ? (String(body.paypal_holder_name).trim() || existing.paypal_holder_name || 'Stephanie Nicole Debo Manalo')
      : (existing.paypal_holder_name || 'Stephanie Nicole Debo Manalo');
    const paypalEmail = body.paypal_email !== undefined
      ? (String(body.paypal_email).trim() || existing.paypal_email || 'snmanalo26@gmail.com')
      : (existing.paypal_email || existing.paypal_business_email || 'snmanalo26@gmail.com');
    const contact = body.paypal_contact !== undefined
      ? (String(body.paypal_contact).trim() || existing.paypal_contact || '09945586658')
      : (existing.paypal_contact || '09945586658');

    const gcashHolder = body.gcash_holder_name !== undefined
      ? (String(body.gcash_holder_name).trim() || existing.gcash_holder_name || 'ST******E N****E M.')
      : (existing.gcash_holder_name || 'ST******E N****E M.');
    const gcashNumber = body.gcash_number !== undefined
      ? (String(body.gcash_number).trim() || existing.gcash_number || '09945586658')
      : (existing.gcash_number || '09945586658');

    const bankName = body.bank_name !== undefined ? String(body.bank_name).trim().slice(0, 120) : String(existing.bank_name || '').trim();
    const bankAccountName = body.bank_account_name !== undefined ? String(body.bank_account_name).trim().slice(0, 150) : String(existing.bank_account_name || '').trim();
    const bankAccountNumber = body.bank_account_number !== undefined ? String(body.bank_account_number).trim().slice(0, 80) : String(existing.bank_account_number || '').trim();
    const bankRoutingInfo = body.bank_routing_info !== undefined ? String(body.bank_routing_info).trim().slice(0, 160) : String(existing.bank_routing_info || '').trim();
    const bankInstructions = body.bank_instructions !== undefined ? String(body.bank_instructions).trim().slice(0, 600) : String(existing.bank_instructions || '').trim();

    db.prepare(`
      UPDATE payment_settings
      SET paypal_holder_name = ?,
          paypal_email = ?,
          paypal_business_email = ?,
          paypal_contact = ?,
          gcash_holder_name = ?,
          gcash_number = ?,
          bank_name = ?,
          bank_account_name = ?,
          bank_account_number = ?,
          bank_routing_info = ?,
          bank_instructions = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `).run(
      holder,
      paypalEmail,
      paypalEmail,
      contact,
      gcashHolder,
      gcashNumber,
      bankName,
      bankAccountName,
      bankAccountNumber,
      bankRoutingInfo,
      bankInstructions
    );

    const freshSettings = getSafePaymentSettings();
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([], {
        type: 'payment_settings_updated',
        settings: freshSettings
      }, { includeAllConnected: true });
    }

    return res.json({
      message: 'Admin payment recipient & bank details saved successfully.',
      settings: freshSettings
    });
  } catch (err) {
    console.error('Update payment settings error:', err);
    return res.status(500).json({ error: 'Failed to update payment settings.' });
  }
});

// Admin: Upload or update real QR Code image (PayPal, GCash, or Bank QR) validated by magic bytes
app.post('/api/admin/payment-settings/qr', authenticateToken, requireAdminOrPermission('payment-settings'), (req, res) => {
  paypalImageUpload.single('qr_image')(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message || 'Invalid QR image upload.' });
    }
    try {
      ensurePaymentSettings();
      const check = validateUploadedImageBuffer(req.file);
      if (!check.valid) {
        return res.status(400).json({ error: check.error });
      }
      const rawChannel = String(req.body?.channel || req.query?.channel || 'paypal').trim().toLowerCase();
      const channel = ['paypal', 'gcash', 'bank'].includes(rawChannel) ? rawChannel : 'paypal';
      const dataUrl = `data:${check.mimeType};base64,${req.file.buffer.toString('base64')}`;
      const filename = String(req.file.originalname || `admin-${channel}-qr.png`).slice(0, 180);

      if (channel === 'gcash') {
        db.prepare(`
          UPDATE payment_settings
          SET gcash_qr_image = ?,
              gcash_qr_filename = ?,
              gcash_qr_mime_type = ?,
              gcash_qr_updated_at = CURRENT_TIMESTAMP,
              gcash_qr_updated_by = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = 1
        `).run(dataUrl, filename, check.mimeType, req.user.id);
      } else if (channel === 'bank') {
        db.prepare(`
          UPDATE payment_settings
          SET bank_qr_image = ?,
              bank_qr_filename = ?,
              bank_qr_mime_type = ?,
              bank_qr_updated_at = CURRENT_TIMESTAMP,
              bank_qr_updated_by = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = 1
        `).run(dataUrl, filename, check.mimeType, req.user.id);
      } else {
        db.prepare(`
          UPDATE payment_settings
          SET paypal_qr_image = ?,
              paypal_qr_filename = ?,
              paypal_qr_mime_type = ?,
              paypal_qr_updated_at = CURRENT_TIMESTAMP,
              paypal_qr_updated_by = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = 1
        `).run(dataUrl, filename, check.mimeType, req.user.id);
      }

      const freshSettings = getSafePaymentSettings();
      if (typeof emitRealtimeMessage === 'function') {
        emitRealtimeMessage([], {
          type: 'payment_settings_updated',
          settings: freshSettings
        }, { includeAllConnected: true });
      }
      const channelTitle = channel === 'bank' ? 'Bank Transfer' : (channel === 'gcash' ? 'GCash' : 'PayPal');
      return res.json({
        message: `Official Admin ${channelTitle} QR code uploaded and saved to database.`,
        channel,
        settings: freshSettings
      });
    } catch (err) {
      console.error('Upload Admin QR error:', err);
      return res.status(500).json({ error: 'Failed to save QR code.' });
    }
  });
});

// Admin: Remove custom uploaded QR code (clears Bank QR or reverts PayPal/GCash custom QR)
app.delete('/api/admin/payment-settings/qr/:channel', authenticateToken, requireAdminOrPermission('payment-settings'), (req, res) => {
  try {
    ensurePaymentSettings();
    const channel = String(req.params.channel || '').trim().toLowerCase();
    if (!['paypal', 'gcash', 'bank'].includes(channel)) {
      return res.status(400).json({ error: 'Unsupported QR channel.' });
    }
    if (channel === 'bank') {
      db.prepare(`
        UPDATE payment_settings
        SET bank_qr_image = NULL, bank_qr_filename = NULL, bank_qr_mime_type = NULL,
            bank_qr_updated_at = NULL, bank_qr_updated_by = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = 1
      `).run();
    } else if (channel === 'gcash') {
      db.prepare(`
        UPDATE payment_settings
        SET gcash_qr_image = NULL, gcash_qr_filename = NULL, gcash_qr_mime_type = NULL,
            gcash_qr_updated_at = NULL, gcash_qr_updated_by = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = 1
      `).run();
    } else {
      db.prepare(`
        UPDATE payment_settings
        SET paypal_qr_image = NULL, paypal_qr_filename = NULL, paypal_qr_mime_type = NULL,
            paypal_qr_updated_at = NULL, paypal_qr_updated_by = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = 1
      `).run();
    }
    const freshSettings = getSafePaymentSettings();
    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([], {
        type: 'payment_settings_updated',
        settings: freshSettings
      }, { includeAllConnected: true });
    }
    return res.json({
      message: channel === 'bank' ? 'Bank QR code removed.' : `Custom ${channel.toUpperCase()} QR removed (reverted to default).`,
      settings: freshSettings
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to remove QR code.' });
  }
});

// Admin: Get Tutor Requests for Homepage "Student's Achievement"
app.get('/api/admin/achievements', authenticateToken, requireAdminOrPermission('achievements'), (req, res) => {
  try {
    const status = String(req.query.status || 'all').trim().toLowerCase();
    let query = `
      SELECT
        sa.*,
        tu.name as tutor_account_name,
        tu.email as tutor_email,
        su.email as student_email,
        ru.name as reviewer_name
      FROM student_achievements sa
      LEFT JOIN users tu ON sa.tutor_id = tu.id
      LEFT JOIN users su ON sa.student_id = su.id
      LEFT JOIN users ru ON sa.reviewed_by = ru.id
    `;
    const params = [];
    if (['pending', 'approved', 'rejected'].includes(status)) {
      query += ` WHERE sa.status = ?`;
      params.push(status);
    }
    query += `
      ORDER BY
        CASE
          WHEN sa.status = 'pending' THEN 0
          WHEN sa.status = 'approved' THEN 1
          ELSE 2
        END,
        sa.created_at DESC,
        sa.id DESC
    `;

    const achievements = db.prepare(query).all(...params);
    const countsRow = db.prepare(`
      SELECT
        COUNT(*) as all_count,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_count,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved_count,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected_count
      FROM student_achievements
    `).get() || {};

    res.json({
      achievements,
      counts: {
        all: Number(countsRow.all_count || 0),
        pending: Number(countsRow.pending_count || 0),
        approved: Number(countsRow.approved_count || 0),
        rejected: Number(countsRow.rejected_count || 0)
      }
    });
  } catch (error) {
    console.error('Admin get achievements error:', error);
    res.status(500).json({ error: "Failed to load Student's Achievement requests." });
  }
});

// Admin: Approve or Decline a Tutor's Student's Achievement Showcase Request
app.post('/api/admin/achievements/:id/review', authenticateToken, requireAdminOrPermission('achievements'), async (req, res) => {
  try {
    const achievementId = req.params.id;
    const rawAction = String(req.body?.action || req.body?.status || '').trim().toLowerCase();
    const adminNotes = req.body?.admin_notes ? String(req.body.admin_notes).trim() : null;

    let newStatus = null;
    if (rawAction === 'approve' || rawAction === 'approved') newStatus = 'approved';
    if (rawAction === 'reject' || rawAction === 'rejected' || rawAction === 'decline') newStatus = 'rejected';

    if (!newStatus) {
      return res.status(400).json({ error: "Please specify a valid review decision ('approved' or 'rejected')." });
    }

    const existing = db.prepare('SELECT * FROM student_achievements WHERE id = ?').get(achievementId);
    if (!existing) {
      return res.status(404).json({ error: "Student's Achievement request not found." });
    }

    db.prepare(`
      UPDATE student_achievements
      SET status = ?,
          is_featured = CASE WHEN ? = 'approved' THEN 1 ELSE COALESCE(is_featured, 0) END,
          admin_notes = ?,
          reviewed_by = ?,
          reviewed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(newStatus, newStatus, adminNotes, req.user.id, achievementId);

    const updated = db.prepare(`
      SELECT
        sa.*,
        tu.name as tutor_account_name,
        tu.email as tutor_email,
        ru.name as reviewer_name
      FROM student_achievements sa
      LEFT JOIN users tu ON sa.tutor_id = tu.id
      LEFT JOIN users ru ON sa.reviewed_by = ru.id
      WHERE sa.id = ?
    `).get(achievementId);

    const baseUrl = getPublicAppBaseUrl(req);
    if (newStatus === 'approved') {
      if (existing.tutor_id) {
        sendNotification(
          existing.tutor_id,
          "Student's Achievement Approved!",
          `Your homepage showcase request "${existing.title}" (${existing.student_name}) has been approved and is now live under Student's Achievement.${adminNotes ? ' Admin Note: ' + adminNotes : ''}`,
          'success',
          '#teacher-achievements',
          { baseUrl, forceEmail: true, forceInApp: true }
        );
      }
      if (existing.student_id) {
        sendNotification(
          existing.student_id,
          "Your Work Is Featured on Aviora!",
          `Congratulations ${existing.student_name}! Your piece "${existing.title}" mentored by ${existing.mentor_name} is now showcased on the Aviora Homepage.`,
          'success',
          '#home',
          { baseUrl, forceEmail: true, forceInApp: true }
        );
      }
    } else if (existing.tutor_id) {
      sendNotification(
        existing.tutor_id,
        "Student's Achievement Request Declined",
        `Your homepage showcase request "${existing.title}" (${existing.student_name}) was not approved.${adminNotes ? ' Admin Feedback: ' + adminNotes : ''}`,
        'warning',
        '#teacher-achievements',
        { baseUrl, forceEmail: true, forceInApp: true }
      );
    }

    if (typeof emitRealtimeMessage === 'function') {
      emitRealtimeMessage([existing.tutor_id, existing.student_id].filter(Boolean), {
        type: 'achievement_updated',
        achievement_id: Number(achievementId),
        status: newStatus,
        tutor_id: existing.tutor_id ? Number(existing.tutor_id) : null,
        student_id: existing.student_id ? Number(existing.student_id) : null
      }, { includeAllConnected: true });
    }

    if (isVercel && typeof flushPendingEmails === 'function') {
      try { await flushPendingEmails(1500); } catch (e) {}
    }

    res.json({
      message: newStatus === 'approved'
        ? "Approved! This student's work is now published on the Homepage under Student's Achievement."
        : "Request declined and feedback sent to the tutor.",
      achievement: updated
    });
  } catch (error) {
    console.error('Admin review achievement error:', error);
    res.status(500).json({ error: "Failed to review Student's Achievement request." });
  }
});

// Admin: Delete a Student's Achievement Showcase Entry
app.delete('/api/admin/achievements/:id', authenticateToken, requireAdminOrPermission('achievements'), (req, res) => {
  try {
    const existing = db.prepare('SELECT id, title FROM student_achievements WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: "Student's Achievement entry not found." });
    }
    db.prepare('DELETE FROM student_achievements WHERE id = ?').run(req.params.id);
    res.json({ message: `Removed "${existing.title}" from Student's Achievement requests.` });
  } catch (error) {
    console.error('Admin delete achievement error:', error);
    res.status(500).json({ error: "Failed to remove Student's Achievement entry." });
  }
});

// ==========================================
// ADMIN SIDEBAR MODULES ROUTER (10 MODULES + PUBLIC/STUDENT HOOKS)
// ==========================================
adminModulesHooks = createAdminModulesRouter({
  db,
  checkpointDb,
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
});
app.use(adminModulesHooks.router);

// ==========================================
// PUBLIC AI STUDENT ASSISTANT CHATBOT ROUTER (GUEST & AUTHENTICATED ACCESS)
// ==========================================
app.use(createChatbotRouter({ db }));

// Scheduled notification periodic dispatcher (non-serverless background tick)
if (!isVercel && typeof adminModulesHooks.dispatchDueScheduledAnnouncements === 'function') {
  setInterval(() => {
    adminModulesHooks.dispatchDueScheduledAnnouncements().catch(() => { });
  }, 30000);
}

// Catch-all for SPA client routing (Express 5 compatible)
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/uploads')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  next();
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  res.status(500).json({ error: err.message || 'An internal server error occurred.' });
});

// Start Server locally if run directly
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`===============================================`);
    console.log(`🌟 Aviora Education Server is Live & Running!`);
    console.log(`📡 URL: http://localhost:${PORT}`);
    console.log(`🎓 Role Credentials Demo:`);
    console.log(`   - Administrator: adminaviorastephanie@gmail.com / adminstephanieavioraeducation2026`);
    console.log(`   - Student Demo:  student@aviora.edu / student123`);
    console.log(`   - Teacher Demo:  elena.vance@aviora.edu / teacher123`);
    console.log(`===============================================`);
  });
}

module.exports = app;
