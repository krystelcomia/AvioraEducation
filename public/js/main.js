/**
 * AVIORA EDUCATION - MAIN APPLICATION & ROUTER
 */

// Toast System
function showToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  const iconMap = {
    success: (window.AvioraIcons ? AvioraIcons.checkCircle(18) : '✓'),
    error: (window.AvioraIcons ? AvioraIcons.x(18) : '✕'),
    warning: (window.AvioraIcons ? AvioraIcons.shield(18) : '•'),
    info: (window.AvioraIcons ? AvioraIcons.sparkle(18) : '•')
  };

  const translatedMsg = (typeof I18n !== 'undefined' && I18n.currentLanguage && I18n.currentLanguage !== 'en-US' && typeof I18n.translatePhrase === 'function')
    ? I18n.translatePhrase(String(message || ''), I18n.currentLanguage)
    : message;

  toast.innerHTML = `
    <span class="toast-icon" style="display: inline-flex; align-items: center; justify-content: center;">${iconMap[type] || '•'}</span>
    <span class="toast-content">${translatedMsg}</span>
  `;

  container.appendChild(toast);

  const timeoutMs = Number(duration) > 0 ? Number(duration) : 4000;
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, timeoutMs);
}

// Confirmation Dialog Modal
function showConfirm(title, message, onConfirm, options = {}) {
  const modal = document.getElementById('confirm-modal');
  const titleElem = document.getElementById('confirm-modal-title');
  const msgElem = document.getElementById('confirm-modal-msg');
  const confirmBtn = document.getElementById('confirm-modal-action-btn');
  const cancelBtn = document.getElementById('confirm-modal-cancel-btn');
  const closeBtn = document.getElementById('confirm-modal-close-btn');

  const trText = (txt) => (typeof I18n !== 'undefined' && I18n.currentLanguage && I18n.currentLanguage !== 'en-US' && typeof I18n.translatePhrase === 'function')
    ? I18n.translatePhrase(String(txt || ''), I18n.currentLanguage)
    : txt;

  if (!modal) {
    if (confirm(trText(message))) onConfirm();
    return;
  }

  if (titleElem) titleElem.textContent = trText(title);
  if (msgElem) msgElem.textContent = trText(message);

  const defaultConfirmText = (typeof I18n !== 'undefined' && I18n.t) ? I18n.t('common.confirm', 'Confirm') : 'Confirm';
  const defaultCancelText = (typeof I18n !== 'undefined' && I18n.t) ? I18n.t('common.cancel', 'Cancel') : 'Cancel';

  if (confirmBtn) {
    confirmBtn.textContent = options.confirmText || defaultConfirmText;
    if (options.confirmBtnClass) {
      confirmBtn.className = options.confirmBtnClass;
    } else {
      confirmBtn.className = 'btn btn-primary btn-sm';
    }
  }

  if (cancelBtn) {
    cancelBtn.textContent = options.cancelText || defaultCancelText;
  }

  const handleAction = () => {
    modal.classList.remove('active');
    document.body.style.overflow = '';
    cleanup();
    onConfirm();
  };

  const handleCancel = () => {
    modal.classList.remove('active');
    document.body.style.overflow = '';
    cleanup();
    if (options.onCancel) {
      options.onCancel();
    }
  };

  const handleOverlayClick = (e) => {
    if (e.target === modal) {
      handleCancel();
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      handleCancel();
    }
  };

  const cleanup = () => {
    confirmBtn?.removeEventListener('click', handleAction);
    cancelBtn?.removeEventListener('click', handleCancel);
    closeBtn?.removeEventListener('click', handleCancel);
    modal.removeEventListener('click', handleOverlayClick);
    document.removeEventListener('keydown', handleKeyDown);
  };

  confirmBtn?.addEventListener('click', handleAction);
  cancelBtn?.addEventListener('click', handleCancel);
  closeBtn?.addEventListener('click', handleCancel);
  modal.addEventListener('click', handleOverlayClick);
  document.addEventListener('keydown', handleKeyDown);

  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

// Router
const Router = {
  _routeSeq: 0,
  routes: ['#home', '#about', '#tutors', '#aviora-buddy', '#buddy', '#aviora-buddy-studio', '#how-it-works', '#book-now', '#book-lesson', '#subscriptions', '#subscription', '#student-subscriptions', '#login', '#forgot-password', '#signup', '#student-portal', '#dashboard', '#student-lessons', '#student-tutors', '#student-history', '#student-schedule', '#student-calendar', '#student-payments', '#student-messages', '#messages', '#student-profile', '#student-settings', '#settings', '#teacher-portal', '#teacher-classes', '#teacher-class', '#teacher-students', '#teacher-schedule', '#teacher-ratings', '#teacher-achievements', '#teacher-messages', '#teacher-dashboard', '#teacher-profile', '#teacher-settings', '#teacher-application', '#admin-portal', '#admin-profile', '#admin-settings'],

  bindNavigation() {
    if (this._navBound) return;
    this._navBound = true;
    document.addEventListener('click', (e) => {
      const subLink = e.target.closest('a[href="#subscriptions"], a[href="#subscription"], a[href="#student-subscriptions"]');
      if (subLink && typeof StudentSub !== 'undefined' && typeof StudentSub.clearSelectedBookingTutor === 'function') {
        StudentSub.clearSelectedBookingTutor(true);
      }
      // Ensure clicking an anchor whose hash is already active still re-triggers route display
      const hashLink = e.target.closest('a[href^="#"]');
      if (hashLink) {
        const href = hashLink.getAttribute('href') || '';
        if (href.length > 1 && href === (window.location.hash || '').split('?')[0]) {
          setTimeout(() => this.handleRoute(), 0);
        }
      }
    });
    window.addEventListener('hashchange', () => this.handleRoute());
  },

  init() {
    this.bindNavigation();
    this.handleRoute();
  },

  updateActiveNav() {
    const rawHash = window.location.hash || '#home';
    const hash = rawHash.split('?')[0];
    document.querySelectorAll('.nav-link').forEach(link => {
      const href = link.getAttribute('href');
      let isActive = (href === hash);
      if (!isActive && (href === '#student-portal' || href === '#dashboard') && ['#student-portal', '#dashboard', '#student-lessons', '#student-history', '#student-tutors', '#student-payments'].includes(hash)) {
        isActive = true;
      }
      if (!isActive && (href === '#student-schedule' || href === '#student-calendar' || link.id === 'nav-link-student-calendar') && (hash === '#student-schedule' || hash === '#student-calendar')) {
        isActive = true;
      }
      if (!isActive && (href === '#student-messages' || href === '#messages' || link.id === 'nav-link-student-messages') && (hash === '#student-messages' || hash === '#messages')) {
        isActive = true;
      }
      if (!isActive && (href === '#student-profile' || (href === '#profile' && (!Auth.currentUser || Auth.currentUser.role === 'student')) || (link.id === 'nav-user-profile-btn' && (!Auth.currentUser || Auth.currentUser.role === 'student'))) && (hash === '#student-profile' || (hash === '#profile' && (!Auth.currentUser || Auth.currentUser.role === 'student')))) {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-profile' || (href === '#profile' && Auth.currentUser && (Auth.currentUser.role === 'teacher' || Auth.currentUser.role === 'tutor')) || (link.id === 'nav-user-profile-btn' && Auth.currentUser && (Auth.currentUser.role === 'teacher' || Auth.currentUser.role === 'tutor'))) && (hash === '#teacher-profile' || (hash === '#profile' && Auth.currentUser && (Auth.currentUser.role === 'teacher' || Auth.currentUser.role === 'tutor')))) {
        isActive = true;
      }
      if (!isActive && (href === '#admin-profile' || (href === '#profile' && Auth.currentUser && (Auth.currentUser.role === 'admin' || Auth.currentUser.role === 'employee')) || (link.id === 'nav-user-profile-btn' && Auth.currentUser && (Auth.currentUser.role === 'admin' || Auth.currentUser.role === 'employee'))) && (hash === '#admin-profile' || (hash === '#profile' && Auth.currentUser && (Auth.currentUser.role === 'admin' || Auth.currentUser.role === 'employee')))) {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-portal' || href === '#teacher-dashboard' || link.id === 'nav-link-teacher-dashboard') && (hash === '#teacher-portal' || hash === '#teacher-dashboard')) {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-classes' || href === '#teacher-class' || link.id === 'nav-link-teacher-classes') && (hash === '#teacher-classes' || hash === '#teacher-class')) {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-students' || link.id === 'nav-link-teacher-students') && hash === '#teacher-students') {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-schedule' || link.id === 'nav-link-teacher-schedule') && hash === '#teacher-schedule') {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-ratings' || href === '#teacher-reviews' || link.id === 'nav-link-teacher-ratings') && (hash === '#teacher-ratings' || hash === '#teacher-reviews')) {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-achievements' || link.id === 'nav-link-teacher-achievements') && hash === '#teacher-achievements') {
        isActive = true;
      }
      if (!isActive && (href === '#teacher-messages' || link.id === 'nav-link-teacher-messages') && hash === '#teacher-messages') {
        isActive = true;
      }
      if (!isActive && href === '#tutors' && (hash === '#tutors' || hash.startsWith('#tutor-profile') || hash.startsWith('#book-lesson') || hash.startsWith('#book-now'))) {
        isActive = true;
      }
      if (!isActive && (href === '#aviora-buddy' || href === '#buddy' || link.id === 'nav-link-buddy') && (hash.startsWith('#aviora-buddy') || hash.startsWith('#buddy'))) {
        isActive = true;
      }
      if (!isActive && (href === '#subscriptions' || href === '#subscription') && (hash === '#subscriptions' || hash === '#subscription' || hash === '#student-subscriptions')) {
        isActive = true;
      }
      link.classList.toggle('active', isActive);
    });

    // Explicitly toggle active ring on Profile Avatar link and Settings icon link
    const profileLink = document.getElementById('nav-user-profile-btn');
    if (profileLink) {
      const isProfileActive = ['#student-profile', '#teacher-profile', '#admin-profile', '#profile'].includes(hash);
      profileLink.classList.toggle('active', isProfileActive);
    }
    const settingsLink = document.getElementById('nav-settings-btn');
    if (settingsLink) {
      const isSettingsActive = ['#student-settings', '#teacher-settings', '#admin-settings', '#settings'].includes(hash);
      settingsLink.classList.toggle('active', isSettingsActive);
    }
  },

  async handleRoute() {
    const seq = ++this._routeSeq;
    const rawHash = window.location.hash || '#home';
    const [routePart, queryPart] = rawHash.split('?');
    const hash = routePart || '#home';
    const params = new URLSearchParams(queryPart || '');

    try {
      // Route Guards for Portals & Lesson Booking
      if (hash === '#student-portal' || hash === '#book-lesson' || hash.startsWith('#book-lesson') || hash.startsWith('#student-')) {
        const user = Auth.currentUser;
        if (!user) {
          showToast('Please sign in to access the Student Portal.', 'info');
          window.location.hash = '#login';
          return;
        }
        if (user.role !== 'student') {
          showToast('You are currently signed in as ' + user.role + '. Please switch to a student account.', 'warning');
          return;
        }
      }

      if (hash === '#teacher-portal' || hash === '#teacher-dashboard' || hash.startsWith('#teacher-')) {
        const user = Auth.currentUser;
        if (!user) {
          showToast('Please sign in to access the Tutor Portal.', 'info');
          window.location.hash = '#login';
          return;
        }
        if (user.role !== 'teacher' && user.role !== 'tutor' && user.role !== 'tutor_applicant') {
          showToast('You are currently signed in as ' + user.role + '. Please switch to an educator account.', 'warning');
          return;
        }

        // Preload teacher application status for banner & privilege checks without forcing a redirect to the application form
        if (hash !== '#teacher-application' && typeof Teacher !== 'undefined' && !Teacher.application) {
          await Teacher.ensureTeacherStatus().catch(() => {});
          if (seq !== this._routeSeq) return;
        }
      }

      if (hash === '#admin-portal') {
        const user = Auth.currentUser;
        if (!user) {
          showToast('Administrator privileges required. Please log in with admin credentials.', 'warning');
          window.location.hash = '#login';
          return;
        }
        if (user.role !== 'admin' && user.role !== 'employee') {
          showToast('Access denied. Administrator privileges required.', 'error');
          window.location.hash = '#login';
          return;
        }
      }

      if (seq !== this._routeSeq) return;

      document.body.classList.toggle('admin-portal-active', hash === '#admin-portal');
      document.body.classList.toggle('teacher-application-active', hash === '#teacher-application');

      // Hide all main page views
      document.querySelectorAll('.app-page-view').forEach(view => {
        view.style.display = 'none';
      });

      // Update Nav Active state
      this.updateActiveNav();

    if ((hash === '#home' || hash === '') && typeof refreshStudentWorkShowcase === 'function') {
      refreshStudentWorkShowcase();
    }
    if ((hash === '#home' || hash === '') && typeof refreshAcademicStories === 'function') {
      refreshAcademicStories();
    }
    if (hash === '#about' && typeof refreshAcademicRateTiers === 'function') {
      refreshAcademicRateTiers();
    }
    if ((hash === '#home' || hash === '') && typeof Tutors !== 'undefined' && typeof Tutors.fetchTutors === 'function') {
      Tutors.fetchTutors().catch(() => {});
    }

    // Show appropriate page view directly
    if (hash === '#about') {
      const view = document.getElementById('view-about');
      if (view) view.style.display = 'block';
      if (typeof prefillAboutInquiryForm === 'function') prefillAboutInquiryForm();
      window.scrollTo(0, 0);
    } else if (hash === '#contact' || hash === '#about-contact') {
      const view = document.getElementById('view-about');
      if (view) view.style.display = 'block';
      if (typeof prefillAboutInquiryForm === 'function') prefillAboutInquiryForm();
      const contactSec = document.getElementById('contact');
      if (contactSec) {
        contactSec.scrollIntoView({ behavior: 'instant', block: 'start' });
      } else {
        window.scrollTo(0, 0);
      }
    } else if (hash === '#how-it-works') {
      const view = document.getElementById('view-how-it-works');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
    } else if (hash === '#subscriptions' || hash === '#subscription' || hash === '#student-subscriptions') {
      const user = Auth.currentUser;
      if (user && user.role === 'student') {
        const studentSubView = document.getElementById('view-student-subscription');
        if (studentSubView) studentSubView.style.display = 'block';
        window.scrollTo(0, 0);
        if (typeof StudentSub !== 'undefined' && StudentSub.loadSubscriptionHub) {
          await StudentSub.loadSubscriptionHub();
        }
      } else {
        const view = document.getElementById('view-subscriptions');
        if (view) view.style.display = 'block';
        window.scrollTo(0, 0);
        if (typeof StudentSub !== 'undefined') {
          if (StudentSub.checkVisitorBookingTutor) StudentSub.checkVisitorBookingTutor();
          if (StudentSub.syncTrialVisibility) StudentSub.syncTrialVisibility();
        }
      }
    } else if (hash === '#book-now' || hash === '#book-lesson' || hash.startsWith('#book-lesson') || hash.startsWith('#book-now')) {
      const view = document.getElementById('view-book-lesson');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof BookLesson !== 'undefined' && BookLesson.loadPage) {
        await BookLesson.loadPage();
      }
    } else if (hash.startsWith('#auth-success')) {
      if (typeof Auth !== 'undefined' && Auth.handleOAuthCallbackHash) {
        await Auth.handleOAuthCallbackHash();
      }
      return;
    } else if (hash === '#forgot-password' || hash.startsWith('#forgot-password')) {
      const view = document.getElementById('view-login');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Auth !== 'undefined' && typeof Auth.showForgotPassword === 'function') {
        const queryStr = hash.includes('?') ? hash.split('?')[1] : '';
        const params = new URLSearchParams(queryStr);
        Auth.showForgotPassword(params.get('email') || '', true);
      }
    } else if (hash === '#login' || hash.startsWith('#login')) {
      const view = document.getElementById('view-login');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Auth !== 'undefined') {
        if (Auth._openingForgotPassword) {
          Auth._openingForgotPassword = false;
        } else if (typeof Auth.hideForgotPassword === 'function') {
          Auth.hideForgotPassword(false);
        }
      }
      const queryStr = hash.includes('?') ? hash.split('?')[1] : (rawHash.includes('?') ? rawHash.split('?')[1] : '');
      const params = new URLSearchParams(queryStr);
      if (params.get('error') || params.get('oauth_error')) {
        showToast(decodeURIComponent(params.get('oauth_error') || params.get('error')), 'error', 9000);
      } else if (params.get('oauth_notice') && !params.get('oauth_confirm')) {
        showToast(decodeURIComponent(params.get('oauth_notice')), 'info');
      }
      if (params.get('prefill_email')) {
        const prefillInp = document.getElementById('page-login-email');
        if (prefillInp) prefillInp.value = decodeURIComponent(params.get('prefill_email'));
      }
      if (params.get('oauth_confirm') === '1' && params.get('confirmToken') && typeof Auth !== 'undefined' && Auth.handleOAuthConfirmParam) {
        await Auth.handleOAuthConfirmParam(params.get('confirmToken'), params.get('oauth_notice') ? decodeURIComponent(params.get('oauth_notice')) : '');
      }
      if (typeof Auth !== 'undefined' && Auth.updateLinkedAccountBadges) {
        Auth.updateLinkedAccountBadges();
      }
    } else if (hash === '#signup') {
      const view = document.getElementById('view-signup');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (params.get('oauth_error')) {
        const errMsg = decodeURIComponent(params.get('oauth_error'));
        showToast(errMsg, 'error', 9000);
        const bannerEl = document.getElementById('page-signup-oauth-banner');
        if (bannerEl) {
          const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          bannerEl.style.display = 'block';
          bannerEl.style.background = 'rgba(239, 68, 68, 0.08)';
          bannerEl.style.borderColor = 'rgba(239, 68, 68, 0.35)';
          bannerEl.style.color = '#991B1B';
          bannerEl.innerHTML = `<strong>Linked Account Setup Required:</strong> ${esc(errMsg)}`;
        }
      } else if (params.get('oauth_signup') === '1' && typeof Auth !== 'undefined' && Auth.applyOAuthSignupPrefill) {
        Auth.applyOAuthSignupPrefill(params);
      }
      if (typeof Auth !== 'undefined' && Auth.updateLinkedAccountBadges) {
        Auth.updateLinkedAccountBadges();
      }
    } else if (hash.startsWith('#tutor-profile')) {
      const view = document.getElementById('view-tutor-profile');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      const queryStr = window.location.hash.includes('?') ? window.location.hash.split('?')[1] : '';
      const params = new URLSearchParams(queryStr);
      const tutorId = params.get('id');
      if (tutorId && typeof Tutors !== 'undefined') {
        await Tutors.loadFullProfilePage(tutorId);
      }
    } else if (hash === '#tutors') {
      const view = document.getElementById('view-tutors');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      await Tutors.fetchTutors();
    } else if (hash === '#aviora-buddy' || hash.startsWith('#aviora-buddy') || hash === '#buddy' || hash.startsWith('#buddy')) {
      const view = document.getElementById('view-aviora-buddy');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof AvioraBuddy !== 'undefined' && AvioraBuddy.init) {
        await AvioraBuddy.init();
      }
    } else if (hash === '#student-profile' || (hash === '#profile' && (!Auth.currentUser || Auth.currentUser.role === 'student'))) {
      const user = Auth.currentUser;
      if (!user) {
        showToast('Please sign in to access your profile and settings.', 'info');
        window.location.hash = '#login';
        return;
      }
      if (user.role !== 'student') {
        if (user.role === 'admin') {
          window.location.hash = '#admin-profile';
        } else {
          showToast('You are currently signed in as ' + user.role + '. Redirecting to educator profile...', 'info');
          window.location.hash = '#teacher-profile';
        }
        return;
      }
      const view = document.getElementById('view-student-profile');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Profile !== 'undefined' && Profile.loadProfilePage) {
        await Profile.loadProfilePage();
      }
    } else if (hash === '#student-settings' || hash === '#settings') {
      const user = Auth.currentUser;
      if (!user) {
        showToast('Please sign in to access your settings and preferences.', 'info');
        window.location.hash = '#login';
        return;
      }
      if (user.role !== 'student') {
        window.location.hash = (user.role === 'admin') ? '#admin-settings' : '#teacher-settings';
        return;
      }
      const view = document.getElementById('view-student-settings');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Profile !== 'undefined' && Profile.loadSettingsPage) {
        await Profile.loadSettingsPage();
      }
    } else if (hash === '#teacher-settings') {
      const user = Auth.currentUser;
      if (!user) {
        showToast('Please sign in to access your settings and preferences.', 'info');
        window.location.hash = '#login';
        return;
      }
      if (user.role !== 'teacher' && user.role !== 'tutor' && user.role !== 'tutor_applicant') {
        window.location.hash = (user.role === 'admin') ? '#admin-settings' : '#student-settings';
        return;
      }
      const view = document.getElementById('view-teacher-settings');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Teacher !== 'undefined' && Teacher.loadProfilePage) {
        await Teacher.loadProfilePage();
      }
      if (typeof Profile !== 'undefined' && Profile.loadSettingsPage) {
        await Profile.loadSettingsPage();
      }
    } else if (hash === '#admin-settings') {
      const user = Auth.currentUser;
      if (!user) {
        showToast('Please sign in to access your settings and preferences.', 'info');
        window.location.hash = '#login';
        return;
      }
      if (user.role !== 'admin' && user.role !== 'employee') {
        window.location.hash = (user.role === 'teacher' || user.role === 'tutor') ? '#teacher-settings' : '#student-settings';
        return;
      }
      const view = document.getElementById('view-admin-settings');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Admin !== 'undefined' && Admin.loadProfilePage) {
        await Admin.loadProfilePage();
      }
      if (typeof Profile !== 'undefined' && Profile.loadSettingsPage) {
        await Profile.loadSettingsPage();
      }
    } else if (hash === '#teacher-profile' || (hash === '#profile' && Auth.currentUser && (Auth.currentUser.role === 'teacher' || Auth.currentUser.role === 'tutor'))) {
      const user = Auth.currentUser;
      if (!user) {
        showToast('Please sign in to access your profile and settings.', 'info');
        window.location.hash = '#login';
        return;
      }
      if (user.role !== 'teacher' && user.role !== 'tutor' && user.role !== 'tutor_applicant') {
        if (user.role === 'admin') {
          window.location.hash = '#admin-profile';
        } else {
          showToast('You are currently signed in as ' + user.role + '. Please switch to an educator account.', 'warning');
        }
        return;
      }
      const view = document.getElementById('view-teacher-profile');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Teacher !== 'undefined' && Teacher.loadProfilePage) {
        await Teacher.loadProfilePage();
      }
    } else if (hash === '#admin-profile' || (hash === '#profile' && Auth.currentUser && (Auth.currentUser.role === 'admin' || Auth.currentUser.role === 'employee'))) {
      const user = Auth.currentUser;
      if (!user) {
        showToast('Please sign in to access administrator profile and settings.', 'info');
        window.location.hash = '#login';
        return;
      }
      if (user.role !== 'admin' && user.role !== 'employee') {
        showToast('Administrator clearance required.', 'warning');
        window.location.hash = (user.role === 'student') ? '#student-portal' : '#teacher-dashboard';
        return;
      }
      const view = document.getElementById('view-admin-profile');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Admin !== 'undefined' && Admin.loadProfilePage) {
        await Admin.loadProfilePage();
      }
    } else if (hash === '#student-schedule' || hash === '#student-calendar') {
      const view = document.getElementById('view-student-schedule');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Student !== 'undefined' && Student.loadCalendarPage) {
        await Student.loadCalendarPage(params);
      } else if (typeof Student !== 'undefined' && Student.loadDashboard) {
        await Student.loadDashboard();
      }
      if (params.toString() && typeof Student !== 'undefined' && Student.handleNotificationNavigation) {
        Student.handleNotificationNavigation(params);
      }
    } else if (hash === '#student-portal' || hash === '#student-lessons' || hash === '#student-tutors' || hash === '#student-history') {
      const view = document.getElementById('view-student-portal');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);

      if (hash === '#student-lessons') {
        Student.activeTab = 'all';
        document.querySelectorAll('.student-filter-tab').forEach(t => t.classList.toggle('active', t.dataset.status === 'all'));
        await Student.loadDashboard();
        Student.scrollToSection('lessons');
      } else if (hash === '#student-tutors') {
        await Student.loadDashboard();
        Student.scrollToSection('tutors');
      } else if (hash === '#student-history') {
        Student.activeTab = 'completed';
        document.querySelectorAll('.student-filter-tab').forEach(t => t.classList.toggle('active', t.dataset.status === 'completed'));
        await Student.loadDashboard();
        Student.scrollToSection('history');
      } else {
        await Student.loadDashboard();
      }
      if (params.toString() && typeof Student !== 'undefined' && Student.handleNotificationNavigation) {
        Student.handleNotificationNavigation(params);
      }
    } else if (hash === '#student-payments') {
      const user = Auth.currentUser;
      if (!user || user.role !== 'student') {
        showToast('Please sign in with a student account to view your PayPal invoices & payment status.', 'info');
        window.location.hash = '#login';
        return;
      }
      const view = document.getElementById('view-student-portal');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Student !== 'undefined' && Student.loadDashboard) {
        await Student.loadDashboard();
      }
      const invParam = params.get('invoice');
      if (invParam && typeof AvioraPayments !== 'undefined' && AvioraPayments.openInvoicePaymentModalByNumber) {
        await AvioraPayments.openInvoicePaymentModalByNumber(invParam);
      } else {
        const dashPaySec = document.getElementById('student-paypal-dash-section');
        if (dashPaySec) dashPaySec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } else if (hash === '#student-messages' || hash === '#messages') {
      const user = Auth.currentUser;
      const adminParam = params.get('admin');
      const tutorParam = params.get('tutor');
      if (user && (user.role === 'teacher' || user.role === 'tutor' || user.role === 'tutor_applicant')) {
        window.location.hash = user.role === 'tutor_applicant' ? '#teacher-application' : '#teacher-dashboard';
        if (adminParam && typeof Tutors !== 'undefined' && Tutors.openMessageModal) {
          setTimeout(() => {
            Tutors.openMessageModal({ userId: adminParam, isAdminContact: true });
          }, 150);
        }
        return;
      }
      if (adminParam || tutorParam) {
        window.location.hash = '#student-portal';
        if (adminParam && typeof Tutors !== 'undefined' && Tutors.openMessageModal) {
          setTimeout(() => {
            Tutors.openMessageModal({ userId: adminParam, isAdminContact: true });
          }, 150);
        } else if (tutorParam && typeof Tutors !== 'undefined' && Tutors.openMessageModal) {
          setTimeout(() => {
            Tutors.openMessageModal(tutorParam);
          }, 150);
        }
        return;
      }
      const view = document.getElementById('view-student-messages');
      if (view) {
        view.style.display = 'block';
        window.scrollTo(0, 0);
        if (typeof Student !== 'undefined' && Student.loadMessagesPage) {
          await Student.loadMessagesPage();
        }
      } else {
        window.location.hash = '#student-portal';
      }
      return;
    } else if (hash === '#virtual-room') {
      const sessionId = params.get('session');
      if (sessionId && typeof VirtualRoom !== 'undefined') {
        const role = (Auth.currentUser && (Auth.currentUser.role === 'teacher' || Auth.currentUser.role === 'tutor')) ? 'tutor' : 'student';
        VirtualRoom.joinRoom(sessionId, role);
      }
    } else if (hash === '#interview-room') {
      const appId = params.get('app');
      if (appId && typeof VirtualRoom !== 'undefined' && VirtualRoom.joinInterviewRoom) {
        VirtualRoom.joinInterviewRoom(appId);
      }
    } else if (hash === '#teacher-classes' || hash === '#teacher-class') {
      const view = document.getElementById('view-teacher-classes');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      await Teacher.loadClassesPage();
      if (params.get('request') && typeof Teacher !== 'undefined' && Teacher.highlightRequest) {
        Teacher.highlightRequest(params.get('request'));
      }
    } else if (hash === '#teacher-students') {
      const view = document.getElementById('view-teacher-students');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      await Teacher.loadStudentsPage();
    } else if (hash === '#teacher-schedule') {
      const view = document.getElementById('view-teacher-schedule');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      await Teacher.loadSchedulePage();
    } else if (hash === '#teacher-ratings' || hash === '#teacher-reviews') {
      const view = document.getElementById('view-teacher-ratings');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Teacher !== 'undefined' && Teacher.loadRatingsPage) {
        await Teacher.loadRatingsPage();
      }
    } else if (hash === '#teacher-achievements') {
      const view = document.getElementById('view-teacher-achievements');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof Teacher !== 'undefined' && Teacher.loadAchievementsPage) {
        await Teacher.loadAchievementsPage();
      }
    } else if (hash === '#teacher-messages') {
      window.location.hash = '#teacher-dashboard';
      return;
    } else if (hash === '#teacher-buddy') {
      window.location.hash = '#teacher-dashboard';
      return;
    } else if (hash === '#teacher-application') {
      const view = document.getElementById('view-teacher-application');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      await Teacher.loadApplicationPage();
    } else if (hash === '#teacher-dashboard' || hash === '#teacher-portal' || (hash === '#dashboard' && Auth.currentUser && (Auth.currentUser.role === 'teacher' || Auth.currentUser.role === 'tutor'))) {
      const view = document.getElementById('view-teacher-dashboard');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      await Teacher.loadDashboardPage();
      if (params.get('action') === 'interview' && typeof Teacher !== 'undefined' && Teacher.highlightInterviewBanner) {
        Teacher.highlightInterviewBanner();
      }
    } else if (hash.startsWith('#teacher-')) {
      const view = document.getElementById('view-teacher-dashboard');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      await Teacher.loadDashboardPage();
    } else if (hash === '#admin-portal') {
      const user = typeof Auth !== 'undefined' ? Auth.currentUser : null;
      if (!user || (user.role !== 'admin' && user.role !== 'employee')) {
        window.location.hash = user ? '#home' : '#login';
        return;
      }
      const view = document.getElementById('view-admin-portal');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
      if (typeof AdminModules !== 'undefined' && AdminModules.applyEmployeeSidebarRestrictions) {
        AdminModules.applyEmployeeSidebarRestrictions(user);
      }
      await Admin.loadDashboardMetrics();
      const targetAdminSection = params.get('section');
      if (targetAdminSection && typeof Admin !== 'undefined' && Admin.switchSection) {
        Admin.switchSection(targetAdminSection);
      } else if (user.role === 'employee') {
        const firstPerm = (user.employee_profile?.permissions || []).find(p => p !== 'all') || 'messages';
        Admin.switchSection(firstPerm);
      }
    } else {
      // Default to Home
      const view = document.getElementById('view-home');
      if (view) view.style.display = 'block';
      window.scrollTo(0, 0);
    }

    // Smooth entrance animation only when a view transitions from hidden to visible
    document.querySelectorAll('.app-page-view').forEach(v => {
      const isVisible = v.style.display === 'block' || v.style.display === 'flex';
      if (isVisible) {
        if (v.dataset.avioraVisible !== '1') {
          v.dataset.avioraVisible = '1';
          v.classList.remove('aviora-view-enter');
          v.classList.add('aviora-view-enter');
          setTimeout(() => v.classList.remove('aviora-view-enter'), 320);
        }
      } else {
        v.dataset.avioraVisible = '0';
        v.classList.remove('aviora-view-enter');
      }
    });

    if (typeof I18n !== 'undefined' && I18n.applyLanguage) {
      I18n.applyLanguage(I18n.currentLanguage, false);
    }

    if (typeof SpinWheel !== 'undefined') {
      SpinWheel.attachEventListeners();
      SpinWheel.refresh();
      SpinWheel.drawWheel();
    }
    } catch (routeErr) {
      console.error('Router navigation error:', routeErr);
    }
  }
};

