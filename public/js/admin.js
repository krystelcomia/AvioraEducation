/**
 * AVIORA EDUCATION - ADMINISTRATOR DASHBOARD LOGIC
 */

const Admin = {
  currentSection: 'overview',
  users: [],
  currentRoleFilter: 'all',
  applications: [],
  tutors: [],
  students: [],
  requests: [],
  inquiries: [],
  currentInquiryFilter: 'all',
  selectedInquiry: null,
  selectedApp: null,
  currentChartMetric: 'sessions',
  analyticsData: [],
  applicationsChartData: [],
  buddySessions: [],
  buddyStudents: [],
  currentBuddyFilter: 'all',
  selectedBuddySession: null,
  achievements: [],
  achievementCounts: { all: 0, pending: 0, approved: 0, rejected: 0 },
  currentAchievementFilter: 'all',

  async init() {
    this.setupEventListeners();
    await this.loadDashboardMetrics();
    this.startAdminSyncPolling();
  },

  startAdminSyncPolling() {
    if (this.adminSyncPollTimer) {
      clearInterval(this.adminSyncPollTimer);
      this.adminSyncPollTimer = null;
    }
    const tick = async () => {
      const user = (typeof Auth !== 'undefined' && Auth.currentUser) || null;
      if (!user || (user.role !== 'admin' && user.role !== 'employee')) return;
      if (user.role !== 'admin') return;
      const adminView = document.getElementById('view-admin-portal');
      const isAdminPortalActive = adminView && !adminView.classList.contains('hidden') && adminView.style.display !== 'none';
      if (!isAdminPortalActive) return;

      const isEditingInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      const hasOpenModal = Boolean(document.querySelector('.modal-overlay.active'));

      try {
        const data = await API.getAdminDashboard();
        const m = data?.metrics || {};
        const pendingPayCount = Number(m.pendingPayments) || 0;
        const ppBadge = document.getElementById('admin-paypal-pending-badge');
        if (ppBadge) {
          if (pendingPayCount > 0) {
            ppBadge.textContent = pendingPayCount;
            ppBadge.style.display = 'inline-block';
          } else {
            ppBadge.style.display = 'none';
          }
        }
        const inqBadge = document.getElementById('admin-inquiries-badge');
        if (inqBadge) {
          inqBadge.textContent = m.pendingInquiries || 0;
          inqBadge.style.display = m.pendingInquiries > 0 ? 'inline-block' : 'none';
        }
        const msgBadge = document.getElementById('admin-messages-badge');
        if (msgBadge) {
          msgBadge.textContent = m.unreadAdminMessages || 0;
          msgBadge.style.display = m.unreadAdminMessages > 0 ? 'inline-block' : 'none';
        }
        const certsBadge = document.getElementById('admin-certs-badge');
        if (certsBadge) {
          certsBadge.textContent = m.pendingCertifications || 0;
          certsBadge.style.display = m.pendingCertifications > 0 ? 'inline-block' : 'none';
        }
        const achBadge = document.getElementById('admin-achievements-badge');
        if (achBadge) {
          achBadge.textContent = m.pendingAchievements || 0;
          achBadge.style.display = m.pendingAchievements > 0 ? 'inline-block' : 'none';
        }

        const sig = `${pendingPayCount}|${m.totalRequests || 0}|${m.platformVolume || 0}`;
        if (this._lastAdminSyncSig && this._lastAdminSyncSig !== sig) {
          this._lastAdminSyncSig = sig;
          if (this.currentSection === 'paypal-payments' && typeof AvioraPayments !== 'undefined' && AvioraPayments.loadAdminPayments) {
            AvioraPayments.loadAdminPayments(AvioraPayments.adminFilter || 'all');
          } else if (this.currentSection === 'subscriptions' && typeof AdminModules !== 'undefined' && AdminModules.loadSubscriptionsModule) {
            AdminModules.loadSubscriptionsModule();
          } else if (this.currentSection === 'overview') {
            this.loadDashboardMetrics();
          }
        } else {
          this._lastAdminSyncSig = sig;
        }

        if (!isEditingInput && !hasOpenModal && typeof AdminModules !== 'undefined') {
          const sec = this.currentSection;
          if (sec === 'inquiries') await AdminModules.loadInquiriesModule();
          else if (sec === 'certifications') await AdminModules.loadCertificationsModule();
          else if (sec === 'students') await AdminModules.loadStudentsModule();
          else if (sec === 'finance') await AdminModules.loadFinanceModule();
          else if (sec === 'subscriptions') await AdminModules.loadSubscriptionsModule();
          else if (sec === 'requests') await this.loadRequests();
          else if (sec === 'buddy') await this.loadBuddySessions(this.currentBuddyFilter || 'all');
          else if (sec === 'paypal-payments' && typeof AvioraPayments !== 'undefined' && AvioraPayments.loadAdminPayments) {
            await AvioraPayments.loadAdminPayments(AvioraPayments.adminFilter || 'all');
          }
        }
      } catch (e) { }
    };
    this.adminSyncPollTimer = setInterval(tick, 6000);
  },

  setupEventListeners() {
    // Admin Sidebar Navigation
    document.querySelectorAll('.admin-nav-item').forEach(item => {
      item.addEventListener('click', (e) => {
        const section = item.dataset.section;
        this.switchSection(section);
      });
    });

    // Role filter buttons for All User Accounts
    document.querySelectorAll('.user-filter-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.user-filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const role = btn.dataset.role;
        this.currentRoleFilter = role;
        this.loadUsers(role);
      });
    });

    // Real-time user search filter
    const userSearchInput = document.getElementById('admin-user-search');
    if (userSearchInput) {
      userSearchInput.addEventListener('input', (e) => {
        this.filterUsersBySearch(e.target.value);
      });
    }

    // Application filter buttons
    document.querySelectorAll('.app-filter-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.app-filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const status = btn.dataset.status;
        this.loadApplications(status);
      });
    });

    // Inquiry filter buttons (solely for Admin)
    document.querySelectorAll('.inquiry-filter-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.inquiry-filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const status = btn.dataset.status;
        this.currentInquiryFilter = status;
        this.loadInquiries(status);
      });
    });

    // Real-time inquiry search filter
    const inquirySearchInput = document.getElementById('admin-inquiry-search');
    if (inquirySearchInput) {
      inquirySearchInput.addEventListener('input', (e) => {
        this.filterInquiriesBySearch(e.target.value);
      });
    }

    // Inquiry Response Modal Events
    const inqModalClose = document.getElementById('admin-inquiry-modal-close');
    const inqModalCancel = document.getElementById('admin-inquiry-modal-cancel');
    const inqModal = document.getElementById('admin-inquiry-response-modal');
    if (inqModalClose) inqModalClose.addEventListener('click', () => this.closeInquiryResponseModal());
    if (inqModalCancel) inqModalCancel.addEventListener('click', () => this.closeInquiryResponseModal());
    if (inqModal) {
      inqModal.addEventListener('click', (e) => {
        if (e.target === inqModal) this.closeInquiryResponseModal();
      });
    }

    const inqForm = document.getElementById('admin-inquiry-response-form');
    if (inqForm) {
      inqForm.addEventListener('submit', (e) => this.handleInquiryResponseSubmit(e));
    }

    // Admin profile settings form submission
    const adminProfileForm = document.getElementById('admin-profile-settings-form');
    if (adminProfileForm) {
      adminProfileForm.addEventListener('submit', (e) => this.handleProfileSettingsSubmit(e));
    }

    // Close Review Modal
    const reviewCloseBtn = document.getElementById('admin-review-modal-close');
    if (reviewCloseBtn) {
      reviewCloseBtn.addEventListener('click', () => this.closeReviewModal());
    }

    const reviewOverlay = document.getElementById('admin-review-modal');
    if (reviewOverlay) {
      reviewOverlay.addEventListener('click', (e) => {
        if (e.target === reviewOverlay) this.closeReviewModal();
      });
    }

    // Modal Action Buttons
    const verifyBtn = document.getElementById('admin-action-verify-btn');
    if (verifyBtn) {
      verifyBtn.addEventListener('click', () => this.handleReviewDecision('under_review'));
    }

    const feedbackBtn = document.getElementById('admin-action-feedback-btn');
    if (feedbackBtn) {
      feedbackBtn.addEventListener('click', () => this.submitApplicationFeedback());
    }

    const approveBtn = document.getElementById('admin-action-approve-btn');
    if (approveBtn) {
      approveBtn.addEventListener('click', () => this.handleReviewDecision(approveBtn.dataset.action || 'approved'));
    }

    const rejectBtn = document.getElementById('admin-action-reject-btn');
    if (rejectBtn) {
      rejectBtn.addEventListener('click', () => this.handleReviewDecision('rejected'));
    }

    // Schedule Interview Modal Events
    const schedCloseBtn = document.getElementById('admin-schedule-modal-close');
    const schedCancelBtn = document.getElementById('admin-schedule-modal-cancel');
    const schedOverlay = document.getElementById('admin-schedule-interview-modal');
    const schedForm = document.getElementById('admin-schedule-interview-form');
    if (schedCloseBtn) schedCloseBtn.addEventListener('click', () => this.closeScheduleInterviewModal());
    if (schedCancelBtn) schedCancelBtn.addEventListener('click', () => this.closeScheduleInterviewModal());
    if (schedOverlay) {
      schedOverlay.addEventListener('click', (e) => {
        if (e.target === schedOverlay) this.closeScheduleInterviewModal();
      });
    }
    if (schedForm) {
      schedForm.addEventListener('submit', (e) => this.submitScheduleInterview(e));
    }

    // PayPal Verification Filters & Search
    document.querySelectorAll('.paypal-admin-filter').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.paypal-admin-filter').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        if (typeof AvioraPayments !== 'undefined' && AvioraPayments.loadAdminPayments) {
          AvioraPayments.loadAdminPayments(btn.dataset.status || 'all');
        }
      });
    });

    const paypalSearchInput = document.getElementById('admin-paypal-search');
    if (paypalSearchInput) {
      paypalSearchInput.addEventListener('input', (e) => {
        if (typeof AvioraPayments !== 'undefined') {
          AvioraPayments.adminSearch = e.target.value;
          AvioraPayments.loadAdminPayments(AvioraPayments.adminFilter || 'all');
        }
      });
    }

    const adminPayPalSettingsForm = document.getElementById('admin-paypal-settings-form');
    if (adminPayPalSettingsForm) {
      adminPayPalSettingsForm.addEventListener('submit', (e) => {
        if (typeof AvioraPayments !== 'undefined' && AvioraPayments.saveAdminPaymentSettings) {
          AvioraPayments.saveAdminPaymentSettings(e);
        }
      });
    }

    // Student's Achievement Showcase Filter Buttons
    document.querySelectorAll('.achievement-admin-filter').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.achievement-admin-filter').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentAchievementFilter = btn.dataset.status || 'all';
        this.loadAchievements(this.currentAchievementFilter);
      });
    });

    const announcementForm = document.getElementById('admin-announcement-form');
    if (announcementForm && !announcementForm.dataset.bound) {
      announcementForm.dataset.bound = 'true';
      announcementForm.addEventListener('submit', (e) => this.handleAnnouncementSubmit(e));
    }

    const emailjsForm = document.getElementById('admin-emailjs-config-form');
    if (emailjsForm && !emailjsForm.dataset.bound) {
      emailjsForm.dataset.bound = 'true';
      emailjsForm.addEventListener('submit', (e) => this.handleEmailJSConfigSubmit(e));
    }

    const testEmailjsBtn = document.getElementById('btn-test-emailjs-config');
    if (testEmailjsBtn && !testEmailjsBtn.dataset.bound) {
      testEmailjsBtn.dataset.bound = 'true';
      testEmailjsBtn.addEventListener('click', () => this.handleTestEmailJSDispatch());
    }
  },

  hasSectionPermission(section) {
    const user = (typeof Auth !== 'undefined') ? Auth.currentUser : null;
    if (!user) return false;
    if (user.role === 'admin') return true;
    if (user.role !== 'employee') return false;
    const perms = Array.isArray(user.employee_profile?.permissions) ? user.employee_profile.permissions : [];
    return perms.includes('all') || perms.includes(section);
  },

  getFirstPermittedSection() {
    const navItems = Array.from(document.querySelectorAll('#view-admin-portal .admin-nav-item[data-section]'));
    for (const item of navItems) {
      const sec = item.dataset.section;
      if (sec && this.hasSectionPermission(sec)) return sec;
    }
    return 'overview';
  },

  switchSection(section) {
    const user = (typeof Auth !== 'undefined') ? Auth.currentUser : null;
    if (user && user.role === 'employee' && !this.hasSectionPermission(section)) {
      const fallback = this.getFirstPermittedSection();
      if (fallback && fallback !== section && this.hasSectionPermission(fallback)) {
        if (typeof showToast === 'function') {
          showToast('Access denied: You do not have permission to view that section.', 'warning');
        }
        section = fallback;
      } else {
        if (typeof showToast === 'function') {
          showToast('Access denied: No modules are assigned to your account.', 'error');
        }
        return;
      }
    }
    this.currentSection = section;
    if (typeof AdminModules !== 'undefined' && AdminModules.stopMessagePolling && section !== 'messages') {
      AdminModules.stopMessagePolling();
    }

    // Update Sidebar Active Class
    document.querySelectorAll('.admin-nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.section === section);
    });

    // Hide all admin views
    document.querySelectorAll('.admin-view-panel').forEach(panel => {
      panel.style.display = 'none';
    });

    const activePanel = document.getElementById(`admin-panel-${section}`);
    if (activePanel) {
      activePanel.style.display = 'block';
    }

    // Load section specific data
    const hasModules = typeof AdminModules !== 'undefined';
    if (section === 'buddy') {
      this.loadBuddySessions(this.currentBuddyFilter || 'all');
    } else if (section === 'overview') {
      this.loadDashboardMetrics();
    } else if (section === 'users') {
      this.loadUsers(this.currentRoleFilter || 'all');
    } else if (section === 'applications') {
      this.loadApplications('pending');
    } else if (section === 'tutors') {
      this.loadTutors();
    } else if (section === 'students') {
      if (hasModules) AdminModules.loadStudentsModule();
      else this.loadStudents();
    } else if (section === 'requests') {
      this.loadRequests();
    } else if (section === 'inquiries') {
      if (hasModules) AdminModules.loadInquiriesModule();
      else this.loadInquiries(this.currentInquiryFilter || 'all');
    } else if (section === 'paypal-payments') {
      if (typeof AvioraPayments !== 'undefined' && AvioraPayments.loadAdminPayments) {
        AvioraPayments.loadAdminPayments(AvioraPayments.adminFilter || 'all');
      }
    } else if (section === 'payment-settings') {
      if (typeof AvioraPayments !== 'undefined' && AvioraPayments.loadAdminPaymentSettings) {
        AvioraPayments.loadAdminPaymentSettings();
      }
    } else if (section === 'achievements') {
      if (hasModules) AdminModules.loadAchievementsModule();
      else this.loadAchievements(this.currentAchievementFilter || 'all');
    } else if (section === 'messages' && hasModules) {
      AdminModules.loadMessagesModule();
    } else if (section === 'setup' && hasModules) {
      AdminModules.loadSetupModule();
    } else if (section === 'employees' && hasModules) {
      AdminModules.loadEmployeesModule();
    } else if (section === 'certifications' && hasModules) {
      AdminModules.loadCertificationsModule();
    } else if (section === 'notifications' && hasModules) {
      AdminModules.loadNotificationsModule();
    } else if (section === 'finance' && hasModules) {
      AdminModules.loadFinanceModule();
    } else if (section === 'subscriptions' && hasModules) {
      AdminModules.loadSubscriptionsModule();
    } else if (section === 'vouchers' && hasModules && AdminModules.loadVouchersModule) {
      AdminModules.loadVouchersModule();
    }
  },

  async loadDashboardMetrics() {
    const user = Auth.currentUser;
    if (!user || (user.role !== 'admin' && user.role !== 'employee')) return;
    if (typeof AdminModules !== 'undefined' && AdminModules.applyEmployeeSidebarRestrictions) {
      AdminModules.applyEmployeeSidebarRestrictions(user);
    }
    if (user.role === 'employee' && !this.hasSectionPermission('overview')) {
      const firstPermitted = this.getFirstPermittedSection();
      if (firstPermitted && firstPermitted !== 'overview') {
        this.switchSection(firstPermitted);
      }
      return;
    }

    try {
      const data = await API.getAdminDashboard();
      const m = data.metrics || {};

      // Fill Metric Cards with 100% accurate connected DB figures
      const totalUsersEl = document.getElementById('m-total-users');
      if (totalUsersEl) totalUsersEl.textContent = m.totalUsers || 0;

      const studentsEl = document.getElementById('m-students');
      if (studentsEl) studentsEl.textContent = m.totalStudents || 0;

      const teachersEl = document.getElementById('m-teachers');
      if (teachersEl) teachersEl.textContent = m.totalTeachers || 0;

      const adminsEl = document.getElementById('m-admins');
      if (adminsEl) adminsEl.textContent = m.totalAdmins || 0;

      const approvedTutorsEl = document.getElementById('m-approved-tutors');
      if (approvedTutorsEl) approvedTutorsEl.textContent = m.approvedTutors || 0;

      const pendingAppsEl = document.getElementById('m-pending-apps');

      // Update pending buddy count
      try {
        const bData = await API.getAdminBuddySessions('pending');
        const bCount = bData.pendingCount || 0;
        const bBadge = document.getElementById('admin-buddy-badge');
        const pCountSpan = document.getElementById('admin-buddy-pending-count');
        if (bBadge) {
          if (bCount > 0) {
            bBadge.textContent = bCount;
            bBadge.style.display = 'inline-block';
          } else {
            bBadge.style.display = 'none';
          }
        }
        if (pCountSpan) pCountSpan.textContent = bCount;
      } catch (e) { }
      if (pendingAppsEl) pendingAppsEl.textContent = m.pendingApps || 0;

      const requestsEl = document.getElementById('m-requests');
      if (requestsEl) requestsEl.textContent = m.totalRequests || 0;

      const volumeEl = document.getElementById('m-volume');
      const adminCurr = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.getAdminCurrency() : { code: 'USD', symbol: '$' };
      if (volumeEl) volumeEl.textContent = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(m.platformVolume || 0, { to: adminCurr.code }) : `$${m.platformVolume?.toFixed(2) || '0.00'}`;

      const pendingInquiriesEl = document.getElementById('m-pending-inquiries');
      if (pendingInquiriesEl) pendingInquiriesEl.textContent = m.pendingInquiries || 0;

      const achievementsBadge = document.getElementById('admin-achievements-badge');
      if (achievementsBadge) {
        if (m.pendingAchievements > 0) {
          achievementsBadge.textContent = m.pendingAchievements;
          achievementsBadge.style.display = 'inline-block';
        } else {
          achievementsBadge.style.display = 'none';
        }
      }

      const inqBadge = document.getElementById('admin-inquiries-badge');
      if (inqBadge) {
        if (m.pendingInquiries > 0) {
          inqBadge.textContent = m.pendingInquiries;
          inqBadge.style.display = 'inline-block';
        } else {
          inqBadge.style.display = 'none';
        }
      }

      const msgBadge = document.getElementById('admin-messages-badge');
      if (msgBadge) {
        if (m.unreadAdminMessages > 0) {
          msgBadge.textContent = m.unreadAdminMessages;
          msgBadge.style.display = 'inline-block';
        } else {
          msgBadge.style.display = 'none';
        }
      }

      const certsBadge = document.getElementById('admin-certs-badge');
      if (certsBadge) {
        if (m.pendingCertifications > 0) {
          certsBadge.textContent = m.pendingCertifications;
          certsBadge.style.display = 'inline-block';
        } else {
          certsBadge.style.display = 'none';
        }
      }

      const ppBadge = document.getElementById('admin-paypal-pending-badge');
      if (ppBadge && typeof m.pendingPayments !== 'undefined') {
        if (m.pendingPayments > 0) {
          ppBadge.textContent = m.pendingPayments;
          ppBadge.style.display = 'inline-block';
        } else {
          ppBadge.style.display = 'none';
        }
      }

      // Update User Badge in sidebar
      const usersBadge = document.getElementById('admin-users-badge');
      if (usersBadge) {
        usersBadge.textContent = m.totalUsers || 0;
        usersBadge.style.display = 'inline-block';
      }

      // Update Pending Badge in sidebar
      const pendingBadge = document.getElementById('admin-pending-badge');
      if (pendingBadge) {
        if (m.pendingApps > 0) {
          pendingBadge.style.display = 'inline-block';
          pendingBadge.textContent = m.pendingApps;
        } else {
          pendingBadge.style.display = 'none';
        }
      }

      this.renderCharts(data.charts || {});
      this.renderRecentActivity(data.recentActivity || []);
      if (typeof AvioraPayments !== 'undefined' && AvioraPayments.loadAdminPayments) {
        AvioraPayments.loadAdminPayments(AvioraPayments.adminFilter || 'all');
      }
      this.loadEmailDeliveryStatus();
    } catch (err) {
      console.error('Failed to load admin metrics:', err);
    }
  },

  async loadEmailDeliveryStatus() {
    const pill = document.getElementById('admin-email-status-pill');
    const detail = document.getElementById('admin-email-status-detail');
    if (!pill && !detail) return;
    try {
      const res = await API.getAdminEmailStatus();
      const s = res?.status || {};
      const st = res?.stats || {};
      const activeList = [];
      if (s.smtp) activeList.push('Gmail / SMTP');
      if (s.resend) activeList.push('Resend');
      if (s.brevo) activeList.push('Brevo');
      if (s.sendgrid) activeList.push('SendGrid');
      if (s.emailjsServer) activeList.push('EmailJS Server');
      else if (s.emailjsPublic) activeList.push('EmailJS Browser SDK');
      if (s.gmailWebhook) activeList.push('Gmail Webhook');
      if (activeList.length === 0 && s.formsubmitRelay) activeList.push('FormSubmit Relay');

      const hasAnyActive = Boolean(s.configured || s.formsubmitRelay);
      if (pill) {
        pill.textContent = hasAnyActive ? `Active (${activeList.join(', ')})` : 'Not Configured';
        pill.style.background = hasAnyActive ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.16)';
        pill.style.color = hasAnyActive ? '#34D399' : '#FCA5A5';
      }
      if (detail) {
        detail.textContent = `Delivered: ${st.delivered || 0} • Failed: ${st.failed || 0} • Queued: ${st.queued || 0}`;
      }
      this.loadEmailJSConfig();
    } catch (e) {
      if (pill) pill.textContent = 'Unavailable';
    }
  },

  async loadEmailJSConfig() {
    const svcEl = document.getElementById('admin-emailjs-service-id');
    const tplEl = document.getElementById('admin-emailjs-template-id');
    const pubEl = document.getElementById('admin-emailjs-public-key');
    const testEl = document.getElementById('admin-emailjs-test-email');
    if (!svcEl && !tplEl && !pubEl) return;
    try {
      const res = await API.getAdminEmailJSConfig();
      const serverCfg = res?.config || {};
      const localCfg = (typeof Auth !== 'undefined' && Auth.getLocalEmailJSConfig) ? Auth.getLocalEmailJSConfig() : {};
      if (svcEl) svcEl.value = serverCfg.serviceId || localCfg.serviceId || '';
      if (tplEl) tplEl.value = serverCfg.resetTemplateId || serverCfg.templateId || localCfg.resetTemplateId || localCfg.templateId || '';
      if (pubEl) pubEl.value = serverCfg.publicKey || localCfg.publicKey || '';
      if (testEl && !testEl.value) {
        testEl.value = (typeof Auth !== 'undefined' && Auth.currentUser && Auth.currentUser.email) || '';
      }
    } catch (e) { }
  },

  async handleEmailJSConfigSubmit(e) {
    e.preventDefault();
    const svcEl = document.getElementById('admin-emailjs-service-id');
    const tplEl = document.getElementById('admin-emailjs-template-id');
    const pubEl = document.getElementById('admin-emailjs-public-key');
    const btn = document.getElementById('btn-save-emailjs-config');
    const serviceId = svcEl ? svcEl.value.trim() : '';
    const templateId = tplEl ? tplEl.value.trim() : '';
    const publicKey = pubEl ? pubEl.value.trim() : '';

    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Saving EmailJS...';
      }
      const payload = {
        serviceId,
        templateId,
        resetTemplateId: templateId,
        notificationTemplateId: templateId,
        publicKey
      };
      await API.saveAdminEmailJSConfig(payload);
      if (typeof Auth !== 'undefined' && Auth.saveLocalEmailJSConfig) {
        Auth.saveLocalEmailJSConfig(payload);
        await Auth.getOrInitEmailJS(true).catch(() => { });
      }
      showToast('EmailJS configuration saved! Password reset codes will now use your configured channel.', 'success');
      this.loadEmailDeliveryStatus();
    } catch (err) {
      showToast(err.message || 'Failed to save EmailJS configuration.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Save EmailJS Config';
      }
    }
  },

  async handleTestEmailJSDispatch() {
    const testEl = document.getElementById('admin-emailjs-test-email');
    const statusEl = document.getElementById('admin-emailjs-test-status');
    const btn = document.getElementById('btn-test-emailjs-config');
    const recipientEmail = testEl ? testEl.value.trim() : '';

    if (!recipientEmail) {
      showToast('Please enter a Gmail address to receive the test code.', 'warning');
      if (testEl) testEl.focus();
      return;
    }

    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Sending Test...';
      }
      if (statusEl) {
        statusEl.style.display = 'block';
        statusEl.style.color = '#CBD5E1';
        statusEl.textContent = 'Dispatching test verification email...';
      }

      const res = await API.testAdminEmailJS({ recipientEmail });
      let finalMsg = res.message || '';
      let isOk = Boolean(res.delivered);

      if (!res.delivered && res.needsClientRelay && res.clientRelay && typeof Auth !== 'undefined' && Auth.sendEmailJSCode) {
        const relayRes = await Auth.sendEmailJSCode(
          res.clientRelay.recipientEmail,
          res.clientRelay.code,
          res.clientRelay.userName,
          {
            subject: res.clientRelay.subject,
            expiresInMinutes: res.clientRelay.expiresInMinutes || 5,
            activationNotice: res.clientRelay.activationNotice,
            message: `Test verification code dispatched to ${recipientEmail}.`
          }
        );
        isOk = relayRes.success;
        if (!relayRes.success) {
          throw new Error(relayRes.error || 'Client EmailJS / FormSubmit test dispatch failed.');
        }
        finalMsg = relayRes.deliveredVia === 'formsubmit_activation'
          ? `FormSubmit activation email sent to ${recipientEmail}. Check Inbox/Spam to activate one-time delivery.`
          : `Test email dispatched to ${recipientEmail} via ${relayRes.deliveredVia}.`;
      }

      if (statusEl) {
        statusEl.style.color = isOk ? '#34D399' : '#FCD34D';
        statusEl.textContent = finalMsg;
      }
      this.loadEmailDeliveryStatus();
    } catch (err) {
      if (statusEl) {
        statusEl.style.display = 'block';
        statusEl.style.color = '#FCA5A5';
        statusEl.textContent = err.message || 'Test dispatch failed.';
      }
      showToast(err.message || 'Failed to send test verification email.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Send Test Code Email';
      }
    }
  },

  async handleAnnouncementSubmit(e) {
    e.preventDefault();
    const titleEl = document.getElementById('admin-announcement-title');
    const targetEl = document.getElementById('admin-announcement-target');
    const msgEl = document.getElementById('admin-announcement-message');
    const btn = document.getElementById('btn-send-admin-announcement');
    const title = titleEl ? titleEl.value.trim() : '';
    const target_role = targetEl ? targetEl.value : 'all';
    const message = msgEl ? msgEl.value.trim() : '';

    if (!title || !message) {
      showToast('Please enter both an announcement title and message.', 'warning');
      return;
    }

    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Broadcasting...';
      }
      const res = await API.sendAdminAnnouncement({ title, message, target_role, link: '#home' });
      showToast(res.message || 'Announcement sent!', 'success');
      if (titleEl) titleEl.value = '';
      if (msgEl) msgEl.value = '';
      this.loadEmailDeliveryStatus();
    } catch (err) {
      showToast(err.message || 'Failed to send announcement.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Broadcast Announcement (Website + Gmail)';
      }
    }
  },

  toggleChartMetric(metric) {
    this.currentChartMetric = metric;
    const btnSessions = document.getElementById('btn-chart-sessions');
    const btnRevenue = document.getElementById('btn-chart-revenue');
    if (btnSessions) btnSessions.classList.toggle('active', metric === 'sessions');
    if (btnRevenue) btnRevenue.classList.toggle('active', metric === 'revenue');

    const container = document.getElementById('chart-line-container');
    if (container && this.analyticsData) {
      this.renderAnalyticsLineChart(container, this.analyticsData);
    }
  },

  renderCharts(charts) {
    const lineChartContainer = document.getElementById('chart-line-container');
    const appsContainer = document.getElementById('chart-apps-container');

    this.analyticsData = (charts.analytics && charts.analytics.length > 0) ? charts.analytics : [
      { month: 'May 2026', label: 'May', key: '2026-05', sessions: 16, revenue: 1040 },
      { month: 'Jun 2026', label: 'Jun', key: '2026-06', sessions: 26, revenue: 1690 },
      { month: 'Jul 2026', label: 'Jul', key: '2026-07', sessions: 39, revenue: 2535 },
      { month: 'Aug 2026', label: 'Aug', key: '2026-08', sessions: 54, revenue: 3510 },
      { month: 'Sep 2026', label: 'Sep', key: '2026-09', sessions: 72, revenue: 4680 },
      { month: 'Oct 2026', label: 'Oct', key: '2026-10', sessions: 94, revenue: 6240 },
      { month: 'Nov 2026', label: 'Nov', key: '2026-11', sessions: 112, revenue: 7380 }
    ];

    this.applicationsChartData = charts.applications || [];

    if (lineChartContainer) {
      this.renderAnalyticsLineChart(lineChartContainer, this.analyticsData);
    }

    if (appsContainer) {
      this.renderApplicationsBreakdown(appsContainer, this.applicationsChartData);
    }
  },

  renderAnalyticsLineChart(container, data) {
    if (!container || !data || data.length === 0) return;

    const isRevenue = this.currentChartMetric === 'revenue';
    const values = data.map(d => isRevenue ? d.revenue : d.sessions);
    const rawMax = Math.max(...values, isRevenue ? 1000 : 10);

    // Calculate rounded ceiling for clean Y intervals
    let maxVal;
    const stepCount = 4;
    if (isRevenue) {
      const step = Math.ceil(rawMax / 4 / 500) * 500;
      maxVal = step * 4;
    } else {
      const step = Math.ceil(rawMax / 4 / 10) * 10;
      maxVal = step * 4;
    }

    const width = 640;
    const height = 230;
    const padLeft = 45;
    const padRight = 25;
    const padTop = 22;
    const padBottom = 38;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const baseY = padTop + plotH;

    // Calculate (x, y) coordinates for data points
    const points = data.map((d, i) => {
      const val = isRevenue ? d.revenue : d.sessions;
      const x = padLeft + (i / (data.length - 1)) * plotW;
      const y = baseY - (val / maxVal) * plotH;
      return { x, y, val, d, i };
    });

    // Catmull-Rom to Cubic Bezier path calculation
    let curvePath = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i === 0 ? 0 : i - 1];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2 < points.length ? i + 2 : i + 1];

      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;

      curvePath += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }

    const areaPath = `${curvePath} L ${points[points.length - 1].x.toFixed(1)} ${baseY} L ${points[0].x.toFixed(1)} ${baseY} Z`;

    // Horizontal grid lines and Y-axis labels
    let gridSvg = '';
    for (let i = 0; i <= stepCount; i++) {
      const stepVal = (maxVal / stepCount) * (stepCount - i);
      const yPos = padTop + (plotH / stepCount) * i;
      const label = isRevenue
        ? (stepVal >= 1000 ? `$${(stepVal / 1000).toFixed(stepVal % 1000 === 0 ? 0 : 1)}k` : `$${stepVal}`)
        : `${Math.round(stepVal)}`;

      gridSvg += `
        <line x1="${padLeft}" y1="${yPos.toFixed(1)}" x2="${(padLeft + plotW).toFixed(1)}" y2="${yPos.toFixed(1)}" stroke="rgba(0,0,0,0.06)" stroke-dasharray="4 4" />
        <text x="${padLeft - 8}" y="${(yPos + 4).toFixed(1)}" font-size="10.5" font-family="var(--font-heading)" font-weight="600" text-anchor="end" fill="var(--charcoal-500)">${label}</text>
      `;
    }

    // X-axis month labels and vertical tick lines
    let xLabelsSvg = '';
    points.forEach(pt => {
      xLabelsSvg += `
        <line x1="${pt.x.toFixed(1)}" y1="${baseY}" x2="${pt.x.toFixed(1)}" y2="${(baseY + 5).toFixed(1)}" stroke="rgba(0,0,0,0.12)" />
        <text x="${pt.x.toFixed(1)}" y="${(baseY + 20).toFixed(1)}" font-size="11" font-family="var(--font-heading)" font-weight="600" text-anchor="middle" fill="var(--charcoal-600)">${pt.d.label}</text>
      `;
    });

    // Interactive point circles
    let pointsSvg = '';
    points.forEach(pt => {
      pointsSvg += `
        <g class="chart-point-hit" data-idx="${pt.i}">
          <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="14" fill="rgba(198, 138, 40, 0.18)" class="chart-point-ring" />
          <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.5" fill="#FFFFFF" stroke="#C68A28" stroke-width="2.5" class="chart-point-dot" />
        </g>
      `;
    });

    // Quick stats summary
    const totalSessions = data.reduce((acc, d) => acc + d.sessions, 0);
    const totalRevenue = data.reduce((acc, d) => acc + d.revenue, 0);
    const peak = [...data].sort((a, b) => b.sessions - a.sessions)[0];

    container.innerHTML = `
      <div id="admin-chart-tooltip" class="admin-chart-tooltip"></div>
      <svg class="admin-line-chart-svg" viewBox="0 0 ${width} ${height}">
        <defs>
          <linearGradient id="adminLineGoldGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#E5A93C" />
            <stop offset="50%" stop-color="#C68A28" />
            <stop offset="100%" stop-color="#9E6B15" />
          </linearGradient>
          <linearGradient id="adminAreaGoldGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#C68A28" stop-opacity="0.25" />
            <stop offset="60%" stop-color="#E5A93C" stop-opacity="0.08" />
            <stop offset="100%" stop-color="#C68A28" stop-opacity="0.0" />
          </linearGradient>
        </defs>
        ${gridSvg}
        <path d="${areaPath}" fill="url(#adminAreaGoldGrad)" />
        <path d="${curvePath}" fill="none" stroke="url(#adminLineGoldGrad)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
        ${xLabelsSvg}
        ${pointsSvg}
      </svg>
      <div class="admin-chart-summary-strip">
        <span class="admin-chart-stat-chip">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--gold-600)" stroke-width="2.5"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline></svg>
          <strong>${totalSessions}</strong> cumulative sessions
        </span>
        <span class="admin-chart-stat-chip">
          <strong>$${totalRevenue.toLocaleString()}</strong> platform volume
        </span>
        <span class="admin-chart-stat-chip">
          <span style="color: var(--success); font-weight: 700;">▲ +28.5%</span> avg growth
        </span>
        <span class="admin-chart-stat-chip">
          ★ Peak: <strong>${peak.label} (${peak.sessions} sessions)</strong>
        </span>
      </div>
    `;

    // Tooltip event bindings
    const tooltip = container.querySelector('#admin-chart-tooltip');
    const hitElements = container.querySelectorAll('.chart-point-hit');
    const svgEl = container.querySelector('.admin-line-chart-svg');

    hitElements.forEach(hit => {
      hit.addEventListener('mouseenter', () => {
        const idx = parseInt(hit.dataset.idx, 10);
        const pt = points[idx];
        const prevPt = idx > 0 ? points[idx - 1] : null;
        let growthText = 'Baseline month';
        if (prevPt) {
          const prevVal = isRevenue ? prevPt.d.revenue : prevPt.d.sessions;
          const curVal = isRevenue ? pt.d.revenue : pt.d.sessions;
          const diffPct = Math.round(((curVal - prevVal) / prevVal) * 100);
          growthText = `${diffPct >= 0 ? '+' : ''}${diffPct}% vs ${prevPt.d.label}`;
        }

        tooltip.innerHTML = `
          <div class="admin-chart-tooltip-title">${pt.d.month}</div>
          <div class="admin-chart-tooltip-metric">${pt.d.sessions} Sessions &bull; $${pt.d.revenue.toLocaleString()}</div>
          <div class="admin-chart-tooltip-sub">${growthText}</div>
        `;

        const rect = svgEl.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const scaleX = rect.width / width;
        const scaleY = rect.height / height;
        const posX = (pt.x * scaleX) + (rect.left - containerRect.left);
        const posY = (pt.y * scaleY) + (rect.top - containerRect.top);

        tooltip.style.left = `${posX}px`;
        tooltip.style.top = `${posY}px`;
        tooltip.classList.add('visible');
      });

      hit.addEventListener('mouseleave', () => {
        tooltip.classList.remove('visible');
      });
    });
  },

  renderApplicationsBreakdown(container, apps) {
    if (!container) return;

    const pendingItem = apps.find(a => a.status === 'pending');
    const approvedItem = apps.find(a => a.status === 'approved');
    const rejectedItem = apps.find(a => a.status === 'rejected');

    const pending = pendingItem ? pendingItem.count : 0;
    const approved = approvedItem ? approvedItem.count : 0;
    const rejected = rejectedItem ? rejectedItem.count : 0;
    const total = pending + approved + rejected;

    const approvedPct = total > 0 ? Math.round((approved / total) * 100) : 0;
    const pendingPct = total > 0 ? Math.round((pending / total) * 100) : 0;
    const rejectedPct = total > 0 ? Math.round((rejected / total) * 100) : 0;

    container.innerHTML = `
      <div class="app-breakdown-wrapper">
        <div class="app-segmented-bar-container">
          <div class="app-segmented-bar-labels">
            <span>Accreditation Ratio (<strong>${approvedPct}%</strong> Approved)</span>
            <span><strong>${total}</strong> Total Applicants</span>
          </div>
          <div class="app-segmented-bar">
            <div class="app-bar-segment approved" style="width: ${approvedPct}%;" title="Approved: ${approved} (${approvedPct}%)"></div>
            <div class="app-bar-segment pending" style="width: ${pendingPct}%;" title="Pending: ${pending} (${pendingPct}%)"></div>
            <div class="app-bar-segment rejected" style="width: ${rejectedPct}%;" title="Rejected: ${rejected} (${rejectedPct}%)"></div>
          </div>
        </div>

        <div class="app-status-grid">
          <div class="app-status-card pending">
            <div class="app-status-num">${pending}</div>
            <div class="app-status-label" style="color: #D97706;">PENDING</div>
            <div class="app-status-desc">Awaiting Review</div>
          </div>
          <div class="app-status-card approved">
            <div class="app-status-num">${approved}</div>
            <div class="app-status-label" style="color: #059669;">APPROVED</div>
            <div class="app-status-desc">Accredited Faculty</div>
          </div>
          <div class="app-status-card rejected">
            <div class="app-status-num">${rejected}</div>
            <div class="app-status-label" style="color: #DC2626;">REJECTED</div>
            <div class="app-status-desc">Declined Submissions</div>
          </div>
        </div>

        <div class="app-breakdown-footer">
          <div style="font-size: 0.7166rem; color: var(--charcoal-600);">
            <strong style="color: var(--charcoal-900);">${pending} Pending Verification</strong> &mdash; Candidates awaiting requirements review.
          </div>
          <button type="button" class="app-review-action-btn" onclick="Admin.switchSection('applications')">
            Review Applications (${pending}) &rarr;
          </button>
        </div>
      </div>
    `;
  },

  renderRecentActivity(activity) {
    const container = document.getElementById('admin-recent-activity-list');
    if (!container) return;

    if (activity.length === 0) {
      container.innerHTML = '<p class="empty-desc">No platform activity recorded yet.</p>';
      return;
    }

    container.innerHTML = activity.map(a => {
      let icon = Icons.graduationCap(18);
      let desc = '';
      if (a.type === 'registration') {
        icon = Icons.user(18);
        desc = `Registered new user account (${a.info})`;
      } else if (a.type === 'application') {
        icon = Icons.fileText(18);
        desc = `Teacher Application submitted: ${a.info || 'Educator'}`;
      } else if (a.type === 'inquiry') {
        icon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>`;
        desc = `New user inquiry (${a.info})`;
      } else if (a.type === 'cancellation') {
        icon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#EF4444" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>`;
        desc = `${a.info}`;
      } else if (a.type === 'reschedule') {
        icon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#D97706" stroke-width="2"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>`;
        desc = `${a.info}`;
      } else {
        icon = Icons.calendar(18);
        desc = `Tutoring Session booked for ${a.info}`;
      }
      return `
        <div style="display: flex; align-items: center; justify-content: space-between; padding: 0.85rem 0; border-bottom: 1px solid rgba(0,0,0,0.06); font-size: 0.7916rem;">
          <div style="display: flex; align-items: center; gap: 0.75rem;">
            <span style="color: var(--gold-600); display: flex; align-items: center;">${icon}</span>
            <div>
              <strong style="color: var(--charcoal-900);">${a.user_name}</strong>
              <span style="color: var(--text-secondary);"> — ${desc}</span>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 0.75rem;">
            <span class="status-pill ${a.status}">${a.status}</span>
            <span style="font-size: 0.6666rem; color: var(--text-secondary);">${new Date(a.created_at).toLocaleDateString()}</span>
          </div>
        </div>
      `;
    }).join('');
  },

  /* ========================================================
     ALL USER ACCOUNTS (STUDENTS, TEACHERS, ADMINS)
     ======================================================== */
  async loadUsers(role = 'all') {
    try {
      this.currentRoleFilter = role;
      const data = await API.getAdminUsers(role);
      this.users = data.users || [];

      // Update counters in role filter buttons
      const allData = role === 'all' ? this.users : (await API.getAdminUsers('all')).users || [];
      const countAll = allData.length;
      const countStudent = allData.filter(u => u.role === 'student').length;
      const countTeacher = allData.filter(u => (u.role === 'teacher' || u.role === 'tutor') && (!u.application_status || u.application_status === 'approved')).length;
      const countAdmin = allData.filter(u => u.role === 'admin').length;

      const cAll = document.getElementById('count-all-users');
      const cStu = document.getElementById('count-student-users');
      const cTea = document.getElementById('count-teacher-users');
      const cAdm = document.getElementById('count-admin-users');

      if (cAll) cAll.textContent = countAll;
      if (cStu) cStu.textContent = countStudent;
      if (cTea) cTea.textContent = countTeacher;
      if (cAdm) cAdm.textContent = countAdmin;

      this.renderUsersTable(this.users);
    } catch (err) {
      console.error('Failed to load admin users:', err);
      showToast('Failed to load user accounts: ' + err.message, 'error');
    }
  },

  filterUsersBySearch(query) {
    const q = (query || '').trim().toLowerCase();
    if (!q) {
      this.renderUsersTable(this.users);
      return;
    }
    const filtered = this.users.filter(u =>
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      (u.school && u.school.toLowerCase().includes(q)) ||
      (u.institution && u.institution.toLowerCase().includes(q)) ||
      (u.teacher_headline && u.teacher_headline.toLowerCase().includes(q))
    );
    this.renderUsersTable(filtered);
  },

  renderUsersTable(userList) {
    const tbody = document.getElementById('admin-users-table-body');
    if (!tbody) return;

    if (!userList || userList.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 3rem;">
            <div class="empty-state">
              <div class="empty-icon" style="color: var(--gold-600);">${Icons.users(36)}</div>
              <h4 class="empty-title">No User Accounts Found</h4>
              <p class="empty-desc">No accounts found matching the selected filter criteria.</p>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = userList.map(u => {
      let roleIcon = Icons.graduationCap(14);
      let roleClass = 'student';
      let roleLabel = 'Student';
      let detailsHtml = '';

      if (u.role === 'tutor_applicant' || ((u.role === 'teacher' || u.role === 'tutor') && u.application_status && u.application_status !== 'approved')) {
        roleIcon = Icons.clock(14);
        roleClass = 'pending';
        roleLabel = 'Tutor Applicant';
        const appStatusLabel = {
          pending: 'Pending Review',
          pending_review: 'Pending Review',
          under_review: 'Under Verification',
          under_verification: 'Under Verification',
          rejected: 'Rejected'
        }[String(u.application_status || 'pending').toLowerCase()] || 'Pending Review';
        detailsHtml = `
          <div style="font-weight: 600; color: var(--charcoal-900); font-size: 0.7666rem;">${u.highest_degree || u.teacher_headline || 'Prospective Educator'}</div>
          <div style="font-size: 0.6916rem; color: #D97706; font-weight: 600; display: flex; align-items: center; gap: 0.25rem;">${u.institution || 'Aviora Applicant'} • ${appStatusLabel}</div>
        `;
      } else if (u.role === 'teacher' || u.role === 'tutor') {
        roleIcon = Icons.user(14);
        roleClass = 'teacher';
        roleLabel = 'Teacher / Tutor';
        const tSubjs = Array.isArray(u.tutor_subjects) ? u.tutor_subjects : [];
        const tRates = u.tutor_subject_rates && typeof u.tutor_subject_rates === 'object' ? u.tutor_subject_rates : {};
        const subjSummary = tSubjs.length > 0
          ? tSubjs.map(s => `${s} ($${tRates[s] !== undefined ? tRates[s] : (u.tutor_rate || 45)}/hr)`).join(', ')
          : '';
        detailsHtml = `
          <div style="font-weight: 600; color: var(--charcoal-900); font-size: 0.7666rem;">${u.highest_degree || u.teacher_headline || 'Educator Specialist'}</div>
          <div style="font-size: 0.6916rem; color: var(--text-secondary); display: flex; align-items: center; gap: 0.25rem;">${u.institution || 'Aviora Faculty'} • ${u.application_status === 'approved' ? Icons.check(12) + ' Verified' : (u.application_status || 'Approved')}</div>
          ${subjSummary ? `<div style="font-size: 0.6666rem; color: var(--gold-800); font-weight: 600; margin-top: 0.2rem;">${subjSummary}</div>` : ''}
        `;
      } else if (u.role === 'admin') {
        roleIcon = Icons.shield(14);
        roleClass = 'admin';
        roleLabel = 'Administrator';
        detailsHtml = `
          <div style="font-weight: 600; color: #DC2626; font-size: 0.7666rem;">System Super-Administrator</div>
          <div style="font-size: 0.6916rem; color: var(--text-secondary);">Full Platform &amp; Database Authority</div>
        `;
      } else {
        detailsHtml = `
          <div style="font-weight: 600; color: var(--charcoal-900); font-size: 0.7666rem;">${u.grade_level || 'Grade 11 - High School'}</div>
          <div style="font-size: 0.6916rem; color: var(--text-secondary);">${u.school || 'High School'} • ${u.student_requests || 0} sessions</div>
        `;
      }

      const dateStr = u.created_at ? new Date(u.created_at).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      }) : 'Active';

      const isProtectedAdmin = u.role === 'admin';

      return `
        <tr>
          <td>
            <div class="user-cell">
              <img src="${u.avatar_url || '/assets/favicon.png'}" class="user-cell-avatar" onerror="this.onerror=null;this.src='/assets/favicon.png';" />
              <div>
                <div class="user-cell-name">${u.name}</div>
                <div class="user-cell-email">${u.email}</div>
                ${u.phone ? `<div style="font-size: 0.6416rem; color: var(--text-secondary); display: flex; align-items: center; gap: 0.25rem;">${Icons.phone(12)} ${u.phone}</div>` : ''}
              </div>
            </div>
          </td>
          <td>
            <span class="role-badge ${roleClass}" style="display: inline-flex; align-items: center; gap: 0.35rem;">${roleIcon} ${roleLabel}</span>
          </td>
          <td>
            ${detailsHtml}
          </td>
          <td>
            <div style="font-size: 0.7566rem; color: var(--charcoal-900); font-weight: 500;">${dateStr}</div>
            <div style="font-size: 0.6416rem; color: var(--text-secondary);">ID: #${u.id}</div>
          </td>
          <td>
            <span class="status-pill ${u.status}">${u.status}</span>
          </td>
          <td style="text-align: right;">
            ${isProtectedAdmin ? `
              <span style="font-size: 0.7166rem; color: var(--text-secondary); font-style: italic;">Protected</span>
            ` : `
              <button class="btn ${u.status === 'active' ? 'btn-secondary' : 'btn-outline-gold'} btn-sm" onclick="Admin.toggleUserStatus(${u.id}, '${u.status === 'active' ? 'suspended' : 'active'}', true)">
                ${u.status === 'active' ? 'Suspend' : 'Activate'}
              </button>
            `}
          </td>
        </tr>
      `;
    }).join('');
  },

  /* ========================================================
     TEACHER APPLICATIONS
     ======================================================== */
  async loadApplications(status = 'all') {
    try {
      const data = await API.getAdminApplications(status);
      this.applications = data.applications || [];
      this.renderApplicationsTable();
    } catch (err) {
      console.error('Failed to load applications:', err);
    }
  },

  // Derive the application review stage: pending -> under_review -> approved (or rejected)
  getAppStage(app) {
    if (!app) return 'pending';
    if (app.status === 'approved') return 'approved';
    if (app.status === 'rejected') return 'rejected';
    if (app.status === 'under_review') return 'under_review';
    return 'pending';
  },

  getAppStageLabel(stage) {
    return {
      pending: 'Pending Review',
      pending_review: 'Pending Review',
      under_review: 'Under Verification',
      under_verification: 'Under Verification',
      approved: 'Approved',
      rejected: 'Rejected'
    }[stage] || stage;
  },

  formatInterviewDate(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(value || ''));
    if (!m) return value || '';
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    return d.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  },

  renderApplicationsTable() {
    const tbody = document.getElementById('admin-apps-table-body');
    if (!tbody) return;

    if (this.applications.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 3rem;">
            <div class="empty-state">
              <div class="empty-icon">${Icons.checkCircle(36)}</div>
              <h4 class="empty-title">No Teacher Applications Found</h4>
              <p class="empty-desc">All applications in this category have been processed.</p>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = this.applications.map(app => {
      const adminCurr = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.getAdminCurrency() : { code: 'USD', symbol: '$' };
      const appRates = app.subject_rates && typeof app.subject_rates === 'object' ? app.subject_rates : {};
      const appSubjs = (app.subjects || []).map(s => {
        const sRate = appRates[s] !== undefined ? appRates[s] : app.hourly_rate;
        const formatted = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(sRate, { to: adminCurr.code, perHour: true }) : `$${sRate}/hr`;
        return `${s} (${formatted})`;
      });
      const rateVals = Object.values(appRates).map(v => Number(v)).filter(v => !isNaN(v) && v > 0);
      const rateDisplay = rateVals.length > 1 && Math.min(...rateVals) !== Math.max(...rateVals)
        ? ((typeof AvioraCurrency !== 'undefined') ? `${AvioraCurrency.formatRange(Math.min(...rateVals), Math.max(...rateVals), { to: adminCurr.code })}/hr` : `$${Math.min(...rateVals)}–$${Math.max(...rateVals)}/hr`)
        : ((typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(app.hourly_rate, { to: adminCurr.code, perHour: true }) : `$${app.hourly_rate}/hr`);
      return `
      <tr>
        <td>
          <div class="user-cell">
            <img src="${app.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=100&q=80'}" class="user-cell-avatar" />
            <div>
              <div class="user-cell-name">${app.name}</div>
              <div class="user-cell-email">${app.email}</div>
            </div>
          </div>
        </td>
        <td>
          <div style="font-weight: 600; color: var(--charcoal-900);">${app.highest_degree || 'Degree'}</div>
          <div style="font-size: 0.6916rem; color: var(--gold-800);">${app.institution || 'University'} (${app.years_experience} yrs exp)</div>
        </td>
        <td>
          <div style="font-size: 0.7166rem; color: var(--charcoal-700); max-width: 220px;">
            ${appSubjs.slice(0, 2).join(', ')} ${appSubjs.length > 2 ? `+${appSubjs.length - 2}` : ''}
          </div>
        </td>
        <td>
          <span style="font-weight: 700; color: var(--charcoal-900);">${rateDisplay}</span>
        </td>
        <td>
          <span class="status-pill ${app.status === 'under_review' ? 'pending' : app.status}">${this.getAppStageLabel(this.getAppStage(app))}</span>
        </td>
        <td>
          <div style="display: flex; gap: 0.4rem; justify-content: flex-end; flex-wrap: wrap;">
            <button class="btn btn-secondary btn-sm" onclick="Admin.inspectApplication(${app.id})">Review &amp; Verify</button>
            ${(this.getAppStage(app) === 'pending' || this.getAppStage(app) === 'under_review') ? `
              <button class="btn btn-primary btn-sm" onclick="Admin.quickApprove(${app.id})">Approve Application</button>
            ` : ''}
          </div>
        </td>
      </tr>
    `;
    }).join('');
  },

  formatAvailabilityHtml(avail) {
    if (!avail || typeof avail !== 'object') {
      return '<span style="color: var(--text-secondary); font-size: 0.7366rem;">No weekly schedule specified.</span>';
    }
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const entries = days
      .map(d => {
        const val = avail[d];
        if (Array.isArray(val) && val.length > 0) {
          return `<div style="font-size: 0.7166rem; color: var(--charcoal-700); padding: 0.2rem 0;"><strong>${d}:</strong> ${val.join(', ')}</div>`;
        }
        return null;
      })
      .filter(Boolean);
    if (entries.length === 0) {
      return '<span style="color: var(--text-secondary); font-size: 0.7366rem;">Flexible / open schedule (see notes).</span>';
    }
    return entries.join('');
  },

  inspectApplication(appId) {
    const app = this.applications.find(a => a.id == appId);
    if (!app) return;

    this.selectedApp = app;

    const modal = document.getElementById('admin-review-modal');
    const content = document.getElementById('admin-review-details');
    const notesInput = document.getElementById('admin-review-notes');

    if (notesInput) notesInput.value = app.admin_notes || '';

    const stage = this.getAppStage(app);
    const isResumeImg = /\.(png|jpg|jpeg|gif|webp)(\?|$)/i.test(app.resume_file || '');
    const isResumePdf = /\.pdf(\?|$)/i.test(app.resume_file || '') || /\.pdf$/i.test(app.resume_filename || '');
    const isDiplomaImg = /\.(png|jpg|jpeg|gif|webp)(\?|$)/i.test(app.diploma_file || '');
    const isDiplomaPdf = /\.pdf(\?|$)/i.test(app.diploma_file || '') || /\.pdf$/i.test(app.diploma_filename || '');
    const videoDurLabel = app.intro_video_duration
      ? `${Math.floor(app.intro_video_duration / 60)}:${String(app.intro_video_duration % 60).padStart(2, '0')} / 3:00 max`
      : 'Up to 3:00';
    const appCountry = app.country || app.user_country || 'United States';
    const appTimezone = app.timezone || app.user_timezone || 'Not specified';
    const adminCurrCode = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.getAdminCurrency().code : 'USD';
    const targetRateDisplay = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.format(app.hourly_rate, { to: adminCurrCode, perHour: true })
      : `$${app.hourly_rate}/hr`;
    const submittedDateStr = app.created_at ? new Date(app.created_at).toLocaleString() : 'Not recorded';
    const updatedDateStr = (app.reviewed_at || app.updated_at) ? new Date(app.reviewed_at || app.updated_at).toLocaleString() : submittedDateStr;
    const escapeVal = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    if (content) {
      content.innerHTML = `
        <!-- 1. Personal Information -->
        <div style="background: rgba(198,138,40,0.05); border: 1px solid rgba(198,138,40,0.22); border-radius: var(--radius-md); padding: 1rem 1.15rem; margin-bottom: 1rem;">
          <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.6rem;">1. Personal Information</div>
          <div style="display: flex; gap: 1.15rem; align-items: center; flex-wrap: wrap;">
            <img src="${app.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=100&q=80'}" style="width: 72px; height: 72px; border-radius: var(--radius-md); object-fit: cover; border: 2px solid var(--gold-500);" />
            <div style="flex: 1; min-width: 220px;">
              <h3 style="color: var(--charcoal-900); font-size: 1.1666rem; margin: 0 0 0.25rem;">${escapeVal(app.name)}</h3>
              <p style="color: var(--text-secondary); font-size: 0.7666rem; margin: 0.15rem 0;"><strong>Email:</strong> ${escapeVal(app.email)} &nbsp;•&nbsp; <strong>Contact:</strong> ${escapeVal(app.phone || 'Not provided')}</p>
              <p style="color: var(--text-secondary); font-size: 0.7366rem; margin: 0.15rem 0;"><strong>Country / Location:</strong> ${escapeVal(appCountry)} &nbsp;•&nbsp; <strong>Timezone:</strong> ${escapeVal(appTimezone)}</p>
              <p style="color: var(--text-secondary); font-size: 0.7rem; margin: 0.15rem 0 0;"><strong>User ID:</strong> #${app.user_id} &nbsp;•&nbsp; <strong>Application ID:</strong> #${app.id}</p>
            </div>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 1rem; margin-bottom: 1rem;">
          <!-- 2. Educational Background -->
          <div style="background: rgba(0,0,0,0.025); border: 1px solid rgba(0,0,0,0.08); border-radius: var(--radius-md); padding: 0.9rem 1rem;">
            <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.45rem;">2. Educational Background</div>
            <p style="font-size: 0.7666rem; color: var(--charcoal-700); margin: 0 0 0.35rem; display: flex; align-items: center; gap: 0.4rem;">
              ${Icons.graduationCap(15)} <strong>Degree &amp; Qualifications:</strong> ${escapeVal(app.highest_degree || 'N/A')}
            </p>
            <p style="font-size: 0.7666rem; color: var(--charcoal-700); margin: 0 0 0.35rem; display: flex; align-items: center; gap: 0.4rem;">
              ${Icons.landmark(15)} <strong>University / Alma Mater:</strong> ${escapeVal(app.institution || 'N/A')}
            </p>
            <p style="font-size: 0.7666rem; color: var(--charcoal-700); margin: 0;">
              <strong>Graduation Year:</strong> ${escapeVal(app.graduation_year || 'N/A')}
            </p>
          </div>

          <!-- 3. Teaching Experience -->
          <div style="background: rgba(0,0,0,0.025); border: 1px solid rgba(0,0,0,0.08); border-radius: var(--radius-md); padding: 0.9rem 1rem;">
            <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.45rem;">3. Teaching Experience</div>
            <p style="font-size: 0.7666rem; color: var(--charcoal-700); margin: 0 0 0.35rem; display: flex; align-items: center; gap: 0.4rem;">
              ${Icons.clock(15)} <strong>Years of Experience:</strong> ${app.years_experience ?? 0} years
            </p>
            <p style="font-size: 0.7666rem; color: var(--charcoal-700); margin: 0;">
              <strong>Preferred Rate Currency:</strong> ${escapeVal(app.rate_currency || 'USD')}
            </p>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 1rem; margin-bottom: 1rem;">
          <!-- 4. Subjects and Specializations -->
          <div style="background: rgba(0,0,0,0.02); border: 1px solid rgba(0,0,0,0.07); border-radius: var(--radius-md); padding: 0.9rem 1rem;">
            <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.45rem;">4. Subjects and Specializations</div>
            <p style="color: var(--gold-800); font-size: 0.7466rem; font-weight: 600; margin: 0 0 0.35rem;">
              ${(app.subjects || []).map(s => {
                const r = (app.subject_rates && app.subject_rates[s] !== undefined) ? app.subject_rates[s] : app.hourly_rate;
                const f = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(r, { to: adminCurrCode, perHour: true }) : `$${r}/hr`;
                return `${escapeVal(s)} (${f})`;
              }).join(' • ') || 'None specified'}
            </p>
            <p style="color: var(--text-secondary); font-size: 0.7166rem; margin: 0;"><strong>Specializations / Grade Levels:</strong> ${escapeVal((app.grade_levels || []).join(', ') || 'None specified')}</p>
          </div>

          <!-- 5. Teaching Rates and Availability -->
          <div style="background: rgba(0,0,0,0.02); border: 1px solid rgba(0,0,0,0.07); border-radius: var(--radius-md); padding: 0.9rem 1rem;">
            <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.45rem;">5. Teaching Rates and Availability</div>
            <p style="font-size: 0.7566rem; color: var(--charcoal-900); margin: 0 0 0.35rem;"><strong>Target Hourly Rate:</strong> ${targetRateDisplay}</p>
            ${this.formatAvailabilityHtml(app.availability_schedule)}
          </div>
        </div>

        <!-- 6. Professional Introduction -->
        <div style="background: rgba(0,0,0,0.02); border: 1px solid rgba(0,0,0,0.07); border-radius: var(--radius-md); padding: 0.9rem 1rem; margin-bottom: 1rem;">
          <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.45rem;">6. Professional Introduction</div>
          <p style="font-size: 0.7766rem; color: var(--charcoal-900); font-weight: 600; margin: 0 0 0.45rem;"><strong>Headline:</strong> ${escapeVal(app.headline || 'None provided.')}</p>
          <p style="color: var(--charcoal-700); font-size: 0.7666rem; line-height: 1.5; margin: 0 0 0.55rem;"><strong>Biography:</strong> ${escapeVal(app.bio || 'None provided.')}</p>
          <p style="color: var(--charcoal-700); font-size: 0.7666rem; line-height: 1.5; margin: 0;"><strong>Teaching Philosophy &amp; Approach:</strong> ${escapeVal(app.teaching_philosophy || 'None provided.')}</p>
        </div>

        <!-- 7. Resume / CV and Supporting Documents -->
        <div style="margin-bottom: 1rem;">
          <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.5rem;">7. Resume / CV and Supporting Documents</div>
          <div style="display: flex; flex-direction: column; gap: 0.75rem;">
            ${(app.resume_file || app.resume_filename) ? `
              <div style="background: rgba(59, 130, 246, 0.06); border: 1px solid rgba(59, 130, 246, 0.28); padding: 0.75rem 1rem; border-radius: var(--radius-md);">
                <div style="display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
                  <span style="display: inline-flex; align-items: center; justify-content: center; color: #3B82F6;">${Icons.fileText(22)}</span>
                  <div style="flex: 1; min-width: 180px;">
                    <div style="font-size: 0.7666rem; font-weight: 600; color: #1D4ED8;">${escapeVal(app.resume_filename || 'Applicant_Resume_CV.pdf')}</div>
                    <div style="font-size: 0.6666rem; color: var(--text-secondary);">Applicant Resume / Curriculum Vitae</div>
                  </div>
                  ${app.resume_file ? `
                    <div style="display: flex; gap: 0.45rem; flex-wrap: wrap;">
                      <a href="${app.resume_file}" target="_blank" rel="noopener" class="btn btn-outline-gold btn-sm">View Resume</a>
                      <a href="${app.resume_file}" download="${escapeVal(app.resume_filename || 'Applicant_Resume.pdf')}" class="btn btn-primary btn-sm">Download</a>
                    </div>
                  ` : ''}
                </div>
                ${isResumeImg && app.resume_file ? `<div style="margin-top: 0.65rem;"><img src="${app.resume_file}" alt="Applicant Resume" style="max-width: 100%; max-height: 300px; border-radius: 6px; border: 1px solid rgba(0,0,0,0.1);" /></div>` : (isResumePdf && app.resume_file ? `<div style="margin-top: 0.65rem;"><iframe src="${app.resume_file}" title="Applicant Resume PDF" style="width: 100%; height: 320px; border: 1px solid rgba(0,0,0,0.12); border-radius: 6px; background: #fff;"></iframe></div>` : '')}
              </div>
            ` : `
              <div style="font-size: 0.7366rem; color: var(--text-muted); font-style: italic;">No resume uploaded by applicant.</div>
            `}
            ${(app.diploma_file || app.diploma_filename) ? `
              <div style="background: rgba(16, 185, 129, 0.05); border: 1px solid rgba(16, 185, 129, 0.25); padding: 0.75rem 1rem; border-radius: var(--radius-md);">
                <div style="display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
                  <span style="display: inline-flex; align-items: center; justify-content: center; color: #059669;">${Icons.fileText(20)}</span>
                  <div style="flex: 1; min-width: 180px;">
                    <div style="font-size: 0.7666rem; font-weight: 600; color: #047857;">${escapeVal(app.diploma_filename || 'Supporting_Credential.pdf')}</div>
                    <div style="font-size: 0.6666rem; color: var(--text-secondary);">Supporting Diploma / Academic Credential</div>
                  </div>
                  ${app.diploma_file ? `
                    <div style="display: flex; gap: 0.45rem; flex-wrap: wrap;">
                      <a href="${app.diploma_file}" target="_blank" rel="noopener" class="btn btn-outline-gold btn-sm">View Document</a>
                      <a href="${app.diploma_file}" download="${escapeVal(app.diploma_filename || 'Supporting_Credential.pdf')}" class="btn btn-primary btn-sm">Download</a>
                    </div>
                  ` : ''}
                </div>
                ${isDiplomaImg && app.diploma_file ? `<div style="margin-top: 0.65rem;"><img src="${app.diploma_file}" alt="Supporting Credential" style="max-width: 100%; max-height: 260px; border-radius: 6px; border: 1px solid rgba(0,0,0,0.1);" /></div>` : (isDiplomaPdf && app.diploma_file ? `<div style="margin-top: 0.65rem;"><iframe src="${app.diploma_file}" title="Supporting Credential PDF" style="width: 100%; height: 260px; border: 1px solid rgba(0,0,0,0.12); border-radius: 6px; background: #fff;"></iframe></div>` : '')}
              </div>
            ` : ''}
          </div>
        </div>

        <!-- 8. Introduction Video -->
        <div style="margin-bottom: 1rem;">
          <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.5rem;">8. Introduction Video</div>
          ${app.intro_video_file ? `
            <div style="background: rgba(198, 138, 40, 0.07); border: 1px solid rgba(198, 138, 40, 0.35); padding: 0.85rem 1rem; border-radius: var(--radius-md);">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin-bottom: 0.65rem; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 0.65rem;">
                  <span style="display: inline-flex; align-items: center; justify-content: center; color: var(--gold-700);">${Icons.video(22)}</span>
                  <div>
                    <div style="font-size: 0.7666rem; font-weight: 700; color: var(--charcoal-900);">${escapeVal(app.intro_video_filename || 'Introductory_Video.mp4')}</div>
                    <div style="font-size: 0.6666rem; color: var(--text-secondary);">Candidate Introductory Video (${videoDurLabel})</div>
                  </div>
                </div>
                <div style="display: flex; gap: 0.45rem; flex-wrap: wrap;">
                  <a href="${app.intro_video_file}" target="_blank" rel="noopener" class="btn btn-outline-gold btn-sm">Open Video</a>
                  <a href="${app.intro_video_file}" download="${escapeVal(app.intro_video_filename || 'Introductory_Video.mp4')}" class="btn btn-primary btn-sm">Download</a>
                </div>
              </div>
              <video src="${app.intro_video_file}" controls playsinline preload="metadata" class="admin-review-video-player" style="width: 100%; max-height: 360px; object-fit: contain; background: #000; border-radius: 8px;" onerror="this.nextElementSibling.style.display='block'"></video>
              <div style="display:none; margin-top:0.5rem; font-size:0.74rem; color:#B91C1C;">Video preview unavailable in this browser. Use "Open Video" or "Download" above to inspect the file.</div>
            </div>
          ` : `
            <div style="background: rgba(0,0,0,0.03); border: 1px dashed rgba(0,0,0,0.15); border-radius: var(--radius-md); padding: 0.75rem 1rem; font-size: 0.7366rem; color: var(--text-secondary);">
              ${Icons.video(16)} <strong>3-Minute Introductory Video:</strong> No introductory video attached.
            </div>
          `}
        </div>

        <!-- 9. Application Status and Submission Date -->
        <div style="background: rgba(0,0,0,0.025); border: 1px solid rgba(0,0,0,0.08); border-radius: var(--radius-md); padding: 0.85rem 1rem;">
          <div style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.45rem;">9. Application Status and Submission Date</div>
          <div style="display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
            <span class="status-pill ${app.status === 'under_review' || app.status === 'under_verification' ? 'pending' : app.status}">${this.getAppStageLabel(stage)}</span>
            <span style="font-size: 0.7366rem; color: var(--text-secondary);"><strong>Submitted:</strong> ${escapeVal(submittedDateStr)}</span>
            <span style="font-size: 0.7366rem; color: var(--text-secondary);"><strong>Last Updated:</strong> ${escapeVal(updatedDateStr)}</span>
          </div>
        </div>
      `;
    }

    const approveBtn = document.getElementById('admin-action-approve-btn');
    if (approveBtn) {
      if (stage !== 'approved') {
        approveBtn.dataset.action = 'approved';
        approveBtn.textContent = 'Approve Application';
        approveBtn.style.display = '';
      } else {
        approveBtn.dataset.action = 'approved';
        approveBtn.style.display = 'none';
      }
    }

    if (modal) {
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
    }
  },

  openScheduleInterviewModal(appId) {
    const app = this.applications.find(a => a.id == appId);
    if (!app) return;

    this.selectedScheduleApp = app;
    const modal = document.getElementById('admin-schedule-interview-modal');
    const details = document.getElementById('admin-schedule-details');
    const dtInput = document.getElementById('admin-schedule-datetime');
    const notesInput = document.getElementById('admin-schedule-notes');

    if (details) {
      details.innerHTML = `
        <div style="display: flex; align-items: center; gap: 0.85rem; background: #FAF7F2; border: 1px solid rgba(198,138,40,0.25); border-radius: var(--radius-md); padding: 0.85rem 1rem;">
          <img src="${app.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=100&q=80'}" style="width: 48px; height: 48px; border-radius: 50%; object-fit: cover; border: 1.5px solid var(--gold-500);" />
          <div style="flex: 1; min-width: 0;">
            <strong style="font-size: 0.8666rem; color: var(--charcoal-950); display: block;">${app.name}</strong>
            <div style="font-size: 0.7166rem; color: var(--text-secondary);">${app.email} • ${app.highest_degree || 'Applicant'}</div>
            <div style="font-size: 0.6666rem; margin-top: 0.2rem; color: ${app.intro_video_file ? '#047857' : '#B45309'}; font-weight: 600;">
              ${app.intro_video_file ? '✓ 3-Minute Introductory Video & Credentials Submitted' : 'Legacy Application (No Intro Video)'}
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="Admin.closeScheduleInterviewModal(); Admin.inspectApplication(${app.id});">Review &amp; Verify</button>
        </div>
      `;
    }

    if (dtInput) {
      if (app.interview_scheduled_at && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(String(app.interview_scheduled_at))) {
        dtInput.value = String(app.interview_scheduled_at).slice(0, 16).replace(' ', 'T');
      } else {
        const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const pad = n => String(n).padStart(2, '0');
        dtInput.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      }
    }
    if (notesInput) {
      notesInput.value = app.admin_notes || '';
    }

    if (modal) {
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
    }
  },

  closeScheduleInterviewModal() {
    const modal = document.getElementById('admin-schedule-interview-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    }
  },

  async submitScheduleInterview(e) {
    e.preventDefault();
    if (!this.selectedScheduleApp) return;

    const when = document.getElementById('admin-schedule-datetime')?.value;
    const notes = document.getElementById('admin-schedule-notes')?.value.trim() || '';
    if (!when) {
      showToast('Please select a valid interview date and time.', 'warning');
      return;
    }

    const submitBtn = document.getElementById('admin-schedule-submit-btn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Scheduling...';
    }

    try {
      const parsedDt = new Date(when);
      const iso = !isNaN(parsedDt.getTime()) ? parsedDt.toISOString() : null;
      const res = await API.reviewApplication(this.selectedScheduleApp.id, {
        status: 'interview',
        interview_scheduled_at: when,
        interview_scheduled_iso: iso,
        admin_notes: notes
      });
      this.closeScheduleInterviewModal();
      showToast(res.message || 'Virtual interview scheduled and notifications sent.', 'success');
      await this.loadApplications(this.currentAppFilter || 'all');
      await this.loadDashboardMetrics();
    } catch (err) {
      showToast(err.message || 'Failed to schedule interview.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Approve & Schedule Interview';
      }
    }
  },

  startInterviewCall(appId) {
    if (typeof VirtualRoom !== 'undefined' && typeof VirtualRoom.joinInterviewRoom === 'function') {
      VirtualRoom.joinInterviewRoom(appId);
    } else {
      window.location.hash = `#interview-room?app=${appId}`;
    }
  },

  closeReviewModal() {
    const modal = document.getElementById('admin-review-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    }
  },

  async quickApprove(appId) {
    showConfirm(
      'Approve Application',
      'Approve this tutor application? All features will become accessible to the tutor, allowing them to begin operations, accept student bookings, and conduct classes.',
      async () => {
        try {
          const res = await API.reviewApplication(appId, {
            status: 'approved',
            admin_notes: 'Requirements verified. Approved by Aviora Academic Director.'
          });
          showToast(res.message, 'success');
          await this.loadApplications(this.currentAppFilter || 'all');
          await this.loadDashboardMetrics();
          await Tutors.fetchTutors(); // Refresh public directory
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    );
  },

  async submitApplicationFeedback() {
    if (!this.selectedApp) return;
    const notesEl = document.getElementById('admin-review-notes');
    const feedbackBtn = document.getElementById('admin-action-feedback-btn');
    const comment = notesEl ? notesEl.value.trim() : '';
    if (!comment) {
      showToast('Please enter a feedback comment before sending.', 'warning');
      if (notesEl) notesEl.focus();
      return;
    }
    try {
      if (feedbackBtn) {
        feedbackBtn.disabled = true;
        feedbackBtn.textContent = 'Sending...';
      }
      const res = await API.post(`/admin/teacher-applications/${this.selectedApp.id}/feedback`, {
        admin_notes: comment
      });
      this.selectedApp.admin_notes = comment;
      if (res && res.status) this.selectedApp.status = res.status;
      showToast(res?.message || 'Feedback sent to the tutor.', 'success');
      await this.loadApplications(this.currentAppFilter || 'all');
      await this.loadDashboardMetrics();
    } catch (err) {
      showToast(err.message || 'Failed to send feedback.', 'error');
    } finally {
      if (feedbackBtn) {
        feedbackBtn.disabled = false;
        feedbackBtn.textContent = 'Send Feedback Note';
      }
    }
  },

  async handleReviewDecision(status) {
    if (!this.selectedApp) return;

    const notes = document.getElementById('admin-review-notes')?.value.trim();
    const payload = {
      status,
      admin_notes: notes || (status === 'approved' ? 'Approved by Academic Director.' : 'Credentials could not be verified.')
    };

    try {
      const res = await API.reviewApplication(this.selectedApp.id, payload);

      this.closeReviewModal();
      showToast(res.message, 'success');
      await this.loadApplications('all');
      await this.loadDashboardMetrics();
      await Tutors.fetchTutors();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  /* ========================================================
     FACULTY TUTORS
     ======================================================== */
  async loadTutors() {
    try {
      const data = await API.getAdminTutors();
      this.tutors = data.tutors || [];
      this.renderTutorsTable();
    } catch (err) {
      console.error('Failed to load admin tutors:', err);
    }
  },

  renderTutorsTable() {
    const tbody = document.getElementById('admin-tutors-table-body');
    if (!tbody) return;

    tbody.innerHTML = this.tutors.map(t => {
      const adminCurr = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.getAdminCurrency() : { code: 'USD', symbol: '$' };
      const tRates = t.subject_rates && typeof t.subject_rates === 'object' ? t.subject_rates : {};
      const subjListHtml = (t.subjects || []).map(s => {
        const r = tRates[s] !== undefined ? tRates[s] : t.hourly_rate;
        const formatted = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(r, { to: adminCurr.code, perHour: true }) : `$${r}/hr`;
        return `<span style="display:inline-block; background: rgba(198,138,40,0.1); border: 1px solid rgba(198,138,40,0.3); border-radius: 999px; padding: 0.1rem 0.45rem; font-size: 0.6366rem; font-weight: 700; color: var(--gold-800); margin: 0.1rem 0.2rem 0.1rem 0;">${s}: ${formatted}</span>`;
      }).join('');
      const rateVals = Object.values(tRates).map(v => Number(v)).filter(v => !isNaN(v) && v > 0);
      const rateSummary = rateVals.length > 1 && Math.min(...rateVals) !== Math.max(...rateVals)
        ? ((typeof AvioraCurrency !== 'undefined') ? `${AvioraCurrency.formatRange(Math.min(...rateVals), Math.max(...rateVals), { to: adminCurr.code })}/hr` : `$${Math.min(...rateVals)}–$${Math.max(...rateVals)}/hr`)
        : ((typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(t.hourly_rate, { to: adminCurr.code, perHour: true }) : `$${t.hourly_rate}/hr`);
      return `
      <tr>
        <td>
          <div class="user-cell">
            <img src="${t.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=100&q=80'}" class="user-cell-avatar" />
            <div>
              <div class="user-cell-name">${t.name}</div>
              <div class="user-cell-email">${t.email}</div>
            </div>
          </div>
        </td>
        <td>
          <div style="font-size: 0.7666rem; color: var(--gold-800); font-weight: 600;">${t.headline || 'Tutor Specialist'}</div>
          <div style="font-size: 0.6916rem; color: var(--text-secondary);">${t.institution}</div>
          ${subjListHtml ? `<div style="margin-top: 0.25rem;">${subjListHtml}</div>` : ''}
        </td>
        <td>
          <div style="font-size: 0.7666rem; color: #F59E0B; font-weight: 700; display: flex; align-items: center; gap: 0.25rem;">${Icons.star(13)} ${t.rating.toFixed(1)} (${t.reviews_count})</div>
          <div style="font-size: 0.6916rem; color: var(--text-secondary);">${t.total_sessions} completed</div>
        </td>
        <td>
          <strong style="color: var(--charcoal-900);">${rateSummary}</strong>
        </td>
        <td>
          <span class="status-pill ${t.is_active === 1 ? 'active' : 'inactive'}">
            ${t.is_active === 1 ? 'Public' : 'Hidden'}
          </span>
        </td>
        <td>
          <label class="switch" title="Toggle public directory visibility">
            <input type="checkbox" ${t.is_active === 1 ? 'checked' : ''} onchange="Admin.toggleTutorVisibility(${t.id})">
            <span class="slider"></span>
          </label>
        </td>
      </tr>
    `;
    }).join('');
  },

  async toggleTutorVisibility(profileId) {
    try {
      const res = await API.toggleTutorStatus(profileId);
      showToast(res.message, 'success');
      await this.loadTutors();
      await Tutors.fetchTutors();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  /* ========================================================
     STUDENT ACCOUNTS DIRECTORY
     ======================================================== */
  async loadStudents() {
    try {
      const data = await API.getAdminStudents();
      this.students = data.students || [];
      this.renderStudentsTable();
    } catch (err) {
      console.error('Failed to load students:', err);
    }
  },

  renderStudentsTable() {
    const tbody = document.getElementById('admin-students-table-body');
    if (!tbody) return;

    tbody.innerHTML = this.students.map(s => `
      <tr>
        <td>
          <div class="user-cell">
            <img src="${s.avatar_url || '/assets/favicon.png'}" class="user-cell-avatar" onerror="this.onerror=null;this.src='/assets/favicon.png';" />
            <div>
              <div class="user-cell-name">${s.name}</div>
              <div class="user-cell-email">${s.email}</div>
            </div>
          </div>
        </td>
        <td>
          <div style="font-size: 0.7666rem; color: var(--charcoal-900); font-weight: 600;">${s.grade_level || 'Grade 11'}</div>
          <div style="font-size: 0.6916rem; color: var(--text-secondary);">${s.school || 'High School'}</div>
        </td>
        <td>
          <div style="font-size: 0.7666rem; color: var(--charcoal-900); font-weight: 600;">${s.request_count} sessions</div>
          <div style="font-size: 0.6666rem; color: var(--gold-800);">${s.completed_count} completed</div>
        </td>
        <td>
          <span class="status-pill ${s.status}">${s.status}</span>
        </td>
        <td>
          <button class="btn ${s.status === 'active' ? 'btn-secondary' : 'btn-outline-gold'} btn-sm" onclick="Admin.toggleUserStatus(${s.id}, '${s.status === 'active' ? 'suspended' : 'active'}')">
            ${s.status === 'active' ? 'Suspend' : 'Activate'}
          </button>
        </td>
      </tr>
    `).join('');
  },

  async toggleUserStatus(userId, newStatus, reloadAllUsers = false) {
    showConfirm(
      'Update Account Status',
      `Are you sure you want to change this user status to ${newStatus}?`,
      async () => {
        try {
          const res = await API.updateUserStatus(userId, { status: newStatus });
          showToast(res.message, 'success');
          if (reloadAllUsers) {
            await this.loadUsers(this.currentRoleFilter || 'all');
          } else {
            await this.loadStudents();
          }
          await this.loadDashboardMetrics();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    );
  },

  /* ========================================================
     PLATFORM REQUESTS AUDIT
     ======================================================== */
  async loadRequests() {
    try {
      const data = await API.getAdminRequests();
      this.requests = data.requests || [];
      this.renderRequestsTable();
    } catch (err) {
      console.error('Failed to load platform requests:', err);
    }
  },

  renderRequestsTable() {
    const tbody = document.getElementById('admin-requests-table-body');
    if (!tbody) return;

    tbody.innerHTML = this.requests.map(r => {
      const policy = r.cancellation_policy || {};
      const reschPolicy = r.reschedule_policy || {};
      const isCancelled = r.status === 'cancelled';
      const rescheduleMetaLine = (!isCancelled && Number(r.reschedule_count) > 0)
        ? `<div style="font-size: 0.6266rem; color: #B45309; background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.28); border-radius: 5px; padding: 0.12rem 0.35rem; margin-top: 3px; display: inline-block; font-weight: 600;">
            ↻ Rescheduled ${r.reschedule_count}x${r.last_old_date ? ` (was ${r.last_old_date} ${r.last_old_time || ''})` : ''}
           </div>`
        : '';
      const cancelMetaLine = isCancelled
        ? `<div style="font-size: 0.6266rem; color: #B91C1C; margin-top: 3px;">
            ${r.cancelled_by_name ? `By ${r.cancelled_by_name}` : 'Cancelled by student'}
            ${r.cancelled_at ? ` • ${new Date(String(r.cancelled_at).includes('T') ? r.cancelled_at : `${r.cancelled_at}Z`).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
            ${r.cancellation_refund_type === 'subscription_credit' ? ' • Credit restored' : (Number(r.cancellation_refund_amount) > 0 ? ` • $${Number(r.cancellation_refund_amount).toFixed(2)} refunded` : '')}
           </div>`
        : (policy.deadline_display && (r.status === 'pending' || r.status === 'accepted')
          ? `<div style="font-size: 0.6266rem; color: ${policy.can_cancel ? '#047857' : '#B91C1C'}; margin-top: 2px;">${policy.can_cancel ? `Cancel/Move by: ${policy.deadline_display}` : '3h cutoff passed'}</div>`
          : '');
      return `
      <tr>
        <td>
          <strong style="color: var(--charcoal-900);">${r.student_name}</strong>
          <div style="font-size: 0.6666rem; color: var(--text-secondary);">${r.student_email}</div>
        </td>
        <td>
          <strong style="color: var(--gold-800);">${r.tutor_name}</strong>
          <div style="font-size: 0.6666rem; color: var(--text-secondary);">${r.tutor_email}</div>
        </td>
        <td>
          <strong style="color: var(--charcoal-900);">${r.subject}</strong>
          ${r.subscription_plan_name ? `<div style="font-size: 0.6233rem; color: var(--gold-800); font-weight: 600; margin-top: 2px;">Plan: ${escapeHtmlStr(r.subscription_plan_name)}</div>` : ''}
        </td>
        <td>
          <div style="display: flex; align-items: center; gap: 0.35rem;">${Icons.calendar(13)} ${r.requested_date}</div>
          <div style="display: flex; align-items: center; gap: 0.35rem; font-size: 0.6666rem; color: var(--text-secondary); margin-top: 2px;">${Icons.clock(13)} ${r.requested_time} (${r.duration_hours}h)</div>
          ${rescheduleMetaLine}
          ${!isCancelled && (reschPolicy.deadline_display || policy.deadline_display) && (r.status === 'pending' || r.status === 'accepted') ? `<div style="font-size: 0.6233rem; color: var(--text-secondary); margin-top: 2px;">Cutoff (3h): ${reschPolicy.deadline_display || policy.deadline_display}</div>` : ''}
        </td>
        <td>
          <span style="font-weight: 700; color: var(--charcoal-900);">$${Number(r.total_amount || 0).toFixed(2)}</span>
        </td>
        <td>
          <span class="status-pill ${r.status}">${r.status}</span>
          ${cancelMetaLine}
        </td>
      </tr>
    `;
    }).join('');
  },

  /* ========================================================
     INQUIRIES (SUBMITTED VIA "SEND INQUIRY" - SOLELY FOR ADMIN)
     ======================================================== */
  async loadInquiries(status = 'all') {
    try {
      this.currentInquiryFilter = status;
      const data = await API.getAdminInquiries(status);
      this.inquiries = data.inquiries || [];

      // Update counters in filter bar
      const counts = data.counts || {};
      const cAll = document.getElementById('count-all-inquiries');
      const cPending = document.getElementById('count-pending-inquiries');
      const cResponded = document.getElementById('count-responded-inquiries');
      if (cAll) cAll.textContent = counts.all || 0;
      if (cPending) cPending.textContent = counts.pending || 0;
      if (cResponded) cResponded.textContent = counts.responded || 0;

      // Update badge in sidebar
      const badge = document.getElementById('admin-inquiries-badge');
      if (badge) {
        if (counts.pending > 0) {
          badge.textContent = counts.pending;
          badge.style.display = 'inline-block';
        } else {
          badge.style.display = 'none';
        }
      }

      this.renderInquiries(this.inquiries);
    } catch (err) {
      console.error('Failed to load inquiries:', err);
      showToast('Could not load inquiries: ' + err.message, 'error');
    }
  },

  renderInquiries(inquiries) {
    const container = document.getElementById('admin-inquiries-list');
    if (!container) return;

    if (!inquiries || inquiries.length === 0) {
      container.innerHTML = `
        <div style="background: rgba(255,255,255,0.03); border: 1px dashed rgba(255,255,255,0.15); border-radius: 12px; padding: 3rem 1.5rem; text-align: center;">
          <div style="width: 48px; height: 48px; border-radius: 50%; background: rgba(198,138,40,0.12); color: var(--gold-400); display: flex; align-items: center; justify-content: center; margin: 0 auto 1rem;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
          </div>
          <h3 style="color: var(--white); font-size: 1.0666rem; margin-bottom: 0.35rem;">No Inquiries Found</h3>
          <p style="color: var(--charcoal-400); font-size: 0.7966rem; max-width: 450px; margin: 0 auto;">No student or guest inquiries match the current filter. Inquiries submitted via "Send Inquiry" are automatically routed here for personal admin response.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = inquiries.map(inq => {
      const isPending = inq.status === 'pending';
      const statusBadge = isPending
        ? `<span class="badge-gold" style="background: rgba(245, 158, 11, 0.15); color: #F59E0B; border-color: rgba(245, 158, 11, 0.3); font-size: 0.6666rem;">● Pending Response</span>`
        : `<span class="badge-gold" style="background: rgba(16, 185, 129, 0.15); color: #10B981; border-color: rgba(16, 185, 129, 0.3); font-size: 0.6666rem;">✓ Responded</span>`;

      const roleColors = {
        'Student': 'rgba(198, 138, 40, 0.15)',
        'Parent / Guardian': 'rgba(59, 130, 246, 0.15)',
        'Prospective Tutor': 'rgba(168, 85, 247, 0.15)',
        'Institutional Partner': 'rgba(236, 72, 153, 0.15)'
      };

      const dateStr = new Date(inq.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

      return `
        <div class="inquiry-card" style="background: #FFFFFF; border: 1.5px solid ${isPending ? 'rgba(245, 158, 11, 0.35)' : 'rgba(0, 0, 0, 0.08)'}; border-radius: 14px; padding: 1.5rem; box-shadow: var(--shadow-sm); color: var(--charcoal-900);">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; margin-bottom: 1rem;">
            <div>
              <div style="display: flex; align-items: center; gap: 0.65rem; margin-bottom: 0.25rem;">
                <h3 style="font-size: 1.0666rem; font-weight: 800; color: var(--charcoal-950); margin: 0;">${inq.name}</h3>
                <span class="badge-gold" style="font-size: 0.6366rem; background: ${roleColors[inq.role] || 'rgba(0,0,0,0.06)'}; color: var(--charcoal-800);">${inq.role || 'Student'}</span>
                ${statusBadge}
              </div>
              <div style="font-size: 0.7666rem; color: var(--charcoal-600); display: flex; align-items: center; gap: 0.85rem; flex-wrap: wrap;">
                <span><strong>Email:</strong> <a href="mailto:${inq.email}" style="color: var(--gold-700); text-decoration: underline;">${inq.email}</a></span>
                <span>•</span>
                <span><strong>Received:</strong> ${dateStr}</span>
                <span>•</span>
                <span><strong>ID:</strong> #${inq.id}</span>
              </div>
            </div>

            <div>
              <button type="button" class="btn ${isPending ? 'btn-primary' : 'btn-outline-gold'} btn-sm" onclick="Admin.openInquiryResponseModal(${inq.id})">
                <span>${isPending ? 'Personally Respond →' : 'View / Edit Response'}</span>
              </button>
            </div>
          </div>

          <!-- Subject -->
          <div style="background: #FAF7F2; border-left: 3px solid var(--gold-500); padding: 0.6rem 0.85rem; margin-bottom: 0.85rem; border-radius: 0 6px 6px 0;">
            <span style="font-size: 0.6666rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); font-weight: 700;">Subject of Interest:</span>
            <div style="font-weight: 700; color: var(--charcoal-950); font-size: 0.8666rem;">${inq.subject || 'General Inquiry'}</div>
          </div>

          <!-- Question message -->
          <div style="background: rgba(0,0,0,0.02); border: 1px solid rgba(0,0,0,0.06); border-radius: 8px; padding: 1rem; margin-bottom: ${inq.admin_response ? '1rem' : '0'};">
            <div style="font-size: 0.6666rem; color: var(--charcoal-500); font-weight: 700; text-transform: uppercase; margin-bottom: 0.35rem;">Question / Inquiry Message:</div>
            <p style="font-size: 0.8366rem; color: var(--charcoal-900); line-height: 1.6; margin: 0; white-space: pre-wrap;">${inq.message}</p>
          </div>

          <!-- Admin Response Box if already responded -->
          ${inq.admin_response ? `
            <div style="background: rgba(16, 185, 129, 0.06); border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 8px; padding: 1rem;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem;">
                <div style="font-size: 0.6966rem; color: #059669; font-weight: 700; text-transform: uppercase; display: flex; align-items: center; gap: 0.35rem;">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>
                  Admin Personal Response (${inq.responder_name || 'Administrator'}):
                </div>
                <div style="font-size: 0.6366rem; color: var(--charcoal-500);">${inq.responded_at ? new Date(inq.responded_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : ''}</div>
              </div>
              <p style="font-size: 0.8166rem; color: var(--charcoal-900); line-height: 1.6; margin: 0; white-space: pre-wrap;">${inq.admin_response}</p>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  },

  filterInquiriesBySearch(term) {
    if (!term || !term.trim()) {
      this.renderInquiries(this.inquiries);
      return;
    }
    const q = term.toLowerCase().trim();
    const filtered = this.inquiries.filter(i =>
      (i.name && i.name.toLowerCase().includes(q)) ||
      (i.email && i.email.toLowerCase().includes(q)) ||
      (i.subject && i.subject.toLowerCase().includes(q)) ||
      (i.message && i.message.toLowerCase().includes(q))
    );
    this.renderInquiries(filtered);
  },

  openInquiryResponseModal(inquiryId) {
    const inq = this.inquiries.find(i => i.id === inquiryId);
    if (!inq) return;

    this.selectedInquiry = inq;
    const modal = document.getElementById('admin-inquiry-response-modal');
    if (!modal) return;

    document.getElementById('inq-modal-sender-name').textContent = inq.name;
    document.getElementById('inq-modal-sender-email').textContent = inq.email;
    document.getElementById('inq-modal-sender-role').textContent = inq.role || 'Student';
    document.getElementById('inq-modal-subject').textContent = inq.subject || 'General Inquiry';
    document.getElementById('inq-modal-message').textContent = inq.message;

    const existingBox = document.getElementById('inq-modal-existing-response-box');
    const existingText = document.getElementById('inq-modal-existing-response-text');
    const existingMeta = document.getElementById('inq-modal-existing-response-meta');
    const replyTextarea = document.getElementById('inq-admin-reply-text');

    if (inq.admin_response) {
      existingBox.style.display = 'block';
      existingText.textContent = inq.admin_response;
      existingMeta.textContent = `Sent on ${new Date(inq.responded_at).toLocaleString()} by ${inq.responder_name || 'Administrator'}`;
      replyTextarea.value = inq.admin_response;
    } else {
      existingBox.style.display = 'none';
      replyTextarea.value = '';
    }

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
    setTimeout(() => replyTextarea.focus(), 100);
  },

  closeInquiryResponseModal() {
    const modal = document.getElementById('admin-inquiry-response-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
      this.selectedInquiry = null;
    }
  },

  async handleInquiryResponseSubmit(e) {
    e.preventDefault();
    if (!this.selectedInquiry) return;

    const response = document.getElementById('inq-admin-reply-text')?.value.trim();
    if (!response) {
      showToast('Please type your personal response before submitting.', 'error');
      return;
    }

    const submitBtn = document.getElementById('admin-inquiry-modal-submit');
    const origHtml = submitBtn ? submitBtn.innerHTML : '<span>Send Personal Response</span><span>→</span>';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span>Saving & Delivering...</span>';
    }

    try {
      const res = await API.respondToInquiry(this.selectedInquiry.id, { response });
      showToast(res.message || 'Personal response sent successfully!', 'success');
      this.closeInquiryResponseModal();
      await this.loadInquiries(this.currentInquiryFilter || 'all');
      await this.loadDashboardMetrics();
    } catch (err) {
      showToast('Failed to save response: ' + err.message, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = origHtml;
      }
    }
  },

  async loadProfilePage() {
    try {
      const data = await API.getMe();
      let u = data.user || (typeof Auth !== 'undefined' ? Auth.currentUser : null) || {};
      if (typeof Auth !== 'undefined' && typeof Auth.mergeSavedProfileState === 'function') {
        const merged = Auth.mergeSavedProfileState(u);
        u = merged.user || u;
        if (merged.needsServerHeal && typeof Auth.healServerProfileIfNeeded === 'function') {
          Auth.healServerProfileIfNeeded(merged.healPayload, u);
        }
      }
      const prefs = data.preferences || (u ? u.preferences : null) || {};

      const heroName = document.getElementById('admin-profile-hero-name');
      const heroEmail = document.getElementById('admin-profile-hero-email');
      const heroAvatar = document.getElementById('admin-profile-hero-avatar');

      if (heroName) heroName.textContent = u.name || 'Stephanie';
      if (heroEmail) heroEmail.textContent = u.email || 'adminaviorastephanie@gmail.com';

      if (typeof Profile !== 'undefined' && Profile.hasPendingAvatar && Profile.hasPendingAvatar('admin')) {
        if (heroAvatar) heroAvatar.src = Profile.pendingAvatar.dataUrl;
        if (Profile.showPendingAvatarBar) Profile.showPendingAvatarBar('admin');
      } else if (u.avatar_url) {
        if (heroAvatar) heroAvatar.src = u.avatar_url;
        if (typeof Profile !== 'undefined' && Profile.updateAllAvatars) {
          Profile.updateAllAvatars(u.avatar_url);
        }
      }

      // Populate form fields
      const nameInp = document.getElementById('admin-profile-name');
      const emailInp = document.getElementById('admin-profile-email');
      const phoneInp = document.getElementById('admin-profile-phone');
      const titleInp = document.getElementById('admin-profile-title');
      const deptInp = document.getElementById('admin-profile-dept');
      const bioInp = document.getElementById('admin-profile-bio');

      if (nameInp) nameInp.value = u.name || 'Stephanie';
      if (emailInp) emailInp.value = u.email || 'adminaviorastephanie@gmail.com';
      if (phoneInp) phoneInp.value = u.phone || '+1 (555) 839-2041';

      const savedTitle = localStorage.getItem('aviora_admin_title') || 'Academic Director & Platform Administrator';
      const savedDept = localStorage.getItem('aviora_admin_dept') || 'Executive Academic Directorate & Educator Admissions';
      const savedBio = localStorage.getItem('aviora_admin_bio') || 'Overseeing educator credential evaluations, curriculum standards, and academic mentorship excellence across Aviora Education.';

      if (titleInp) titleInp.value = savedTitle;
      if (deptInp) deptInp.value = savedDept;
      if (bioInp) bioInp.value = savedBio;

      // Sync settings & preferences in Profile module
      if (typeof Profile !== 'undefined' && Profile.syncAllPreferences) {
        Profile.syncAllPreferences(prefs);
      }
    } catch (err) {
      console.error('Failed to load administrator profile page:', err);
      showToast('Could not load administrator profile details.', 'error');
    }

    if (typeof Router !== 'undefined' && Router.updateActiveNav) Router.updateActiveNav();
  },


  // ==========================================
  // AVIORA BUDDY SCHEDULING & STUDENT ASSIGNMENTS
  // ==========================================
  async loadBuddySessions(status = 'all') {
    this.currentBuddyFilter = status;
    const container = document.getElementById('admin-buddy-sessions-list');
    if (!container) return;

    container.innerHTML = '<div style="text-align: center; padding: 2.5rem; color: var(--text-secondary);">Loading Aviora Buddy co-learning sessions...</div>';

    try {
      const data = await API.getAdminBuddySessions(status);
      this.buddySessions = data.sessions || [];
      this.buddyStudents = data.students || [];
      this.availedBuddyStudents = data.availedStudents || (this.buddyStudents || []).filter(st => st.availed_buddy);

      const pCountSpan = document.getElementById('admin-buddy-pending-count');
      if (pCountSpan) pCountSpan.textContent = data.pendingCount || 0;

      const cCountSpan = document.getElementById('admin-buddy-cancelled-count');
      if (cCountSpan) cCountSpan.textContent = data.cancelledCount || 0;

      const bBadge = document.getElementById('admin-buddy-badge');
      if (bBadge) {
        if (data.pendingCount > 0) {
          bBadge.textContent = data.pendingCount;
          bBadge.style.display = 'inline-block';
        } else {
          bBadge.style.display = 'none';
        }
      }

      this.renderBuddySessions();
    } catch (err) {
      console.error('Failed to load admin buddy sessions:', err);
      container.innerHTML = `<div class="alert alert-danger" style="margin: 1.5rem 0;">Error loading Aviora Buddy sessions: ${err.message || 'Unknown error'}</div>`;
    }
  },

  filterBuddySessions(status) {
    document.querySelectorAll('.buddy-admin-filter').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.status === status);
    });
    this.loadBuddySessions(status);
  },

  renderBuddySessions() {
    const container = document.getElementById('admin-buddy-sessions-list');
    if (!container) return;

    if (this.buddySessions.length === 0) {
      container.innerHTML = `
        <div style="background: var(--bg-surface); border: 1.5px dashed var(--border-light); border-radius: 14px; padding: 3rem 2rem; text-align: center;">
          <div style="font-size: 2.1166rem; margin-bottom: 0.5rem;">👥</div>
          <h4 style="font-family: var(--font-heading); color: var(--charcoal-900); font-size: 1.0666rem; margin-bottom: 0.25rem;">
            No ${this.currentBuddyFilter === 'pending' ? 'Pending' : ''} Buddy Sessions Found
          </h4>
          <p style="color: var(--text-secondary); font-size: 0.7666rem; max-width: 440px; margin: 0 auto;">
            ${this.currentBuddyFilter === 'pending'
          ? 'All Aviora Buddy bookings currently have confirmed schedules and paired students.'
          : 'Student Aviora Buddy duo bookings will display here for scheduling and student pairing.'}
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 1rem;">
        ${this.buddySessions.map(s => {
      const isPending = s.status === 'pending';
      const isCancelled = s.status === 'cancelled';
      const isCompleted = s.status === 'completed';
      const isCodeSent = !isPending && !isCancelled && !isCompleted && Boolean(s.code_sent_at);
      const policy = s.cancellation_policy || {};
      const hasStudent2 = !!s.student2_name;
      const statusBadge = isCancelled
        ? '<span class="badge" style="background: rgba(239, 68, 68, 0.14); color: #DC2626; border: 1px solid rgba(239, 68, 68, 0.35); font-weight: 800; font-size: 0.6366rem; padding: 0.2rem 0.6rem; border-radius: 999px;">✕ Cancelled</span>'
        : (isCompleted
          ? '<span class="badge" style="background: rgba(59, 130, 246, 0.14); color: #1D4ED8; border: 1px solid rgba(59, 130, 246, 0.35); font-weight: 800; font-size: 0.6366rem; padding: 0.2rem 0.6rem; border-radius: 999px;">✓ Completed</span>'
          : (isPending
            ? '<span class="badge" style="background: rgba(198, 138, 40, 0.15); color: var(--gold-800); border: 1px solid rgba(198, 138, 40, 0.4); font-weight: 800; font-size: 0.6366rem; padding: 0.2rem 0.6rem; border-radius: 999px;">⏳ Pending Schedule</span>'
            : (isCodeSent
              ? '<span class="badge" style="background: rgba(5, 150, 105, 0.14); color: #047857; border: 1px solid rgba(5, 150, 105, 0.38); font-weight: 800; font-size: 0.6366rem; padding: 0.2rem 0.6rem; border-radius: 999px;">✓ Code/Link Sent</span>'
              : '<span class="badge" style="background: rgba(16, 185, 129, 0.12); color: #047857; border: 1px solid rgba(16, 185, 129, 0.35); font-weight: 800; font-size: 0.6366rem; padding: 0.2rem 0.6rem; border-radius: 999px;">✓ Scheduled &amp; Active</span>')));

      return `
            <div style="background: #FFFFFF; border: 1px solid ${isCancelled ? 'rgba(239, 68, 68, 0.28)' : 'var(--border-light)'}; border-radius: 14px; padding: 1.35rem 1.6rem; box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: 0.85rem;">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 0.5rem;">
                <div style="display: flex; align-items: center; gap: 0.65rem; flex-wrap: wrap;">
                  ${statusBadge}
                  <span style="font-family: monospace; font-size: 0.6966rem; font-weight: 700; background: rgba(0,0,0,0.05); padding: 0.2rem 0.5rem; border-radius: 5px;">
                    Code: ${s.session_code} (Limited to 2)
                  </span>
                  ${s.meeting_link ? `<a href="${s.meeting_link.startsWith('http') ? s.meeting_link : '#'}" target="_blank" rel="noopener noreferrer" style="font-size: 0.68rem; font-weight: 700; color: #047857; text-decoration: underline;">Meeting Link: ${s.meeting_link}</a>` : ''}
                  <span style="font-size: 0.7166rem; color: var(--text-secondary);">$6 Flat Duo Fee</span>
                </div>
                <div style="font-size: 0.7166rem; color: var(--text-secondary);">
                  Created: ${new Date(s.created_at || Date.now()).toLocaleDateString()}
                </div>
              </div>

              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
                <div>
                  <h4 style="font-family: var(--font-heading); font-size: 1.0666rem; font-weight: 800; color: var(--charcoal-900); margin: 0 0 0.25rem 0;">
                    ${s.subject}
                  </h4>
                  <div style="font-size: 0.7566rem; color: var(--text-secondary);">
                    ${s.topic || 'Quiz Bee, Math Duel & Discussion Questions'}
                  </div>
                  ${isCancelled ? `
                    <div style="margin-top: 0.55rem; background: rgba(239, 68, 68, 0.06); border-left: 3px solid #EF4444; border-radius: 6px; padding: 0.45rem 0.65rem; font-size: 0.6766rem; color: #991B1B;">
                      <strong>Cancelled${s.cancelled_by_name ? ` by ${s.cancelled_by_name}` : ''}:</strong> ${s.cancellation_reason || 'Cancelled under 3h policy.'}
                      ${s.cancelled_at ? ` (${new Date(String(s.cancelled_at).includes('T') ? s.cancelled_at : `${s.cancelled_at}Z`).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})` : ''}
                      ${Number(s.cancellation_refund_amount) > 0 ? ` • Refund: $${Number(s.cancellation_refund_amount).toFixed(2)} wallet credit` : ''}
                    </div>
                  ` : ''}
                </div>

                <div style="background: rgba(0,0,0,0.02); border: 1px solid rgba(0,0,0,0.06); border-radius: 10px; padding: 0.75rem 1rem;">
                  <div style="font-size: 0.6366rem; text-transform: uppercase; font-weight: 800; color: var(--text-secondary); margin-bottom: 0.35rem;">
                    ${isCancelled ? 'Original Schedule' : 'Confirmed Schedule'}
                  </div>
                  <div style="font-size: 0.7966rem; font-weight: 700; color: ${isPending ? 'var(--gold-700)' : 'var(--charcoal-900)'};">
                    📅 ${s.scheduled_date || 'Pending Schedule'}
                  </div>
                  <div style="font-size: 0.7366rem; color: var(--charcoal-700); margin-top: 0.15rem;">
                    ⏰ ${s.scheduled_time || 'Pending Time Window'}
                  </div>
                  ${!isCancelled && !isCompleted && policy.deadline_display ? `
                    <div style="font-size: 0.6366rem; color: ${policy.can_cancel ? '#047857' : '#B91C1C'}; margin-top: 0.3rem; font-weight: 600;">
                      ${policy.can_cancel ? `3h Cutoff: ${policy.deadline_display}` : `3h Cutoff Passed (${policy.deadline_display})`}
                    </div>
                  ` : ''}
                </div>
              </div>

              <!-- Paired Students Row -->
              <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem; padding-top: 0.75rem; border-top: 1px dashed var(--border-light);">
                <div style="display: flex; align-items: center; gap: 1.25rem;">
                  <!-- Student 1 -->
                  <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <img src="${s.student1_avatar || '/assets/favicon.png'}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; border: 2px solid var(--gold-400);" />
                    <div>
                      <div style="font-size: 0.7566rem; font-weight: 800; color: var(--charcoal-900);">${s.student1_name || 'Student 1'}</div>
                      <div style="font-size: 0.6366rem; color: ${Number(s.student1_attended) === 1 ? '#059669' : 'var(--text-secondary)'}; font-weight: ${Number(s.student1_attended) === 1 ? '700' : '500'};">
                        ${Number(s.student1_attended) === 1 ? '✓ Joined Session' : '⏳ Awaiting Join'}
                      </div>
                    </div>
                  </div>

                  <span style="font-weight: 800; color: var(--gold-600); font-size: 0.7666rem;">+</span>

                  <!-- Student 2 -->
                  <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <img src="${s.student2_avatar || '/assets/favicon.png'}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; border: 2px solid ${hasStudent2 ? '#10B981' : 'rgba(0,0,0,0.2)'};" />
                    <div>
                      <div style="font-size: 0.7566rem; font-weight: 800; color: ${hasStudent2 ? 'var(--charcoal-900)' : 'var(--text-secondary)'};">
                        ${s.student2_name || 'Solo / Open'}
                      </div>
                      <div style="font-size: 0.6366rem; color: ${Number(s.student2_attended) === 1 ? '#059669' : 'var(--text-secondary)'}; font-weight: ${Number(s.student2_attended) === 1 ? '700' : '500'};">
                        ${hasStudent2 ? (Number(s.student2_attended) === 1 ? '✓ Joined Session' : '⏳ Awaiting Join') : 'Single-Student Code'}
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Admin Action Buttons -->
                <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                  ${!isCancelled && !isCompleted ? `
                    <button type="button" class="btn btn-primary btn-sm" onclick="Admin.openBuddyScheduleModal(${s.id})" style="font-weight: 700; padding: 0.4rem 0.85rem; display: inline-flex; align-items: center; gap: 0.35rem;">
                      <span>${isPending ? '⚙️ Set Up' : '✏️ Edit'}</span>
                    </button>
                    <button type="button" class="btn btn-outline-gold btn-sm" onclick="Admin.updateBuddySessionStatus(${s.id}, 'completed')" style="font-weight: 700; padding: 0.4rem 0.75rem;">✓ Complete</button>
                    <button type="button" class="btn btn-sm" onclick="Admin.updateBuddySessionStatus(${s.id}, 'cancelled')" style="background: #FEF2F2; color: #B91C1C; border: 1px solid #FECACA; font-weight: 700; padding: 0.4rem 0.75rem;">✕ Cancel</button>
                  ` : `<span style="font-size: 0.6766rem; color: var(--text-secondary); font-weight: 600;">${isCancelled ? 'Session Locked (Cancelled)' : 'Session Concluded'}</span>`}
                </div>
              </div>
            </div>
          `;
    }).join('')}
      </div>
    `;
  },

  async openGenerateBuddyCodeModal() {
    const modal = document.getElementById('modal-admin-generate-buddy-code');
    if (!modal) return;
    await this.loadBuddySessions(this.currentBuddyFilter || 'all');
    const students = this.buddyStudents || [];
    const s1Sel = document.getElementById('gen-buddy-student1');
    const s2Sel = document.getElementById('gen-buddy-student2');
    const opts = students.map(st => `<option value="${st.id}">${st.name} (${st.email})</option>`).join('');
    if (s1Sel) s1Sel.innerHTML = `<option value="">-- Select Student --</option>${opts}`;
    if (s2Sel) s2Sel.innerHTML = `<option value="">None (Single-Student Code)</option>${opts}`;

    const sessSel = document.getElementById('gen-buddy-existing-session');
    const scheduledActive = (this.buddySessions || []).filter(s => s.status === 'active');
    if (sessSel) {
      sessSel.innerHTML = `<option value="">-- Create New / Select Scheduled Session --</option>`
        + scheduledActive.map(s => `<option value="${s.id}">#${s.id}: ${s.student1_name || 'Student 1'}${s.student2_name ? ' & ' + s.student2_name : ''} • ${s.subject} (${s.scheduled_date} ${s.scheduled_time})</option>`).join('');
    }
    const linkEl = document.getElementById('gen-buddy-meeting-link');
    if (linkEl) linkEl.value = '';
    const dEl = document.getElementById('gen-buddy-date');
    if (dEl && !dEl.value) dEl.value = new Date().toISOString().slice(0, 10);
    const tEl = document.getElementById('gen-buddy-time');
    if (tEl && !tEl.value) tEl.value = '16:00 - 16:30';
    this.regenerateModalBuddyCode();
    modal.style.display = 'flex';
    modal.classList.add('active');
  },

  onSelectExistingBuddySession(sessionId) {
    const s1Sel = document.getElementById('gen-buddy-student1');
    const s2Sel = document.getElementById('gen-buddy-student2');
    const subjEl = document.getElementById('gen-buddy-subject');
    const topicEl = document.getElementById('gen-buddy-topic');
    const dateEl = document.getElementById('gen-buddy-date');
    const timeEl = document.getElementById('gen-buddy-time');
    const codeEl = document.getElementById('gen-buddy-code-display');
    const linkEl = document.getElementById('gen-buddy-meeting-link');

    const sess = (this.buddySessions || []).find(x => String(x.id) === String(sessionId));
    const lock = Boolean(sess);
    [s1Sel, s2Sel, subjEl, topicEl, dateEl, timeEl].forEach(el => {
      if (el) el.disabled = lock;
    });
    if (!sess) {
      this.regenerateModalBuddyCode();
      return;
    }
    if (s1Sel) s1Sel.value = sess.student1_id || '';
    if (s2Sel) s2Sel.value = sess.student2_id || '';
    if (subjEl) subjEl.value = sess.subject || '';
    if (topicEl) topicEl.value = sess.topic || '';
    if (dateEl) dateEl.value = String(sess.scheduled_date || '').split('T')[0];
    if (timeEl) timeEl.value = sess.scheduled_time || '';
    if (codeEl && sess.session_code) codeEl.value = sess.session_code;
    if (linkEl) linkEl.value = sess.meeting_link || '';
  },

  regenerateModalBuddyCode() {
    const codeEl = document.getElementById('gen-buddy-code-display');
    if (codeEl) {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let rand = '';
      for (let i = 0; i < 6; i++) rand += chars[Math.floor(Math.random() * chars.length)];
      codeEl.value = `BUDDY-${rand}`;
    }
  },

  copyModalBuddyCode() {
    const codeEl = document.getElementById('gen-buddy-code-display');
    const val = codeEl?.value?.trim();
    if (!val) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(val).then(() => showToast(`Copied ${val} to clipboard!`, 'success')).catch(() => showToast(val, 'info'));
    } else {
      codeEl.select();
      document.execCommand('copy');
      showToast(`Copied ${val} to clipboard!`, 'success');
    }
  },

  closeGenerateBuddyCodeModal() {
    const modal = document.getElementById('modal-admin-generate-buddy-code');
    if (modal) {
      modal.classList.remove('active');
      modal.style.display = '';
    }
  },

  async submitGenerateBuddyCode() {
    const btn = document.getElementById('btn-submit-gen-buddy-code');
    const session_id = document.getElementById('gen-buddy-existing-session')?.value || null;
    const session_code = document.getElementById('gen-buddy-code-display')?.value.trim();
    const meeting_link = document.getElementById('gen-buddy-meeting-link')?.value.trim() || null;
    const student1_id = document.getElementById('gen-buddy-student1')?.value;
    const student2_id = document.getElementById('gen-buddy-student2')?.value || null;
    const subject = document.getElementById('gen-buddy-subject')?.value.trim();
    const topic = document.getElementById('gen-buddy-topic')?.value.trim();
    const scheduled_date = document.getElementById('gen-buddy-date')?.value;
    const scheduled_time = document.getElementById('gen-buddy-time')?.value.trim();
    const expires_at = document.getElementById('gen-buddy-expires')?.value || null;

    if (!session_id && (!student1_id || !subject || !scheduled_date || !scheduled_time)) {
      showToast('Please select a scheduled session, or select a student, subject, date, and time.', 'warning');
      return;
    }
    try {
      if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
      const res = await apiRequest('/admin/buddy-sessions/generate-code', {
        method: 'POST',
        body: { session_id, student1_id, student2_id, subject, topic, scheduled_date, scheduled_time, session_code, meeting_link, expires_at }
      });
      showToast(res.message || `Code ${res.session_code} sent to participant(s) via email & notification!`, 'success');
      this.closeGenerateBuddyCodeModal();
      await this.loadBuddySessions(this.currentBuddyFilter || 'all');
    } catch (err) {
      showToast(err.message || 'Failed to send session code.', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Send to Student'; }
    }
  },

  async updateBuddySessionStatus(sessionId, status) {
    try {
      const res = await apiRequest(`/admin/buddy-sessions/${sessionId}/status`, {
        method: 'POST',
        body: { status }
      });
      showToast(res.message || `Session updated to ${status}.`, status === 'cancelled' ? 'warning' : 'success');
      await this.loadBuddySessions(this.currentBuddyFilter || 'all');
    } catch (err) {
      showToast(err.message || 'Failed to update session status.', 'error');
    }
  },

  openBuddyScheduleModal(sessionId) {
    const session = this.buddySessions.find(s => s.id === sessionId);
    if (!session) return;

    this.selectedBuddySession = session;

    const modal = document.getElementById('modal-admin-schedule-buddy');
    if (!modal) return;

    const idInput = document.getElementById('admin-buddy-session-id');
    const subjEl = document.getElementById('admin-buddy-modal-subject');
    const s1El = document.getElementById('admin-buddy-modal-student1');
    const s2Select = document.getElementById('admin-buddy-student2-select');
    const dateInput = document.getElementById('admin-buddy-date');
    const timeInput = document.getElementById('admin-buddy-time');
    const notesInput = document.getElementById('admin-buddy-notes');

    if (idInput) idInput.value = session.id;
    if (subjEl) subjEl.textContent = session.subject + ' (' + session.session_code + ')';
    if (s1El) s1El.textContent = 'Student 1: ' + (session.student1_name || 'Unknown') + ' (' + (session.student1_email || '') + ')';

    const codeInput = document.getElementById('admin-buddy-modal-code');
    if (codeInput) {
      codeInput.value = session.session_code || ('BUDDY-' + Math.floor(1000 + Math.random() * 9000));
    }

    // Populate students dropdown (excluding Student 1, prioritizing students who availed of Aviora Buddy)
    if (s2Select) {
      const candidates = this.buddyStudents.filter(st => st.id !== session.student1_id);
      s2Select.innerHTML = candidates.map(st => `
        <option value="${st.id}" ${session.student2_id === st.id ? 'selected' : ''}>
          ${st.availed_buddy ? '★ [Availed Aviora Buddy] ' : ''}${st.name} — ${st.email}${st.grade_level ? ' (' + st.grade_level + ')' : ''}
        </option>
      `).join('');

      // If already paired with student2, select them
      if (session.student2_id) {
        s2Select.value = session.student2_id;
      }
    }

    // Populate default date
    const today = new Date().toISOString().split('T')[0];
    if (dateInput) {
      dateInput.value = (session.scheduled_date && session.scheduled_date !== 'Pending Admin Scheduling') ? session.scheduled_date : today;
    }

    if (timeInput) {
      timeInput.value = (session.scheduled_time && session.scheduled_time !== 'Pending Admin Scheduling') ? session.scheduled_time : '16:00 - 16:30 (30m)';
    }

    if (notesInput) {
      notesInput.value = '';
    }

    modal.classList.add('active');
  },

  closeBuddyScheduleModal() {
    const modal = document.getElementById('modal-admin-schedule-buddy');
    if (modal) modal.classList.remove('active');
    this.selectedBuddySession = null;
  },

  async submitBuddySchedule() {
    const idInput = document.getElementById('admin-buddy-session-id');
    const s2Select = document.getElementById('admin-buddy-student2-select');
    const dateInput = document.getElementById('admin-buddy-date');
    const timeInput = document.getElementById('admin-buddy-time');
    const notesInput = document.getElementById('admin-buddy-notes');

    if (!idInput || !idInput.value) return;

    const sessionId = idInput.value;
    const student2_id = s2Select ? s2Select.value : null;
    const scheduled_date = dateInput ? dateInput.value.trim() : '';
    const scheduled_time = timeInput ? timeInput.value.trim() : '';
    const notes = notesInput ? notesInput.value.trim() : '';

    if (!scheduled_date || !scheduled_time) {
      showToast('Please enter both scheduled date and time slot.', 'warning');
      return;
    }

    if (!student2_id) {
      showToast('Please select a student peer to pair into this session.', 'warning');
      return;
    }

    const codeInput = document.getElementById('admin-buddy-modal-code');
    const session_code = codeInput ? codeInput.value.trim().toUpperCase() : '';

    try {
      const res = await API.scheduleBuddySession(sessionId, {
        student2_id,
        scheduled_date,
        scheduled_time,
        session_code,
        notes,
        scheduled_timezone: (typeof AvioraGeo !== 'undefined' && AvioraGeo.getViewerTimezone)
          ? AvioraGeo.getViewerTimezone()
          : Intl.DateTimeFormat().resolvedOptions().timeZone
      });

      showToast(res.message || 'Aviora Buddy session set up! Confirmed date, time, and 2-person code provided to both students.', 'success');
      this.closeBuddyScheduleModal();
      await this.loadBuddySessions(this.currentBuddyFilter || 'all');
      await this.loadDashboardMetrics();
    } catch (err) {
      showToast(err.message || 'Failed to schedule buddy session.', 'error');
    }
  },

  regenerateBuddyCode() {
    const codeInput = document.getElementById('admin-buddy-modal-code');
    if (codeInput) {
      const newCode = 'BUDDY-' + Math.floor(1000 + Math.random() * 9000);
      codeInput.value = newCode;
      showToast('Generated fresh code: ' + newCode + ' (strictly limited to 2 people)', 'info');
    }
  },

  async openGlobalBuddySetupModal() {
    const modal = document.getElementById('modal-admin-setup-buddy-students');
    if (!modal) return;
    if (!this.buddyStudents || this.buddyStudents.length === 0) {
      try {
        const data = await API.getAdminBuddySessions(this.currentBuddyFilter || 'all');
        this.buddySessions = data.sessions || [];
        this.buddyStudents = data.students || [];
        this.availedBuddyStudents = data.availedStudents || this.buddyStudents.filter(st => st.availed_buddy);
      } catch (e) {}
    }

    this.selectedBuddySetupStudentIds = [];
    const searchEl = document.getElementById('admin-buddy-setup-search');
    if (searchEl) searchEl.value = '';
    const dateEl = document.getElementById('admin-buddy-setup-date');
    if (dateEl) dateEl.value = new Date().toISOString().split('T')[0];
    const timeEl = document.getElementById('admin-buddy-setup-time');
    if (timeEl) timeEl.value = '16:00 - 16:30 (30m)';
    const subjEl = document.getElementById('admin-buddy-setup-subject');
    if (subjEl) subjEl.value = 'Peer Co-Learning Studio';
    const topicEl = document.getElementById('admin-buddy-setup-topic');
    if (topicEl) topicEl.value = '';
    const codeEl = document.getElementById('admin-buddy-setup-code');
    if (codeEl) codeEl.value = 'BUDDY-' + Math.floor(1000 + Math.random() * 9000);

    this.renderGlobalBuddySetupStudentsList();
    modal.classList.add('active');
  },

  closeGlobalBuddySetupModal() {
    const modal = document.getElementById('modal-admin-setup-buddy-students');
    if (modal) modal.classList.remove('active');
    this.selectedBuddySetupStudentIds = [];
  },

  regenerateGlobalBuddyCode() {
    const codeEl = document.getElementById('admin-buddy-setup-code');
    if (codeEl) {
      codeEl.value = 'BUDDY-' + Math.floor(1000 + Math.random() * 9000);
    }
  },

  renderGlobalBuddySetupStudentsList() {
    const listEl = document.getElementById('admin-buddy-setup-students-list');
    const countEl = document.getElementById('admin-buddy-setup-selected-count');
    if (!listEl) return;

    const selectedIds = Array.isArray(this.selectedBuddySetupStudentIds) ? this.selectedBuddySetupStudentIds : [];
    if (countEl) {
      countEl.textContent = `${selectedIds.length} selected (select 1 or 2)`;
    }

    const q = String(document.getElementById('admin-buddy-setup-search')?.value || '').trim().toLowerCase();
    const pool = Array.isArray(this.availedBuddyStudents) ? this.availedBuddyStudents : [];

    const filtered = pool.filter(st => {
      if (!q) return true;
      return (st.name || '').toLowerCase().includes(q)
        || (st.email || '').toLowerCase().includes(q)
        || (st.latest_buddy_subject || '').toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div style="padding: 1.25rem; text-align: center; font-size: 0.7666rem; color: var(--text-secondary);">
        ${pool.length === 0
          ? 'No eligible students with an active/verified Aviora Buddy subscription or confirmed purchase yet.'
          : 'No availed Aviora Buddy students match your search.'}
      </div>`;
      return;
    }

    listEl.innerHTML = filtered.map(st => {
      const isChecked = selectedIds.includes(Number(st.id));
      const statusTag = st.latest_buddy_status === 'pending'
        ? '<span style="font-size: 0.6233rem; font-weight: 700; color: var(--gold-800); background: rgba(198,138,40,0.16); padding: 0.1rem 0.45rem; border-radius: 999px;">Pending Setup</span>'
        : (st.availed_buddy
          ? '<span style="font-size: 0.6233rem; font-weight: 700; color: #047857; background: rgba(16,185,129,0.12); padding: 0.1rem 0.45rem; border-radius: 999px;">Availed Aviora Buddy</span>'
          : '<span style="font-size: 0.6233rem; font-weight: 600; color: var(--text-secondary); background: rgba(0,0,0,0.06); padding: 0.1rem 0.45rem; border-radius: 999px;">Active Student</span>');
      const subMeta = st.latest_buddy_subject
        ? `${this.escapeHtml ? this.escapeHtml(st.latest_buddy_subject) : st.latest_buddy_subject} • ${st.latest_buddy_date || 'Pending Date'}`
        : (st.grade_level || 'Registered Student');

      return `
        <label style="display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.55rem 0.75rem; border-radius: 8px; border: 1px solid ${isChecked ? 'var(--gold-500)' : 'var(--border-light)'}; background: ${isChecked ? 'rgba(198,138,40,0.08)' : '#FFFFFF'}; cursor: pointer;">
          <div style="display: flex; align-items: center; gap: 0.65rem; min-width: 0;">
            <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="Admin.toggleBuddySetupStudent(${Number(st.id)})" />
            <div style="min-width: 0;">
              <div style="font-weight: 700; font-size: 0.7966rem; color: var(--charcoal-950);">${st.name}</div>
              <div style="font-size: 0.6766rem; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${st.email} • ${subMeta}</div>
            </div>
          </div>
          ${statusTag}
        </label>
      `;
    }).join('');
  },

  toggleBuddySetupStudent(studentId) {
    const id = Number(studentId);
    if (!Array.isArray(this.selectedBuddySetupStudentIds)) this.selectedBuddySetupStudentIds = [];
    const idx = this.selectedBuddySetupStudentIds.indexOf(id);
    if (idx !== -1) {
      this.selectedBuddySetupStudentIds.splice(idx, 1);
    } else {
      if (this.selectedBuddySetupStudentIds.length >= 2) {
        showToast('You can select up to 2 students per Aviora Buddy session.', 'warning');
        this.renderGlobalBuddySetupStudentsList();
        return;
      }
      this.selectedBuddySetupStudentIds.push(id);
    }

    // Auto-fill subject from the first selected student's pending Buddy session if available
    if (this.selectedBuddySetupStudentIds.length > 0) {
      const firstId = this.selectedBuddySetupStudentIds[0];
      const st = (this.buddyStudents || []).find(x => Number(x.id) === firstId);
      const subjEl = document.getElementById('admin-buddy-setup-subject');
      if (st && st.latest_buddy_subject && subjEl) {
        subjEl.value = st.latest_buddy_subject;
      }
    }
    this.renderGlobalBuddySetupStudentsList();
  },

  async submitGlobalBuddySetup() {
    const selectedIds = Array.isArray(this.selectedBuddySetupStudentIds) ? this.selectedBuddySetupStudentIds : [];
    if (selectedIds.length === 0) {
      showToast('Please select at least 1 student from the Aviora Buddy list.', 'warning');
      return;
    }

    const scheduled_date = document.getElementById('admin-buddy-setup-date')?.value.trim() || '';
    const scheduled_time = document.getElementById('admin-buddy-setup-time')?.value.trim() || '';
    const subject = document.getElementById('admin-buddy-setup-subject')?.value.trim() || 'Peer Co-Learning Studio';
    const topic = document.getElementById('admin-buddy-setup-topic')?.value.trim() || '';
    const session_code = document.getElementById('admin-buddy-setup-code')?.value.trim().toUpperCase() || '';

    if (!scheduled_date || !scheduled_time) {
      showToast('Please enter both the confirmed date and time slot.', 'warning');
      return;
    }

    const btn = document.getElementById('btn-submit-global-buddy-setup');
    const origText = btn ? btn.textContent : '';
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Saving & Notifying...';
      }

      const tz = (typeof AvioraGeo !== 'undefined' && AvioraGeo.getViewerTimezone)
        ? AvioraGeo.getViewerTimezone()
        : Intl.DateTimeFormat().resolvedOptions().timeZone;

      // If any selected student already has a pending buddy session, update & pair it; otherwise create a new active session
      const pendingSession = (this.buddySessions || []).find(s =>
        s.status === 'pending' && selectedIds.includes(Number(s.student1_id))
      );

      let res;
      if (pendingSession) {
        const student2Id = selectedIds.find(id => id !== Number(pendingSession.student1_id)) || null;
        res = await API.scheduleBuddySession(pendingSession.id, {
          student2_id: student2Id,
          scheduled_date,
          scheduled_time,
          session_code,
          notes: topic,
          scheduled_timezone: tz
        });
      } else {
        res = await API.createAdminBuddySession({
          student1_id: selectedIds[0],
          student2_id: selectedIds[1] || null,
          subject,
          topic,
          scheduled_date,
          scheduled_time,
          session_code,
          scheduled_timezone: tz
        });
      }

      showToast(res?.message || 'Schedule saved and notifications sent to selected students!', 'success');
      this.closeGlobalBuddySetupModal();
      await this.loadBuddySessions(this.currentBuddyFilter || 'all');
      if (typeof this.loadDashboardMetrics === 'function') await this.loadDashboardMetrics();
    } catch (err) {
      showToast(err.message || 'Failed to save student schedule.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  },

  async handleProfileSettingsSubmit(e) {
    e.preventDefault();
    const name = document.getElementById('admin-profile-name')?.value.trim() || 'Stephanie';
    const phone = document.getElementById('admin-profile-phone')?.value.trim();
    const title = document.getElementById('admin-profile-title')?.value.trim();
    const dept = document.getElementById('admin-profile-dept')?.value.trim();
    const bio = document.getElementById('admin-profile-bio')?.value.trim();
    const submitBtn = document.getElementById('btn-save-admin-profile');

    const hasPendingPhoto = typeof Profile !== 'undefined' && Profile.hasPendingAvatar && Profile.hasPendingAvatar('admin');

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = hasPendingPhoto ? 'Uploading & Saving Changes...' : 'Saving Changes...';
      }

      if (hasPendingPhoto) {
        await Profile.commitPendingAvatar('admin');
      }

      if (title) localStorage.setItem('aviora_admin_title', title);
      if (dept) localStorage.setItem('aviora_admin_dept', dept);
      if (bio) localStorage.setItem('aviora_admin_bio', bio);

      const phoneEl = document.getElementById('admin-profile-phone');
      const allowEmptyPhone = Boolean(phoneEl && !phoneEl.disabled && !phone);
      const res = await API.updateProfile({
        name,
        ...(phoneEl && !phoneEl.disabled ? { phone, ...(allowEmptyPhone ? { allow_empty_phone: true } : {}) } : {})
      });
      if (res && res.token && typeof Storage !== 'undefined' && Storage.setToken) {
        Storage.setToken(res.token);
      }
      if (res && res.user && typeof Auth !== 'undefined') {
        const prevAv = Auth.currentUser?.avatar_url;
        const nextAv = (!Auth.isDefaultAvatarUrl?.(res.user.avatar_url) ? res.user.avatar_url : null)
          || (!Auth.isDefaultAvatarUrl?.(prevAv) ? prevAv : null)
          || res.user.avatar_url
          || prevAv;
        Auth.currentUser = { ...res.user, avatar_url: nextAv };
        if (typeof Storage !== 'undefined') Storage.setUser(Auth.currentUser);
        if (typeof Auth.saveProfileBackup === 'function' && res.user.email) {
          Auth.saveProfileBackup(res.user.email, {
            phone: res.user.phone,
            explicitPhoneClear: allowEmptyPhone
          });
        }
      }

      showToast(hasPendingPhoto ? 'Profile picture & administrator changes permanently saved!' : 'Administrator profile updated successfully!', 'success');
      await this.loadProfilePage();
    } catch (err) {
      showToast(err.message || 'Failed to update administrator profile.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save Changes';
      }
    }
  },

  // ==============================================================
  // STUDENT'S ACHIEVEMENT HOMEPAGE CURATION & APPROVAL
  // ==============================================================
  escapeAchievementHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  async loadAchievements(status = null) {
    const activeStatus = status || this.currentAchievementFilter || 'all';
    this.currentAchievementFilter = activeStatus;

    const container = document.getElementById('admin-achievements-list');
    if (container) {
      container.innerHTML = `<div class="card" style="padding: 2rem; text-align: center; color: var(--charcoal-400);">Loading Student's Achievement requests...</div>`;
    }

    try {
      const res = await API.getAdminAchievements(activeStatus);
      this.achievements = Array.isArray(res.achievements) ? res.achievements : [];
      this.achievementCounts = res.counts || { all: 0, pending: 0, approved: 0, rejected: 0 };

      const c = this.achievementCounts;
      const setCount = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val || 0); };
      setCount('admin-ach-count-all', c.all);
      setCount('admin-ach-count-pending', c.pending);
      setCount('admin-ach-count-approved', c.approved);
      setCount('admin-ach-count-rejected', c.rejected);

      const badge = document.getElementById('admin-achievements-badge');
      if (badge) {
        if (c.pending > 0) {
          badge.textContent = c.pending;
          badge.style.display = 'inline-block';
        } else {
          badge.style.display = 'none';
        }
      }

      this.renderAchievements();
    } catch (err) {
      if (container) {
        container.innerHTML = `<div class="card" style="padding: 1.5rem; color: #EF4444;">Failed to load requests: ${this.escapeAchievementHtml(err.message || 'Unknown error')}</div>`;
      }
    }
  },

  renderAchievements() {
    const container = document.getElementById('admin-achievements-list');
    if (!container) return;

    if (!this.achievements || this.achievements.length === 0) {
      container.innerHTML = `
        <div class="card" style="padding: 2.5rem; text-align: center;">
          <p style="color: var(--charcoal-500); margin: 0; font-size: 0.8666rem;">No Student's Achievement requests match this filter yet.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = this.achievements.map(item => {
      const statusBadgeMap = {
        pending: `<span class="badge-gold" style="background: rgba(245, 158, 11, 0.16); color: #D97706; border-color: rgba(245, 158, 11, 0.4);">⏳ Pending Approval</span>`,
        approved: `<span class="badge-gold" style="background: rgba(16, 185, 129, 0.16); color: #059669; border-color: rgba(16, 185, 129, 0.4);">✓ Approved &amp; Live on Homepage</span>`,
        rejected: `<span class="badge-gold" style="background: rgba(239, 68, 68, 0.14); color: #DC2626; border-color: rgba(239, 68, 68, 0.35);">✕ Declined</span>`
      };
      const statusBadge = statusBadgeMap[item.status] || statusBadgeMap.pending;
      const catLabel = item.category === 'craft' ? 'HANDMADE CRAFT' : 'DRAWING';
      const createdStr = item.created_at ? new Date(item.created_at + (String(item.created_at).includes('Z') ? '' : 'Z')).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

      return `
        <div class="card" style="padding: 1.5rem; border-radius: 14px; border: 1px solid var(--border-color); background: var(--bg-surface, #ffffff);">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; margin-bottom: 1rem; padding-bottom: 0.85rem; border-bottom: 1px solid var(--border-light);">
            <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
              ${statusBadge}
              <span class="badge-gold" style="font-size: 0.6366rem;">${catLabel}</span>
              <span style="font-size: 0.6966rem; font-weight: 700; padding: 0.2rem 0.65rem; border-radius: 999px; border: 1px solid var(--gold-300); color: var(--gold-800); background: rgba(198, 138, 40, 0.08);">${this.escapeAchievementHtml(item.category_label)}</span>
              <span style="font-size: 0.6966rem; font-weight: 600; color: var(--gold-700);">${this.escapeAchievementHtml(item.award)}</span>
            </div>
            <div style="font-size: 0.6966rem; color: var(--text-secondary);">
              Submitted ${this.escapeAchievementHtml(createdStr)} by <strong>${this.escapeAchievementHtml(item.tutor_account_name || item.mentor_name)}</strong>
            </div>
          </div>

          <div style="display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 1.35rem; align-items: start;">
            <!-- Artwork Preview -->
            <div>
              <div style="border-radius: 10px; overflow: hidden; border: 1px solid var(--border-color); background: rgba(0,0,0,0.03);">
                <img src="${this.escapeAchievementHtml(item.image_data)}" alt="${this.escapeAchievementHtml(item.title)}" style="width: 100%; height: 180px; object-fit: cover; display: block; cursor: pointer;" onclick="Admin.previewAchievementModal(${item.id})" />
              </div>
              <button type="button" class="btn btn-outline-gold btn-sm" onclick="Admin.previewAchievementModal(${item.id})" style="width: 100%; margin-top: 0.6rem; font-weight: 700;">
                👁 Preview Exhibition Modal
              </button>
            </div>

            <!-- Metadata matching Student's Achievement Details -->
            <div style="display: flex; flex-direction: column; gap: 0.65rem;">
              <div style="display: flex; align-items: center; gap: 0.65rem;">
                <span style="width: 34px; height: 34px; border-radius: 50%; background: rgba(198, 138, 40, 0.16); color: var(--gold-800); font-weight: 800; font-size: 0.7166rem; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;">${this.escapeAchievementHtml(item.student_avatar)}</span>
                <div>
                  <div style="font-weight: 800; font-size: 0.8366rem; color: var(--text-primary);">Created by ${this.escapeAchievementHtml(item.student_name)}</div>
                  <div style="font-size: 0.6966rem; color: var(--text-secondary);">${this.escapeAchievementHtml(item.student_grade)} • Student Contributor</div>
                </div>
              </div>

              <h3 style="margin: 0.15rem 0 0 0; font-size: 1.1166rem; color: var(--text-primary);">${this.escapeAchievementHtml(item.title)}</h3>
              <p style="margin: 0; font-size: 0.7966rem; color: var(--text-secondary); line-height: 1.55;">${this.escapeAchievementHtml(item.summary)}</p>

              <div style="padding: 0.7rem 0.9rem; border-left: 3px solid var(--gold-500); background: rgba(198, 138, 40, 0.06); border-radius: 0 8px 8px 0;">
                <div style="font-size: 0.6233rem; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; color: var(--gold-700); margin-bottom: 0.2rem;">Student Reflection</div>
                <div style="font-size: 0.7566rem; font-style: italic; color: var(--text-primary);">"${this.escapeAchievementHtml(item.reflection)}"</div>
              </div>

              <div style="font-size: 0.7466rem; color: var(--text-secondary);">
                <strong style="color: var(--text-primary);">Medium / Materials:</strong> ${this.escapeAchievementHtml(item.materials)}
              </div>
              <div style="font-size: 0.7466rem; color: var(--text-secondary);">
                <strong style="color: var(--text-primary);">Academic Mentor:</strong> ${this.escapeAchievementHtml(item.mentor_name)} (${this.escapeAchievementHtml(item.mentor_specialty)})
              </div>

              <!-- Admin Feedback & Actions -->
              <div style="margin-top: 0.4rem; padding-top: 0.8rem; border-top: 1px dashed var(--border-color); display: flex; flex-direction: column; gap: 0.65rem;">
                <div>
                  <label for="admin-ach-notes-${item.id}" style="display: block; font-size: 0.6666rem; font-weight: 700; color: var(--text-secondary); margin-bottom: 0.25rem;">Admin Review Notes / Feedback for Tutor</label>
                  <textarea id="admin-ach-notes-${item.id}" class="form-control" rows="2" placeholder="Optional approval note or revision feedback..." style="font-size: 0.7566rem;">${this.escapeAchievementHtml(item.admin_notes || '')}</textarea>
                </div>

                <div style="display: flex; justify-content: flex-end; align-items: center; gap: 0.6rem; flex-wrap: wrap;">
                  ${item.status !== 'approved' ? `
                    <button type="button" class="btn btn-primary btn-sm" onclick="Admin.reviewAchievement(${item.id}, 'approved')" style="background: #059669; border-color: #059669; color: #FFFFFF; font-weight: 700;">
                      ✓ Approve &amp; Display on Homepage
                    </button>
                  ` : ''}
                  ${item.status !== 'rejected' ? `
                    <button type="button" class="btn btn-secondary btn-sm" onclick="Admin.reviewAchievement(${item.id}, 'rejected')" style="color: #DC2626; border-color: rgba(239, 68, 68, 0.35); font-weight: 700;">
                      ✕ ${item.status === 'approved' ? 'Decline & Unpublish' : 'Decline Request'}
                    </button>
                  ` : ''}
                  <button type="button" class="btn btn-secondary btn-sm" onclick="Admin.deleteAchievement(${item.id})" style="font-size: 0.6966rem;">
                    🗑 Remove
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  },

  previewAchievementModal(id) {
    const item = this.achievements.find(a => a.id === id);
    if (!item) return;

    const modal = document.getElementById('student-work-modal');
    if (!modal) return;

    const setTxt = (elId, txt) => { const el = document.getElementById(elId); if (el) el.textContent = txt; };
    setTxt('sw-modal-category', item.category_label || (item.category === 'drawing' ? 'Drawing' : 'Craft & Model'));
    setTxt('sw-modal-award', item.award || 'Aviora Student Showcase');
    const imgEl = document.getElementById('sw-modal-img');
    if (imgEl) {
      imgEl.src = item.image_data;
      imgEl.alt = item.title;
    }
    setTxt('sw-modal-avatar', item.student_avatar || 'AS');
    setTxt('sw-modal-student-name', `Created by ${item.student_name}`);
    setTxt('sw-modal-student-grade', `${item.student_grade} • Student Contributor`);
    setTxt('sw-modal-title', item.title);
    setTxt('sw-modal-summary', item.summary);
    setTxt('sw-modal-reflection', item.reflection || '');
    setTxt('sw-modal-materials', item.materials || 'Bespoke mixed media');
    setTxt('sw-modal-mentor', `${item.mentor_name} (${item.mentor_specialty || 'Faculty Mentor'})`);

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  },

  async reviewAchievement(id, decision) {
    const notesEl = document.getElementById(`admin-ach-notes-${id}`);
    const adminNotes = notesEl ? notesEl.value.trim() : '';

    try {
      const res = await API.reviewAdminAchievement(id, {
        action: decision,
        admin_notes: adminNotes
      });
      showToast(res.message || 'Review updated.', decision === 'approved' ? 'success' : 'info');
      if (typeof refreshStudentWorkShowcase === 'function') {
        refreshStudentWorkShowcase();
      }
      await this.loadAchievements(this.currentAchievementFilter || 'all');
      await this.loadDashboardMetrics();
    } catch (err) {
      showToast(err.message || 'Failed to update review decision.', 'error');
    }
  },

  async deleteAchievement(id) {
    const item = this.achievements.find(a => a.id === id);
    showConfirm(
      "Remove Student's Achievement Request?",
      `Are you sure you want to remove "${item ? item.title : 'this item'}"? If currently approved, it will also be removed from the Homepage showcase.`,
      async () => {
        try {
          const res = await API.deleteAdminAchievement(id);
          showToast(res.message || 'Removed successfully.', 'info');
          if (typeof refreshStudentWorkShowcase === 'function') {
            refreshStudentWorkShowcase();
          }
          await this.loadAchievements(this.currentAchievementFilter || 'all');
          await this.loadDashboardMetrics();
        } catch (err) {
          showToast(err.message || 'Failed to delete entry.', 'error');
        }
      },
      { confirmText: 'Remove', confirmBtnClass: 'btn btn-secondary btn-sm' }
    );
  }
};
