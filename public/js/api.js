/**
 * AVIORA EDUCATION - API CLIENT & STORAGE HELPER
 */

const API_BASE = '/api';

const Storage = {
  getToken: () => localStorage.getItem('aviora_token'),
  setToken: (token) => localStorage.setItem('aviora_token', token),
  removeToken: () => localStorage.removeItem('aviora_token'),

  getUser: () => {
    try {
      const u = localStorage.getItem('aviora_user');
      return u ? JSON.parse(u) : null;
    } catch (e) {
      return null;
    }
  },
  setUser: (user) => {
    try {
      localStorage.setItem('aviora_user', JSON.stringify(user));
    } catch (e) { }
  },
  removeUser: () => localStorage.removeItem('aviora_user'),

  clearSession: () => {
    localStorage.removeItem('aviora_token');
    localStorage.removeItem('aviora_user');
  },

  getUserPreferences: (userId) => {
    try {
      const u = Storage.getUser();
      const id = userId || (u ? u.id : null);
      if (!id) return null;
      const p = localStorage.getItem(`aviora_prefs_${id}`);
      return p ? JSON.parse(p) : null;
    } catch (e) {
      return null;
    }
  },
  setUserPreferences: (userId, prefs) => {
    try {
      const u = Storage.getUser();
      const id = userId || (u ? u.id : null);
      if (id && prefs) {
        localStorage.setItem(`aviora_prefs_${id}`, JSON.stringify(prefs));
      }
    } catch (e) { }
  },
  clearUserPreferences: (userId) => {
    try {
      const u = Storage.getUser();
      const id = userId || (u ? u.id : null);
      if (id) {
        localStorage.removeItem(`aviora_prefs_${id}`);
      }
    } catch (e) { }
  }
};

async function apiRequest(endpoint, options = {}) {
  const token = Storage.getToken();
  const headers = { ...options.headers };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  // If body is not FormData, add JSON Content-Type
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }

  options.headers = headers;

  try {
    const response = await fetch(`${API_BASE}${endpoint}`, options);
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const isAuthEndpoint = String(endpoint || '').startsWith('/auth/login')
        || String(endpoint || '').startsWith('/auth/register')
        || String(endpoint || '').startsWith('/auth/forgot-password')
        || String(endpoint || '').startsWith('/auth/logout');
      const authoritativeSessionCodes = ['AUTH_REQUIRED', 'SESSION_INVALID', 'SESSION_REVOKED', 'ACCOUNT_NOT_FOUND'];
      const isAuthoritativeSessionFailure = response.status === 401 && (
        authoritativeSessionCodes.includes(data?.code)
        || String(endpoint || '') === '/auth/me'
      );

      if (!isAuthEndpoint && isAuthoritativeSessionFailure) {
        Storage.clearSession();
        if (typeof Auth !== 'undefined') {
          if (typeof Auth.stopHeartbeat === 'function') Auth.stopHeartbeat();
          if (typeof Auth.disconnectRealtimeMessages === 'function') Auth.disconnectRealtimeMessages();
          Auth.currentUser = null;
          if (typeof Auth.updateNavUI === 'function') Auth.updateNavUI(null);
        }
      }
      const apiErr = new Error(data.error || 'A network error occurred. Please try again.');
      if (data && typeof data === 'object') {
        Object.assign(apiErr, data);
      }
      apiErr.status = response.status;
      throw apiErr;
    }

    return data;
  } catch (error) {
    throw error;
  }
}