// Global App Initialization
document.addEventListener('DOMContentLoaded', async () => {
  // Sticky Navbar blur on scroll
  const header = document.querySelector('.site-header');
  window.addEventListener('scroll', () => {
    if (window.scrollY > 20) {
      header?.classList.add('scrolled');
    } else {
      header?.classList.remove('scrolled');
    }
  });

  // Mobile Menu Toggle
  const mobileMenuBtn = document.getElementById('mobile-menu-btn');
  const navLinks = document.querySelector('.nav-links');
  const closeMobileMenu = () => {
    if (!navLinks || window.innerWidth > 960) return;
    navLinks.classList.remove('mobile-menu-open');
    navLinks.style.display = 'none';
  };
  if (mobileMenuBtn && navLinks) {
    mobileMenuBtn.addEventListener('click', () => {
      const isOpen = navLinks.style.display === 'flex';
      if (isOpen) {
        navLinks.classList.remove('mobile-menu-open');
        navLinks.style.display = 'none';
      } else {
        navLinks.classList.add('mobile-menu-open');
        navLinks.style.display = 'flex';
        navLinks.style.flexDirection = 'column';
        navLinks.style.position = 'absolute';
        navLinks.style.top = 'var(--header-height)';
        navLinks.style.left = '0';
        navLinks.style.right = '0';
        navLinks.style.background = 'rgba(255, 255, 255, 0.98)';
        navLinks.style.backdropFilter = 'blur(16px)';
        navLinks.style.padding = '1.25rem 1.5rem';
        navLinks.style.borderBottom = '1px solid rgba(176, 119, 16, 0.2)';
        navLinks.style.boxShadow = '0 16px 36px rgba(0, 0, 0, 0.08)';
        navLinks.style.zIndex = '999';
      }
    });
    navLinks.addEventListener('click', (e) => {
      if (e.target.closest('.nav-link')) {
        closeMobileMenu();
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 960) {
        navLinks.classList.remove('mobile-menu-open');
        navLinks.style.cssText = '';
      }
    });
  }

  // How It Works Tabs (Student vs Tutor)
  const tabStudent = document.getElementById('tab-hiw-page-student') || document.getElementById('tab-how-student');
  const tabTutor = document.getElementById('tab-hiw-page-tutor') || document.getElementById('tab-how-tutor');
  const stepsStudent = document.getElementById('hiw-steps-student') || document.getElementById('steps-student');
  const stepsTutor = document.getElementById('hiw-steps-tutor') || document.getElementById('steps-tutor');

  if (tabStudent && tabTutor && stepsStudent && stepsTutor) {
    tabStudent.addEventListener('click', () => {
      tabStudent.classList.add('active');
      tabTutor.classList.remove('active');
      stepsStudent.style.display = 'grid';
      stepsTutor.style.display = 'none';
    });

    tabTutor.addEventListener('click', () => {
      tabTutor.classList.add('active');
      tabStudent.classList.remove('active');
      stepsStudent.style.display = 'none';
      stepsTutor.style.display = 'grid';
    });
  }

  // Fetch Public Stats (100% database-driven, auto-refreshes via window.refreshPublicStats)
  window.refreshPublicStats = async function refreshPublicStats() {
    try {
      const stats = await API.getStats();
      if (!stats) return;
      const statTutors = document.getElementById('stat-counter-tutors');
      const statStudents = document.getElementById('stat-counter-students');
      const statSessions = document.getElementById('stat-counter-sessions');
      const statRating = document.getElementById('stat-counter-rating');

      const totalTutors = Number(stats.totalTutors ?? 0);
      const totalStudents = Number(stats.totalStudents ?? 0);
      const totalSessions = Number(stats.totalSessions ?? 0);
      const avgRating = stats.avgRating ?? '0.0';

      if (statTutors) statTutors.textContent = totalTutors.toLocaleString();
      if (statStudents) statStudents.textContent = totalStudents.toLocaleString();
      if (statSessions) statSessions.textContent = totalSessions.toLocaleString();
      if (statRating) statRating.innerHTML = `${avgRating} <span style="color: #F59E0B; display: inline-flex; vertical-align: middle;">${Icons.star(16)}</span>`;

      const avgRateEl = document.getElementById('stat-educator-avg-rate');
      const eduTutorsEl = document.getElementById('stat-educator-tutors-count');
      const eduSessionsEl = document.getElementById('stat-educator-sessions-count');
      if (avgRateEl) {
        const minR = Number(stats.minHourlyRate || 0);
        const maxR = Number(stats.maxHourlyRate || 0);
        const fmtRate = (n) => `$${Number(n).toFixed(2).replace(/\.00$/, '')}`;
        if (minR > 0 && maxR > 0) {
          avgRateEl.textContent = Math.abs(minR - maxR) < 0.01 ? `${fmtRate(minR)}/hr` : `${fmtRate(minR)} - ${fmtRate(maxR)}/hr`;
        } else {
          avgRateEl.textContent = '$0/hr';
        }
      }
      if (eduTutorsEl) eduTutorsEl.textContent = totalTutors.toLocaleString();
      if (eduSessionsEl) eduSessionsEl.textContent = totalSessions.toLocaleString();
    } catch (e) {
      console.warn('Could not load stats counters:', e);
    }
  };
  await window.refreshPublicStats();

  // Policy Modals (Terms & Privacy)
  document.querySelectorAll('.open-policy-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const policyType = btn.dataset.policy;
      openPolicyModal(policyType);
    });
  });

  const policyCloseBtn = document.getElementById('policy-modal-close');
  if (policyCloseBtn) {
    policyCloseBtn.addEventListener('click', () => closePolicyModal());
  }

  const policyOverlay = document.getElementById('policy-modal');
  if (policyOverlay) {
    policyOverlay.addEventListener('click', (e) => {
      if (e.target === policyOverlay) closePolicyModal();
    });
  }

  // Newsletter form
  const newsletterForm = document.getElementById('newsletter-form');
  if (newsletterForm) {
    newsletterForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = newsletterForm.querySelector('input');
      if (input && input.value) {
        showToast('Thank you for subscribing to Aviora Academic Insights!', 'success');
        input.value = '';
      }
    });
  }

  // About Page Send Inquiry form (routed strictly to Administrator Console)
  window.prefillAboutInquiryForm = function () {
    const user = (typeof Auth !== 'undefined') ? Auth.currentUser : null;
    if (!user) return;
    const nameEl = document.getElementById('inquiry-name');
    const emailEl = document.getElementById('inquiry-email');
    const roleEl = document.getElementById('inquiry-role');
    if (nameEl && !nameEl.value.trim()) nameEl.value = user.name || '';
    if (emailEl && !emailEl.value.trim()) emailEl.value = user.email || '';
    if (roleEl) {
      if (user.role === 'student') roleEl.value = 'Student';
      else if (user.role === 'teacher' || user.role === 'tutor') roleEl.value = 'Prospective Tutor';
    }
  };

  const aboutInquiryForm = document.getElementById('about-inquiry-form');
  if (aboutInquiryForm) {
    aboutInquiryForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('inquiry-name')?.value.trim();
      const email = document.getElementById('inquiry-email')?.value.trim();
      const role = document.getElementById('inquiry-role')?.value;
      const category = document.getElementById('inquiry-category')?.value || 'General';
      const subject = document.getElementById('inquiry-subject')?.value.trim();
      const message = document.getElementById('inquiry-message')?.value.trim();

      if (!name || !email || !message) {
        showToast('Please fill out your name, email, and message.', 'error');
        return;
      }

      const submitBtn = document.getElementById('about-inquiry-submit-btn') || aboutInquiryForm.querySelector('button[type="submit"]');
      const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '<span>Send Inquiry</span><span>→</span>';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span>Sending Inquiry...</span>';
      }

      try {
        const res = await API.submitInquiry({ name, email, role, category, subject, message });
        showToast(res.message || `Thank you, ${name}! Your inquiry has been routed to the administrator.`, 'success');
        aboutInquiryForm.reset();
        if (typeof window.prefillAboutInquiryForm === 'function') window.prefillAboutInquiryForm();
      } catch (err) {
        showToast(err.message || 'Failed to submit inquiry. Please try again.', 'error');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalBtnHtml;
        }
      }
    });
  }

  // Bind navigation immediately so hash links are always responsive
  Router.bindNavigation();

  // Initialize Public AI Student Assistant Chatbot immediately (works for guests & all logged-in users)
  try {
    if (typeof AvioraChatbot !== 'undefined' && AvioraChatbot.init) {
      AvioraChatbot.init();
    }
  } catch (e) { console.error('Chatbot init error:', e); }

  // Initialize Auth first, then role-relevant modules safely without blocking Router.init()
  try {
    await Auth.init();
  } catch (e) { console.error('Auth init error:', e); }

  try { Tutors.init().catch(() => {}); } catch (e) { console.error('Tutors init error:', e); }

  const activeRole = Auth?.currentUser?.role || null;
  try {
    if (typeof Student !== 'undefined') {
      if (activeRole === 'student') Student.init().catch(e => console.error('Student init error:', e));
      else if (Student.setupEventListeners) Student.setupEventListeners();
    }
  } catch (e) { console.error('Student setup error:', e); }

  try {
    if (typeof Teacher !== 'undefined') {
      if (activeRole === 'teacher' || activeRole === 'tutor') Teacher.init().catch(e => console.error('Teacher init error:', e));
      else if (Teacher.setupEventListeners) Teacher.setupEventListeners();
    }
  } catch (e) { console.error('Teacher setup error:', e); }

  try {
    if (typeof Admin !== 'undefined') {
      if (activeRole === 'admin' || activeRole === 'employee') Admin.init().catch(e => console.error('Admin init error:', e));
      else if (Admin.setupEventListeners) Admin.setupEventListeners();
    }
  } catch (e) { console.error('Admin setup error:', e); }

  try {
    if (typeof AvioraSiteSetup !== 'undefined' && AvioraSiteSetup.init) {
      AvioraSiteSetup.init();
    }
  } catch (e) { console.error('SiteSetup init error:', e); }

  try {
    if (typeof BookLesson !== 'undefined' && BookLesson.setupEventListeners) {
      BookLesson.setupEventListeners();
    }
  } catch (e) { console.error('BookLesson setup error:', e); }

  // Initialize Real-Time Analytics, Student Work Showcase & Subtle Scroll Reveal
  try { initRealTimeAnalytics(); } catch (e) { console.error('Analytics init error:', e); }
  try { initStudentWorkShowcase(); } catch (e) { console.error('Showcase init error:', e); }
  try {
    if (typeof initScrollReveal === 'function') {
      initScrollReveal();
    }
  } catch (e) { console.error('ScrollReveal init error:', e); }

  // Initialize Router (renders current hash view)
  Router.init();

  // Seamless Virtual Classroom session recovery on browser refresh / network reconnect
  try {
    const resumeId = sessionStorage.getItem('aviora_active_vroom_id');
    const resumeRole = sessionStorage.getItem('aviora_active_vroom_role');
    const resumeInterview = sessionStorage.getItem('aviora_active_vroom_interview') === '1';
    if (resumeId && Auth.currentUser && typeof VirtualRoom !== 'undefined') {
      if (resumeInterview && VirtualRoom.joinInterviewRoom) {
        VirtualRoom.joinInterviewRoom(resumeId);
      } else if (!resumeInterview && VirtualRoom.joinRoom) {
        VirtualRoom.joinRoom(resumeId, resumeRole || null);
      }
    }
  } catch (e) {}
});

