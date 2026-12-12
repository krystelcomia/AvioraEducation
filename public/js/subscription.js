/**
 * AVIORA EDUCATION - STUDENT SUBSCRIPTION MODULE
 */
const StudentSub = {
  data: null,
  activePackageKey: 'trial',
  allTutors: [],
  selectedTutor: null,
  tutorSelectionLocked: false,
  allocatedLessons: 1,
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(),
  selectedDate: null,
  selectedTime: null,
  studentScheduleData: null,
  trialDuration: 25,
  popularityStats: null,
  appliedVoucher: null,


  highlightBookingWithTutor(tutorId, fromFindTutor = false) {
    if (tutorId) {
      sessionStorage.setItem('preferred_booking_tutor_id', tutorId);
      if (fromFindTutor) {
        sessionStorage.setItem('booking_tutor_source', 'find_tutor');
      }
    }
    const resolvedId = tutorId || sessionStorage.getItem('preferred_booking_tutor_id');
    if (!resolvedId) return;
    this.tutorSelectionLocked = sessionStorage.getItem('booking_tutor_source') === 'find_tutor';

    const findTutor = () => {
      if (this.allTutors && this.allTutors.length > 0) {
        return this.allTutors.find(t => t.id == resolvedId || t.user_id == resolvedId);
      }
      if (typeof Tutors !== 'undefined' && Tutors.allTutors && Tutors.allTutors.length > 0) {
        return Tutors.allTutors.find(t => t.id == resolvedId || t.user_id == resolvedId);
      }
      return null;
    };

    let tutor = findTutor();
    const applyTutorUI = (t) => {
      if (!t) return;
      this.selectedTutor = t;

      // Student hub banner
      const sBanner = document.getElementById('sub-selected-tutor-banner');
      const sAvatar = document.getElementById('sub-banner-tutor-avatar');
      const sName = document.getElementById('sub-banner-tutor-name');
      const sHeadline = document.getElementById('sub-banner-tutor-headline');

      if (sBanner) {
        sBanner.style.display = 'block';
        if (sAvatar) sAvatar.src = t.avatar_url || t.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';
        if (sName) sName.textContent = t.name;
        if (sHeadline) sHeadline.textContent = `${t.headline || t.subject || 'Faculty Educator'} • ${(typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(t.hourly_rate || 58, t, { perHour: true }) : '$' + Number(t.hourly_rate || 58).toFixed(2) + '/hr'}`;
      }

      // Visitor banner
      const vBanner = document.getElementById('visitor-sub-tutor-banner');
      const vAvatar = document.getElementById('visitor-banner-tutor-avatar');
      const vName = document.getElementById('visitor-banner-tutor-name');
      const vHeadline = document.getElementById('visitor-banner-tutor-headline');

      if (vBanner) {
        vBanner.style.display = 'block';
        if (vAvatar) vAvatar.src = t.avatar_url || t.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';
        if (vName) vName.textContent = t.name;
        if (vHeadline) vHeadline.textContent = `${t.headline || t.subject || 'Faculty Educator'} • ${(typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(t.hourly_rate || 58, t, { perHour: true }) : '$' + Number(t.hourly_rate || 58).toFixed(2) + '/hr'}`;
      }

      // Update package buttons with tutor name
      const btnTrial = document.getElementById('btn-buy-trial');
      if (btnTrial) btnTrial.textContent = `Book Trial Lesson with ${t.name}`;
      const vBtnTrial = document.getElementById('btn-visitor-buy-trial');
      if (vBtnTrial) vBtnTrial.textContent = `Book Trial Lesson with ${t.name}`;

      const b4 = document.getElementById('btn-buy-4');
      if (b4) b4.textContent = `Enroll in 4 Lessons with ${t.name}`;
      const b8 = document.getElementById('btn-buy-8');
      if (b8) b8.textContent = `Enroll in 8 Lessons with ${t.name}`;
      const b12 = document.getElementById('btn-buy-12');
      if (b12) b12.textContent = `Enroll in 12 Lessons with ${t.name}`;
      const b16 = document.getElementById('btn-buy-16');
      if (b16) b16.textContent = `Enroll in 16 Lessons with ${t.name}`;
      const b20 = document.getElementById('btn-buy-20');
      if (b20) b20.textContent = `Enroll in 20 Lessons with ${t.name}`;

      const vb4 = document.getElementById('btn-visitor-buy-4');
      if (vb4) vb4.textContent = `Enroll in 4 Lessons with ${t.name}`;
      const vb8 = document.getElementById('btn-visitor-buy-8');
      if (vb8) vb8.textContent = `Enroll in 8 Lessons with ${t.name}`;
      const vb12 = document.getElementById('btn-visitor-buy-12');
      if (vb12) vb12.textContent = `Enroll in 12 Lessons with ${t.name}`;
      const vb16 = document.getElementById('btn-visitor-buy-16');
      if (vb16) vb16.textContent = `Enroll in 16 Lessons with ${t.name}`;
      const vb20 = document.getElementById('btn-visitor-buy-20');
      if (vb20) vb20.textContent = `Enroll in 20 Lessons with ${t.name}`;

      // Scroll smoothly to tutor banner
      const targetBanner = sBanner && sBanner.style.display !== 'none' ? sBanner : vBanner;
      if (targetBanner) {
        setTimeout(() => {
          targetBanner.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 150);
      }
    };

    if (tutor) {
      applyTutorUI(tutor);
    } else {
      API.getTutors().then(res => {
        if (res && Array.isArray(res.tutors)) {
          this.allTutors = res.tutors;
          tutor = findTutor();
          if (tutor) applyTutorUI(tutor);
        }
      }).catch(() => {});
    }
  },

  checkVisitorBookingTutor() {
    const stored = sessionStorage.getItem('preferred_booking_tutor_id');
    const fromFindTutor = sessionStorage.getItem('booking_tutor_source') === 'find_tutor';
    if (stored && fromFindTutor) {
      this.highlightBookingWithTutor(stored, true);
    } else if (stored && !fromFindTutor) {
      this.clearSelectedBookingTutor(true);
    }
  },

  clearSelectedBookingTutor(silent = false) {
    sessionStorage.removeItem('preferred_booking_tutor_id');
    sessionStorage.removeItem('booking_tutor_source');
    this.selectedTutor = null;
    this.tutorSelectionLocked = false;

    const sBanner = document.getElementById('sub-selected-tutor-banner');
    if (sBanner) sBanner.style.display = 'none';

    const vBanner = document.getElementById('visitor-sub-tutor-banner');
    if (vBanner) vBanner.style.display = 'none';

    const btnTrial = document.getElementById('btn-buy-trial');
    if (btnTrial) btnTrial.textContent = 'Book Trial Lesson';
    const vBtnTrial = document.getElementById('btn-visitor-buy-trial');
    if (vBtnTrial) vBtnTrial.textContent = 'Book Trial Lesson';

    const b4 = document.getElementById('btn-buy-4');
    if (b4) b4.textContent = 'Enroll in 4 Lessons';
    const b8 = document.getElementById('btn-buy-8');
    if (b8) b8.textContent = 'Enroll in 8 Lessons';
    const b12 = document.getElementById('btn-buy-12');
    if (b12) b12.textContent = 'Enroll in 12 Lessons';
    const b16 = document.getElementById('btn-buy-16');
    if (b16) b16.textContent = 'Enroll in 16 Lessons';
    const b20 = document.getElementById('btn-buy-20');
    if (b20) b20.textContent = 'Enroll in 20 Lessons (Suggested)';

    const vb4 = document.getElementById('btn-visitor-buy-4');
    if (vb4) vb4.textContent = 'Enroll in 4 Lessons';
    const vb8 = document.getElementById('btn-visitor-buy-8');
    if (vb8) vb8.textContent = 'Enroll in 8 Lessons';
    const vb12 = document.getElementById('btn-visitor-buy-12');
    if (vb12) vb12.textContent = 'Enroll in 12 Lessons';
    const vb16 = document.getElementById('btn-visitor-buy-16');
    if (vb16) vb16.textContent = 'Enroll in 16 Lessons';
    const vb20 = document.getElementById('btn-visitor-buy-20');
    if (vb20) vb20.textContent = 'Enroll in 20 Lessons (Suggested)';
    if (!silent) {
      showToast('Educator filter cleared. You may select any faculty specialist.', 'info');
    }
  },

  setTrialDuration(mins) {
    this.trialDuration = (Number(mins) === 50) ? 50 : 25;
    const btn25 = document.getElementById('btn-trial-dur-25');
    const btn50 = document.getElementById('btn-trial-dur-50');
    const styleBtn = (btn, active) => {
      if (!btn) return;
      if (active) {
        btn.style.background = 'var(--gold-600)';
        btn.style.color = '#FFFFFF';
        btn.style.borderColor = 'var(--gold-600)';
        btn.style.fontWeight = '700';
      } else {
        btn.style.background = '#FFFFFF';
        btn.style.color = 'var(--charcoal-800)';
        btn.style.borderColor = 'rgba(198, 138, 40, 0.35)';
        btn.style.fontWeight = '600';
      }
    };
    styleBtn(btn25, this.trialDuration === 25);
    styleBtn(btn50, this.trialDuration === 50);

    const planConfig = this.getPlanConfig(this.activePackageKey);
    const durationText = document.getElementById('sub-summary-duration-text');
    const slotDurationBadge = document.getElementById('sub-enroll-slot-duration-badge');
    const activePlanBadge = document.getElementById('sub-modal-active-plan-badge');
    if (planConfig.isTrial) {
      if (durationText) durationText.textContent = `${this.trialDuration} Minutes (1-on-1 Trial Session)`;
      if (slotDurationBadge) slotDurationBadge.textContent = `${this.trialDuration}-Min Trial`;
      if (activePlanBadge) activePlanBadge.textContent = `Trial Lesson (${this.trialDuration}-Min • 60-Day Validity)`;
      if (this.selectedLessons && this.selectedLessons[0] && this.selectedLessons[0].scheduled_time) {
        const startPart = this.selectedLessons[0].scheduled_time.split(' - ')[0]?.trim();
        if (startPart && startPart.includes(':')) {
          const hh = startPart.split(':')[0];
          const updatedSlot = `${hh}:${String(this.trialDuration).padStart(2, '0')}`;
          this.selectedLessons[0].scheduled_time = `${startPart} - ${updatedSlot}`;
          this.selectedTime = this.selectedLessons[0].scheduled_time;
        }
      }
      if (this.isSchedulerOpen && this.selectedDate) {
        this.selectCalendarDate(this.selectedDate);
      }
      this.updateActiveLessonBanner();
      this.renderLessonTabs();
      this.updateSummary();
    }
  },

  applyPopularityStats(stats) {
    if (!stats) return;
    this.popularityStats = stats;
    const mostPopularKey = stats.mostPopularKey || '8_lessons';
    const bundleKeys = ['4_lessons', '8_lessons', '12_lessons', '16_lessons', '20_lessons'];

    bundleKeys.forEach(key => {
      const isMostPopular = (key === mostPopularKey);
      const isSuggested = (key === '20_lessons');

      // Visitor cards
      const vCard = document.querySelector(`#visitor-pricing-grid [data-package-key="${key}"]`);
      if (vCard) {
        vCard.classList.toggle('featured', isMostPopular);
        vCard.classList.toggle('suggested', isSuggested);
        const popBadge = vCard.querySelector(`[data-popular-badge="${key}"]`);
        if (popBadge) {
          popBadge.style.display = (isMostPopular && !isSuggested) ? 'block' : 'none';
        }
        const sugBadge = vCard.querySelector(`[data-suggested-badge="${key}"]`);
        if (sugBadge) {
          sugBadge.style.display = 'block';
          sugBadge.textContent = isMostPopular ? 'Most Popular • Suggested' : 'Suggested';
        }
      }

      // Student cards
      const sCard = document.querySelector(`#student-sub-packages-grid [data-package-key="${key}"]`);
      if (sCard) {
        sCard.classList.toggle('popular', isMostPopular);
        sCard.classList.toggle('suggested', isSuggested);
        const popBadge = sCard.querySelector(`[data-popular-badge="${key}"]`);
        if (popBadge) {
          popBadge.style.display = (isMostPopular && !isSuggested) ? 'block' : 'none';
        }
        const sugBadge = sCard.querySelector(`[data-suggested-badge="${key}"]`);
        if (sugBadge) {
          sugBadge.style.display = 'block';
          sugBadge.textContent = isMostPopular ? 'Most Popular • Suggested' : 'Suggested';
        }
      }
    });

    // Update modal plan selector buttons labels with real-time Popular & Suggested tags
    const btnMap = {
      '4_lessons': { id: 'modal-plan-btn-4', base: '4 Lessons Package' },
      '8_lessons': { id: 'modal-plan-btn-8', base: '8 Lessons Package' },
      '12_lessons': { id: 'modal-plan-btn-12', base: '12 Lessons Package' },
      '16_lessons': { id: 'modal-plan-btn-16', base: '16 Lessons Package' },
      '20_lessons': { id: 'modal-plan-btn-20', base: '20 Lessons Package' }
    };
    Object.entries(btnMap).forEach(([k, info]) => {
      const el = document.getElementById(info.id);
      if (!el) return;
      if (k === '20_lessons' && k === mostPopularKey) {
        el.textContent = `${info.base} ★ Most Popular • Suggested`;
      } else if (k === '20_lessons') {
        el.textContent = `${info.base} ★ Suggested`;
      } else if (k === mostPopularKey) {
        el.textContent = `${info.base} ★ Most Popular`;
      } else {
        el.textContent = info.base;
      }
    });
  },

  async fetchPublicPopularityStats() {
    try {
      if (typeof API !== 'undefined' && API.getSubscriptionStats) {
        const stats = await API.getSubscriptionStats();
        if (stats) this.applyPopularityStats(stats);
      }
    } catch (e) {}
  },

  switchPlanInModal(packageKey) {
    if ((packageKey === 'trial' || packageKey === 'free_trial') && this.isTrialUsed()) {
      showToast('The trial lesson is limited to one use per account and has already been used.', 'warning');
      return;
    }
    const planConfig = this.getPlanConfig(packageKey);

    this.activePackageKey = planConfig.key;
    const newCount = planConfig.lessons;
    this.allocatedLessons = newCount;

    const subjects = this.getTutorSubjects(this.selectedTutor);
    const distributedTopics = this.distributeSubjectsForLessons(subjects, newCount);

    const oldLessons = this.selectedLessons || [];
    this.selectedLessons = Array.from({ length: newCount }, (_, i) => {
      if (oldLessons[i]) {
        const subj = oldLessons[i].subject || distributedTopics[i] || subjects[0] || 'General Tutoring';
        const lessonRate = this.getTutorSubjectRate(this.selectedTutor, subj);
        return {
          ...oldLessons[i],
          index: i,
          label: planConfig.isTrial ? 'Trial Lesson' : `Lesson ${i + 1}`,
          hourly_rate: lessonRate
        };
      }
      const subj = distributedTopics[i] || subjects[0] || 'General Tutoring';
      const lessonRate = this.getTutorSubjectRate(this.selectedTutor, subj);
      return {
        index: i,
        label: planConfig.isTrial ? 'Trial Lesson' : `Lesson ${i + 1}`,
        tutor_id: this.selectedTutor?.user_id || this.selectedTutor?.id || 1,
        tutor_name: this.selectedTutor?.name || 'Educator',
        tutor_avatar: this.selectedTutor?.avatar_url || this.selectedTutor?.avatar || '',
        subject: subj,
        hourly_rate: lessonRate,
        scheduled_date: null,
        scheduled_time: null
      };
    });

    if (this.activeLessonIndex >= newCount) {
      this.closeScheduler();
    }

    const modalBadge = document.getElementById('sub-enroll-badge');
    const stepTag = document.getElementById('sub-enroll-step-tag');
    const modalTitle = document.getElementById('sub-enroll-modal-title');
    const step2Title = document.getElementById('sub-enroll-step2-title');
    const step2Subtitle = document.getElementById('sub-enroll-step2-subtitle');
    const notesLabel = document.getElementById('sub-enroll-notes-label');
    const durationText = document.getElementById('sub-summary-duration-text');
    const summaryValidityEl = document.getElementById('sub-summary-validity-text');
    const slotDurationBadge = document.getElementById('sub-enroll-slot-duration-badge');
    const tabsGrid = document.getElementById('sub-lesson-tabs-grid');
    const trialDurBox = document.getElementById('sub-trial-duration-box');

    if (trialDurBox) {
      trialDurBox.style.display = planConfig.isTrial ? 'block' : 'none';
    }

    if (modalBadge) modalBadge.textContent = planConfig.isTrial ? 'Trial Session' : 'Plan Enrollment';
    if (stepTag) stepTag.textContent = planConfig.isTrial ? 'Step 1: Trial Educator, Duration & Schedule' : `Step 1: Educator & Schedule (${newCount} Lessons)`;
    if (modalTitle) modalTitle.textContent = planConfig.isTrial ? 'Trial Lesson (25m / 50m) & Tutor Scheduling' : `${planConfig.name} & Tutor Scheduling`;
    
    if (step2Title) {
      step2Title.textContent = planConfig.isTrial 
        ? `2. Select 1 Trial Lesson (${this.trialDuration}-Min): Choose Topic & Respective Date & Time` 
        : `2. Select ${newCount} Lessons: Choose Topics & Respective Dates & Times`;
    }
    if (step2Subtitle) {
      step2Subtitle.innerHTML = planConfig.isTrial
        ? `Choose your trial topic using the dropdown below and select a <strong>25-minute or 50-minute</strong> duration above. Click on the lesson card marked <strong>"Needs Schedule"</strong> to open its date &amp; time setup.`
        : `Choose a different topic for each lesson using the dropdown on each card (e.g., <strong>Algebra for Lesson 1</strong>, <strong>Calculus for Lesson 2</strong>). Click on any lesson marked <strong>"Needs Schedule"</strong> to open its date &amp; time setup.`;
    }
    if (notesLabel) {
      notesLabel.textContent = planConfig.isTrial
        ? 'Learning Objectives or Goals for Your Trial Lesson (Optional)'
        : `Learning Objectives or Specific Topics for the ${newCount} Lessons (Optional)`;
    }
    if (durationText) {
      durationText.textContent = planConfig.isTrial ? `${this.trialDuration} Minutes (1-on-1 Trial Session)` : '50 Minutes per lesson';
    }
    if (summaryValidityEl) {
      summaryValidityEl.textContent = `${planConfig.validityDays} Days from purchase`;
    }
    const activePlanBadgeEl = document.getElementById('sub-modal-active-plan-badge');
    if (activePlanBadgeEl) {
      activePlanBadgeEl.textContent = planConfig.isTrial
        ? `Trial Lesson (${this.trialDuration}-Min • 60-Day Validity)`
        : `${planConfig.name} (${planConfig.validityDays}-Day Validity)`;
    }
    if (slotDurationBadge) {
      slotDurationBadge.textContent = planConfig.isTrial ? `${this.trialDuration}-Min Trial` : '50-Min Class';
    }

    if (tabsGrid) {
      if (newCount === 1) {
        tabsGrid.classList.add('single-card');
      } else {
        tabsGrid.classList.remove('single-card');
      }
    }

    if (this.isSchedulerOpen && this.selectedDate) {
      this.selectCalendarDate(this.selectedDate);
    }

    this.updateModalPlanSelectorButtons();
    this.renderPreviousScheduleBar();
    this.renderLessonTabs();
    this.updateSummary();
  },

  updateModalPlanSelectorButtons() {
    const key = this.activePackageKey;
    const planConfig = this.getPlanConfig(key);
    const count = planConfig.lessons;

    const badge = document.getElementById('sub-modal-active-plan-badge');
    if (badge) {
      badge.textContent = planConfig.isTrial
        ? `Trial Lesson (${this.trialDuration}-Min • 60-Day Validity)`
        : `${planConfig.name} (${planConfig.validityDays}-Day Validity)`;
    }

    const trialBtn = document.getElementById('modal-plan-btn-trial');
    const p4Btn = document.getElementById('modal-plan-btn-4');
    const p8Btn = document.getElementById('modal-plan-btn-8');
    const p12Btn = document.getElementById('modal-plan-btn-12');
    const p16Btn = document.getElementById('modal-plan-btn-16');
    const p20Btn = document.getElementById('modal-plan-btn-20');
    const trialDurBox = document.getElementById('sub-trial-duration-box');

    if (trialDurBox) {
      trialDurBox.style.display = planConfig.isTrial ? 'block' : 'none';
    }

    if (trialBtn) {
      if (this.isTrialUsed()) {
        trialBtn.style.display = 'none';
      } else {
        trialBtn.style.display = 'inline-flex';
      }
    }

    const setActive = (btn, active, isSuggestedBtn = false) => {
      if (!btn) return;
      if (active) {
        btn.style.background = isSuggestedBtn ? '#059669' : 'var(--gold-600)';
        btn.style.color = '#FFFFFF';
        btn.style.borderColor = isSuggestedBtn ? '#059669' : 'var(--gold-600)';
        btn.style.fontWeight = '700';
      } else {
        btn.style.background = isSuggestedBtn ? 'rgba(5, 150, 105, 0.08)' : '#FFFFFF';
        btn.style.color = isSuggestedBtn ? '#047857' : 'var(--charcoal-800)';
        btn.style.borderColor = isSuggestedBtn ? 'rgba(5, 150, 105, 0.4)' : 'rgba(198, 138, 40, 0.35)';
        btn.style.fontWeight = isSuggestedBtn ? '700' : '600';
      }
    };

    setActive(trialBtn, planConfig.isTrial);
    setActive(p4Btn, !planConfig.isTrial && count === 4);
    setActive(p8Btn, !planConfig.isTrial && count === 8);
    setActive(p12Btn, !planConfig.isTrial && count === 12);
    setActive(p16Btn, !planConfig.isTrial && count === 16);
    setActive(p20Btn, !planConfig.isTrial && count === 20, true);
  },

  async init() {
    this.setupEventListeners();
    this.fetchPublicPopularityStats();
  },

  setupEventListeners() {
    const overlay = document.getElementById('sub-enrollment-modal');
    if (overlay) {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) this.closeEnrollmentModal();
      });
    }
  },

  async loadSubscriptionHub() {
    const user = Auth.currentUser;
    if (!user || user.role !== 'student') return;

    try {
      const res = await API.getStudentSubscription();
      this.data = res;
      this.renderHub(res);
      const storedTutor = sessionStorage.getItem('preferred_booking_tutor_id');
      const fromFindTutor = sessionStorage.getItem('booking_tutor_source') === 'find_tutor';
      if (storedTutor && fromFindTutor) {
        this.highlightBookingWithTutor(storedTutor, true);
      } else {
        this.clearSelectedBookingTutor(true);
      }

      if (typeof API !== 'undefined' && API.getStudentScheduleCalendar) {
        this.studentScheduleData = await API.getStudentScheduleCalendar();
      }
    } catch (err) {
      console.error('Failed to load student subscription:', err);
      showToast('Could not load subscription details: ' + (err.message || 'Server error'), 'error');
    }
  },

  isSubscriptionValid(sub) {
    if (!sub || sub.status !== 'active') return false;
    if (!sub.expires_at) return true;
    const raw = String(sub.expires_at).trim();
    const expMs = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)
      ? Date.parse(raw.replace(' ', 'T') + 'Z')
      : Date.parse(raw);
    return Number.isNaN(expMs) ? true : expMs > Date.now();
  },

  isTrialUsed() {
    if (this.data && typeof this.data.trialUsed === 'boolean') {
      return this.data.trialUsed;
    }
    if (typeof Auth !== 'undefined' && Auth.currentUser) {
      if (typeof Auth.currentUser.trial_used === 'boolean') {
        return Auth.currentUser.trial_used;
      }
      if (Auth.currentUser.trial_used) return true;
      if (Auth.currentUser.email) {
        try {
          if (localStorage.getItem('aviora_trial_used_' + String(Auth.currentUser.email).toLowerCase().trim()) === '1') {
            return true;
          }
        } catch (e) {}
      }
    }
    return false;
  },

  clearLocalTrialUsed(email = null) {
    const cleanEmail = String(email || Auth?.currentUser?.email || '').toLowerCase().trim();
    if (cleanEmail) {
      try {
        localStorage.removeItem('aviora_trial_used_' + cleanEmail);
      } catch (e) {}
    }
    if (typeof Auth !== 'undefined' && Auth.currentUser) {
      Auth.currentUser.trial_used = false;
      try {
        if (typeof Storage !== 'undefined' && Storage.setUser) Storage.setUser(Auth.currentUser);
      } catch (e) {}
    }
    if (this.data) {
      this.data.trialUsed = false;
    }
  },

  markLocalTrialUsed(email = null) {
    const cleanEmail = String(email || Auth?.currentUser?.email || '').toLowerCase().trim();
    if (cleanEmail) {
      try {
        localStorage.setItem('aviora_trial_used_' + cleanEmail, '1');
      } catch (e) {}
    }
    if (typeof Auth !== 'undefined' && Auth.currentUser) {
      Auth.currentUser.trial_used = true;
      try {
        if (typeof Storage !== 'undefined' && Storage.setUser) Storage.setUser(Auth.currentUser);
      } catch (e) {}
    }
    if (this.data) {
      this.data.trialUsed = true;
    }
  },

  syncTrialVisibility(explicitState = null) {
    const loggedIn = typeof Auth !== 'undefined' && Boolean(Auth.currentUser);
    let used = false;
    if (explicitState === true) {
      used = true;
    } else if (explicitState === false && !loggedIn) {
      used = false;
    } else {
      used = loggedIn ? this.isTrialUsed() : false;
    }
    if (used && loggedIn && Auth.currentUser.email) {
      this.markLocalTrialUsed(Auth.currentUser.email);
    }

    const studentTrialCard = document.getElementById('card-trial-student');
    const visitorTrialCard = document.getElementById('card-trial-visitor');
    const modalTrialBtn = document.getElementById('modal-plan-btn-trial');
    const studentGrid = document.getElementById('student-sub-packages-grid') || document.querySelector('.sub-packages-grid');
    const visitorGrid = document.getElementById('visitor-pricing-grid') || document.querySelector('.pricing-grid');
    const subPackagesHeading = document.getElementById('sub-packages-heading');
    const subPackagesDesc = document.getElementById('sub-packages-desc');

    if (used) {
      if (studentTrialCard) studentTrialCard.style.display = 'none';
      if (visitorTrialCard) visitorTrialCard.style.display = 'none';
      if (modalTrialBtn) modalTrialBtn.style.display = 'none';
      if (studentGrid) studentGrid.classList.add('no-trial');
      if (visitorGrid) visitorGrid.classList.add('no-trial');
      if (subPackagesHeading) subPackagesHeading.textContent = 'Aviora Subscription Packages';
      if (subPackagesDesc) {
        subPackagesDesc.textContent = 'Choose from Aviora’s curated lesson packages for 4, 8, 12, 16, or 20 lessons (scroll sideways to explore all bundles). The 20-lesson package is highlighted as our Suggested option, and the package with the highest real-time bookings is labeled Most Popular.';
      }
      if (this.activePackageKey === 'trial' || this.activePackageKey === 'free_trial') {
        this.activePackageKey = '4_lessons';
        this.allocatedLessons = 4;
      }
    } else {
      if (studentTrialCard) studentTrialCard.style.display = 'flex';
      if (visitorTrialCard) visitorTrialCard.style.display = 'flex';
      if (modalTrialBtn) modalTrialBtn.style.display = 'inline-flex';
      if (studentGrid) studentGrid.classList.remove('no-trial');
      if (visitorGrid) visitorGrid.classList.remove('no-trial');
      if (subPackagesHeading) subPackagesHeading.textContent = 'Aviora Subscription Packages & Trial Session';
      if (subPackagesDesc) {
        subPackagesDesc.textContent = 'Choose from Aviora’s curated lesson packages for 4, 8, 12, 16, or 20 lessons (scroll sideways to explore all bundles). Students setting up a Trial Lesson can choose between a 25-minute or 50-minute class duration.';
      }
    }
  },

  renderHub(data) {
    if (!data) return;

    // Update user meta in header
    const user = Auth.currentUser;
    const nameEl = document.getElementById('student-sub-name');
    const avatarEl = document.getElementById('student-sub-avatar');
    if (nameEl && user) nameEl.textContent = user.name;
    if (avatarEl && user && user.avatar_url) avatarEl.src = user.avatar_url;

    const summary = data.subscriptionStatusSummary || {};
    const pendingSub = Array.isArray(data.pendingSubscriptions) && data.pendingSubscriptions[0] ? data.pendingSubscriptions[0] : null;
    const latestSub = data.latestSubscription || null;
    const activeSub = this.isSubscriptionValid(data.activeSubscription) ? data.activeSubscription : null;
    const activePlanEl = document.getElementById('sub-active-plan-name');
    const activeStatusEl = document.getElementById('sub-active-status');
    const validityCycleEl = document.getElementById('sub-active-validity-cycle');
    const lessonsRemEl = document.getElementById('sub-lessons-remaining');
    const lessonsTotEl = document.getElementById('sub-lessons-total');
    const progressFill = document.getElementById('sub-lessons-progress');
    const expiryDateEl = document.getElementById('sub-active-expiry-date');
    const daysLeftEl = document.getElementById('sub-active-days-left');
    const statusDescEl = document.getElementById('sub-active-plan-desc');

    const applyStatusBadgeStyle = (el, stateKey) => {
      if (!el) return;
      el.style.background = '';
      el.style.color = '';
      el.style.borderColor = '';
      if (stateKey === 'pending_approval') {
        el.style.background = 'rgba(245, 158, 11, 0.16)';
        el.style.color = '#B45309';
        el.style.borderColor = 'rgba(245, 158, 11, 0.4)';
      } else if (stateKey === 'active') {
        el.style.background = 'rgba(16, 185, 129, 0.16)';
        el.style.color = '#065F46';
        el.style.borderColor = 'rgba(16, 185, 129, 0.4)';
      } else if (stateKey === 'rejected') {
        el.style.background = 'rgba(239, 68, 68, 0.16)';
        el.style.color = '#B91C1C';
        el.style.borderColor = 'rgba(239, 68, 68, 0.4)';
      } else if (stateKey === 'expired') {
        el.style.background = 'rgba(100, 116, 139, 0.16)';
        el.style.color = '#334155';
        el.style.borderColor = 'rgba(100, 116, 139, 0.35)';
      }
    };

    if (pendingSub) {
      const totalL = Number(pendingSub.lessons_total) || 1;
      const vDays = pendingSub.duration_days || pendingSub.validity_days || ((!Number(pendingSub.is_trial) && (totalL === 4 || totalL === 8)) ? 30 : 60);
      if (activePlanEl) activePlanEl.textContent = `${pendingSub.plan_name}`;
      if (activeStatusEl) {
        activeStatusEl.textContent = 'Pending Approval';
        applyStatusBadgeStyle(activeStatusEl, 'pending_approval');
      }
      if (validityCycleEl) validityCycleEl.textContent = `${vDays}-Day Cycle • Awaiting Admin Verification`;
      if (lessonsRemEl) lessonsRemEl.textContent = '0';
      if (lessonsTotEl) lessonsTotEl.textContent = `${totalL}`;
      if (progressFill) progressFill.style.width = '18%';
      if (expiryDateEl) expiryDateEl.textContent = `Starts & expires (${vDays}d) upon Admin approval`;
      if (daysLeftEl) daysLeftEl.textContent = 'Pending Approval';
      if (statusDescEl) {
        statusDescEl.textContent = `Your payment${pendingSub.invoice_number ? ' (' + pendingSub.invoice_number + ')' : ''} was submitted and is awaiting explicit Administrator confirmation. Subscription validity does not begin until the Admin approves your payment.`;
      }
    } else if (activeSub) {
      const totalL = Number(activeSub.lessons_total) || 0;
      const vDays = activeSub.duration_days || activeSub.validity_days || ((!Number(activeSub.is_trial) && (totalL === 4 || totalL === 8)) ? 30 : 60);
      if (activePlanEl) activePlanEl.textContent = activeSub.plan_name;
      if (activeStatusEl) {
        activeStatusEl.textContent = `Active • Approved ${activeSub.formatted_start_date || activeSub.formatted_purchase_date || ''}`;
        applyStatusBadgeStyle(activeStatusEl, 'active');
      }
      if (validityCycleEl) validityCycleEl.textContent = `${vDays}-Day Validity Cycle • Started ${activeSub.formatted_start_date || 'Upon Approval'}`;
      if (lessonsRemEl) lessonsRemEl.textContent = String(activeSub.lessons_remaining > 0 ? activeSub.lessons_remaining : totalL);
      if (lessonsTotEl) lessonsTotEl.textContent = `${totalL}`;
      if (progressFill) {
        const pct = totalL > 0
          ? (activeSub.lessons_remaining > 0 ? Math.min(100, Math.round((activeSub.lessons_remaining / totalL) * 100)) : 100)
          : 100;
        progressFill.style.width = `${pct}%`;
      }
      if (expiryDateEl) expiryDateEl.textContent = activeSub.formatted_expires_at;
      if (daysLeftEl) daysLeftEl.textContent = `${activeSub.days_remaining} Days Remaining`;
      if (statusDescEl) {
        const sched = Array.isArray(activeSub.schedule) ? activeSub.schedule : [];
        const schedSummaryHtml = sched.length > 0
          ? `<div style="margin-top: 0.65rem; display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center;">
               <span style="font-size: 0.6566rem; font-weight: 700; color: var(--gold-800); margin-right: 0.15rem;">Saved Schedule:</span>
               ${sched.slice(0, 6).map(s => `<span class="badge-gold" style="font-size: 0.6233rem; background: rgba(198,138,40,0.09); border: 1px solid rgba(198,138,40,0.3); font-weight: 600;">L${s.lesson_index}: ${s.day_of_week ? s.day_of_week.slice(0, 3) + ' ' : ''}${s.scheduled_date} • ${s.scheduled_time} (${s.subject || 'Lesson'})</span>`).join('')}
               ${sched.length > 6 ? `<span style="font-size: 0.6366rem; color: var(--text-secondary);">+${sched.length - 6} more</span>` : ''}
             </div>`
          : '';
        statusDescEl.innerHTML = `Your subscription is Active (approved on ${activeSub.formatted_start_date || 'record'}) and valid through ${activeSub.formatted_expires_at}.${schedSummaryHtml}`;
      }
    } else if (summary.state === 'rejected' || (latestSub && latestSub.normalized_status === 'rejected')) {
      const rej = summary.state === 'rejected' ? summary : latestSub;
      if (activePlanEl) activePlanEl.textContent = `${rej.plan_name || 'Subscription'} (Rejected)`;
      if (activeStatusEl) {
        activeStatusEl.textContent = 'Rejected';
        applyStatusBadgeStyle(activeStatusEl, 'rejected');
      }
      if (validityCycleEl) validityCycleEl.textContent = 'Payment Not Verified';
      if (lessonsRemEl) lessonsRemEl.textContent = '0';
      if (lessonsTotEl) lessonsTotEl.textContent = `${rej.lessons_total || 0}`;
      if (progressFill) progressFill.style.width = '0%';
      if (expiryDateEl) expiryDateEl.textContent = 'Not Activated';
      if (daysLeftEl) daysLeftEl.textContent = 'Rejected';
      if (statusDescEl) {
        statusDescEl.textContent = rej.admin_notes
          ? `Administrator Note: ${rej.admin_notes} You may verify your payment and retry proof upload or start a new subscription.`
          : 'Your previous payment could not be verified. Please retry with clear proof of payment.';
      }
    } else if (summary.state === 'expired' || (latestSub && latestSub.normalized_status === 'expired')) {
      const exp = summary.state === 'expired' ? summary : latestSub;
      if (activePlanEl) activePlanEl.textContent = `${exp.plan_name || 'Subscription'} (Expired)`;
      if (activeStatusEl) {
        activeStatusEl.textContent = 'Expired';
        applyStatusBadgeStyle(activeStatusEl, 'expired');
      }
      if (validityCycleEl) validityCycleEl.textContent = `${exp.duration_days || 30}-Day Validity Ended`;
      if (lessonsRemEl) lessonsRemEl.textContent = '0';
      if (lessonsTotEl) lessonsTotEl.textContent = `${exp.lessons_total || 0}`;
      if (progressFill) progressFill.style.width = '0%';
      if (expiryDateEl) expiryDateEl.textContent = exp.formatted_expires_at || 'Expired';
      if (daysLeftEl) daysLeftEl.textContent = 'Expired';
      if (statusDescEl) {
        statusDescEl.textContent = `This plan started ${exp.formatted_start_date || 'previously'} and expired on ${exp.formatted_expires_at || 'its end date'}. You can enroll in a new package anytime.`;
      }
    } else {
      if (activePlanEl) activePlanEl.textContent = 'No Active Subscription';
      if (activeStatusEl) {
        activeStatusEl.textContent = 'Inactive';
        applyStatusBadgeStyle(activeStatusEl, 'none');
      }
      if (validityCycleEl) validityCycleEl.textContent = '30-Day (4/8) • 60-Day (Others)';
      if (lessonsRemEl) lessonsRemEl.textContent = '0';
      if (lessonsTotEl) lessonsTotEl.textContent = '0';
      if (progressFill) progressFill.style.width = '0%';
      if (expiryDateEl) expiryDateEl.textContent = 'N/A';
      if (daysLeftEl) daysLeftEl.textContent = '0 Days';
      if (statusDescEl) {
        statusDescEl.textContent = 'Your bespoke subscription grants you dedicated 1-on-1 tutoring sessions with accredited Aviora faculty. Start date and expiry begin upon Administrator approval.';
      }
    }

    // Render concurrent active subscriptions if > 1
    const multiPlansWrap = document.getElementById('sub-all-active-plans-wrap');
    const multiPlansContainer = document.getElementById('sub-all-active-plans-container');
    const activeSubs = (Array.isArray(data.activeSubscriptions) ? data.activeSubscriptions : (activeSub ? [activeSub] : [])).filter(s => this.isSubscriptionValid(s));

    if (multiPlansWrap && multiPlansContainer) {
      if (activeSubs.length > 1) {
        multiPlansWrap.style.display = 'block';
        multiPlansContainer.innerHTML = activeSubs.map((sub, idx) => {
          const pct = Math.min(100, Math.round((sub.lessons_remaining / sub.lessons_total) * 100));
          const subTotalL = Number(sub.lessons_total) || 0;
          const subVDays = sub.validity_days || ((!Number(sub.is_trial) && (subTotalL === 4 || subTotalL === 8)) ? 30 : 60);
          const subSchedule = Array.isArray(sub.schedule) ? sub.schedule : [];
          const scheduleBadges = subSchedule.length > 0
            ? `<div style="margin-top: 0.55rem; padding-top: 0.5rem; border-top: 1px dashed var(--border-light);">
                 <div style="font-size: 0.6366rem; font-weight: 700; color: var(--gold-800); margin-bottom: 0.35rem;">Independent Weekly Schedule (${subSchedule.length} slot${subSchedule.length > 1 ? 's' : ''}):</div>
                 <div style="display: flex; flex-wrap: wrap; gap: 0.35rem;">
                   ${subSchedule.slice(0, 8).map(sc => `
                     <span style="font-size: 0.6233rem; background: rgba(198,138,40,0.08); border: 1px solid rgba(198,138,40,0.28); border-radius: 6px; padding: 0.16rem 0.45rem; color: var(--charcoal-900); font-weight: 600;">
                       #${sc.lesson_index}: ${sc.day_of_week ? sc.day_of_week.slice(0, 3) + ' ' : ''}${sc.scheduled_date} • ${sc.scheduled_time}${sc.tutor_name ? ` (${sc.tutor_name})` : ''}
                     </span>
                   `).join('')}
                   ${subSchedule.length > 8 ? `<span style="font-size: 0.6233rem; color: var(--text-secondary);">+${subSchedule.length - 8} more</span>` : ''}
                 </div>
               </div>`
            : '';
          return `
            <div style="background: var(--bg-surface, #FFFFFF); border: 1.5px solid var(--gold-300, #E5C378); border-radius: var(--radius-md); padding: 1.15rem; box-shadow: 0 4px 12px rgba(0,0,0,0.03);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                <span class="badge-gold" style="font-size: 0.6366rem; font-weight: 800;">Plan #${idx + 1} • ${subVDays}d Window</span>
                <span class="status-pill accepted" style="font-size: 0.6366rem;">Active</span>
              </div>
              <h5 style="font-size: 0.9666rem; font-weight: 800; color: var(--charcoal-900); margin: 0 0 0.4rem 0;">${sub.plan_name}</h5>
              <div style="display: flex; justify-content: space-between; font-size: 0.7366rem; color: var(--text-secondary); margin-bottom: 0.35rem;">
                <span>Lessons remaining:</span>
                <strong style="color: var(--charcoal-900);">${sub.lessons_remaining} / ${sub.lessons_total}</strong>
              </div>
              <div style="height: 6px; background: rgba(0,0,0,0.06); border-radius: 3px; overflow: hidden; margin-bottom: 0.65rem;">
                <div style="height: 100%; width: ${pct}%; background: var(--gradient-gold); border-radius: 3px;"></div>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.6966rem; color: var(--charcoal-600); border-top: 1px dashed var(--border-light); padding-top: 0.5rem;">
                <span>Expires: ${sub.formatted_expires_at || `${subVDays} days`}</span>
                <span class="badge-gold" style="font-size: 0.6233rem;">${sub.days_remaining}d left</span>
              </div>
              ${scheduleBadges}
            </div>
          `;
        }).join('');
      } else {
        multiPlansWrap.style.display = 'none';
        multiPlansContainer.innerHTML = '';
      }
    }

    // Total Spending
    const spendingEl = document.getElementById('sub-total-spending');
    if (spendingEl) {
      const val = typeof data.totalSpending === 'number' ? data.totalSpending : 0.00;
      spendingEl.textContent = `$${val.toFixed(2)}`;
    }

    // Most-Studied Subjects
    const subjectsList = document.getElementById('sub-most-studied-list');
    if (subjectsList && Array.isArray(data.mostStudiedSubjects)) {
      subjectsList.innerHTML = data.mostStudiedSubjects.map(sub => `
        <div class="sub-subject-item" style="margin-bottom: 0.95rem;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem; font-size: 0.7966rem;">
            <strong style="color: var(--charcoal-900); font-weight: 700;">${sub.subject}</strong>
            <span style="color: var(--gold-600); font-weight: 600; font-size: 0.7366rem;">${sub.session_count} lessons • ${sub.total_hours} hrs</span>
          </div>
          <div style="height: 7px; background: rgba(0,0,0,0.06); border-radius: 4px; overflow: hidden;">
            <div style="height: 100%; width: ${sub.percentage}%; background: var(--gradient-gold); border-radius: 4px;"></div>
          </div>
        </div>
      `).join('');
    }

    // Preferred Tutors
    const tutorsList = document.getElementById('sub-preferred-tutors-list');
    if (tutorsList && Array.isArray(data.preferredTutors)) {
      tutorsList.innerHTML = data.preferredTutors.map(t => `
        <div class="sub-tutor-item" style="display: flex; align-items: center; justify-content: space-between; padding: 0.75rem 0; border-bottom: 1px solid var(--border-light);">
          <div style="display: flex; align-items: center; gap: 0.75rem;">
            <img src="${t.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'}" style="width: 44px; height: 44px; border-radius: 50%; object-fit: cover; border: 2px solid var(--gold-400);" />
            <div>
              <div style="font-weight: 700; color: var(--charcoal-900); font-size: 0.8366rem;">${t.name}</div>
              <div style="font-size: 0.6966rem; color: var(--text-secondary);">${t.subject || 'Faculty'} • $${t.hourly_rate}/hr</div>
            </div>
          </div>
          <button class="btn btn-outline-gold btn-sm" onclick="Tutors.openMessageModal(${t.id})" style="padding: 0.35rem 0.75rem; font-size: 0.6666rem; display: inline-flex; align-items: center; gap: 0.3rem;">${Icons.message(12)} Message</button>
        </div>
      `).join('');
    }

    // Visibility & Limit Enforcement for Free Trial (Strictly 1-Time Use from DB state)
    const isTrialUsed = !!data.trialUsed;
    if (isTrialUsed) {
      this.markLocalTrialUsed(user?.email);
    } else {
      this.clearLocalTrialUsed(user?.email);
    }

    if (data.popularityStats) {
      this.applyPopularityStats(data.popularityStats);
    } else {
      this.fetchPublicPopularityStats();
    }

    this.syncTrialVisibility(isTrialUsed);
  },

  getPlanConfig(packageKey) {
    const tDur = this.trialDuration || 25;
    const plans = {
      'trial': { key: 'trial', name: 'Trial Lesson', lessons: 1, validityDays: 60, validityLabel: '60 Days', duration: tDur, durationLabel: `${tDur}-Min Trial`, isTrial: true, commissionRate: 0.50 },
      'free_trial': { key: 'trial', name: 'Trial Lesson', lessons: 1, validityDays: 60, validityLabel: '60 Days', duration: tDur, durationLabel: `${tDur}-Min Trial`, isTrial: true, commissionRate: 0.50 },
      '4_lessons': { key: '4_lessons', name: '4 Lessons Package', lessons: 4, validityDays: 30, validityLabel: '30 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, commissionRate: 0.30 },
      'scholar': { key: '4_lessons', name: '4 Lessons Package', lessons: 4, validityDays: 30, validityLabel: '30 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, commissionRate: 0.30 },
      '8_lessons': { key: '8_lessons', name: '8 Lessons Package', lessons: 8, validityDays: 30, validityLabel: '30 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, commissionRate: 0.30 },
      'honors': { key: '8_lessons', name: '8 Lessons Package', lessons: 8, validityDays: 30, validityLabel: '30 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, commissionRate: 0.30 },
      'mastery': { key: '8_lessons', name: '8 Lessons Package', lessons: 8, validityDays: 30, validityLabel: '30 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, commissionRate: 0.30 },
      '12_lessons': { key: '12_lessons', name: '12 Lessons Package', lessons: 12, validityDays: 60, validityLabel: '60 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, commissionRate: 0.30 },
      '16_lessons': { key: '16_lessons', name: '16 Lessons Package', lessons: 16, validityDays: 60, validityLabel: '60 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, commissionRate: 0.30 },
      '20_lessons': { key: '20_lessons', name: '20 Lessons Package', lessons: 20, validityDays: 60, validityLabel: '60 Days', duration: 50, durationLabel: '50-Min Class', isTrial: false, isSuggested: true, commissionRate: 0.30 }
    };
    if (typeof AvioraSiteSetup !== 'undefined' && Array.isArray(AvioraSiteSetup.currentPlans)) {
      const dbMatch = AvioraSiteSetup.currentPlans.find(p => p.plan_key === packageKey);
      if (dbMatch) {
        return {
          key: dbMatch.plan_key,
          name: dbMatch.name,
          lessons: Number(dbMatch.lessons_count) || 1,
          validityDays: Number(dbMatch.duration_days) || 30,
          validityLabel: `${Number(dbMatch.duration_days) || 30} Days`,
          duration: dbMatch.is_trial ? tDur : (Number(dbMatch.duration_minutes) || 50),
          durationLabel: dbMatch.is_trial ? `${tDur}-Min Trial` : `${Number(dbMatch.duration_minutes) || 50}-Min Class`,
          isTrial: Boolean(dbMatch.is_trial),
          isSuggested: Boolean(dbMatch.is_suggested),
          commissionRate: Number(dbMatch.commission_rate) || 0.30
        };
      }
    }
    if (plans[packageKey]) return plans[packageKey];

    const match = String(packageKey || '').match(/^(\d+)(_lessons)?$/);
    if (match) {
      const count = Math.max(1, Math.min(30, parseInt(match[1], 10)));
      const validityDays = (count === 4 || count === 8) ? 30 : 60;
      return {
        key: `${count}_lessons`,
        name: `${count} Lessons Package`,
        lessons: count,
        validityDays,
        validityLabel: `${validityDays} Days`,
        duration: 50,
        durationLabel: '50-Min Class',
        isTrial: false,
        isSuggested: count === 20,
        commissionRate: 0.30
      };
    }
    return plans['4_lessons'];
  },

  purchasePlan(planKey) {
    const packageMap = {
      'trial': 'trial',
      'free_trial': 'trial',
      '4_lessons': '4_lessons',
      '8_lessons': '8_lessons',
      '12_lessons': '12_lessons',
      '16_lessons': '16_lessons',
      '20_lessons': '20_lessons',
      'scholar': '4_lessons',
      'honors': '8_lessons',
      'mastery': '8_lessons'
    };
    let packageKey = packageMap[planKey] || planKey || '4_lessons';
    if ((packageKey === 'trial' || packageKey === 'free_trial') && this.isTrialUsed()) {
      showToast('The trial lesson is limited to one use per account and has already been used.', 'warning');
      this.syncTrialVisibility(true);
      packageKey = '4_lessons';
    }
    const planConfig = this.getPlanConfig(packageKey);
    const planName = planConfig ? planConfig.name : 'Subscription Package';

    const user = typeof Auth !== 'undefined' ? Auth.currentUser : null;
    if (!user) {
      sessionStorage.setItem('pending_subscription_plan', packageKey);
      sessionStorage.setItem('pending_subscription_package', packageKey);
      showToast(`Please create an account or log in to enroll in the ${planName}.`, 'info');
      if (typeof Auth !== 'undefined' && Auth.closeModal) {
        Auth.closeModal();
      }
      window.location.hash = '#signup';
      window.scrollTo(0, 0);
      return;
    }

    if (user.role !== 'student') {
      showToast('Please log in with a student account to purchase a subscription.', 'warning');
      return;
    }

    window.location.hash = '#student-subscriptions';
    setTimeout(() => {
      this.openEnrollmentModal(packageKey);
    }, 350);
  },

  buyPackage(packageKey) {
    this.openEnrollmentModal(packageKey);
  },

  getTutorSubjects(tutor) {
    if (!tutor) return ['General Tutoring'];
    let subjs = tutor.subjects;
    if (typeof subjs === 'string') {
      try {
        const parsed = JSON.parse(subjs);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.filter(Boolean);
      } catch (e) {}
      const splitted = subjs.split(',').map(s => s.trim().replace(/^["'\[]+|["'\]]+$/g, '')).filter(Boolean);
      if (splitted.length > 0) return splitted;
    }
    if (Array.isArray(subjs) && subjs.length > 0) {
      return subjs.filter(Boolean);
    }
    return [tutor.subject || 'General Tutoring'];
  },

  distributeSubjectsForLessons(subjects, count = 4) {
    if (!subjects || subjects.length === 0) {
      return Array.from({ length: count }, () => 'General Tutoring');
    }
    const hasAlgebra = subjects.find(s => /algebra/i.test(s));
    const hasCalculus = subjects.find(s => /calculus/i.test(s));
    
    let list = [...subjects];
    if (hasAlgebra && hasCalculus) {
      list = [hasAlgebra, hasCalculus, ...subjects.filter(s => s !== hasAlgebra && s !== hasCalculus)];
    }
    
    return Array.from({ length: count }, (_, i) => list[i % list.length]);
  },

  getTutorSubjectRate(tutor, subjectName) {
    if (!tutor) return 58;
    const baseRate = Number(tutor.hourly_rate) || 58;
    const rates = tutor.subject_rates && typeof tutor.subject_rates === 'object' ? tutor.subject_rates : {};
    if (!subjectName) return baseRate;
    const target = String(subjectName).trim();
    if (rates[target] !== undefined) return Number(rates[target]) || baseRate;
    const lowerTarget = target.toLowerCase();
    for (const [k, v] of Object.entries(rates)) {
      if (k.toLowerCase() === lowerTarget) return Number(v) || baseRate;
    }
    return baseRate;
  },

  updateTutorDisciplines(tutor) {
    const container = document.getElementById('sub-enroll-tutor-disciplines-tags');
    if (!container || !tutor) return;
    const subjects = this.getTutorSubjects(tutor);
    container.innerHTML = subjects.map(s => {
      const sRate = this.getTutorSubjectRate(tutor, s);
      return `
      <span class="badge-gold" style="font-size: 0.6366rem; padding: 0.2rem 0.5rem; background: rgba(198, 138, 40, 0.1); border: 1.5px solid rgba(198, 138, 40, 0.35); font-weight: 700; display: inline-flex; align-items: center; gap: 0.25rem;">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> ${s} ($${sRate}/hr)
      </span>
    `;
    }).join('');
  },

  // OPEN INTERACTIVE SUBSCRIPTION & LESSONS SCHEDULING STUDIO
  async openEnrollmentModal(packageKey = '4_lessons') {
    const user = typeof Auth !== 'undefined' ? Auth.currentUser : null;
    if (user && user.role === 'student') {
      try {
        const res = await API.getStudentSubscription();
        this.data = res;
        this.renderHub(res);
      } catch (e) {}
    }

    if (this.isTrialUsed() && (packageKey === 'trial' || packageKey === 'free_trial')) {
      this.syncTrialVisibility(true);
      showToast('The Trial Lesson is strictly limited to one use per account and has already been used.', 'warning');
      return;
    }
    if (user && user.role === 'student' && this.data) {
      if (Array.isArray(this.data.pendingSubscriptions) && this.data.pendingSubscriptions.length > 0) {
        showToast(`You already have a subscription (${this.data.pendingSubscriptions[0].plan_name}) Pending Admin Approval. Please wait for verification.`, 'warning');
        return;
      }
    }
    if (!user) {
      sessionStorage.setItem('pending_subscription_package', packageKey);
      sessionStorage.setItem('pending_subscription_plan', packageKey);
      const planConfig = this.getPlanConfig(packageKey);
      const planName = planConfig ? planConfig.name : 'Subscription Package';
      showToast(`Please create an account or log in to enroll in the ${planName}.`, 'info');
      if (typeof Auth !== 'undefined' && Auth.closeModal) {
        Auth.closeModal();
      }
      window.location.hash = '#signup';
      window.scrollTo(0, 0);
      return;
    }

    if (user.role !== 'student') {
      showToast('Please log in with a student account to purchase a subscription.', 'warning');
      return;
    }

    const planConfig = this.getPlanConfig(packageKey);
    this.activePackageKey = planConfig.key;
    const lessonCount = planConfig.lessons;
    this.allocatedLessons = lessonCount;

    const modal = document.getElementById('sub-enrollment-modal');
    if (!modal) return;

    // Always reset modal back to Step 1 (Schedule & Summary) on open
    this.showEnrollStep(1);
    this._previousScheduleApplied = false;
    this.previousScheduleData = null;

    // Fetch latest student calendar schedule & previous weekly schedule to enforce conflict prevention & reuse
    try {
      const [calRes, prevSchedRes] = await Promise.all([
        (typeof API !== 'undefined' && API.getStudentScheduleCalendar) ? API.getStudentScheduleCalendar().catch(() => null) : null,
        (typeof API !== 'undefined' && API.getPreviousSubscriptionSchedule) ? API.getPreviousSubscriptionSchedule().catch(() => null) : null
      ]);
      if (calRes) this.studentScheduleData = calRes;
      this.previousScheduleData = prevSchedRes || (this.data && this.data.previousSchedule) || null;
    } catch (e) {
      console.warn('Could not fetch student schedule data:', e);
    }

    // Always fetch latest tutors list so tutor calendar/time-slot changes are reflected live
    try {
      const res = await API.getTutors();
      if (res && Array.isArray(res.tutors) && res.tutors.length > 0) {
        this.allTutors = res.tutors;
      }
    } catch (e) {
      console.warn('Could not fetch tutors list:', e);
      if (typeof Tutors !== 'undefined' && Tutors.allTutors && Tutors.allTutors.length > 0) {
        this.allTutors = Tutors.allTutors;
      }
    }

    const storedTutor = sessionStorage.getItem('preferred_booking_tutor_id');
    const isFromFindTutor = sessionStorage.getItem('booking_tutor_source') === 'find_tutor' && Boolean(storedTutor);
    this.tutorSelectionLocked = isFromFindTutor;

    if (isFromFindTutor && this.allTutors.length > 0) {
      const m = this.allTutors.find(t => t.id == storedTutor || t.user_id == storedTutor);
      if (m) this.selectedTutor = m;
    }

    // Default educator (or sync selectedTutor with fresh tutor object)
    if (this.selectedTutor && this.allTutors.length > 0) {
      this.selectedTutor = this.allTutors.find(t => t.id == this.selectedTutor.id || t.user_id == this.selectedTutor.user_id) || this.allTutors[0];
    } else if (this.allTutors.length > 0) {
      this.selectedTutor = this.allTutors[0];
    }

    // Educator & plan are automatically determined from the student's chosen tutor and package
    this.removeVoucherCode(true);

    // Tutor subjects
    const subjects = this.getTutorSubjects(this.selectedTutor);
    const distributedTopics = this.distributeSubjectsForLessons(subjects, lessonCount);

    // Render educator's accredited discipline badges
    this.updateTutorDisciplines(this.selectedTutor);

    // Adjust UI labels & titles based on plan
    const modalBadge = document.getElementById('sub-enroll-badge');
    const stepTag = document.getElementById('sub-enroll-step-tag');
    const modalTitle = document.getElementById('sub-enroll-modal-title');
    const step2Title = document.getElementById('sub-enroll-step2-title');
    const step2Subtitle = document.getElementById('sub-enroll-step2-subtitle');
    const notesLabel = document.getElementById('sub-enroll-notes-label');
    const durationText = document.getElementById('sub-summary-duration-text');
    const summaryValidityEl = document.getElementById('sub-summary-validity-text');
    const slotDurationBadge = document.getElementById('sub-enroll-slot-duration-badge');
    const tabsGrid = document.getElementById('sub-lesson-tabs-grid');
    const trialDurBox = document.getElementById('sub-trial-duration-box');

    if (trialDurBox) {
      trialDurBox.style.display = planConfig.isTrial ? 'block' : 'none';
    }

    if (modalBadge) modalBadge.textContent = planConfig.isTrial ? 'Trial Session' : 'Plan Enrollment';
    if (stepTag) stepTag.textContent = planConfig.isTrial ? 'Step 1: Duration & Schedule Setup' : `Step 1: Schedule & Review (${lessonCount} Lessons)`;
    if (modalTitle) modalTitle.textContent = planConfig.isTrial ? 'Trial Lesson (25m / 50m) & Tutor Scheduling' : `${planConfig.name} & Tutor Scheduling`;
    
    if (step2Title) {
      step2Title.textContent = planConfig.isTrial 
        ? `2. Select 1 Trial Lesson (${this.trialDuration}-Min): Choose Topic & Respective Date & Time` 
        : `2. Select ${lessonCount} Lessons: Choose Topics & Respective Dates & Times`;
    }
    if (step2Subtitle) {
      step2Subtitle.innerHTML = planConfig.isTrial
        ? `Choose your trial topic using the dropdown below and select a <strong>25-minute or 50-minute</strong> duration above. Click on the lesson card marked <strong>"Needs Schedule"</strong> to open its date &amp; time setup.`
        : `Choose a different topic for each lesson using the dropdown on each card (e.g., <strong>Algebra for Lesson 1</strong>, <strong>Calculus for Lesson 2</strong>). Click on any lesson marked <strong>"Needs Schedule"</strong> to open its date &amp; time setup.`;
    }
    if (notesLabel) {
      notesLabel.textContent = planConfig.isTrial
        ? 'Learning Objectives or Goals for Your Trial Lesson (Optional)'
        : `Learning Objectives or Specific Topics for the ${lessonCount} Lessons (Optional)`;
    }
    if (durationText) {
      durationText.textContent = planConfig.isTrial ? `${this.trialDuration} Minutes (1-on-1 Trial Session)` : '50 Minutes per lesson';
    }
    if (summaryValidityEl) {
      summaryValidityEl.textContent = `${planConfig.validityDays} Days from purchase`;
    }
    const activePlanBadgeEl = document.getElementById('sub-modal-active-plan-badge');
    if (activePlanBadgeEl) {
      activePlanBadgeEl.textContent = planConfig.isTrial
        ? `Trial Lesson (${this.trialDuration}-Min • 60-Day Validity)`
        : `${planConfig.name} (${planConfig.validityDays}-Day Validity)`;
    }
    if (slotDurationBadge) {
      slotDurationBadge.textContent = planConfig.isTrial ? `${this.trialDuration}-Min Trial` : '50-Min Class';
    }

    if (tabsGrid) {
      if (lessonCount === 1) {
        tabsGrid.classList.add('single-card');
      } else {
        tabsGrid.classList.remove('single-card');
      }
    }

    // Initialize lesson setup (using subject-specific rates)
    this.selectedLessons = Array.from({ length: lessonCount }, (_, i) => {
      const subj = distributedTopics[i] || subjects[0] || 'General Tutoring';
      const lessonRate = this.getTutorSubjectRate(this.selectedTutor, subj);
      return {
        index: i,
        label: planConfig.isTrial ? 'Trial Lesson' : `Lesson ${i + 1}`,
        tutor_id: this.selectedTutor?.user_id || this.selectedTutor?.id || 1,
        tutor_name: this.selectedTutor?.name || 'Educator',
        tutor_avatar: this.selectedTutor?.avatar_url || this.selectedTutor?.avatar || '',
        subject: subj,
        hourly_rate: lessonRate,
        scheduled_date: null,
        scheduled_time: null
      };
    });

    this.isSchedulerOpen = false;
    this.activeLessonIndex = -1;
    this.selectedDate = null;
    this.selectedTime = null;

    // Keep date and time setup hidden by default so the interface stays clean and uncluttered
    const schedSection = document.getElementById('sub-scheduling-section');
    if (schedSection) {
      schedSection.style.display = 'none';
    }

    // Render tutor picker (visible when enrolling under Subscription, locked when initiated from Find Tutors)
    this.renderTutorSelector();

    // Update educator preview card
    this.updateTutorPreview(this.selectedTutor);

    // Render lesson tabs
    this.renderLessonTabs();

    // Update dynamic calculations and summary
    this.renderPreviousScheduleBar();
    this.updateSummary();
    this.updateModalPlanSelectorButtons();

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  },

  renderPreviousScheduleBar() {
    const bar = document.getElementById('sub-previous-schedule-bar');
    const btn = document.getElementById('btn-use-previous-schedule');
    const clearBtn = document.getElementById('btn-clear-previous-schedule');
    const summaryEl = document.getElementById('sub-previous-schedule-summary');
    if (!bar || !btn || !summaryEl) return;

    const prev = this.previousScheduleData || (this.data && this.data.previousSchedule) || null;
    const planConfig = this.getPlanConfig(this.activePackageKey);
    if (planConfig && planConfig.isTrial) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';

    if (prev && prev.hasPreviousSchedule && Array.isArray(prev.lessons) && prev.lessons.length > 0) {
      const srcLabel = prev.sourceSubscription ? prev.sourceSubscription.plan_name : 'Previous Booking';
      const pat = prev.weeklyPatternSummary || `${prev.lessons.length} saved slot(s)`;
      const tutorLabel = prev.primaryTutorName ? ` with ${prev.primaryTutorName}` : '';
      const hasAnyShift = prev.lessons.some(l => l.shifted);
      summaryEl.innerHTML = this._previousScheduleApplied
        ? `<span style="color: #047857; font-weight: 700;">✓ Pre-filled from ${srcLabel}${tutorLabel} (${pat}). You may edit any card or switch to different days below.</span>`
        : `Last saved: <strong>${srcLabel}</strong>${tutorLabel} — <strong>${pat}</strong>.${hasAnyShift ? ' Overlapping/past dates auto-advance cleanly onto next open weekly slots.' : ' Click to auto-fill and review or modify before confirming.'}`;
      btn.disabled = false;
      btn.style.opacity = '1';
      btn.style.cursor = 'pointer';
      btn.textContent = this._previousScheduleApplied ? '↻ Re-apply Previous Schedule' : '↻ Use Previous Schedule';
      if (clearBtn) {
        clearBtn.style.display = this._previousScheduleApplied ? 'inline-flex' : 'none';
      }
    } else {
      summaryEl.textContent = 'No prior weekly schedule saved on your account yet. Complete this enrollment to unlock 1-click reuse on future or additional subscriptions.';
      btn.disabled = true;
      btn.style.opacity = '0.55';
      btn.style.cursor = 'not-allowed';
      btn.textContent = '↻ Use Previous Schedule';
      if (clearBtn) clearBtn.style.display = 'none';
    }
  },

  addDaysToYmdClient(dateStr, deltaDays) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  },

  findClientConflictFreeDate(tutorObj, templateDate, timeSlot, usedKeys, minExtraWeeks = 0) {
    const cleanTemplate = String(templateDate || '').split('T')[0].trim();
    const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(cleanTemplate)
      ? cleanTemplate
      : new Date(Date.now() + 86400000).toISOString().slice(0, 10);

    const startTimeStr = String(timeSlot || '09:00').split(/\s*-\s*/)[0].trim();
    const slotHour = parseInt(startTimeStr.split(':')[0], 10);
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const now = Date.now();
    const studentAvailSched = this.studentScheduleData?.availabilitySchedule || {};
    const studentUnavailDates = this.studentScheduleData?.unavailableDates || [];
    const studentOccupiedSlots = this.studentScheduleData?.occupiedSlots || [];
    const studentAppointments = this.studentScheduleData?.appointments || [];

    for (let w = minExtraWeeks; w <= minExtraWeeks + 26; w++) {
      const cand = this.addDaysToYmdClient(baseDate, w * 7);
      if (!cand) continue;
      const parts = cand.split('-').map(Number);
      const dayName = dayNames[new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay()];
      const slotMs = new Date(`${cand}T${startTimeStr.padStart(5, '0')}:00`).getTime();
      if (!isNaN(slotMs) && (slotMs - now) < (3 * 60 * 60 * 1000)) continue;

      const batchKey = `${cand}_${timeSlot}`;
      if (usedKeys.has(batchKey)) continue;

      const isTutorDateOff = tutorObj && typeof Tutors !== 'undefined' && Tutors.isTutorDateOccupied
        ? Tutors.isTutorDateOccupied(tutorObj, cand, dayName)
        : false;
      if (isTutorDateOff) continue;

      const tutorSlotOcc = tutorObj && typeof Tutors !== 'undefined' && Tutors.getTutorSlotOccupancyState && !isNaN(slotHour)
        ? Tutors.getTutorSlotOccupancyState(tutorObj, cand, dayName, slotHour)
        : { occupied: false };
      if (tutorSlotOcc.occupied) continue;

      const isStudentDateOff = studentUnavailDates.includes(cand)
        || (studentAvailSched.date_modes && studentAvailSched.date_modes[cand] === 'unavailable');
      if (isStudentDateOff) continue;

      const isStudentSlotBusy = studentOccupiedSlots.some(o => {
        if (o.time_slot === 'ALL_DAY' && (o.date === cand || (!o.date && o.day_of_week === dayName))) return true;
        const matchesDate = o.date === cand || (!o.date && o.day_of_week === dayName);
        if (!matchesDate) return false;
        const occH = parseInt(String(o.time_slot || '').split(':')[0], 10);
        return occH === slotHour;
      });
      if (isStudentSlotBusy) continue;

      const hasStudentAppt = studentAppointments.some(a => {
        if (a.status !== 'accepted' && a.status !== 'pending') return false;
        const aDate = a.date || a.requested_date;
        if (aDate !== cand) return false;
        const aTime = String(a.time || a.requested_time || '');
        return aTime.includes(startTimeStr) || (!isNaN(slotHour) && aTime.startsWith(String(slotHour).padStart(2, '0')));
      });
      if (hasStudentAppt) continue;

      usedKeys.add(batchKey);
      return { date: cand, shifted: cand !== cleanTemplate };
    }

    return { date: null, shifted: false };
  },

  async usePreviousSchedule() {
    if (!this.previousScheduleData && typeof API !== 'undefined' && API.getPreviousSubscriptionSchedule) {
      try {
        this.previousScheduleData = await API.getPreviousSubscriptionSchedule();
      } catch (e) {}
    }
    const prev = this.previousScheduleData || (this.data && this.data.previousSchedule) || null;
    if (!prev || !prev.hasPreviousSchedule || !Array.isArray(prev.lessons) || prev.lessons.length === 0) {
      showToast('No previous weekly schedule found on your account yet.', 'info');
      return;
    }

    // Match primary tutor if tutor selector is unlocked
    let targetTutor = this.selectedTutor;
    if (!this.tutorSelectionLocked && prev.primaryTutorId && Array.isArray(this.allTutors) && this.allTutors.length > 0) {
      const matchedTutor = this.allTutors.find(t => t.user_id == prev.primaryTutorId || t.id == prev.primaryTutorId);
      if (matchedTutor) {
        targetTutor = matchedTutor;
        this.selectedTutor = matchedTutor;
      }
    }

    const tutorSubjects = this.getTutorSubjects(targetTutor);
    const tplCount = prev.lessons.length;
    const totalNeeded = this.selectedLessons.length;
    const usedKeys = new Set();
    let shiftedCount = 0;

    // Preserve same tutor or resolve matching subject/rate per lesson slot
    this.selectedLessons = Array.from({ length: totalNeeded }, (_, i) => {
      const tpl = prev.lessons[i % tplCount];
      let resolvedTutor = targetTutor;
      if (!this.tutorSelectionLocked && tpl.tutor_id && Array.isArray(this.allTutors)) {
        const slotTutor = this.allTutors.find(t => t.user_id == tpl.tutor_id || t.id == tpl.tutor_id);
        if (slotTutor) resolvedTutor = slotTutor;
      }

      const rSubjs = this.getTutorSubjects(resolvedTutor);
      const exactSubjMatch = rSubjs.find(s => s.toLowerCase() === String(tpl.subject || '').toLowerCase());
      const finalSubj = exactSubjMatch || rSubjs[i % rSubjs.length] || tutorSubjects[0] || 'General Tutoring';
      const lessonRate = this.getTutorSubjectRate(resolvedTutor, finalSubj);

      let chosenDate = tpl.scheduled_date;
      let wasShifted = Boolean(tpl.shifted);
      if (i >= tplCount || this.tutorSelectionLocked || usedKeys.has(`${chosenDate}_${tpl.scheduled_time}`)) {
        const weekCycle = Math.floor(i / tplCount);
        const resolved = this.findClientConflictFreeDate(resolvedTutor, tpl.scheduled_date, tpl.scheduled_time, usedKeys, weekCycle);
        chosenDate = resolved.date;
        wasShifted = wasShifted || resolved.shifted;
      } else {
        usedKeys.add(`${chosenDate}_${tpl.scheduled_time}`);
      }
      if (wasShifted && chosenDate) shiftedCount++;

      return {
        index: i,
        label: this.allocatedLessons === 1 ? 'Trial Lesson' : `Lesson ${i + 1}`,
        tutor_id: resolvedTutor?.user_id || resolvedTutor?.id || tpl.tutor_id,
        tutor_name: resolvedTutor?.name || tpl.tutor_name || 'Educator',
        tutor_avatar: resolvedTutor?.avatar_url || resolvedTutor?.avatar || '',
        subject: finalSubj,
        hourly_rate: lessonRate,
        scheduled_date: chosenDate,
        scheduled_time: chosenDate ? tpl.scheduled_time : null
      };
    });

    const notesInput = document.getElementById('sub-enroll-notes');
    if (notesInput && !notesInput.value.trim() && prev.notes) {
      notesInput.value = prev.notes;
    }

    this._previousScheduleApplied = true;
    this.closeScheduler();
    this.renderTutorSelector();
    this.updateTutorPreview(this.selectedTutor);
    this.updateTutorDisciplines(this.selectedTutor);
    this.renderPreviousScheduleBar();
    this.renderLessonTabs();
    this.updateSummary();

    showToast(
      shiftedCount > 0
        ? `Previous weekly schedule loaded (${prev.weeklyPatternSummary}). Existing conflicting/past dates were auto-shifted to the next open weekly slots — review or edit any card before confirming.`
        : `Previous weekly schedule loaded (${prev.weeklyPatternSummary}). Review or modify any lesson card before confirming.`,
      'success'
    );
  },

  clearPreviousSchedule() {
    this._previousScheduleApplied = false;
    this.selectedLessons.forEach(l => {
      l.scheduled_date = null;
      l.scheduled_time = null;
    });
    this.selectedDate = null;
    this.selectedTime = null;
    this.closeScheduler();
    this.renderPreviousScheduleBar();
    this.renderLessonTabs();
    this.updateSummary();
    showToast('Schedule cleared. Pick your own custom days and times for this subscription.', 'info');
  },

  renderTutorSelector() {
    const selectorWrap = document.getElementById('sub-enroll-tutor-selector-wrap');
    const selectEl = document.getElementById('sub-enroll-tutor-select');
    const titleEl = document.getElementById('sub-enroll-tutor-section-title');
    const subtitleEl = document.getElementById('sub-enroll-tutor-section-subtitle');
    const lockedBadge = document.getElementById('sub-enroll-tutor-locked-badge');

    const isLocked = Boolean(this.tutorSelectionLocked);
    if (titleEl) {
      titleEl.textContent = isLocked ? '1. Assigned Faculty Educator' : '1. Choose Your Tutor';
    }
    if (subtitleEl) {
      subtitleEl.textContent = isLocked
        ? 'Associated from the tutor profile you clicked on Find Tutors • pick topic per lesson below'
        : 'Choose your preferred faculty educator • pick topic per lesson below';
    }
    if (lockedBadge) {
      lockedBadge.style.display = isLocked ? 'inline-flex' : 'none';
    }
    if (selectorWrap) {
      selectorWrap.style.display = isLocked ? 'none' : 'block';
    }
    if (selectEl && Array.isArray(this.allTutors) && this.allTutors.length > 0) {
      selectEl.innerHTML = this.allTutors.map(t => {
        const specialty = t.headline || (Array.isArray(t.subjects) ? t.subjects[0] : t.subject) || 'Faculty Specialist';
        const fmtRate = (typeof AvioraCurrency !== 'undefined')
          ? AvioraCurrency.formatTutorRate(t.hourly_rate || 58, t, { perHour: true })
          : `$${Number(t.hourly_rate || 58).toFixed(2)}/hr`;
        return `<option value="${t.id}">${t.name} — ${specialty} (${fmtRate})</option>`;
      }).join('');
      if (this.selectedTutor && this.selectedTutor.id !== undefined) {
        selectEl.value = String(this.selectedTutor.id);
      }
      selectEl.disabled = isLocked;
    }
  },

  closeEnrollmentModal() {
    this.closeScheduler();
    const modal = document.getElementById('sub-enrollment-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    }
  },

  updateTutorPreview(tutor) {
    if (!tutor) return;
    const avatarEl = document.getElementById('sub-enroll-tutor-avatar');
    const nameEl = document.getElementById('sub-enroll-tutor-name');
    const headlineEl = document.getElementById('sub-enroll-tutor-headline');
    const ratingEl = document.getElementById('sub-enroll-tutor-rating');
    const rateEl = document.getElementById('sub-enroll-tutor-rate-display');
    const selectEl = document.getElementById('sub-enroll-tutor-select');

    if (avatarEl) avatarEl.src = tutor.avatar_url || tutor.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';
    if (nameEl) nameEl.textContent = tutor.name;
    if (headlineEl) headlineEl.textContent = tutor.headline || tutor.subject || 'Verified Faculty Specialist';
    if (ratingEl) ratingEl.innerHTML = `<span style="display: inline-flex; align-items: center; gap: 0.25rem;">${Icons.star(13)} ${tutor.rating ? Number(tutor.rating).toFixed(1) : '5.0'} (${tutor.reviews_count || 42})</span>`;
    if (rateEl) {
      rateEl.textContent = (typeof AvioraCurrency !== 'undefined')
        ? AvioraCurrency.formatTutorRate(tutor.hourly_rate || 58, tutor, { perHour: true })
        : `$${Number(tutor.hourly_rate || 58).toFixed(2)} / hr`;
    }
    if (selectEl && tutor.id !== undefined) {
      selectEl.value = String(tutor.id);
    }
  },

  onTutorSelected(tutorId) {
    if (this.tutorSelectionLocked) return;
    const tutor = this.allTutors.find(t => t.id == tutorId || t.user_id == tutorId) || this.allTutors[0];
    if (!tutor) return;
    this.selectedTutor = tutor;

    this.updateTutorPreview(tutor);
    this.updateTutorDisciplines(tutor);

    const subjects = this.getTutorSubjects(tutor);
    const distributedTopics = this.distributeSubjectsForLessons(subjects, this.selectedLessons.length);

    // Apply this tutor & subject-specific rate to all lessons in the plan (resetting stale schedule slots)
    const tutorIdToSet = tutor.user_id || tutor.id;
    this.selectedLessons.forEach((l, idx) => {
      const subj = distributedTopics[idx] || subjects[0] || 'General Tutoring';
      l.tutor_id = tutorIdToSet;
      l.tutor_name = tutor.name;
      l.tutor_avatar = tutor.avatar_url || tutor.avatar;
      l.subject = subj;
      l.hourly_rate = this.getTutorSubjectRate(tutor, subj);
      l.scheduled_date = null;
      l.scheduled_time = null;
    });

    this.selectedDate = null;
    this.selectedTime = null;
    if (this.isSchedulerOpen && this.activeLessonIndex >= 0) {
      this.updateActiveLessonBanner();
      this.syncActiveLessonCalendar();
    }
    this.renderLessonTabs();
    this.updateSummary();
  },

  onApplySubjectToAll(subj) {
    if (!subj) return;
    const newRate = this.getTutorSubjectRate(this.selectedTutor, subj);
    this.selectedLessons.forEach(l => {
      l.subject = subj;
      l.hourly_rate = newRate;
    });
    if (this.isSchedulerOpen && this.activeLessonIndex >= 0) {
      this.updateActiveLessonBanner();
    }
    this.renderLessonTabs();
    this.updateSummary();
  },

  onSubjectSelected(subj) {
    this.onApplySubjectToAll(subj);
  },

  setLessonSubject(lessonIdx, subject) {
    if (lessonIdx < 0 || lessonIdx >= this.selectedLessons.length) return;
    
    if (subject === '__custom__') {
      const current = this.selectedLessons[lessonIdx].subject;
      const customTopic = window.prompt(`Enter custom topic/subject for Lesson ${lessonIdx + 1}:`, current || '');
      if (!customTopic || !customTopic.trim()) {
        this.renderLessonTabs();
        return;
      }
      subject = customTopic.trim();
    }

    this.selectedLessons[lessonIdx].subject = subject;
    this.selectedLessons[lessonIdx].hourly_rate = this.getTutorSubjectRate(this.selectedTutor, subject);
    if (this.isSchedulerOpen && this.activeLessonIndex === lessonIdx) {
      this.updateActiveLessonBanner();
    }
    this.renderLessonTabs();
    this.updateSummary();
    showToast(`Lesson ${lessonIdx + 1} topic set to "${subject}" ($${this.selectedLessons[lessonIdx].hourly_rate.toFixed(2)}/hr)`, 'info');
  },

  onActiveLessonSubjectChanged(subject) {
    this.setLessonSubject(this.activeLessonIndex, subject);
  },

  updateActiveLessonBanner() {
    const lesson = this.selectedLessons[this.activeLessonIndex];
    if (!lesson) return;

    const planConfig = this.getPlanConfig(this.activePackageKey);
    const totalCount = this.selectedLessons.length;

    const badgeEl = document.getElementById('sub-active-lesson-badge');
    const titleEl = document.getElementById('sub-active-lesson-title');
    const rateTagEl = document.getElementById('sub-active-lesson-rate-tag');
    const subjectSelectEl = document.getElementById('sub-active-lesson-subject-select');
    const durationBadgeEl = document.getElementById('sub-enroll-slot-duration-badge');

    if (badgeEl) {
      badgeEl.textContent = totalCount === 1 ? `Trial Lesson (${this.trialDuration}-Min)` : `Lesson ${this.activeLessonIndex + 1} of ${totalCount}`;
    }
    if (titleEl) {
      if (lesson.scheduled_date && lesson.scheduled_time) {
        titleEl.textContent = `Scheduled: ${lesson.scheduled_date} at ${lesson.scheduled_time} (${lesson.tutor_name} — ${lesson.subject})`;
      } else {
        titleEl.textContent = `Select Date & Time for ${lesson.subject} with ${lesson.tutor_name}`;
      }
    }
    const fmtRate = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(lesson.hourly_rate, this.selectedTutor) : '$' + Number(lesson.hourly_rate).toFixed(2);
    if (rateTagEl) {
      rateTagEl.textContent = planConfig.isTrial ? `${fmtRate} (${this.trialDuration}-Min Trial)` : `${fmtRate} / session`;
    }
    if (durationBadgeEl) {
      durationBadgeEl.textContent = planConfig.isTrial ? `${this.trialDuration}-Min Trial` : '50-Min Class';
    }

    if (subjectSelectEl) {
      const subjects = this.getTutorSubjects(this.selectedTutor);
      const allOptions = subjects.includes(lesson.subject) ? subjects : [lesson.subject, ...subjects];
      subjectSelectEl.innerHTML = `
        ${allOptions.map(s => `<option value="${s}" ${s === lesson.subject ? 'selected' : ''}>${s}</option>`).join('')}
        <option value="__custom__">Custom Topic...</option>
      `;
      subjectSelectEl.value = lesson.subject;
    }
  },

  renderLessonTabs() {
    const grid = document.getElementById('sub-lesson-tabs-grid');
    if (!grid) return;

    const planConfig = this.getPlanConfig(this.activePackageKey);
    const subjects = this.getTutorSubjects(this.selectedTutor);
    const totalCount = this.selectedLessons.length;

    grid.innerHTML = this.selectedLessons.map((l, idx) => {
      const isActive = this.isSchedulerOpen && idx === this.activeLessonIndex;
      const isScheduled = !!(l.scheduled_date && l.scheduled_time);
      const allOptions = subjects.includes(l.subject) ? subjects : [l.subject, ...subjects];
      const lessonLabel = totalCount === 1 ? `Trial Lesson (${this.trialDuration}-Min)` : `Lesson ${idx + 1}`;

      return `
        <div class="sub-lesson-card ${isActive ? 'active' : ''}" onclick="StudentSub.openLessonScheduler(${idx})" title="${isScheduled ? 'Click to change schedule for ' + lessonLabel : 'Click to schedule ' + lessonLabel}">
          <div class="lesson-card-header-row">
            <span class="lesson-card-num-badge">${lessonLabel}</span>
            <span class="lesson-card-status-badge ${isScheduled ? 'status-scheduled' : 'status-pending'}">
              ${isScheduled 
                ? '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> Scheduled' 
                : 'Needs Schedule'}
            </span>
          </div>

          <div style="min-width: 0;">
            <div class="lesson-card-tutor-name" title="${l.tutor_name}">${l.tutor_name}</div>
            
            <div class="lesson-card-subject-picker" onclick="event.stopPropagation()">
              <div class="lesson-card-subject-label">
                <span>Topic:</span>
                <span class="lesson-card-subject-hint">Choose subject</span>
              </div>
              <select class="lesson-card-subject-select" onchange="StudentSub.setLessonSubject(${idx}, this.value)" title="Choose topic for ${lessonLabel}">
                ${allOptions.map(s => `<option value="${s}" ${s === l.subject ? 'selected' : ''}>${s}</option>`).join('')}
                <option value="__custom__">Custom Topic...</option>
              </select>
            </div>

            ${planConfig.isTrial 
              ? `<div class="lesson-card-rate-pill" style="background: rgba(198, 138, 40, 0.12); color: var(--gold-800); border-color: rgba(198, 138, 40, 0.35); font-weight: 700;">${(typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(l.hourly_rate, this.selectedTutor) : '$' + Number(l.hourly_rate).toFixed(2)} / ${this.trialDuration} min (Trial)</div>`
              : `<div class="lesson-card-rate-pill">${(typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(l.hourly_rate, this.selectedTutor) : '$' + Number(l.hourly_rate).toFixed(2)} / 50 min</div>`}
          </div>

          <div class="lesson-card-datetime ${isScheduled ? 'is-scheduled' : ''}">
            ${isScheduled
              ? `<div style="display: flex; align-items: center; gap: 0.25rem;"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><rect width="18" height="18" x="3" y="4" rx="2" ry="2"></rect><line x1="16" x2="16" y1="2" y2="6"></line><line x1="8" x2="8" y1="2" y2="6"></line><line x1="3" x2="21" y1="10" y2="10"></line></svg> <span>${l.scheduled_date}</span></div><div class="lesson-card-time-sub" style="font-size: 0.6233rem; color: #047857; margin-top: 0.1rem; font-weight: 700;">${l.scheduled_time} (Click to change)</div>`
              : 'Click to schedule'}
          </div>
        </div>
      `;
    }).join('');
  },

  setActiveLesson(idx) {
    this.openLessonScheduler(idx);
  },

  openLessonScheduler(idx) {
    if (idx < 0 || idx >= this.selectedLessons.length) return;
    this.activeLessonIndex = idx;
    this.isSchedulerOpen = true;

    const schedSection = document.getElementById('sub-scheduling-section');
    if (schedSection) {
      schedSection.style.display = 'block';
    }

    const lesson = this.selectedLessons[idx];
    this.selectedDate = lesson.scheduled_date;
    this.selectedTime = lesson.scheduled_time;

    if (lesson.scheduled_date) {
      const parts = lesson.scheduled_date.split('-');
      if (parts.length === 3) {
        this.calYear = parseInt(parts[0], 10);
        this.calMonth = parseInt(parts[1], 10) - 1;
      }
    }

    this.updateActiveLessonBanner();
    this.renderLessonTabs();
    this.syncActiveLessonCalendar();

    if (schedSection) {
      schedSection.scrollIntoView({ behavior: 'instant', block: 'nearest' });
    }
  },

  closeScheduler() {
    this.isSchedulerOpen = false;
    this.activeLessonIndex = -1;
    const schedSection = document.getElementById('sub-scheduling-section');
    if (schedSection) {
      schedSection.style.display = 'none';
    }
    this.renderLessonTabs();
  },

  syncActiveLessonCalendar() {
    const lesson = this.selectedLessons[this.activeLessonIndex];
    if (!lesson) return;

    const tutor = this.allTutors.find(t => t.user_id == lesson.tutor_id || t.id == lesson.tutor_id) || this.selectedTutor;
    if (tutor) this.selectedTutor = tutor;

    this.renderCalendar();

    if (lesson.scheduled_date) {
      this.selectCalendarDate(lesson.scheduled_date);
    } else {
      const label = document.getElementById('sub-enroll-selected-date-label');
      if (label) label.textContent = 'Please click an available date on the calendar';
      const slotsContainer = document.getElementById('sub-enroll-slots-container');
      if (slotsContainer) {
        slotsContainer.innerHTML = '<div style="color: var(--charcoal-500); font-size: 0.7666rem; grid-column: 1 / -1; padding: 0.5rem 0;">Click an available date marked above to view open 50-min class slots.</div>';
      }
    }
  },

  prevCalMonth() {
    this.calMonth--;
    if (this.calMonth < 0) {
      this.calMonth = 11;
      this.calYear--;
    }
    this.renderCalendar();
  },

  nextCalMonth() {
    this.calMonth++;
    if (this.calMonth > 11) {
      this.calMonth = 0;
      this.calYear++;
    }
    this.renderCalendar();
  },

  renderCalendar() {
    const grid = document.getElementById('sub-cal-days-grid');
    const label = document.getElementById('sub-cal-month-label');
    if (!grid) return;

    const monthDate = new Date(this.calYear, this.calMonth, 1);
    if (label) {
      label.textContent = monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }

    grid.innerHTML = '';
    const firstDayIndex = monthDate.getDay();
    const daysInMonth = new Date(this.calYear, this.calMonth + 1, 0).getDate();

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    // Blank cells before month starts
    for (let i = 0; i < firstDayIndex; i++) {
      const blank = document.createElement('div');
      blank.className = 'cal-day-cell other-month';
      grid.appendChild(blank);
    }

    // Days in current month
    for (let day = 1; day <= daysInMonth; day++) {
      const cellDate = new Date(this.calYear, this.calMonth, day);
      const cellTime = cellDate.getTime();
      const dayOfWeekName = dayNames[cellDate.getDay()];
      const isPast = cellTime < todayMidnight;
      const isToday = cellTime === todayMidnight;

      const dateStr = `${this.calYear}-${String(this.calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isSelected = this.selectedDate === dateStr;
      const isTutorOccupied = !isPast && typeof Tutors !== 'undefined' && Tutors.isTutorDateOccupied(this.selectedTutor, dateStr, dayOfWeekName);
      
      const studentUnavailDates = this.studentScheduleData?.unavailableDates || [];
      const studentAvailSched = this.studentScheduleData?.availabilitySchedule || {};
      const isStudentOccupied = !isPast && (studentUnavailDates.includes(dateStr) || (studentAvailSched.date_modes && studentAvailSched.date_modes[dateStr] === 'unavailable'));
      const isDateOccupied = isTutorOccupied || isStudentOccupied;

      const blocks = typeof Tutors !== 'undefined'
        ? Tutors.getTutorDateBlocks(this.selectedTutor, dateStr, dayOfWeekName)
        : ((this.selectedTutor?.availability_schedule || {})[dayOfWeekName] || []);
      const hasTutorSchedule = !isDateOccupied && blocks.length > 0;
      const isAvailable = !isPast && hasTutorSchedule;

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cal-day-cell';

      if (isToday) cell.classList.add('is-today');

      if (isDateOccupied) {
        cell.classList.add('date-occupied');
        if (isSelected) cell.classList.add('selected');
        cell.title = isStudentOccupied 
          ? 'Not Available — You marked this date as unavailable on your student calendar'
          : 'Not Available / Date Occupied — Tutor marked this date as unavailable';
        cell.innerHTML = `<span>${day}</span><span class="cal-occupied-tag">${isStudentOccupied ? 'Busy' : 'Unavail'}</span>`;
        cell.addEventListener('click', () => {
          this.selectCalendarDate(dateStr);
        });
      } else if (!isAvailable) {
        cell.textContent = day;
        cell.classList.add('disabled');
        cell.disabled = true;
      } else {
        cell.textContent = day;
        cell.classList.add('available');
        if (isSelected) cell.classList.add('selected');

        cell.addEventListener('click', () => {
          this.selectCalendarDate(dateStr);
        });
      }

      grid.appendChild(cell);
    }
  },

  selectCalendarDate(dateStr) {
    this.selectedDate = dateStr;
    const currentLesson = this.selectedLessons[this.activeLessonIndex];
    this.selectedTime = (currentLesson && currentLesson.scheduled_date === dateStr) ? currentLesson.scheduled_time : null;

    this.renderCalendar();

    const parsedDate = new Date(dateStr + 'T00:00:00');
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayName = dayNames[parsedDate.getDay()];
    const dateFormatted = parsedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

    const label = document.getElementById('sub-enroll-selected-date-label');
    const slotsContainer = document.getElementById('sub-enroll-slots-container');

    const isTutorOccupied = typeof Tutors !== 'undefined' && Tutors.isTutorDateOccupied(this.selectedTutor, dateStr, dayName);
    const studentUnavailDates = this.studentScheduleData?.unavailableDates || [];
    const studentAvailSched = this.studentScheduleData?.availabilitySchedule || {};
    const isStudentDateOccupied = studentUnavailDates.includes(dateStr) || (studentAvailSched.date_modes && studentAvailSched.date_modes[dateStr] === 'unavailable');
    const isDateOccupied = isTutorOccupied || isStudentDateOccupied;

    if (isDateOccupied) {
      if (label) label.innerHTML = `<span style="color: #DC2626; font-weight: 700; display: inline-flex; align-items: center; gap: 0.35rem;">${Icons.ban(13)} ${dateFormatted} — Not Available / Date Occupied</span>`;
      if (slotsContainer) {
        const reasonMsg = isStudentDateOccupied
          ? `You have marked <strong>${dateFormatted}</strong> as unavailable on your student calendar.`
          : `${this.selectedTutor?.name || 'This tutor'} has marked <strong>${dateFormatted}</strong> as unavailable.`;
        slotsContainer.innerHTML = `
          <div class="student-date-occupied-notice" style="grid-column: 1 / -1; background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: var(--radius-md); padding: 0.9rem 1rem; color: #B91C1C; font-size: 0.7566rem; display: flex; align-items: center; gap: 0.6rem;">
            <span style="display: flex; align-items: center; color: #DC2626;">${Icons.ban(18)}</span>
            <div>
              <strong>Not Available / Date Occupied:</strong> ${reasonMsg} Please select another available date on the calendar.
            </div>
          </div>
        `;
      }
      return;
    }

    const planConfig = this.getPlanConfig(this.activePackageKey);
    const durationMins = planConfig.isTrial ? (this.trialDuration || 25) : 50;
    const blocks = typeof Tutors !== 'undefined'
      ? Tutors.getTutorDateBlocks(this.selectedTutor, dateStr, dayName)
      : ((this.selectedTutor?.availability_schedule || {})[dayName] || ['09:00 - 12:00', '14:00 - 17:00']);
    const sched = this.selectedTutor?.availability_schedule || {};
    const dateMode = (sched.date_modes && sched.date_modes[dateStr]) || (sched.day_modes && sched.day_modes[dayName]) || null;

    const studentCountry = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getViewerCountry === 'function')
      ? AvioraGeo.getViewerCountry()
      : ((typeof Profile !== 'undefined' && Profile.userPreferences?.country) || 'United States');
    const studentTz = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getViewerTimezone === 'function')
      ? AvioraGeo.getViewerTimezone()
      : ((typeof Profile !== 'undefined' && Profile.userPreferences?.timezone) || 'America/New_York');
    const tutorCountry = this.selectedTutor?.country || 'United States';
    const tutorTz = this.selectedTutor?.timezone || (typeof AvioraGeo !== 'undefined' ? AvioraGeo.getDefaultTimezone(tutorCountry) : 'America/New_York');
    const isCrossTz = studentTz !== tutorTz;

    const convertedBlocks = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.formatTimeRangeForViewer === 'function')
      ? blocks.map(b => AvioraGeo.formatTimeRangeForViewer(dateStr, b, tutorTz, studentTz))
      : blocks;
    const modeLabel = dateMode === 'all_day' ? ' • Available All Day' : (convertedBlocks.length > 0 ? ` • ${convertedBlocks.join(', ')}` : '');
    if (label) label.textContent = `${dateFormatted}${modeLabel}`;

    let slots = [];
    if (typeof AvioraGeo !== 'undefined') {
      const converted = AvioraGeo.getConvertedSlotsForStudent(dateStr, this.selectedTutor, studentTz, durationMins);
      slots = converted.map(c => ({
        start: c.studentStart,
        end: c.studentEnd,
        key: c.studentKey,
        hour: c.studentHour,
        tutorDate: c.tutorDate,
        tutorDayName: c.tutorDayName,
        tutorTime: c.tutorTime,
        tutorStart: c.tutorStart,
        tutorEnd: c.tutorEnd,
        tutorHour: c.tutorHour,
        rawUtc: c.rawUtc
      }));
    } else {
      blocks.forEach(b => {
        const parts = String(b).split('-').map(s => s.trim());
        if (parts.length === 2) {
          const startH = parseInt(parts[0].split(':')[0], 10);
          const endH = parseInt(parts[1].split(':')[0], 10);
          for (let h = startH; h < endH; h++) {
            const slotStart = `${String(h).padStart(2, '0')}:00`;
            const slotEnd = `${String(h).padStart(2, '0')}:${durationMins}`;
            slots.push({
              start: slotStart,
              end: slotEnd,
              key: `${slotStart} - ${slotEnd}`,
              hour: h,
              tutorDate: dateStr,
              tutorDayName: dayName,
              tutorTime: `${slotStart} - ${slotEnd}`,
              tutorHour: h
            });
          }
        }
      });
    }

    if (!slotsContainer) return;

    if (slots.length === 0) {
      slotsContainer.innerHTML = '<div style="color: var(--charcoal-500); font-size: 0.7666rem; grid-column: 1 / -1; padding: 0.5rem 0;">No slots available on this day.</div>';
      return;
    }

    slotsContainer.innerHTML = '';

    if (isCrossTz && typeof AvioraGeo !== 'undefined') {
      const sFlag = AvioraGeo.getCountryFlag(studentCountry);
      const sAbbr = AvioraGeo.getTimezoneAbbr(studentTz);
      const tFlag = AvioraGeo.getCountryFlag(tutorCountry);
      const tAbbr = AvioraGeo.getTimezoneAbbr(tutorTz);
      const tzNotice = document.createElement('div');
      tzNotice.className = 'tz-conversion-alert';
      tzNotice.style.cssText = 'grid-column: 1 / -1; margin-bottom: 0.65rem; padding: 0.5rem 0.8rem; background: rgba(198, 138, 40, 0.08); border: 1px solid rgba(198, 138, 40, 0.25); border-radius: 6px; font-size: 0.7166rem; color: var(--gold-800); display: flex; align-items: center; gap: 0.45rem;';
      tzNotice.innerHTML = `<span>🌐</span><span><strong>Automatic Timezone Conversion:</strong> Showing available slots in your local time (${sFlag} ${sAbbr}) converted from educator's local schedule (${tFlag} ${tAbbr}).</span>`;
      slotsContainer.appendChild(tzNotice);
    }

    const now = Date.now();

    slots.forEach(slot => {
      const slotDateTime = slot.rawUtc || new Date(`${dateStr}T${slot.start}:00`).getTime();
      const isUnder3Hours = (slotDateTime - now) < (3 * 60 * 60 * 1000);
      const occState = typeof Tutors !== 'undefined'
        ? Tutors.getTutorSlotOccupancyState(this.selectedTutor, slot.tutorDate || dateStr, slot.tutorDayName || dayName, slot.tutorHour ?? slot.hour)
        : { occupied: false };

      // Student occupied slot check
      const studentOccupiedSlots = this.studentScheduleData?.occupiedSlots || [];
      const isStudentSlotOccupied = studentOccupiedSlots.some(o => {
        if (o.time_slot === 'ALL_DAY' && (o.date === dateStr || (!o.date && o.day_of_week === dayName))) return true;
        const matchesDate = o.date === dateStr || (!o.date && o.day_of_week === dayName);
        if (!matchesDate) return false;
        const occH = parseInt(o.time_slot.split(':')[0], 10);
        return occH === slot.hour;
      });

      // Student existing appointment conflict check
      const studentAppointments = this.studentScheduleData?.appointments || [];
      const studentBookedClass = studentAppointments.find(a => {
        if (a.status !== 'accepted' && a.status !== 'pending') return false;
        const aDate = a.date || a.requested_date;
        if (aDate !== dateStr) return false;
        const aTime = a.time || a.requested_time || '';
        const m = String(aTime).match(/(\d{1,2}):\d{2}(?:\s*-\s*\d{1,2}:\d{2})?\s*(AM|PM)?/i);
        if (m) {
          let ah = parseInt(m[1], 10);
          const ampm = m[2] ? m[2].toUpperCase() : null;
          if (ampm === 'PM' && ah < 12) ah += 12;
          if (ampm === 'AM' && ah === 12) ah = 0;
          return ah === slot.hour;
        }
        return aTime.includes(slot.start) || aTime.startsWith(String(slot.hour).padStart(2, '0'));
      });

      // Intra-batch lesson conflict (another lesson in this current plan)
      const anotherLessonConflict = this.selectedLessons.some((l, idx) => {
        return idx !== this.activeLessonIndex && l.scheduled_date === dateStr && (l.scheduled_time === slot.key || (l.scheduled_time && l.scheduled_time.startsWith(slot.start)));
      });

      const isConflict = occState.occupied || isStudentSlotOccupied || !!studentBookedClass || anotherLessonConflict;

      const h = slot.hour;
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      const displayLabel = `${String(h12).padStart(2, '0')}:00 - ${String(h12).padStart(2, '0')}:${durationMins} ${ampm}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'booking-slot-btn';

      const isCurrentSelected = (this.selectedTime === slot.key);
      if (isCurrentSelected && !isConflict) {
        btn.classList.add('selected');
      }

      if (occState.occupied) {
        btn.disabled = true;
        btn.classList.add('disabled', 'slot-occupied');
        btn.title = `${occState.reason || 'Unavailable'} — Tutor is unavailable at this time`;
        btn.innerHTML = `<span>${displayLabel}</span><span style="display:inline-flex;align-items:center;gap:0.2rem;font-size:0.6233rem;color:#EF4444;font-weight:700;">${Icons.ban(10)} ${occState.reason || 'Tutor Busy'}</span>`;
      } else if (isStudentSlotOccupied) {
        btn.disabled = true;
        btn.classList.add('disabled', 'slot-occupied');
        btn.title = 'You marked this time slot as unavailable on your student calendar';
        btn.innerHTML = `<span>${displayLabel}</span><span style="display:inline-flex;align-items:center;gap:0.2rem;font-size:0.6233rem;color:#DC2626;font-weight:700;">${Icons.ban(10)} My Schedule Busy</span>`;
      } else if (studentBookedClass) {
        btn.disabled = true;
        btn.classList.add('disabled', 'slot-occupied');
        btn.title = `You already have a class scheduled (${studentBookedClass.subject} with ${studentBookedClass.tutor_name || 'Educator'}) at this time`;
        btn.innerHTML = `<span>${displayLabel}</span><span style="display:inline-flex;align-items:center;gap:0.2rem;font-size:0.6233rem;color:#DC2626;font-weight:700;">${Icons.calendar(10)} Booked Class</span>`;
      } else if (anotherLessonConflict) {
        btn.disabled = true;
        btn.classList.add('disabled', 'slot-occupied');
        btn.title = 'Another lesson in this package is already scheduled for this date and time';
        btn.innerHTML = `<span>${displayLabel}</span><span style="display:inline-flex;align-items:center;gap:0.2rem;font-size:0.6233rem;color:#D97706;font-weight:700;">${Icons.hourglass(10)} Selected in Plan</span>`;
      } else if (isUnder3Hours) {
        btn.disabled = true;
        btn.classList.add('disabled');
        btn.title = 'Requires minimum 3 hours advance notice';
        btn.innerHTML = `<span>${displayLabel}</span>`;
      } else {
        btn.innerHTML = `<span>${displayLabel}</span>`;
        btn.addEventListener('click', () => {
          document.querySelectorAll('#sub-enroll-slots-container .booking-slot-btn').forEach(b => b.classList.remove('selected'));
          btn.classList.add('selected');
          this.selectedTime = slot.key;

          // Save date & time to active lesson
          this.selectedLessons[this.activeLessonIndex].scheduled_date = this.selectedDate;
          this.selectedLessons[this.activeLessonIndex].scheduled_time = slot.key;

          this.renderLessonTabs();
          this.updateSummary();

          // Check for next unscheduled lesson to auto advance
          const totalCount = this.selectedLessons.length;
          const nextUnscheduled = this.selectedLessons.findIndex((l, i) => i > this.activeLessonIndex && (!l.scheduled_date || !l.scheduled_time));
          const anyUnscheduled = nextUnscheduled !== -1 
            ? nextUnscheduled 
            : this.selectedLessons.findIndex(l => !l.scheduled_date || !l.scheduled_time);

          if (anyUnscheduled !== -1) {
            showToast(`Lesson ${this.activeLessonIndex + 1} scheduled for ${dateStr} (${slot.key})! Next: pick Lesson ${anyUnscheduled + 1}.`, 'info');
            setTimeout(() => {
              this.setActiveLesson(anyUnscheduled);
            }, 300);
          } else {
            showToast(totalCount === 1 ? `Trial lesson scheduled for ${dateStr} (${slot.key})!` : `All ${totalCount} lessons scheduled!`, 'success');
            const titleEl = document.getElementById('sub-active-lesson-title');
            if (titleEl) {
              const currentLesson = this.selectedLessons[this.activeLessonIndex];
              titleEl.textContent = `Scheduled: ${dateStr} at ${slot.key} (${currentLesson.tutor_name} — ${currentLesson.subject})`;
            }
          }
        });
      }

      slotsContainer.appendChild(btn);
    });
  },

  onVoucherInputChanged() {
    const input = document.getElementById('sub-voucher-code-input');
    const statusEl = document.getElementById('sub-voucher-status-msg');
    const val = input ? input.value.trim().toUpperCase() : '';
    if (this.appliedVoucher && val !== this.appliedVoucher.code.toUpperCase()) {
      this.appliedVoucher = null;
      const badge = document.getElementById('sub-voucher-badge');
      const removeBtn = document.getElementById('btn-remove-voucher');
      if (badge) badge.style.display = 'none';
      if (removeBtn) removeBtn.style.display = 'none';
      this.updateSummary();
    }
    if (!val && statusEl) {
      statusEl.style.display = 'none';
      statusEl.textContent = '';
    }
  },

  async applyVoucherCode() {
    const input = document.getElementById('sub-voucher-code-input');
    const applyBtn = document.getElementById('btn-apply-voucher');
    const removeBtn = document.getElementById('btn-remove-voucher');
    const badge = document.getElementById('sub-voucher-badge');
    const statusEl = document.getElementById('sub-voucher-status-msg');

    const rawCode = input ? input.value.trim() : '';
    if (!rawCode) {
      this.appliedVoucher = null;
      if (badge) badge.style.display = 'none';
      if (removeBtn) removeBtn.style.display = 'none';
      if (statusEl) {
        statusEl.style.display = 'block';
        statusEl.style.color = '#DC2626';
        statusEl.textContent = 'Please enter a voucher code to apply.';
      }
      this.updateSummary();
      return false;
    }

    try {
      if (applyBtn) {
        applyBtn.disabled = true;
        applyBtn.textContent = 'Checking...';
      }

      const res = await API.validateVoucher(rawCode);
      const isFixed = res && res.valid && res.discount_type === 'fixed';
      const pct = res && res.valid ? Math.max(0, Math.min(100, Number(res.discount_percent) || 0)) : 0;
      const fixedAmt = res && res.valid ? Math.max(0, Number(res.converted_discount_amount ?? res.discount_amount) || 0) : 0;
      if (res && res.valid && ((isFixed && fixedAmt > 0) || (!isFixed && pct > 0))) {
        const currSym = res.billing_currency_symbol || res.currency_symbol || '₱';
        this.appliedVoucher = {
          code: res.code,
          discount_type: isFixed ? 'fixed' : 'percent',
          discount_amount: fixedAmt,
          raw_discount_amount: Number(res.discount_amount) || fixedAmt,
          currency_code: res.currency_code || 'PHP',
          currency_symbol: currSym,
          discount_percent: pct,
          description: res.description || (isFixed ? `${currSym}${fixedAmt} Discount Voucher` : `${pct}% Discount Voucher`)
        };
        if (input) {
          input.value = res.code;
          input.readOnly = true;
        }
        const badgeLabel = isFixed
          ? `${currSym}${fixedAmt.toLocaleString()} Off (${res.code})`
          : `${pct}% Off (${res.code})`;
        if (badge) {
          badge.textContent = badgeLabel;
          badge.style.display = 'inline-block';
        }
        if (applyBtn) applyBtn.style.display = 'none';
        if (removeBtn) removeBtn.style.display = 'inline-flex';
        if (statusEl) {
          statusEl.style.display = 'block';
          statusEl.style.color = '#059669';
          statusEl.style.fontWeight = '600';
          statusEl.textContent = res.message || 'Voucher successfully applied! Your billing has been discounted.';
        }
        showToast(res.message || `Voucher "${res.code}" applied!`, 'success');
        this.updateSummary();
        return true;
      }

      this.appliedVoucher = null;
      if (badge) badge.style.display = 'none';
      if (statusEl) {
        statusEl.style.display = 'block';
        statusEl.style.color = '#DC2626';
        statusEl.textContent = res?.error || 'Incorrect voucher code. No discount applied.';
      }
      this.updateSummary();
      return false;
    } catch (err) {
      this.appliedVoucher = null;
      if (badge) badge.style.display = 'none';
      if (statusEl) {
        statusEl.style.display = 'block';
        statusEl.style.color = '#DC2626';
        statusEl.style.fontWeight = '600';
        statusEl.textContent = err.message || 'Incorrect voucher code. Please check the code and try again.';
      }
      showToast(err.message || 'Incorrect voucher code.', 'error');
      this.updateSummary();
      return false;
    } finally {
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = 'Apply Code';
      }
    }
  },

  removeVoucherCode(silent = false) {
    this.appliedVoucher = null;
    const input = document.getElementById('sub-voucher-code-input');
    const applyBtn = document.getElementById('btn-apply-voucher');
    const removeBtn = document.getElementById('btn-remove-voucher');
    const badge = document.getElementById('sub-voucher-badge');
    const statusEl = document.getElementById('sub-voucher-status-msg');

    if (input) {
      input.value = '';
      input.readOnly = false;
    }
    if (applyBtn) {
      applyBtn.style.display = 'inline-flex';
      applyBtn.disabled = false;
      applyBtn.textContent = 'Apply Code';
    }
    if (removeBtn) removeBtn.style.display = 'none';
    if (badge) badge.style.display = 'none';
    if (statusEl) {
      statusEl.style.display = 'none';
      statusEl.textContent = '';
    }
    if (!silent) {
      showToast('Voucher removed.', 'info');
    }
    if (Array.isArray(this.selectedLessons) && this.selectedLessons.length > 0) {
      this.updateSummary();
    }
  },

  updateSummary() {
    const planConfig = this.getPlanConfig(this.activePackageKey);
    const totalCount = this.selectedLessons.length;
    const subtotalCost = Math.round(this.selectedLessons.reduce((sum, l) => sum + (Number(l.hourly_rate) || 0), 0) * 100) / 100;
    const isFixedVoucher = this.appliedVoucher && this.appliedVoucher.discount_type === 'fixed';
    const discountPercent = this.appliedVoucher ? Math.max(0, Math.min(100, Number(this.appliedVoucher.discount_percent) || 0)) : 0;
    const discountAmount = this.appliedVoucher
      ? (isFixedVoucher
          ? Math.min(subtotalCost, Math.max(0, Math.round((Number(this.appliedVoucher.discount_amount) || 0) * 100) / 100))
          : Math.min(subtotalCost, Math.round((subtotalCost * (discountPercent / 100)) * 100) / 100))
      : 0;
    const totalCost = Math.max(0, Math.round((subtotalCost - discountAmount) * 100) / 100);

    const scheduledLessons = this.selectedLessons.filter(l => l.scheduled_date && l.scheduled_time);
    const scheduledCount = scheduledLessons.length;
    const isComplete = scheduledCount === totalCount;
    const fmtAmount = (amt) => (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(amt, this.selectedTutor) : '$' + Number(amt || 0).toFixed(2);

    // Progress badge
    const progressTag = document.getElementById('sub-enroll-lessons-progress-tag');
    if (progressTag) {
      progressTag.textContent = `${scheduledCount} of ${totalCount} Scheduled`;
      if (isComplete) {
        progressTag.style.background = '#10B981';
        progressTag.style.color = '#FFFFFF';
      } else {
        progressTag.style.background = 'rgba(198, 138, 40, 0.15)';
        progressTag.style.color = 'var(--gold-800)';
      }
    }

    // Itemized lesson breakdown list
    const breakdownList = document.getElementById('sub-lessons-breakdown-list');
    if (breakdownList) {
      breakdownList.innerHTML = this.selectedLessons.map((l, i) => {
        const isSet = !!(l.scheduled_date && l.scheduled_time);
        const lessonTitle = totalCount === 1 ? `Trial Lesson (${this.trialDuration}-Min): ${l.subject}` : `Lesson ${i + 1}: ${l.subject}`;
        return `
          <div class="sub-lesson-breakdown-row">
            <div>
              <div style="font-weight: 700; color: var(--charcoal-950);">
                ${lessonTitle}
              </div>
              <div style="font-size: 0.6766rem; color: var(--text-secondary); margin-top: 0.1rem;">
                Faculty: <strong>${l.tutor_name}</strong> • 
                ${isSet 
                  ? `<span style="color: #059669; font-weight: 600; display: inline-flex; align-items: center; gap: 0.25rem;">${Icons.calendar(12)} ${l.scheduled_date} at ${l.scheduled_time}</span>` 
                  : `<span style="color: #D97706; font-weight: 600;">Not scheduled yet</span>`}
              </div>
            </div>
            <div style="text-align: right;">
              ${isSet 
                ? `<span style="font-size: 0.8666rem; font-weight: 800; color: var(--gold-700); font-family: var(--font-heading);">${fmtAmount(l.hourly_rate)}</span>` 
                : `<span style="font-size: 0.6966rem; font-weight: 600; color: var(--text-secondary);">Rate: ${fmtAmount(l.hourly_rate)}/hr</span>`}
            </div>
          </div>
        `;
      }).join('');
    }

    // Subtotal & Voucher Discount rows
    const subtotalRow = document.getElementById('sub-summary-subtotal-row');
    const subtotalText = document.getElementById('sub-summary-subtotal-text');
    const discountRow = document.getElementById('sub-summary-discount-row');
    const discountLabel = document.getElementById('sub-summary-discount-label');
    const discountText = document.getElementById('sub-summary-discount-text');

    if (subtotalRow && discountRow) {
      if (isComplete && this.appliedVoucher && discountAmount > 0) {
        subtotalRow.style.display = 'flex';
        if (subtotalText) subtotalText.textContent = fmtAmount(subtotalCost);
        discountRow.style.display = 'flex';
        if (discountLabel) {
          discountLabel.textContent = isFixedVoucher
            ? `Voucher Discount (${this.appliedVoucher.code}):`
            : `Voucher Discount (${discountPercent}% — ${this.appliedVoucher.code}):`;
        }
        if (discountText) discountText.textContent = `-${fmtAmount(discountAmount)}`;
      } else {
        subtotalRow.style.display = 'none';
        discountRow.style.display = 'none';
      }
    }

    // Total text at bottom of summary: visible ONLY once all lessons are completely set up
    const summaryAmountEl = document.getElementById('sub-summary-amount-text');
    if (summaryAmountEl) {
      if (isComplete) {
        summaryAmountEl.textContent = fmtAmount(totalCost);
        summaryAmountEl.style.fontSize = '1.3166rem';
        summaryAmountEl.style.color = 'var(--gold-700)';
      } else {
        summaryAmountEl.innerHTML = `<span style="font-size: 0.8966rem; color: #D97706; font-weight: 700;">Pending Setup (${scheduledCount}/${totalCount})</span>`;
      }
    }

    const calcFormulaEl = document.getElementById('sub-summary-calc-formula');
    if (calcFormulaEl) {
      if (isComplete) {
        const voucherSuffix = (this.appliedVoucher && discountAmount > 0)
          ? (isFixedVoucher ? ` — -${fmtAmount(discountAmount)} (${this.appliedVoucher.code})` : ` — ${discountPercent}% off (${this.appliedVoucher.code})`)
          : '';
        if (planConfig.isTrial) {
          const trialTutorName = this.selectedLessons[0]?.tutor_name || this.selectedTutor?.name || 'Educator';
          calcFormulaEl.textContent = `1-on-1 ${this.trialDuration}-Minute Trial Session with ${trialTutorName} (${fmtAmount(subtotalCost)}${voucherSuffix})`;
        } else {
          calcFormulaEl.textContent = `Sum of ${totalCount} lessons: ${this.selectedLessons.map((l, idx) => `Lesson ${idx + 1} (${fmtAmount(l.hourly_rate)})`).join(' + ')}${voucherSuffix}`;
        }
      } else {
        calcFormulaEl.textContent = `The total amount to be paid will be visible once all ${totalCount} lesson${totalCount > 1 ? 's are' : ' is'} scheduled.`;
      }
    }

    // Submit button
    const submitBtn = document.getElementById('btn-sub-enroll-submit');
    const btnLabel = document.getElementById('sub-enroll-btn-label');
    if (submitBtn) {
      if (isComplete) {
        submitBtn.disabled = false;
        if (btnLabel) {
          btnLabel.textContent = planConfig.isTrial 
            ? `Continue to Payment Step (${this.trialDuration}-Min Trial • ${fmtAmount(totalCost)})` 
            : `Continue to Payment Step (${totalCount} Lessons • ${fmtAmount(totalCost)})`;
        }
      } else {
        submitBtn.disabled = true;
        if (btnLabel) {
          btnLabel.textContent = `Please Schedule All ${totalCount} Lesson${totalCount > 1 ? 's' : ''} to View Total (${scheduledCount}/${totalCount} Scheduled)`;
        }
      }
    }
  },

  showEnrollStep(step) {
    const step1El = document.getElementById('sub-step-schedule');
    const step2El = document.getElementById('sub-step-payment');
    const stepTag = document.getElementById('sub-enroll-step-tag');
    const titleEl = document.getElementById('sub-enroll-modal-title');
    if (step === 2) {
      if (step1El) step1El.style.display = 'none';
      if (step2El) step2El.style.display = 'block';
      if (stepTag) stepTag.textContent = 'Step 2 of 2: Complete Payment & Upload Proof';
      if (titleEl) titleEl.textContent = 'Complete Payment & Upload Proof';
      const inlineBox = document.getElementById('sub-paypal-inline-container');
      if (inlineBox && !inlineBox.innerHTML.trim() && typeof AvioraPayments !== 'undefined' && AvioraPayments.activeInvoiceId) {
        AvioraPayments.renderStudentCheckout('sub-paypal-inline-container');
      }
      const bodyEl = step2El && step2El.closest('.modal-body');
      if (bodyEl) bodyEl.scrollTop = 0;
    } else {
      if (step1El) step1El.style.display = 'block';
      if (step2El) step2El.style.display = 'none';
      if (stepTag) stepTag.textContent = 'Step 1 of 2: Tutor & Schedule Selection';
      if (titleEl) titleEl.textContent = 'Subscription Enrollment & Tutor Scheduling';
    }
  },

  async confirmEnrollment() {
    const totalCount = this.selectedLessons.length;
    const unscheduled = this.selectedLessons.filter(l => !l.scheduled_date || !l.scheduled_time);
    if (unscheduled.length > 0) {
      showToast(`Please select respective dates and times for all ${totalCount} lesson${totalCount > 1 ? 's' : ''} before proceeding.`, 'warning');
      const firstMissing = this.selectedLessons.findIndex(l => !l.scheduled_date || !l.scheduled_time);
      if (firstMissing !== -1) this.setActiveLesson(firstMissing);
      return;
    }

    // If student typed a voucher code without pressing Apply yet, verify it first
    const voucherInput = document.getElementById('sub-voucher-code-input');
    const rawVoucher = voucherInput ? voucherInput.value.trim() : '';
    if (rawVoucher && (!this.appliedVoucher || rawVoucher.toUpperCase() !== this.appliedVoucher.code.toUpperCase())) {
      const ok = await this.applyVoucherCode();
      if (!ok) {
        if (voucherInput) voucherInput.focus();
        return;
      }
    }

    const planConfig = this.getPlanConfig(this.activePackageKey);
    const notesInput = document.getElementById('sub-enroll-notes');
    const notes = notesInput ? notesInput.value.trim() : '';
    const subtotalCost = Math.round(this.selectedLessons.reduce((sum, l) => sum + (Number(l.hourly_rate) || 0), 0) * 100) / 100;
    const isFixedVoucher = this.appliedVoucher && this.appliedVoucher.discount_type === 'fixed';
    const discountPercent = this.appliedVoucher ? Math.max(0, Math.min(100, Number(this.appliedVoucher.discount_percent) || 0)) : 0;
    const discountAmount = this.appliedVoucher
      ? (isFixedVoucher
          ? Math.min(subtotalCost, Math.max(0, Math.round((Number(this.appliedVoucher.discount_amount) || 0) * 100) / 100))
          : Math.min(subtotalCost, Math.round((subtotalCost * (discountPercent / 100)) * 100) / 100))
      : 0;
    const totalCost = Math.max(0, Math.round((subtotalCost - discountAmount) * 100) / 100);

    const submitBtn = document.getElementById('btn-sub-enroll-submit');
    const originalText = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<span>Processing Enrollment &amp; Reserving ${totalCount} Lesson${totalCount > 1 ? 's' : ''}...</span>`;
    }

    try {
      const resolvedStudentTz = (typeof AvioraGeo !== 'undefined' && AvioraGeo.getViewerTimezone)
        ? AvioraGeo.getViewerTimezone()
        : ((typeof Intl !== 'undefined' && Intl.DateTimeFormat) ? Intl.DateTimeFormat().resolvedOptions().timeZone : null);
      const payload = {
        package_key: this.activePackageKey,
        trial_duration: planConfig.isTrial ? (this.trialDuration || 25) : 50,
        voucher_code: this.appliedVoucher ? this.appliedVoucher.code : null,
        total_amount: totalCost,
        student_timezone: resolvedStudentTz,
        lessons: this.selectedLessons.map(l => ({
          lesson_number: l.index + 1,
          tutor_id: l.tutor_id,
          tutor_name: l.tutor_name,
          subject: l.subject,
          scheduled_date: l.scheduled_date,
          scheduled_time: l.scheduled_time,
          student_timezone: resolvedStudentTz,
          hourly_rate: l.hourly_rate
        })),
        notes: notes
      };

      if (totalCost > 0 && typeof AvioraPayments !== 'undefined' && AvioraPayments.startInlinePaymentFlow) {
        await AvioraPayments.startInlinePaymentFlow({
          containerId: 'sub-paypal-inline-container',
          invoicePayload: {
            item_type: planConfig.isTrial ? 'trial_lesson' : 'subscription_package',
            ...payload
          }
        });
        this.showEnrollStep(2);
        return;
      }

      const res = await API.purchaseSubscription(payload);
      if (res && res.popularityStats) {
        this.applyPopularityStats(res.popularityStats);
      }
      if (res && (res.trialUsed || (res.isTrial && res.subscriptionStatus === 'active'))) {
        this.markLocalTrialUsed(Auth?.currentUser?.email);
        this.syncTrialVisibility(true);
      }
      showToast(res.message, res?.pendingApproval ? 'info' : 'success');

      this.closeEnrollmentModal();
      await this.loadSubscriptionHub();

      // Refresh student dashboard, billing summary, tutors banner, and requests if loaded
      if (typeof Student !== 'undefined' && Student.loadDashboard) {
        Student.loadDashboard();
      }
      if (typeof AvioraPayments !== 'undefined' && AvioraPayments.renderStudentDashboardBillingSummary) {
        AvioraPayments.renderStudentDashboardBillingSummary();
      }
      if (typeof Tutors !== 'undefined' && Tutors.renderTutorsSubBanner) {
        Tutors.renderTutorsSubBanner();
      }

    } catch (err) {
      showToast(err.message || 'Failed to process enrollment.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
      }
    }
  },

  resetState() {
    this.data = null;
    this.selectedTutor = null;
    this.tutorSelectionLocked = false;
    this.previousScheduleData = null;
    this._previousScheduleApplied = false;
    sessionStorage.removeItem('preferred_booking_tutor_id');
    sessionStorage.removeItem('booking_tutor_source');
    this.removeVoucherCode(true);
    this.syncTrialVisibility(false);
  }
};