const API = {
  // Auth
  register: (body) => apiRequest('/auth/register', { method: 'POST', body }),
  login: (body) => apiRequest('/auth/login', { method: 'POST', body }),
  logout: () => apiRequest('/auth/logout', { method: 'POST' }),
  persistenceStatus: () => apiRequest('/auth/persistence-status'),
  checkAvailability: (body) => apiRequest('/auth/check-availability', { method: 'POST', body }),
  oauthLogin: (body) => apiRequest('/auth/oauth', { method: 'POST', body }),
  oauthConfig: () => apiRequest('/auth/oauth/config'),
  oauthVerifyLinked: (body) => apiRequest('/auth/oauth/verify-linked', { method: 'POST', body }),
  oauthConfirmInfo: (confirmToken) => apiRequest(`/auth/oauth/confirm-info?confirmToken=${encodeURIComponent(confirmToken)}`),
  oauthConfirm: (confirmToken) => apiRequest('/auth/oauth/confirm', { method: 'POST', body: { confirmToken } }),
  getFacebookAppSession: () => apiRequest('/auth/facebook/app-session'),
  linkAccount: (body) => apiRequest('/auth/link-account', { method: 'POST', body }),
  getEmailJSConfig: () => apiRequest('/auth/emailjs-config'),
  forgotPasswordRequest: (body) => apiRequest('/auth/forgot-password/request', { method: 'POST', body }),
  forgotPasswordRelayStatus: (body) => apiRequest('/auth/forgot-password/relay-status', { method: 'POST', body }),
  forgotPasswordVerify: (body) => apiRequest('/auth/forgot-password/verify', { method: 'POST', body }),
  forgotPasswordReset: (body) => apiRequest('/auth/forgot-password/reset', { method: 'POST', body }),
  getMe: () => apiRequest('/auth/me'),
  updateProfile: (body) => apiRequest('/auth/profile', { method: 'PUT', body }),
  changePassword: (body) => apiRequest('/auth/change-password', { method: 'PUT', body }),
  uploadAvatar: (formData) => {
    const token = Storage.getToken();
    return fetch('/api/auth/upload-avatar', {
      method: 'POST',
      headers: {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      },
      body: formData
    }).then(async res => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to upload profile picture.');
      return data;
    });
  },
  getUserPreferences: () => apiRequest('/user/preferences'),
  updateUserPreferences: (body) => apiRequest('/user/preferences', { method: 'PUT', body }),
  downloadAccountBackup: () => apiRequest('/account/backup'),
  restoreAccountBackup: (body) => apiRequest('/account/restore', { method: 'POST', body }),

  // Public
  getStats: () => apiRequest('/public/stats'),
  getSubscriptionStats: () => apiRequest('/public/subscription-stats'),
  getAnalytics: () => apiRequest('/public/analytics'),
  getStudentWork: () => apiRequest('/public/student-work'),
  chatbotBootstrap: () => apiRequest('/public/chatbot/bootstrap'),
  chatbotMessage: (body) => apiRequest('/public/chatbot/message', { method: 'POST', body }),
  getTutors: (params = '') => apiRequest(`/tutors?${params}`),
  getTutorById: (id) => apiRequest(`/tutors/${id}`),
  sendMessageToTutor: (tutorId, body) => apiRequest(`/tutors/${tutorId}/messages`, { method: 'POST', body }),
  getTutorMessages: (tutorId) => apiRequest(`/tutors/${tutorId}/messages`),

  // Student
  getStudentDashboard: () => apiRequest('/student/dashboard'),
  getStudentWallet: () => apiRequest('/student/wallet'),
  getStudentSubscription: () => apiRequest('/student/subscription'),
  syncStudentSubscription: () => apiRequest('/student/subscription/sync'),
  validateVoucher: (code) => apiRequest('/student/vouchers/validate', { method: 'POST', body: { code } }),
  getStudentVouchers: () => apiRequest('/student/vouchers'),
  purchaseSubscription: (payload) => apiRequest('/student/subscription/purchase', { method: 'POST', body: typeof payload === 'string' ? { package_key: payload } : payload }),
  createRequest: (body) => apiRequest('/student/requests', { method: 'POST', body }),
  createBatchWalletRequests: (body) => apiRequest('/student/requests/batch-wallet', { method: 'POST', body }),
  cancelRequest: (id, body = {}) => apiRequest(`/student/requests/${id}/cancel`, { method: 'POST', body }),
  rescheduleRequest: (id, body = {}) => apiRequest(`/student/requests/${id}/reschedule`, { method: 'POST', body }),
  getPreviousSubscriptionSchedule: () => apiRequest('/student/subscriptions/previous-schedule'),
  submitReview: (id, body) => apiRequest(`/student/requests/${id}/review`, { method: 'POST', body }),
  getStudentScheduleCalendar: () => apiRequest('/student/schedule/calendar'),
  setStudentDayAvailability: (body) => apiRequest('/student/schedule/set-day-availability', { method: 'POST', body }),
  toggleStudentSlot: (body) => apiRequest('/student/schedule/toggle-slot', { method: 'POST', body }),

  // Messages & Real-Time Messenger
  uploadMessageAttachment: (formData) => apiRequest('/messages/upload', { method: 'POST', body: formData }),
  editMessage: (id, content) => apiRequest(`/messages/${id}/edit`, { method: 'POST', body: { content } }),
  getStudentMessages: () => apiRequest('/student/messages'),
  sendStudentMessage: (body) => apiRequest('/student/messages', { method: 'POST', body }),
  markConversationRead: (partnerId) => apiRequest('/messages/mark-read', { method: 'POST', body: { partner_id: partnerId } }),
  getContactNotes: (contactId) => apiRequest(`/contacts/${contactId}/notes`),
  addContactNote: (contactId, note) => apiRequest(`/contacts/${contactId}/notes`, { method: 'POST', body: { note } }),
  deleteContactNote: (noteId) => apiRequest(`/contacts/notes/${noteId}`, { method: 'DELETE' }),
  updateContactInfo: (contactId, data) => apiRequest(`/contacts/${contactId}`, { method: 'PUT', body: data }),

  // Teacher & Tutor Portal
  getTeacherStatus: () => apiRequest('/teacher/application-status'),
  getTeacherMessages: () => apiRequest('/teacher/messages'),
  teacherReplyMessage: (body) => apiRequest('/teacher/messages/reply', { method: 'POST', body }),
  markTeacherMessageRead: (id) => apiRequest(`/teacher/messages/${id}/read`, { method: 'POST' }),
  toggleTeacherPresence: () => apiRequest('/teacher/presence-toggle', { method: 'POST' }),
  sendHeartbeat: () => apiRequest('/user/heartbeat', { method: 'POST' }),
  sendOffline: (body) => apiRequest('/user/offline', { method: 'POST', body }),
  detectDocument: (formData) => apiRequest('/teacher/detect-document', { method: 'POST', body: formData }),
  submitTeacherApplication: (formData) => apiRequest('/teacher/apply', { method: 'POST', body: formData }),
  getTeacherDashboard: () => apiRequest('/teacher/dashboard'),
  getTeacherRatings: () => apiRequest('/teacher/ratings'),
  requestTeacherPayout: (body = {}) => apiRequest('/teacher/payout/request', { method: 'POST', body }),
  updateRequestStatus: (id, body) => apiRequest(`/teacher/requests/${id}/status`, { method: 'POST', body }),
  getTeacherClasses: () => apiRequest('/teacher/classes'),
  getClassRecord: (id) => apiRequest(`/teacher/classes/${id}/record`),
  saveAndSendLessonSummary: (id, body) => apiRequest(`/teacher/classes/${id}/summary`, { method: 'POST', body }),
  generateAISummary: (id, body = {}) => apiRequest(`/teacher/classes/${id}/generate-ai-summary`, { method: 'POST', body }),
  getStudentLessonSummary: (id) => apiRequest(`/student/classes/${id}/summary`),
  getTeacherSubjects: () => apiRequest('/teacher/subjects'),
  updateTeacherSubjects: (body) => apiRequest('/teacher/subjects', { method: 'PUT', body }),
  launchInstantClass: (body) => apiRequest('/teacher/classes/launch-instant', { method: 'POST', body }),
  getTeacherStudents: () => apiRequest('/teacher/students'),
  getTeacherTasks: () => apiRequest('/teacher/tasks'),
  assignStudentTask: (body) => apiRequest('/teacher/tasks', { method: 'POST', body }),
  gradeStudentTask: (id, body) => apiRequest(`/teacher/tasks/${id}/grade`, { method: 'POST', body }),
  getTeacherSchedule: () => apiRequest('/teacher/schedule'),
  toggleOccupiedSlot: (body) => apiRequest('/teacher/schedule/toggle-slot', { method: 'POST', body }),
  setDayAvailability: (body) => apiRequest('/teacher/schedule/set-day-availability', { method: 'POST', body }),
  getTeacherBuddySessions: () => apiRequest('/teacher/buddy-sessions'),
  previewBuddyQuestion: (category = 'all', excludeKey = '') => apiRequest(`/buddy/questions/preview?category=${encodeURIComponent(category)}&exclude_key=${encodeURIComponent(excludeKey || '')}`),
  getNextBuddyQuestion: (body = {}) => apiRequest('/buddy/questions/next', { method: 'POST', body }),
  markBuddyQuestionDiscussed: (body = {}) => apiRequest('/buddy/questions/discussed', { method: 'POST', body }),
  getBuddyQuestionHistory: () => apiRequest('/buddy/questions/history'),

  // Admin
  getAdminDashboard: () => apiRequest('/admin/dashboard'),
  getAdminUsers: (role = 'all') => apiRequest(`/admin/users?role=${role}`),
  createAdminUser: (body) => apiRequest('/admin/users', { method: 'POST', body }),
  getAdminApplications: (status = 'all') => apiRequest(`/admin/teacher-applications?status=${status}`),
  reviewApplication: (id, body) => apiRequest(`/admin/teacher-applications/${id}/review`, { method: 'POST', body }),
  getAdminTutors: () => apiRequest('/admin/tutors'),
  toggleTutorStatus: (id) => apiRequest(`/admin/tutors/${id}/toggle-status`, { method: 'POST' }),
  getAdminStudents: () => apiRequest('/admin/students'),
  updateUserStatus: (id, body) => apiRequest(`/admin/users/${id}/status`, { method: 'POST', body }),
  getAdminRequests: () => apiRequest('/admin/requests'),
  getAdminCancellations: (entityType = '') => apiRequest(`/admin/cancellations${entityType ? '?entity_type=' + encodeURIComponent(entityType) : ''}`),
  getAdminInquiries: (status = 'all', search = '') => apiRequest(`/admin/inquiries?status=${status}&search=${encodeURIComponent(search)}`),
  respondToInquiry: (id, body) => apiRequest(`/admin/inquiries/${id}/respond`, { method: 'POST', body }),
  getAdminBuddySessions: (status = 'all') => apiRequest(`/admin/buddy-sessions?status=${status}`),
  scheduleBuddySession: (id, body) => apiRequest(`/admin/buddy-sessions/${id}/schedule`, { method: 'POST', body }),
  createAdminBuddySession: (body) => apiRequest('/admin/buddy-sessions/create', { method: 'POST', body }),
  sendAdminAnnouncement: (body) => apiRequest('/admin/announcements', { method: 'POST', body }),
  getAdminEmailStatus: () => apiRequest('/admin/email-status'),
  getAdminEmailJSConfig: () => apiRequest('/admin/emailjs-config'),
  saveAdminEmailJSConfig: (body) => apiRequest('/admin/emailjs-config', { method: 'PUT', body }),
  testAdminEmailJS: (body) => apiRequest('/admin/emailjs-test', { method: 'POST', body }),

  // Inquiries (Public / Student / Guest Submission)
  submitInquiry: (body) => apiRequest('/inquiries', { method: 'POST', body }),

  // Notifications
  getNotifications: () => apiRequest('/notifications'),
  markNotificationsRead: (id) => apiRequest('/notifications/mark-read', { method: 'POST', body: id ? { id } : {} }),
  markNotificationRead: (id) => apiRequest(`/notifications/${id}/read`, { method: 'POST' }),
  syncGmailNotification: (body) => apiRequest('/notifications/sync-gmail', { method: 'POST', body }),
  getGmailNotificationLogs: () => apiRequest('/notifications/email-logs'),

  // Virtual Room
  getWebRtcIceServers: () => apiRequest('/webrtc/ice-servers'),
  getRoomDetails: (id) => apiRequest(`/sessions/${id}/room`),
  openRoom: (id) => apiRequest(`/sessions/${id}/room/open`, { method: 'POST' }),
  endRoom: (id) => apiRequest(`/sessions/${id}/room/end`, { method: 'POST' }),
  getRoomMessages: (id, afterId = 0) => apiRequest(`/sessions/${id}/room/messages${afterId > 0 ? `?after_id=${afterId}` : ''}`),
  sendRoomMessage: (id, body) => apiRequest(`/sessions/${id}/room/messages`, { method: 'POST', body }),
  sendRoomSignal: (id, body) => apiRequest(`/sessions/${id}/room/signal`, { method: 'POST', body }),
  getRoomSignals: (id, since = 0) => apiRequest(`/sessions/${id}/room/signal?since=${since}`),
  sendRoomHeartbeat: (id, body) => apiRequest(`/sessions/${id}/room/heartbeat`, { method: 'POST', body }),
  leaveRoomPresence: (id) => apiRequest(`/sessions/${id}/room/leave`, { method: 'POST' }),
  notifyStudentToJoinRoom: (id) => apiRequest(`/sessions/${id}/room/notify-join`, { method: 'POST' }),
  getStudentLiveClass: () => apiRequest('/student/live-class'),
  addRoomTranscriptEntry: (id, body) => apiRequest(`/sessions/${id}/transcript/entries`, { method: 'POST', body }),
  saveRoomTranscript: (id, body) => apiRequest(`/sessions/${id}/transcript`, { method: 'POST', body }),
  sendRoomTranscriptToStudent: (id, body) => apiRequest(`/sessions/${id}/transcript/send-to-student`, { method: 'POST', body }),
  getRoomTranscript: (id, afterId = 0) => apiRequest(`/sessions/${id}/transcript${afterId > 0 ? `?after_id=${afterId}` : ''}`),
  async downloadTranscriptFile(id, format = 'txt', fallbackSubject = 'Lesson') {
    const cleanFmt = ['txt', 'pdf', 'docx'].includes(String(format).toLowerCase()) ? String(format).toLowerCase() : 'txt';
    const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
    const res = await fetch(`${API_BASE_URL}/sessions/${id}/transcript/export?format=${encodeURIComponent(cleanFmt)}`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!res.ok) {
      let msg = 'Failed to download transcript file.';
      try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (e) { }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const safeSubj = String(fallbackSubject || 'Lesson').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeSubj}_Transcript.${cleanFmt}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return true;
  },

  // Virtual Interview Call Room
  getInterviewRoom: (appId) => apiRequest(`/interviews/${appId}/room`),
  openInterviewRoom: (appId) => apiRequest(`/interviews/${appId}/room/open`, { method: 'POST' }),
  endInterviewRoom: (appId) => apiRequest(`/interviews/${appId}/room/end`, { method: 'POST' }),
  getInterviewRoomMessages: (appId) => apiRequest(`/interviews/${appId}/room/messages`),
  sendInterviewRoomMessage: (appId, body) => apiRequest(`/interviews/${appId}/room/messages`, { method: 'POST', body }),
  sendInterviewRoomSignal: (appId, body) => apiRequest(`/interviews/${appId}/room/signal`, { method: 'POST', body }),
  getInterviewRoomSignals: (appId, since = 0) => apiRequest(`/interviews/${appId}/room/signal?since=${since}`),
  sendInterviewRoomHeartbeat: (appId, body) => apiRequest(`/interviews/${appId}/room/heartbeat`, { method: 'POST', body }),
  leaveInterviewRoomPresence: (appId) => apiRequest(`/interviews/${appId}/room/leave`, { method: 'POST' }),
  notifyApplicantToJoinInterview: (appId) => apiRequest(`/interviews/${appId}/room/notify-join`, { method: 'POST' }),

  // PayPal Payment System, Invoices & Verification
  getPaymentSettings: () => apiRequest('/payments/settings'),
  getPaymentProofImage: (paymentId) => apiRequest(`/payments/proof/${paymentId}`),
  createStudentInvoice: (body) => apiRequest('/student/invoices', { method: 'POST', body }),
  getStudentPayments: () => apiRequest('/student/payments'),
  getPayPalRedirectUrl: (invoiceId) => apiRequest('/student/payments/paypal/redirect', { method: 'POST', body: { invoice_id: invoiceId } }),
  createPayPalOrder: (invoiceId) => apiRequest('/student/payments/paypal/create-order', { method: 'POST', body: { invoice_id: invoiceId } }),
  capturePayPalOrder: (invoiceId, orderId) => apiRequest('/student/payments/paypal/capture-order', { method: 'POST', body: { invoice_id: invoiceId, order_id: orderId } }),
  submitInvoiceProof: (invoiceId, formData) => apiRequest(`/student/invoices/${invoiceId}/submit-proof`, { method: 'POST', body: formData }),
  getAdminPayPalPayments: (status = 'all', search = '') => apiRequest(`/admin/paypal-payments?status=${encodeURIComponent(status)}&search=${encodeURIComponent(search)}`),
  acceptAdminPayment: (paymentId, body = {}) => apiRequest(`/admin/payments/${paymentId}/accept`, { method: 'POST', body }),
  rejectAdminPayment: (paymentId, body = {}) => apiRequest(`/admin/payments/${paymentId}/reject`, { method: 'POST', body }),
  requestAdminPaymentVerification: (paymentId, body = {}) => apiRequest(`/admin/payments/${paymentId}/request-verification`, { method: 'POST', body }),
  updateAdminPaymentSettings: (body) => apiRequest('/admin/payment-settings', { method: 'PUT', body }),
  uploadAdminPayPalQR: (formData) => apiRequest('/admin/payment-settings/qr', { method: 'POST', body: formData }),
  deleteAdminPaymentQR: (channel) => apiRequest(`/admin/payment-settings/qr/${encodeURIComponent(channel)}`, { method: 'DELETE' }),

  // Student's Achievement Showcase (Tutor Requests & Admin Approvals)
  getTeacherAchievements: () => apiRequest('/teacher/achievements'),
  submitTeacherAchievement: (formData) => apiRequest('/teacher/achievements', { method: 'POST', body: formData }),
  getAdminAchievements: (status = 'all') => apiRequest(`/admin/achievements?status=${encodeURIComponent(status)}`),
  reviewAdminAchievement: (id, body) => apiRequest(`/admin/achievements/${id}/review`, { method: 'POST', body }),
  deleteAdminAchievement: (id) => apiRequest(`/admin/achievements/${id}`, { method: 'DELETE' }),

  // Aviora Buddy Completion, Cancellation & Post-Session Peer Ratings
  cancelBuddySession: (id, body = {}) => apiRequest(`/buddy/session/${id}/cancel`, { method: 'POST', body }),
  completeBuddySession: (id) => apiRequest(`/buddy/session/${id}/complete`, { method: 'POST' }),
  rateBuddyPartner: (id, body) => apiRequest(`/buddy/session/${id}/rate`, { method: 'POST', body }),

  // Admin Sidebar 10 Modules + Public/Student Integrations
  getPublicSetup: () => apiRequest('/public/setup'),
  getPublicSubscriptionPlans: () => apiRequest('/public/subscription-plans'),
  verifyCertificateCode: (code) => apiRequest(`/certifications/verify/${encodeURIComponent(code)}`),
  getStudentCertifications: () => apiRequest('/student/certifications'),
  requestStudentCertification: (body) => apiRequest('/student/certifications/request', { method: 'POST', body }),

  // Module 1: Message
  getAdminMessageConversations: (role = 'all', search = '') => apiRequest(`/admin/modules/messages/conversations?role=${encodeURIComponent(role)}&search=${encodeURIComponent(search)}`),
  getAdminMessageThread: (peerId, markRead = true) => apiRequest(`/admin/modules/messages/thread/${peerId}?mark_read=${markRead ? '1' : '0'}`),
  sendAdminDirectMessage: (body) => apiRequest('/admin/modules/messages/send', { method: 'POST', body }),
  archiveAdminConversation: (peerId, archived = true) => apiRequest(`/admin/modules/messages/${peerId}/archive`, { method: 'POST', body: { archived } }),

  // Module 2: Aviora Set-up
  getAdminSetup: () => apiRequest('/admin/modules/setup'),
  saveAdminSetup: (body) => apiRequest('/admin/modules/setup', { method: 'PUT', body }),
  uploadAdminSetupLogo: (formData) => apiRequest('/admin/modules/setup/logo', { method: 'POST', body: formData }),

  // Module 3: Employees
  getAdminEmployees: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiRequest(`/admin/modules/employees${q ? '?' + q : ''}`);
  },
  getAdminEmployeeDetail: (id) => apiRequest(`/admin/modules/employees/${id}`),
  createAdminEmployee: (body) => apiRequest('/admin/modules/employees', { method: 'POST', body }),
  updateAdminEmployee: (id, body) => apiRequest(`/admin/modules/employees/${id}`, { method: 'PUT', body }),
  updateAdminEmployeeStatus: (id, status) => apiRequest(`/admin/modules/employees/${id}/status`, { method: 'POST', body: { status } }),
  resetAdminEmployeePassword: (id, newPassword = '') => apiRequest(`/admin/modules/employees/${id}/reset-password`, { method: 'POST', body: { new_password: newPassword } }),
  deleteAdminEmployee: (id) => apiRequest(`/admin/modules/employees/${id}`, { method: 'DELETE', body: { confirm: true } }),

  // Module 4: Enhanced Students
  getAdminModuleStudents: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiRequest(`/admin/modules/students${q ? '?' + q : ''}`);
  },
  getAdminStudentProfile: (id) => apiRequest(`/admin/modules/students/${id}`),
  updateAdminStudentProfile: (id, body) => apiRequest(`/admin/modules/students/${id}`, { method: 'PUT', body }),
  updateAdminStudentStatus: (id, status, reason = '') => apiRequest(`/admin/modules/students/${id}/status`, { method: 'POST', body: { status, reason } }),

  // Module 5: Certifications
  getAdminCertifications: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiRequest(`/admin/modules/certifications${q ? '?' + q : ''}`);
  },
  createAdminCertification: (body) => apiRequest('/admin/modules/certifications', { method: 'POST', body }),
  approveAdminCertification: (id, body = {}) => apiRequest(`/admin/modules/certifications/${id}/approve`, { method: 'POST', body }),
  rejectAdminCertification: (id, body = {}) => apiRequest(`/admin/modules/certifications/${id}/reject`, { method: 'POST', body }),
  revokeAdminCertification: (id, body = {}) => apiRequest(`/admin/modules/certifications/${id}/revoke`, { method: 'POST', body }),

  // Module 6: Notifications
  getAdminNotificationsCenter: () => apiRequest('/admin/modules/notifications'),
  createAdminNotificationCampaign: (body) => apiRequest('/admin/modules/notifications', { method: 'POST', body }),
  updateAdminNotificationCampaign: (id, body) => apiRequest(`/admin/modules/notifications/${id}`, { method: 'PUT', body }),
  sendAdminNotificationNow: (id) => apiRequest(`/admin/modules/notifications/${id}/send-now`, { method: 'POST' }),
  deleteAdminNotificationCampaign: (id) => apiRequest(`/admin/modules/notifications/${id}`, { method: 'DELETE' }),

  // Module 7: Enhanced Inquiry
  getAdminModuleInquiries: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiRequest(`/admin/modules/inquiries${q ? '?' + q : ''}`);
  },
  updateAdminInquiryMeta: (id, body) => apiRequest(`/admin/modules/inquiries/${id}`, { method: 'PATCH', body }),
  replyAdminModuleInquiry: (id, body) => apiRequest(`/admin/modules/inquiries/${id}/reply`, { method: 'POST', body }),

  // Module 8: Finance
  getAdminFinance: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiRequest(`/admin/modules/finance${q ? '?' + q : ''}`);
  },

  // Module 9: Enhanced Students Achievements
  getAdminModuleAchievements: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiRequest(`/admin/modules/achievements${q ? '?' + q : ''}`);
  },
  saveAdminAchievementCategory: (body) => apiRequest('/admin/modules/achievements/categories', { method: 'POST', body }),
  awardAdminAchievement: (body) => apiRequest('/admin/modules/achievements/award', { method: 'POST', body }),

  // Module 10: Subscriptions
  getAdminModuleSubscriptions: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiRequest(`/admin/modules/subscriptions${q ? '?' + q : ''}`);
  },
  createAdminSubscriptionPlan: (body) => apiRequest('/admin/modules/subscriptions/plans', { method: 'POST', body }),
  updateAdminSubscriptionPlan: (id, body) => apiRequest(`/admin/modules/subscriptions/plans/${id}`, { method: 'PUT', body }),
  updateAdminStudentSubscriptionStatus: (id, body) => apiRequest(`/admin/modules/subscriptions/student/${id}/status`, { method: 'POST', body }),

  // Generic HTTP helpers
  get: (endpoint) => apiRequest(endpoint, { method: 'GET' }),
  post: (endpoint, body) => apiRequest(endpoint, { method: 'POST', body }),
  put: (endpoint, body) => apiRequest(endpoint, { method: 'PUT', body }),
  patch: (endpoint, body) => apiRequest(endpoint, { method: 'PATCH', body }),
  delete: (endpoint) => apiRequest(endpoint, { method: 'DELETE' })
};