// Subtle viewport-based section/card reveal animation (accessible & fallback-safe)
function initScrollReveal() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (typeof IntersectionObserver === 'undefined') return;
  const targets = document.querySelectorAll('.hero-pillar-card, .category-card, .step-card, .testimonial-card, .pricing-card, .teacher-cta-banner, .about-founder-card');
  if (!targets.length) return;

  const obs = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('aviora-revealed');
        obs.unobserve(entry.target);
      }
    });
  }, { threshold: 0.08, rootMargin: '0px 0px -24px 0px' });

  targets.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.height === 0 || (rect.top < window.innerHeight && rect.bottom > 0)) return;
    el.classList.add('aviora-reveal-ready');
    obs.observe(el);
  });
}

// =========================================
// REAL-TIME ANALYTICS MODULE (LINE CHART)
// =========================================
const RealTimeAnalyticsChart = {
  currentMetric: 'views', // 'views' | 'sessions' | 'demand'
  timeSeriesData: [],
  isInitialized: false,

  init() {
    const chartContainer = document.getElementById('analytics-line-chart-container');
    if (!chartContainer) return;

    if (!this.isInitialized) {
      this.setupToggles();
      this.setupSubjectPills();
      this.isInitialized = true;
    }
  },

  setupToggles() {
    const toggleBtns = document.querySelectorAll('.analytics-toggle-btn');
    toggleBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        toggleBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentMetric = btn.dataset.metric || 'views';
        this.renderChart();
      });
    });
  },

  setupSubjectPills() {
    const pills = document.querySelectorAll('.legend-subject-pill');
    pills.forEach(pill => {
      pill.addEventListener('click', () => {
        pills.forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        const subject = pill.dataset.subject;
        if (subject && window.Tutors) {
          window.location.hash = '#tutors';
          Tutors.activeSubjectFilter = subject;
          Tutors.applyFilters();
        }
      });
    });
  },

  updateData(analyticsData) {
    if (analyticsData && Array.isArray(analyticsData.timeSeries)) {
      this.timeSeriesData = analyticsData.timeSeries;
    } else if (this.timeSeriesData.length === 0) {
      this.timeSeriesData = [];
    }
    this.renderChart();
    this.updateKPIs(analyticsData);
  },

  updateKPIs(data) {
    if (!data) return;
    const onlineEl = document.getElementById('kpi-online-students');
    const onlineTrendEl = document.getElementById('kpi-online-trend');
    const sessionsEl = document.getElementById('kpi-active-sessions');
    const sessionsTrendEl = document.getElementById('kpi-sessions-trend');
    const hoursEl = document.getElementById('kpi-study-hours');
    const topSubjectEl = document.getElementById('kpi-top-subject');
    const topSubjectShareEl = document.getElementById('kpi-top-subject-share');
    const clockEl = document.getElementById('analytics-live-clock');
    const pillsEl = document.getElementById('analytics-subject-pills');

    if (onlineEl) onlineEl.textContent = Number(data.totalEnrolledStudents ?? data.activeStudentsOnline ?? 0).toLocaleString();
    if (onlineTrendEl) {
      const tutorCount = Number(data.totalVerifiedTutors ?? 0);
      onlineTrendEl.textContent = `${tutorCount} Verified Tutor${tutorCount === 1 ? '' : 's'}`;
    }
    if (sessionsEl) sessionsEl.textContent = Number(data.activeSessionsNow ?? 0).toLocaleString();
    if (sessionsTrendEl) {
      const confirmedCount = Number(data.confirmedBookings ?? 0);
      sessionsTrendEl.textContent = `${confirmedCount} Confirmed`;
    }
    if (hoursEl) hoursEl.textContent = Number(data.totalStudyHoursThisMonth ?? 0).toLocaleString();

    const topSubj = Array.isArray(data.topSubjects) && data.topSubjects.length > 0 ? data.topSubjects[0] : null;
    if (topSubjectEl) topSubjectEl.textContent = topSubj ? topSubj.name : 'None yet';
    if (topSubjectShareEl) topSubjectShareEl.textContent = topSubj ? `${topSubj.sharePercent ?? 0}%` : '0%';

    if (pillsEl) {
      const subjects = Array.isArray(data.topSubjects) ? data.topSubjects : [];
      if (subjects.length === 0) {
        pillsEl.innerHTML = `<span style="font-size: 0.74rem; color: var(--text-muted);">No subject bookings recorded in the database yet.</span>`;
      } else {
        const dotColors = ['#C68A28', '#10B981', '#3B82F6', '#F59E0B', '#8B5CF6', '#EC4899'];
        pillsEl.innerHTML = subjects.map((s, idx) => `
          <span class="legend-subject-pill${idx === 0 ? ' active' : ''}" data-subject="${escapeShowcaseHtml(s.name)}">
            <span class="legend-dot" style="background: ${dotColors[idx % dotColors.length]};"></span>
            <span>${escapeShowcaseHtml(s.name)} (${Number(s.accessCount || 0).toLocaleString()} booking${Number(s.accessCount) === 1 ? '' : 's'})</span>
          </span>
        `).join('');
        this.setupSubjectPills();
      }
    }

    if (clockEl) {
      clockEl.textContent = `Live • Updated ${data.lastUpdated || new Date().toLocaleTimeString()}`;
    }

    let demoBadge = document.getElementById('analytics-demo-badge');
    const titleGroup = document.querySelector('#realtime-analytics-section .analytics-chart-title-group');
    if (!demoBadge && titleGroup) {
      demoBadge = document.createElement('span');
      demoBadge.id = 'analytics-demo-badge';
      demoBadge.className = 'demo-content-pill';
      demoBadge.style.marginTop = '0.35rem';
      titleGroup.appendChild(demoBadge);
    }
    if (demoBadge) {
      if (data.is_demo) {
        demoBadge.textContent = 'DEMO DATA ONLY — Automatically replaced once real bookings/sessions exist';
        demoBadge.style.display = 'inline-flex';
      } else {
        demoBadge.textContent = '';
        demoBadge.style.display = 'none';
      }
    }
  },

  renderChart() {
    const container = document.getElementById('analytics-line-chart-container');
    if (!container || !this.timeSeriesData || this.timeSeriesData.length === 0) return;

    const data = this.timeSeriesData;
    const metric = this.currentMetric;

    let values = [];
    let unitSuffix = '';

    if (metric === 'views') {
      values = data.map(d => d.views || 0);
      unitSuffix = ' bookings';
    } else if (metric === 'sessions') {
      values = data.map(d => d.sessions || 0);
      unitSuffix = ' sessions';
    } else { // demand -> study hours
      values = data.map(d => d.demand || 0);
      unitSuffix = ' hrs';
    }

    const rawMax = Math.max(...values, 0);
    const stepCount = 4;
    const step = Math.max(1, Math.ceil(rawMax / stepCount));
    const maxVal = step * stepCount;
    const minVal = 0;

    const width = 1200;
    const height = 250;
    const padLeft = 48;
    const padRight = 32;
    const padTop = 18;
    const padBottom = 30;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const baseY = padTop + plotH;

    const points = data.map((d, i) => {
      const val = metric === 'views' ? d.views : (metric === 'sessions' ? d.sessions : d.demand);
      const x = padLeft + (i / (data.length - 1)) * plotW;
      const normalized = Math.max(0, Math.min(1, (val - minVal) / (maxVal - minVal)));
      const y = baseY - normalized * plotH;
      return { x, y, val, time: d.time, topSubject: d.topSubject, i };
    });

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

    let gridSvg = '';
    for (let i = 0; i <= stepCount; i++) {
      const stepVal = minVal + ((maxVal - minVal) / stepCount) * (stepCount - i);
      const yPos = padTop + (plotH / stepCount) * i;
      let label = `${Math.round(stepVal)}`;
      if (stepVal >= 1000) {
        label = `${(stepVal / 1000).toFixed(stepVal % 1000 === 0 ? 0 : 1)}k`;
      }

      gridSvg += `
        <line x1="${padLeft}" y1="${yPos.toFixed(1)}" x2="${(padLeft + plotW).toFixed(1)}" y2="${yPos.toFixed(1)}" stroke="rgba(198, 138, 40, 0.12)" stroke-dasharray="3 3" />
        <text x="${padLeft - 10}" y="${(yPos + 4).toFixed(1)}" font-size="9.5" font-family="var(--font-heading)" font-weight="600" text-anchor="end" fill="var(--gold-700)">${label}</text>
      `;
    }

    let xLabelsSvg = '';
    points.forEach((pt, idx) => {
      const isNow = idx === points.length - 1;
      xLabelsSvg += `
        <line x1="${pt.x.toFixed(1)}" y1="${baseY}" x2="${pt.x.toFixed(1)}" y2="${(baseY + 4).toFixed(1)}" stroke="rgba(198, 138, 40, 0.25)" />
        <text x="${pt.x.toFixed(1)}" y="${(baseY + 15).toFixed(1)}" font-size="9.5" font-family="var(--font-sans)" font-weight="${isNow ? '700' : '500'}" text-anchor="middle" fill="${isNow ? '#C68A28' : 'var(--text-muted)'}">${pt.time}</text>
      `;
    });

    let pointsSvg = '';
    points.forEach((pt, idx) => {
      const isLast = idx === points.length - 1;
      pointsSvg += `
        <g class="analytics-chart-hit" data-idx="${pt.i}" data-val="${pt.val}" data-time="${pt.time}">
          <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="14" fill="transparent" style="cursor: pointer;" />
          <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${isLast ? '4.8' : '3.6'}" fill="${isLast ? '#C68A28' : '#FFFFFF'}" stroke="#C68A28" stroke-width="2.5" class="chart-point-dot" />
          ${isLast ? `
            <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="10" fill="none" stroke="#C68A28" stroke-width="1.8" class="live-chart-pulse-ring" />
          ` : ''}
        </g>
      `;
    });

    container.innerHTML = `
      <svg class="analytics-line-chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="realtimeLineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#E5A93C" />
            <stop offset="50%" stop-color="#C68A28" />
            <stop offset="100%" stop-color="#9E6B15" />
          </linearGradient>
          <linearGradient id="realtimeAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#C68A28" stop-opacity="0.28" />
            <stop offset="60%" stop-color="#E5A93C" stop-opacity="0.08" />
            <stop offset="100%" stop-color="#C68A28" stop-opacity="0.0" />
          </linearGradient>
        </defs>
        ${gridSvg}
        <path d="${areaPath}" fill="url(#realtimeAreaGrad)" />
        <path d="${curvePath}" fill="none" stroke="url(#realtimeLineGrad)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
        ${xLabelsSvg}
        ${pointsSvg}
      </svg>
    `;

    this.bindHoverTooltip(container, points, unitSuffix);
  },

  bindHoverTooltip(container, points, unitSuffix) {
    const tooltip = document.getElementById('analytics-chart-tooltip');
    if (!tooltip) return;

    const hitAreas = container.querySelectorAll('.analytics-chart-hit');
    hitAreas.forEach(hit => {
      hit.addEventListener('mouseenter', () => {
        const idx = parseInt(hit.dataset.idx, 10);
        const pt = points[idx];
        if (!pt) return;

        const metricLabel = this.currentMetric === 'views' ? 'Recorded Bookings' : (this.currentMetric === 'sessions' ? 'Confirmed Sessions' : 'Study Hours');
        const formattedVal = pt.val.toLocaleString() + unitSuffix;

        tooltip.innerHTML = `
          <div style="font-weight: 700; color: #F59E0B; margin-bottom: 2px;">${pt.time} • ${metricLabel}</div>
          <div style="font-size: 1.0166rem; font-weight: 800; color: #FFFFFF;">${formattedVal}</div>
          ${pt.topSubject ? `<div style="font-size: 0.6366rem; color: #E2E8F0; margin-top: 3px;">Top Subject: ${pt.topSubject}</div>` : ''}
        `;

        tooltip.style.opacity = '1';
        const rect = container.getBoundingClientRect();
        const hitRect = hit.getBoundingClientRect();
        const xOffset = hitRect.left - rect.left + hitRect.width / 2;
        const yOffset = hitRect.top - rect.top;

        tooltip.style.left = `${xOffset}px`;
        tooltip.style.top = `${yOffset - 12}px`;
        tooltip.style.transform = 'translate(-50%, -100%)';
      });

      hit.addEventListener('mouseleave', () => {
        tooltip.style.opacity = '0';
      });
    });
  }
};

async function initRealTimeAnalytics() {
  const chartContainer = document.getElementById('analytics-line-chart-container');
  if (!chartContainer) return;

  RealTimeAnalyticsChart.init();

  let analyticsInFlight = false;
  async function updateAnalytics() {
    if (analyticsInFlight || document.visibilityState === 'hidden') return;
    const viewHome = document.getElementById('view-home');
    if (viewHome && viewHome.style.display === 'none') return;
    analyticsInFlight = true;
    try {
      const data = await API.getAnalytics();
      if (!data) return;
      RealTimeAnalyticsChart.updateData(data);
    } catch (e) {
      console.warn('Analytics polling error:', e);
    } finally {
      analyticsInFlight = false;
    }
  }

  window.refreshPlatformAnalytics = updateAnalytics;
  await updateAnalytics();
  // Real-time automatic update every 15 seconds while on homepage
  setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    const viewHome = document.getElementById('view-home');
    if (viewHome && viewHome.style.display === 'none') return;
    updateAnalytics();
    if (typeof window.refreshPublicStats === 'function') {
      window.refreshPublicStats();
    }
  }, 15000);
}

// STUDENT WORK SHOWCASE MODULE
// =========================================
let allStudentWorks = [];

async function refreshStudentWorkShowcase() {
  const grid = document.getElementById('student-works-grid');
  if (!grid) return;
  try {
    allStudentWorks = await API.getStudentWork();
    const activeBtn = document.querySelector('.work-filter-btn.active');
    const activeFilter = activeBtn ? (activeBtn.dataset.filter || 'all') : 'all';
    renderStudentWorks(activeFilter);
  } catch (e) {
    console.warn('Error fetching student work:', e);
  }
}

async function refreshAcademicRateTiers() {
  const grid = document.getElementById('academic-tiers-grid');
  if (!grid) return;
  try {
    const res = await fetch('/api/public/academic-tiers', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const tiers = Array.isArray(data?.tiers) ? data.tiers : [];
    const isDemo = Boolean(data?.is_demo);

    const demoNotice = document.getElementById('academic-tiers-demo-notice');
    if (demoNotice) {
      demoNotice.innerHTML = isDemo
        ? `<span class="demo-content-pill">DEMO CONTENT ONLY — Temporary sample rates until Administrator configures official tiers</span>`
        : '';
      demoNotice.style.display = isDemo ? 'flex' : 'none';
    }

    if (tiers.length === 0) return;

    const formatTierPrice = (t) => {
      if (t.rate_label) return escapeShowcaseHtml(t.rate_label);
      const minNum = Number(t.min_rate) || 0;
      const maxNum = (t.max_rate !== null && t.max_rate !== undefined) ? Number(t.max_rate) : null;
      const fmtVal = (v) => {
        if (typeof AvioraCurrency !== 'undefined' && AvioraCurrency.format) {
          return AvioraCurrency.format(v, 'USD');
        }
        return `$${v}`;
      };
      if (maxNum && maxNum > minNum) {
        return `${fmtVal(minNum)} - ${fmtVal(maxNum)} <span>/ hour</span>`;
      }
      return `${fmtVal(minNum)} <span>/ hour</span>`;
    };

    grid.innerHTML = tiers.map(t => {
      const highlightStyle = t.is_highlighted ? 'border-color: rgba(198, 138, 40, 0.4); background: rgba(198, 138, 40, 0.03);' : '';
      const badgeStyle = t.is_highlighted ? 'background: rgba(198, 138, 40, 0.15); color: var(--gold-800);' : '';
      const features = Array.isArray(t.features) ? t.features : [];
      return `
        <div class="rate-tier-card" style="${highlightStyle}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.35rem;">
            <span class="rate-tier-badge" style="${badgeStyle}">${escapeShowcaseHtml(t.badge || 'Standard')}</span>
            ${t.is_demo ? `<span class="demo-content-pill">DEMO CONTENT</span>` : ''}
          </div>
          <h3 style="font-size: 1.1166rem; font-weight: 700; color: var(--charcoal-900); margin: 0 0 0.5rem 0;">
            ${escapeShowcaseHtml(t.title)}
          </h3>
          <div class="rate-tier-price">${formatTierPrice(t)}</div>
          <p class="rate-tier-desc">${escapeShowcaseHtml(t.description || '')}</p>
          ${features.length > 0 ? `
            <div style="border-top: 1px solid rgba(0,0,0,0.08); padding-top: 1rem; margin-top: auto;">
              ${features.map((f, idx) => `
                <div style="font-size: 0.7166rem; color: var(--text-secondary); display: flex; align-items: center; gap: 0.4rem;${idx > 0 ? ' margin-top: 0.4rem;' : ''}">
                  <span>✓</span> ${escapeShowcaseHtml(f)}
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  } catch (e) {
    console.warn('Error fetching academic rate tiers:', e);
  }
}
window.refreshAcademicRateTiers = refreshAcademicRateTiers;

async function refreshAcademicStories() {
  const grid = document.getElementById('academic-stories-grid');
  if (!grid) return;
  try {
    const res = await fetch('/api/public/academic-stories', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const stories = Array.isArray(data?.stories) ? data.stories : [];
    const isDemo = Boolean(data?.is_demo);

    const demoNoticeId = 'academic-stories-demo-notice';
    let demoNotice = document.getElementById(demoNoticeId);
    const sectionHeader = grid.parentElement ? grid.parentElement.querySelector('.section-header') : null;
    if (!demoNotice && sectionHeader) {
      demoNotice = document.createElement('div');
      demoNotice.id = demoNoticeId;
      demoNotice.style.cssText = 'margin-top: 0.65rem;';
      sectionHeader.appendChild(demoNotice);
    }
    if (demoNotice) {
      demoNotice.innerHTML = isDemo
        ? `<span class="demo-content-pill">DEMO CONTENT ONLY — Automatically replaced once real student stories are submitted</span>`
        : '';
      demoNotice.style.display = isDemo ? 'block' : 'none';
    }

    if (stories.length === 0) return;

    const starSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`;
    grid.innerHTML = stories.map(s => {
      const stars = starSvg.repeat(Math.max(1, Math.min(5, Number(s.rating) || 5)));
      const initials = String(s.studentName || 'AS').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'AS';
      const avatarHtml = s.studentAvatar
        ? `<img src="${escapeShowcaseHtml(s.studentAvatar)}" alt="${escapeShowcaseHtml(s.studentName)}" class="author-avatar" />`
        : `<div class="author-avatar" style="display:flex;align-items:center;justify-content:center;background:#FAF7F2;color:#9A6B16;font-weight:800;border:1px solid rgba(198,138,40,0.35);">${escapeShowcaseHtml(initials)}</div>`;
      return `
        <div class="testimonial-card">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.75rem;">
              <div class="testimonial-stars" style="display: flex; gap: 3px; color: #F59E0B;">${stars}</div>
              ${s.is_demo ? `<span class="demo-content-pill">DEMO CONTENT</span>` : ''}
            </div>
            <p class="testimonial-quote">"${escapeShowcaseHtml(s.quote)}"</p>
          </div>
          <div class="testimonial-author">
            ${avatarHtml}
            <div>
              <h4 class="author-name">${escapeShowcaseHtml(s.studentName)}</h4>
              <p class="author-info">${escapeShowcaseHtml(s.studentInfo || 'Verified Aviora Student')}</p>
            </div>
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    console.warn('Error fetching academic stories:', e);
  }
}

async function initStudentWorkShowcase() {
  const grid = document.getElementById('student-works-grid');
  if (!grid) return;

  await refreshStudentWorkShowcase();
  await refreshAcademicStories();
  await refreshAcademicRateTiers();

  // Filter Buttons
  const filterBtns = document.querySelectorAll('.work-filter-btn');
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const filter = btn.dataset.filter || 'all';
      renderStudentWorks(filter);
    });
  });

  // Modal setup
  const modal = document.getElementById('student-work-modal');
  const closeBtn = document.getElementById('student-work-modal-close');
  if (closeBtn && modal) {
    closeBtn.addEventListener('click', () => {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.classList.remove('active');
        document.body.style.overflow = '';
      }
    });
  }
}

function escapeShowcaseHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStudentWorks(filter = 'all') {
  const grid = document.getElementById('student-works-grid');
  if (!grid) return;

  const filtered = filter === 'all'
    ? allStudentWorks
    : allStudentWorks.filter(w => w.category === filter);

  if (filtered.length === 0) {
    grid.innerHTML = `<p style="grid-column: 1/-1; text-align: center; color: var(--charcoal-400);">No student creations found in this category.</p>`;
    return;
  }

  const demoNoticeId = 'student-work-demo-notice';
  let demoNotice = document.getElementById(demoNoticeId);
  const hasDemo = filtered.some(w => Boolean(w.is_demo));
  if (!demoNotice && grid.parentElement) {
    const header = grid.parentElement.querySelector('.section-header');
    if (header) {
      demoNotice = document.createElement('div');
      demoNotice.id = demoNoticeId;
      demoNotice.style.cssText = 'margin-top: 0.65rem; display: flex; justify-content: center;';
      header.appendChild(demoNotice);
    }
  }
  if (demoNotice) {
    demoNotice.innerHTML = hasDemo
      ? `<span class="demo-content-pill">DEMO CONTENT ONLY — Automatically replaced once real student achievements are approved</span>`
      : '';
    demoNotice.style.display = hasDemo ? 'flex' : 'none';
  }

  grid.innerHTML = filtered.map(work => `
    <div class="student-work-card" onclick="openStudentWorkModal('${escapeShowcaseHtml(work.id)}')">
      <div class="work-image-container">
        <span class="work-category-badge ${work.category === 'drawing' ? 'badge-drawing' : 'badge-craft'}" style="display: inline-flex; align-items: center; gap: 0.35rem;">
          ${work.category === 'drawing' ? Icons.pencil(13) + ' Drawing' : Icons.palette(13) + ' Handmade Craft'}
        </span>
        ${work.is_demo ? `<span class="demo-content-pill" style="position: absolute; top: 0.75rem; right: 0.75rem; z-index: 3; background: rgba(255, 250, 240, 0.94);">DEMO CONTENT</span>` : ''}
        <img src="${escapeShowcaseHtml(work.image)}" alt="${escapeShowcaseHtml(work.title)}" loading="lazy" />
      </div>

      <div class="work-card-content">
        <!-- Prominent Student Attribution Tag -->
        <div class="student-creator-tag">
          <span class="student-creator-avatar" style="font-weight: 700; font-size: 0.7166rem; letter-spacing: 0.05em; display: inline-flex; align-items: center; justify-content: center;">${escapeShowcaseHtml(work.studentAvatar) || Icons.graduationCap(16)}</span>
          <div class="student-creator-info">
            <span class="student-creator-name">Created by ${escapeShowcaseHtml(work.studentName)}</span>
            <span class="student-creator-grade">${escapeShowcaseHtml(work.studentGrade)}</span>
          </div>
        </div>

        <h3 class="work-title-h3">${escapeShowcaseHtml(work.title)}</h3>
        <p class="work-materials-desc">${escapeShowcaseHtml(work.summary)}</p>

        <div class="work-footer-info">
          <span class="work-mentor-tag">Mentored by <strong>${escapeShowcaseHtml(work.mentorName)}</strong></span>
          <button class="work-inspect-btn">Inspect Piece →</button>
        </div>
      </div>
    </div>
  `).join('');
}

function openStudentWorkModal(workId) {
  const work = allStudentWorks.find(w => w.id === workId);
  if (!work) return;

  const modal = document.getElementById('student-work-modal');
  if (!modal) return;

  document.getElementById('sw-modal-category').textContent = work.categoryLabel || (work.category === 'drawing' ? 'Drawing' : 'Craft & Model');
  document.getElementById('sw-modal-award').textContent = work.award || 'Aviora Student Showcase';
  document.getElementById('sw-modal-img').src = work.image;
  document.getElementById('sw-modal-img').alt = work.title;
  const avatarEl = document.getElementById('sw-modal-avatar');
  if (avatarEl) {
    if (work.studentAvatar && work.studentAvatar.length <= 3) {
      avatarEl.textContent = work.studentAvatar;
    } else {
      avatarEl.innerHTML = Icons.palette(18);
    }
  }
  document.getElementById('sw-modal-student-name').textContent = `Created by ${work.studentName}`;
  document.getElementById('sw-modal-student-grade').textContent = `${work.studentGrade} • Student Contributor`;
  document.getElementById('sw-modal-title').textContent = work.title;
  document.getElementById('sw-modal-summary').textContent = work.summary;
  document.getElementById('sw-modal-reflection').textContent = work.reflection || '';
  document.getElementById('sw-modal-materials').textContent = work.materials || 'Bespoke mixed media';
  document.getElementById('sw-modal-mentor').textContent = `${work.mentorName} (${work.mentorSpecialty || 'Faculty Mentor'})`;

  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function openPolicyModal(type) {
  const modal = document.getElementById('policy-modal');
  const title = document.getElementById('policy-modal-title');
  const body = document.getElementById('policy-modal-content');
  const setupCfg = (typeof AvioraSiteSetup !== 'undefined') ? AvioraSiteSetup.currentSetup : null;

  const renderStructuredPolicy = (rawText) => {
    const blocks = String(rawText || '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
    return blocks.map(block => {
      const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length >= 2) {
        const heading = lines[0].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const rest = lines.slice(1).join(' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `<h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">${heading}</h4><p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6; margin-bottom: 1rem;">${rest}</p>`;
      }
      const single = block.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6; margin-bottom: 1rem;">${single}</p>`;
    }).join('');
  };

  if (type === 'privacy') {
    if (title) title.textContent = setupCfg?.privacyTitle || 'Aviora Education Privacy Policy';
    if (body) {
      if (setupCfg?.privacyContent && setupCfg.privacyContent.trim()) {
        body.innerHTML = renderStructuredPolicy(setupCfg.privacyContent);
      } else {
        body.innerHTML = `
          <h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">Data Protection & Trust</h4>
          <p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6; margin-bottom: 1rem;">
            At Aviora Education, privacy and security are fundamental principles. We collect and process user data solely to facilitate academic matching, session scheduling, and secure communication between verified tutors and students.
          </p>
          <h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">Credential Security</h4>
          <p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6; margin-bottom: 1rem;">
            All educator credentials, academic degrees, and verification documents are stored securely on encrypted servers. Only authorized academic directors have permission to audit educator background records.
          </p>
          <h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">Cookies & Session Management</h4>
          <p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6;">
            Authentication tokens are managed strictly via industry standard JWT protocols. We do not sell personal student or tutor information to third-party advertisers.
          </p>
        `;
      }
    }
  } else {
    if (title) title.textContent = setupCfg?.termsTitle || 'Aviora Education Terms of Service';
    if (body) {
      if (setupCfg?.termsContent && setupCfg.termsContent.trim()) {
        body.innerHTML = renderStructuredPolicy(setupCfg.termsContent);
      } else {
        body.innerHTML = `
          <h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">Academic Integrity</h4>
          <p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6; margin-bottom: 1rem;">
            Aviora Education provides conceptual tutoring, exam preparation, and mentoring. Tutors and students agree to adhere to strict institutional honor codes and academic integrity standards.
          </p>
          <h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">Verification & Directory Rules</h4>
          <p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6; margin-bottom: 1rem;">
            Only educators whose academic credentials and background have been formally vetted and approved by our Academic Board will be listed publicly on the Aviora tutor directory.
          </p>
          <h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">Cancellation & Rescheduling</h4>
          <p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6; margin-bottom: 1rem;">
            Students and tutors may reschedule or cancel upcoming tutoring sessions up to 3 hours prior to scheduled start times without penalty.
          </p>
          <h4 style="color: var(--charcoal-900); font-weight: 700; margin-bottom: 0.5rem;">Class Duration</h4>
          <p style="color: var(--text-secondary); font-size: 0.8166rem; line-height: 1.6;">
            All subjects are a maximum of 50 minutes of class per session to optimize student focus and academic retention.
          </p>
        `;
      }
    }
  }

  if (modal) {
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }
}

function closePolicyModal() {
  const modal = document.getElementById('policy-modal');
  if (modal) {
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }
}
