/**
 * AVIORA EDUCATION - TUTOR DIRECTORY & BOOKING LOGIC
 */

const Tutors = {
  allTutors: [],
  selectedTutor: null,
  activeSubjectFilter: 'all',
  currentChatTutor: null,
  currentChatTutorOnline: false,
  messengerPollInterval: null,

  updateMessengerTutorStatus(isOnline) {
    this.currentChatTutorOnline = !!isOnline;
    const dot = document.querySelector('.messenger-status-dot');
    const indicator = document.querySelector('.messenger-status-indicator');
    if (dot) {
      dot.style.backgroundColor = isOnline ? '#10B981' : '#9CA3AF';
      dot.style.boxShadow = isOnline ? '0 0 0 2px #FFFFFF, 0 0 8px rgba(16, 185, 129, 0.6)' : '0 0 0 2px #FFFFFF';
      dot.title = isOnline ? 'Active now' : 'Offline';
    }
    if (indicator) {
      indicator.innerHTML = isOnline ? '● Active now' : '○ Offline';
      indicator.style.color = isOnline ? '#059669' : '#6B7280';
    }
  },

  async init() {
    this.setupEventListeners();
    await this.fetchTutors();
  },

  setupEventListeners() {
    // Search input with debounce
    const searchInput = document.getElementById('tutor-search-input');
    if (searchInput) {
      let timeout = null;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          this.applyFilters();
        }, 300);
      });
    }

    // Filter controls
    const gradeFilter = document.getElementById('tutor-grade-filter');
    if (gradeFilter) {
      gradeFilter.addEventListener('change', () => this.applyFilters());
    }

    const sortFilter = document.getElementById('tutor-sort-filter');
    if (sortFilter) {
      sortFilter.addEventListener('change', () => this.applyFilters());
    }

    const subjectFilter = document.getElementById('tutor-subject-filter');
    if (subjectFilter) {
      subjectFilter.addEventListener('change', () => {
        this.activeSubjectFilter = subjectFilter.value || 'all';
        this.applyFilters();
      });
    }

    const maxRateFilter = document.getElementById('tutor-rate-filter');
    if (maxRateFilter) {
      maxRateFilter.addEventListener('change', () => this.applyFilters());
    }

    // Subject Pills click
    document.querySelectorAll('.subject-pill-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.subject-pill-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.activeSubjectFilter = btn.dataset.subject || 'all';
        this.applyFilters();
      });
    });

    // Close Modals
    const profileModalClose = document.getElementById('tutor-profile-modal-close');
    if (profileModalClose) {
      profileModalClose.addEventListener('click', () => this.closeProfileModal());
    }

    const profileOverlay = document.getElementById('tutor-profile-modal');
    if (profileOverlay) {
      profileOverlay.addEventListener('click', (e) => {
        if (e.target === profileOverlay) this.closeProfileModal();
      });
    }

    // Tutor Messenger Event Listeners
    this.setupMessengerListeners();

    const requestModalClose = document.getElementById('booking-modal-close');
    if (requestModalClose) {
      requestModalClose.addEventListener('click', () => this.closeBookingModal());
    }

    const requestOverlay = document.getElementById('booking-modal');
    if (requestOverlay) {
      requestOverlay.addEventListener('click', (e) => {
        if (e.target === requestOverlay) this.closeBookingModal();
      });
    }

    // Calendar Navigation
    const prevMonthBtn = document.getElementById('cal-prev-month');
    if (prevMonthBtn) {
      prevMonthBtn.addEventListener('click', () => {
        this.calMonth--;
        if (this.calMonth < 0) {
          this.calMonth = 11;
          this.calYear--;
        }
        this.renderCalendar();
      });
    }

    const nextMonthBtn = document.getElementById('cal-next-month');
    if (nextMonthBtn) {
      nextMonthBtn.addEventListener('click', () => {
        this.calMonth++;
        if (this.calMonth > 11) {
          this.calMonth = 0;
          this.calYear++;
        }
        this.renderCalendar();
      });
    }

    // Step 1 -> Step 2
    const gotoPayBtn = document.getElementById('btn-goto-payment');
    if (gotoPayBtn) {
      gotoPayBtn.addEventListener('click', () => this.goToPaymentStep());
    }

    // Step 2 -> Step 1
    const backBtn = document.getElementById('btn-back-to-calendar');
    if (backBtn) {
      backBtn.addEventListener('click', () => this.showStep(1));
    }

    // Payment Method Selections
    const paySubCard = document.getElementById('pay-method-sub-card');
    if (paySubCard) {
      paySubCard.addEventListener('click', () => {
        if (!this.studentSubscription || this.studentSubscription.lessons_remaining <= 0) return;
        const opt = document.getElementById('pay-opt-subscription');
        if (opt) opt.checked = true;
        this.selectPaymentMethod('subscription');
      });
    }

    // Confirm Payment & Booking
    const confirmPayBtn = document.getElementById('btn-confirm-payment');
    if (confirmPayBtn) {
      confirmPayBtn.addEventListener('click', () => this.handlePaymentSubmit());
    }
  },

  getTutorActiveSubjects(tutor) {
    if (!tutor || !Array.isArray(tutor.subjects)) return [];
    try {
      const keys = [
        tutor.user_id ? `aviora_deleted_subjects_${tutor.user_id}` : null,
        tutor.id ? `aviora_deleted_subjects_${tutor.id}` : null,
        tutor.email ? `aviora_deleted_subjects_${tutor.email.toLowerCase()}` : null
      ].filter(Boolean);
      for (const k of keys) {
        const raw = localStorage.getItem(k);
        if (raw) {
          const deleted = JSON.parse(raw);
          if (Array.isArray(deleted) && deleted.length > 0) {
            const lowerDeleted = deleted.map(s => String(s || '').trim().toLowerCase());
            return tutor.subjects.filter(s => !lowerDeleted.includes(String(s || '').trim().toLowerCase()));
          }
        }
      }
      return tutor.subjects;
    } catch (e) {
      return tutor.subjects;
    }
  },

  async fetchTutors() {
    try {
      const data = await API.getTutors();
      this.allTutors = (data.tutors || []).map(t => ({
        ...t,
        subjects: this.getTutorActiveSubjects(t)
      }));

      // Dynamically sync all qualified subjects to the subject filter dropdown
      const subjectFilterEl = document.getElementById('tutor-subject-filter');
      if (subjectFilterEl) {
        const prevSelected = subjectFilterEl.value || 'all';
        const uniqueSubjects = [...new Set(this.allTutors.flatMap(t => t.subjects || []))].filter(Boolean);
        subjectFilterEl.innerHTML = '<option value="all">All Subjects</option>';
        uniqueSubjects.forEach(s => {
          const opt = document.createElement('option');
          opt.value = s;
          opt.textContent = s;
          subjectFilterEl.appendChild(opt);
        });
        subjectFilterEl.value = Array.from(subjectFilterEl.options).some(o => o.value === prevSelected) ? prevSelected : 'all';
      }

      this.renderFeaturedTutors();
      this.renderDirectoryTutors(this.allTutors);
      await this.renderTutorsSubBanner();
    } catch (err) {
      console.error('Failed to load tutors:', err);
      const container = document.getElementById('tutors-directory-grid');
      const countBadge = document.getElementById('tutor-count-badge');
      if (countBadge) countBadge.style.display = 'none';
      if (container) {
        container.innerHTML = `
          <div class="empty-state" style="grid-column: 1 / -1;">
            <p class="empty-desc">Unable to load tutors at this time. Please try refreshing the page.</p>
          </div>
        `;
      }
    }
  },

  async applyFilters() {
    const searchVal = document.getElementById('tutor-search-input')?.value.trim() || '';
    const gradeVal = document.getElementById('tutor-grade-filter')?.value || 'all';
    const subjectFilterEl = document.getElementById('tutor-subject-filter');
    if (subjectFilterEl && this.activeSubjectFilter && this.activeSubjectFilter !== 'all' && subjectFilterEl.value !== this.activeSubjectFilter) {
      subjectFilterEl.value = this.activeSubjectFilter;
    }
    const subjectVal = subjectFilterEl?.value || this.activeSubjectFilter || 'all';
    const sortVal = document.getElementById('tutor-sort-filter')?.value || 'featured';
    const rateVal = document.getElementById('tutor-rate-filter')?.value || '';

    let params = new URLSearchParams();
    if (searchVal) params.append('q', searchVal);
    if (subjectVal && subjectVal !== 'all') params.append('subject', subjectVal);
    if (gradeVal && gradeVal !== 'all') params.append('grade', gradeVal);
    if (rateVal) params.append('max_rate', rateVal);
    if (sortVal) params.append('sort', sortVal);

    try {
      const data = await API.getTutors(params.toString());
      this.renderDirectoryTutors(data.tutors || []);
    } catch (err) {
      console.error('Filter error:', err);
    }
  },

  renderFeaturedTutors() {
    const container = document.getElementById('featured-tutors-grid');
    if (!container) return;

    const realTutors = Array.isArray(this.allTutors) ? this.allTutors : [];
    const featured = realTutors.filter(t => t.is_featured === 1).slice(0, 3);
    const displayTutors = featured.length > 0 ? featured : realTutors.slice(0, 3);

    const demoNoticeId = 'featured-tutors-demo-notice';
    let demoNotice = document.getElementById(demoNoticeId);
    const sectionHeader = container.parentElement ? container.parentElement.querySelector('.section-header') : null;
    if (!demoNotice && sectionHeader) {
      demoNotice = document.createElement('div');
      demoNotice.id = demoNoticeId;
      demoNotice.style.cssText = 'margin-top: 0.65rem;';
      sectionHeader.appendChild(demoNotice);
    }

    if (displayTutors.length > 0) {
      if (demoNotice) {
        demoNotice.innerHTML = '';
        demoNotice.style.display = 'none';
      }
      container.innerHTML = displayTutors.map(t => this.createTutorCardHtml(t)).join('');
      this.attachCardEventListeners(container);
      if (typeof AvioraGeo !== 'undefined') AvioraGeo.updateLiveClocks();
      return;
    }

    if (demoNotice) {
      demoNotice.innerHTML = `<span class="demo-content-pill">DEMO CONTENT ONLY — Automatically replaced once verified tutors are approved</span>`;
      demoNotice.style.display = 'block';
    }

    const demoTutors = [
      {
        name: 'Dr. Elena Vance',
        headline: 'Applied Mathematics & AP Calculus BC Specialist',
        subjects: ['AP Calculus BC', 'Multivariable Calculus', 'Linear Algebra'],
        rating: 5.0,
        reviews_count: 42,
        country: 'United States',
        bio: 'Demo faculty profile showcasing 1-on-1 university-level quantitative mentorship.',
        hourly_rate: 48
      },
      {
        name: 'Dr. Julian Morales',
        headline: 'Organic Chemistry & Pre-Med Faculty Mentor',
        subjects: ['Organic Chemistry', 'Biochemistry', 'MCAT Science'],
        rating: 5.0,
        reviews_count: 37,
        country: 'United States',
        bio: 'Demo faculty profile showcasing diagnostic chemistry and pre-med instruction.',
        hourly_rate: 52
      },
      {
        name: 'Aaliyah Chen',
        headline: 'Computer Science, Python & AI Algorithms Coach',
        subjects: ['Python', 'AP Computer Science', 'Data Structures'],
        rating: 5.0,
        reviews_count: 29,
        country: 'Canada',
        bio: 'Demo faculty profile showcasing project-based software engineering mentorship.',
        hourly_rate: 45
      }
    ];

    container.innerHTML = demoTutors.map(d => `
      <div class="tutor-card" style="position: relative; background: #FFFFFF; border: 1px solid rgba(198, 138, 40, 0.28); border-radius: 14px; padding: 1.25rem; display: flex; flex-direction: column; justify-content: space-between; gap: 0.85rem;">
        <div>
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.65rem;">
            <span class="demo-content-pill">DEMO CONTENT</span>
            <span style="font-size: 0.72rem; color: #6B7280; font-weight: 600;">${d.country}</span>
          </div>
          <h3 style="margin: 0 0 0.25rem 0; font-size: 1.05rem; color: #1F2937;">${d.name}</h3>
          <p style="margin: 0 0 0.65rem 0; font-size: 0.78rem; color: #9A6B16; font-weight: 700;">${d.headline}</p>
          <p style="margin: 0 0 0.75rem 0; font-size: 0.78rem; color: #4B5563; line-height: 1.5;">${d.bio}</p>
          <div style="display: flex; flex-wrap: wrap; gap: 0.35rem;">
            ${d.subjects.map(s => `<span style="font-size: 0.68rem; padding: 0.2rem 0.5rem; border-radius: 999px; background: #FAF7F2; border: 1px solid rgba(198, 138, 40, 0.25); color: #6B4E16; font-weight: 600;">${s}</span>`).join('')}
          </div>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 0.75rem; border-top: 1px solid rgba(198, 138, 40, 0.14);">
          <span style="font-size: 0.82rem; font-weight: 800; color: #1F2937;">Demo Preview</span>
          <a href="#tutors" class="btn btn-outline-gold btn-sm">Browse Tutors</a>
        </div>
      </div>
    `).join('');
  },

  renderDirectoryTutors(tutors) {
    const container = document.getElementById('tutors-directory-grid');
    const countBadge = document.getElementById('tutor-count-badge');
    if (!container) return;

    if (countBadge) {
      if (tutors && tutors.length > 0) {
        countBadge.textContent = `${tutors.length} Verified Tutors Available`;
        countBadge.style.display = 'inline-block';
      } else {
        countBadge.style.display = 'none';
      }
    }

    if (tutors.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon">${Icons.search(36)}</div>
          <h3 class="empty-title">No Tutors Match Your Filters</h3>
          <p class="empty-desc">Try clearing or adjusting your search terms, grade levels, or subject filters.</p>
          <button class="btn btn-outline-gold btn-sm" onclick="Tutors.resetFilters()">Reset All Filters</button>
        </div>
      `;
      return;
    }

    container.innerHTML = tutors.map(t => this.createTutorCardHtml(t)).join('');
    this.attachCardEventListeners(container);
  },

  resetFilters() {
    const searchInput = document.getElementById('tutor-search-input');
    const gradeFilter = document.getElementById('tutor-grade-filter');
    const subjectFilter = document.getElementById('tutor-subject-filter');
    const sortFilter = document.getElementById('tutor-sort-filter');
    const rateFilter = document.getElementById('tutor-rate-filter');

    if (searchInput) searchInput.value = '';
    if (gradeFilter) gradeFilter.selectedIndex = 0;
    if (subjectFilter) subjectFilter.selectedIndex = 0;
    if (sortFilter) sortFilter.selectedIndex = 0;
    if (rateFilter) rateFilter.selectedIndex = 0;

    document.querySelectorAll('.subject-pill-btn').forEach(b => b.classList.remove('active'));
    document.querySelector('.subject-pill-btn[data-subject="all"]')?.classList.add('active');
    this.activeSubjectFilter = 'all';

    this.applyFilters();
  },

  getTutorSubjectRate(tutor, subjectName) {
    if (!tutor) return 45;
    const baseRate = Number(tutor.hourly_rate) || 45;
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

  getTutorRateDisplay(tutor) {
    if (!tutor) return (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(45) : '$45';
    const ratesObj = tutor.subject_rates && typeof tutor.subject_rates === 'object' ? tutor.subject_rates : {};
    const vals = Object.values(ratesObj).map(v => Number(v)).filter(v => !isNaN(v) && v > 0);
    if (vals.length === 0) {
      const base = tutor.hourly_rate || 45;
      return (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(base, tutor) : `$${base}`;
    }
    const minRate = Math.min(...vals);
    const maxRate = Math.max(...vals);
    if (minRate === maxRate) {
      return (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(minRate, tutor) : `$${minRate}`;
    }
    return (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRange(minRate, maxRate, tutor) : `$${minRate}–$${maxRate}`;
  },

  createTutorCardHtml(t) {
    const ratesMap = t.subject_rates && typeof t.subject_rates === 'object' ? t.subject_rates : {};
    const rateValues = Object.values(ratesMap).map(v => Number(v)).filter(v => !isNaN(v) && v > 0);
    const hasVaryingRates = rateValues.length > 1 && Math.min(...rateValues) !== Math.max(...rateValues);

    const subjectsHtml = (t.subjects || []).slice(0, 3).map(s => {
      const sRate = this.getTutorSubjectRate(t, s);
      const formattedRate = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(sRate, t, { perHour: true }) : `$${sRate}/hr`;
      return `<span class="subject-tag">${s}${hasVaryingRates ? ` • ${formattedRate}` : ''}</span>`;
    }).join('');

    const moreSubjects = (t.subjects || []).length > 3 ? `<span class="subject-tag">+${t.subjects.length - 3} more</span>` : '';
    const rateDisplay = this.getTutorRateDisplay(t);
    const country = t.country || 'United States';
    const timezone = t.timezone || (typeof AvioraGeo !== 'undefined' ? AvioraGeo.getDefaultTimezone(country) : 'America/New_York');
    const viewerTz = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getViewerTimezone === 'function')
      ? AvioraGeo.getViewerTimezone()
      : timezone;
    const displayTz = viewerTz || timezone;
    const flag = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCountryFlag(country) : '🌐';
    const localTime = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCurrentTimeInZone(displayTz) : '';
    const tzAbbr = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getTimezoneAbbr(displayTz) : 'EST';
    const tutorLocalTime = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCurrentTimeInZone(timezone) : '';
    const tutorAbbr = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getTimezoneAbbr(timezone) : 'EST';
    const clockTooltip = (viewerTz && viewerTz !== timezone)
      ? `Adjusted to your timezone (${tzAbbr}). Tutor local time in ${country}: ${tutorLocalTime} (${tutorAbbr})`
      : `Current local time in ${country} (${tzAbbr})`;

    return `
      <div class="tutor-card" data-tutor-id="${t.id}">
        <div class="tutor-card-header">
          <div class="tutor-avatar-wrap">
            <img src="${t.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80'}" alt="${t.name}" class="tutor-avatar-img" />
            <div class="verified-badge-icon" title="Aviora Academic Board Verified">${Icons.check(10)}</div>
          </div>
          <div class="tutor-info-meta">
            <div class="tutor-name-header-row" style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
              <h3 class="tutor-name" style="margin: 0;">${t.name}</h3>
              <div class="tutor-name-subjects-pills" style="display: inline-flex; align-items: center; gap: 0.3rem; flex-wrap: wrap;">
                ${(t.subjects || []).slice(0, 3).map(s => `<span class="badge-gold" style="font-size: 0.6233rem; padding: 0.12rem 0.45rem; font-weight: 600; border-radius: 4px;">${s}</span>`).join('')}
                ${(t.subjects || []).length > 3 ? `<span class="badge-gold" style="font-size: 0.6233rem; padding: 0.12rem 0.45rem; opacity: 0.85;">+${t.subjects.length - 3}</span>` : ''}
              </div>
            </div>
            <p class="tutor-headline">${t.headline || t.institution || 'Verified Academic Specialist'}</p>
            <div class="tutor-ratings-line">
              <span class="star-gold" style="display: inline-flex; align-items: center; color: #F59E0B;">${Icons.star(13)}</span>
              <span>${t.rating ? t.rating.toFixed(1) : '5.0'}</span>
              <span class="review-count">(${t.reviews_count || 0} reviews)</span>
            </div>
            <div class="tutor-location-line">
              <span class="tutor-geo-tag">
                <span class="tutor-country-flag">${flag}</span>
                <span class="tutor-country-name">${country}</span>
                <span class="tutor-geo-divider">•</span>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="display:inline-block; flex-shrink: 0; color: var(--gold-800);"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                <span class="tutor-live-clock" data-tutor-tz="${timezone}" data-tutor-country="${country}" title="${clockTooltip}">${localTime} (${tzAbbr})</span>
              </span>
            </div>
          </div>
        </div>

        <div class="tutor-card-body">
          <p class="tutor-bio-snippet">${t.bio || 'Expert educator dedicated to guiding students toward top academic scores.'}</p>
          <div class="tutor-tags-wrap">
            ${subjectsHtml}
            ${moreSubjects}
          </div>
        </div>

        <div class="tutor-card-footer">
          <div class="tutor-rate-box">
            <span class="rate-amount">${rateDisplay}</span>
            <span class="rate-period">per hour</span>
          </div>
          <div class="tutor-card-actions" style="display: flex; align-items: center; gap: 0.45rem;">
            <button class="btn btn-icon message-tutor-btn" data-id="${t.id}" title="Send message to ${t.name}" style="background: rgba(198, 138, 40, 0.12); border: 1.5px solid rgba(198, 138, 40, 0.35); color: #7A4F05; width: 36px; height: 36px; min-width: 36px; min-height: 36px; padding: 0 !important; border-radius: var(--radius-sm); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: all var(--transition-fast);">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7A4F05" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: block; flex-shrink: 0;">
                <rect width="20" height="16" x="2" y="4" rx="2"></rect>
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"></path>
              </svg>
            </button>
            <button class="btn btn-secondary btn-sm view-profile-btn" data-id="${t.id}">Profile</button>
            <button class="btn btn-primary btn-sm book-tutor-btn" data-id="${t.id}">Book</button>
          </div>
        </div>
      </div>
    `;
  },

  attachCardEventListeners(container) {
    container.querySelectorAll('.message-tutor-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tutorId = btn.dataset.id;
        this.openMessageModal(tutorId);
      });
    });

    container.querySelectorAll('.view-profile-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tutorId = btn.dataset.id;
        this.navigateToProfile(tutorId);
      });
    });

    container.querySelectorAll('.book-tutor-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tutorId = btn.dataset.id;
        this.openBookingModal(tutorId);
      });
    });
  },

  navigateToProfile(tutorId) {
    window.location.hash = `#tutor-profile?id=${tutorId}`;
  },

  async loadFullProfilePage(tutorId) {
    const container = document.getElementById('tutor-full-profile-container');
    if (!container) return;

    try {
      container.innerHTML = `
        <div style="text-align: center; padding: 4rem 0;">
          <p style="color: var(--text-secondary); font-size: 0.9666rem;">Loading educator academic profile...</p>
        </div>
      `;

      const data = await API.getTutorById(tutorId);
      const tutor = data.tutor;
      this.selectedTutor = tutor;
      const country = tutor.country || 'United States';
      const timezone = tutor.timezone || (typeof AvioraGeo !== 'undefined' ? AvioraGeo.getDefaultTimezone(country) : 'America/New_York');
      const viewerTz = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getViewerTimezone === 'function')
        ? AvioraGeo.getViewerTimezone()
        : timezone;
      const displayTz = viewerTz || timezone;
      const flag = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCountryFlag(country) : '🌐';
      const localTime = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCurrentTimeInZone(displayTz) : '';
      const tzAbbr = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getTimezoneAbbr(displayTz) : 'EST';
      const tutorLocalTime = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCurrentTimeInZone(timezone) : '';
      const tutorAbbr = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getTimezoneAbbr(timezone) : 'EST';
      const clockTooltip = (viewerTz && viewerTz !== timezone)
        ? `Adjusted to your timezone (${tzAbbr}). Tutor local time in ${country}: ${tutorLocalTime} (${tutorAbbr})`
        : `Current local time in ${country} (${tzAbbr})`;

      const subjectsTags = (tutor.subjects || []).map(s => {
        const sRate = this.getTutorSubjectRate(tutor, s);
        const formattedRate = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(sRate, tutor, { perHour: true }) : `$${sRate}/hr`;
        return `<span class="subject-tag">${s} <strong style="color: var(--gold-700); margin-left: 0.25rem;">(${formattedRate})</strong></span>`;
      }).join(' ');
      const gradeLevelsTags = (tutor.grade_levels || []).map(g => `<span class="badge-gold">${g}</span>`).join(' ');

      // Format Schedule Table (Monday through Sunday)
      let scheduleRowsHtml = '';
      const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      const sched = tutor.availability_schedule || {};

      const getRefDateForWeekday = (dayName) => {
        const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const targetIdx = names.indexOf(dayName);
        const d = new Date();
        const diff = targetIdx >= 0 ? (targetIdx - d.getDay() + 7) % 7 : 0;
        d.setDate(d.getDate() + diff);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };

      daysOfWeek.forEach(day => {
        const hasKey = Object.prototype.hasOwnProperty.call(sched, day);
        const slots = hasKey ? sched[day] : (day !== 'Sunday' ? ['09:00 - 12:00', '14:00 - 17:00'] : []);
        const slotsArray = Array.isArray(slots) ? slots : (slots ? [slots] : []);
        const dayMode = sched.day_modes && sched.day_modes[day];
        const refDate = getRefDateForWeekday(day);
        let badgesHtml = '';
        if (slotsArray.length === 0) {
          badgesHtml = `<span class="schedule-slot-badge" style="display: inline-flex; align-items: center; gap: 0.3rem; background: rgba(239, 68, 68, 0.08); color: #DC2626; border-color: rgba(239, 68, 68, 0.25);">🚫 Not Available</span>`;
        } else {
          const modeTag = dayMode === 'all_day'
            ? `<span class="badge-gold" style="font-size: 0.6233rem; margin-right: 0.35rem;">All Day</span>`
            : '';
          badgesHtml = modeTag + slotsArray.map(slot => {
            const displaySlot = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.formatTimeRangeForViewer === 'function')
              ? AvioraGeo.formatTimeRangeForViewer(refDate, slot, timezone, displayTz)
              : slot;
            const slotTitle = (displayTz !== timezone) ? ` title="Tutor local time in ${country}: ${slot} (${tutorAbbr})"` : '';
            return `<span class="schedule-slot-badge" style="display: inline-flex; align-items: center; gap: 0.3rem;"${slotTitle}>${Icons.clock(12)} ${displaySlot}</span>`;
          }).join(' ');
        }

        scheduleRowsHtml += `
          <tr class="schedule-row">
            <td class="schedule-day-td">${day}</td>
            <td class="schedule-slots-td">${badgesHtml}</td>
          </tr>
        `;
      });
      const unavailDates = Array.isArray(tutor.unavailable_dates) ? tutor.unavailable_dates : [];
      if (unavailDates.length > 0) {
        scheduleRowsHtml += `
          <tr class="schedule-row">
            <td class="schedule-day-td" style="color: #DC2626; font-weight: 700;">Unavailable Dates</td>
            <td class="schedule-slots-td">
              ${unavailDates.map(d => `<span class="schedule-slot-badge" style="background: rgba(239,68,68,0.1); color: #DC2626; border: 1px solid rgba(239,68,68,0.28); font-weight: 600; display: inline-flex; align-items: center; gap: 0.25rem;">${Icons.ban(12)} ${d} (Occupied)</span>`).join(' ')}
            </td>
          </tr>
        `;
      }

      // Reviews
      let reviewsHtml = '';
      if (tutor.reviews && tutor.reviews.length > 0) {
        reviewsHtml = tutor.reviews.map(r => `
          <div class="tutor-review-card">
            <div class="tutor-review-header">
              <div class="tutor-review-author">
                <div class="tutor-review-avatar">${(r.student_name || 'S').charAt(0)}</div>
                <div>
                  <div style="font-weight: 700; color: var(--charcoal-950); font-size: 0.8416rem;">${escapeHtmlStr(r.student_name || 'Verified Student')}</div>
                  <div style="font-size: 0.6766rem; color: var(--text-muted);">${r.created_at ? new Date(r.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Verified Student'}</div>
                </div>
              </div>
              <div style="color: #F59E0B; display: inline-flex; align-items: center; gap: 2px;">
                ${Array.from({ length: Math.min(5, Math.max(1, Math.round(r.rating || 5))) }).map(() => Icons.star(13)).join('')} <span style="font-size: 0.7166rem; color: var(--text-muted); font-weight: normal; margin-left: 4px;">(${r.rating}.0)</span>
              </div>
            </div>
            <p class="tutor-review-comment">"${escapeHtmlStr(r.comment || 'Outstanding academic guidance and support.')}"</p>
          </div>
        `).join('');
      } else {
        reviewsHtml = `
          <div class="tutor-review-card" style="text-align: center; padding: 2rem;">
            <p style="color: var(--text-secondary); margin: 0; font-style: italic;">
              This educator recently completed credential verification with the Aviora Academic Board. No public student reviews posted yet.
            </p>
          </div>
        `;
      }

      container.innerHTML = `
        <!-- Top Breadcrumb & Back Action -->
        <div class="tutor-breadcrumb-bar">
          <button class="btn btn-outline-gold btn-sm" id="full-profile-back-btn" style="display: inline-flex; align-items: center; gap: 0.4rem;">
            <span>←</span>
            <span>Back to Tutors Directory</span>
          </button>
          <div class="tutor-breadcrumb-text">
            <a href="#tutors">Directory</a> / <span>${tutor.name}</span>
          </div>
        </div>

        <!-- Tutor Hero Header Card -->
        <div class="tutor-profile-hero-card">
          <div class="tutor-hero-top">
            <div class="tutor-hero-avatar-box">
              <img src="${tutor.avatar_url}" alt="${tutor.name}" class="tutor-hero-avatar-img" />
              <div class="tutor-hero-badge-verified" title="Aviora Board Verified">${Icons.check(12)}</div>
            </div>

            <div class="tutor-hero-info">
              <div class="tutor-hero-title-row" style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                  <h1 class="tutor-hero-name" style="margin: 0;">${tutor.name}</h1>
                  <span class="badge-gold">Verified Educator</span>
                </div>
                <div class="tutor-hero-subjects-pills" style="display: inline-flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
                  ${(tutor.subjects || []).map(s => `<span class="badge-gold" style="font-size: 0.6666rem; padding: 0.18rem 0.55rem; font-weight: 600; border-radius: 4px;">${s}</span>`).join('')}
                </div>
              </div>
              <div class="tutor-hero-headline">${tutor.headline || 'Distinguished Faculty Specialist'}</div>
              <div class="tutor-hero-credentials" style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                <span style="display: inline-flex; align-items: center; gap: 0.35rem;">${Icons.graduationCap(14)} <strong>${tutor.highest_degree || 'Advanced Degree'}</strong></span>
                <span>•</span>
                <span style="display: inline-flex; align-items: center; gap: 0.35rem;">${Icons.landmark(14)} <strong>${tutor.institution || 'Accredited University'}</strong></span>
                <span>•</span>
                <span style="display: inline-flex; align-items: center; gap: 0.35rem;">${Icons.clock(14)} ${tutor.years_experience || 5} Years Teaching Experience</span>
                <span>•</span>
                <span class="tutor-geo-tag">
                  <span class="tutor-country-flag">${flag}</span>
                  <span class="tutor-country-name">${country}</span>
                  <span class="tutor-geo-divider">•</span>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="display:inline-block; flex-shrink: 0; color: var(--gold-800);"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                  <span class="tutor-live-clock" data-tutor-tz="${timezone}" data-tutor-country="${country}" title="${clockTooltip}">${localTime} (${tzAbbr})</span>
                </span>
              </div>

              <div class="tutor-hero-actions">
                <button class="btn btn-outline-gold btn-md" id="hero-message-tutor-btn" data-id="${tutor.id}" style="display: inline-flex; align-items: center; gap: 0.5rem;">
                  ${Icons.message(18)}
                  <span>Message Tutor</span>
                </button>
                <button class="btn btn-primary btn-md" id="hero-book-tutor-btn" data-id="${tutor.id}" style="display: inline-flex; align-items: center; gap: 0.5rem;">
                  <span>Book 1-on-1 Session</span>
                  <span>→</span>
                </button>
              </div>
            </div>
          </div>

          <!-- 4 Core High-Impact Stat Strip -->
          <div class="tutor-stats-strip">
            <div class="tutor-stat-item">
              <div class="tutor-stat-icon" style="display: flex; align-items: center; justify-content: center; color: var(--gold-700);">${Icons.users(22)}</div>
              <div class="tutor-stat-info-col">
                <span class="tutor-stat-num">${tutor.total_students || 18}</span>
                <span class="tutor-stat-label">Total Students Mentored</span>
              </div>
            </div>

            <div class="tutor-stat-item">
              <div class="tutor-stat-icon" style="display: flex; align-items: center; justify-content: center; color: var(--gold-700);">${Icons.book(22)}</div>
              <div class="tutor-stat-info-col">
                <span class="tutor-stat-num">${tutor.total_sessions || 0}</span>
                <span class="tutor-stat-label">Sessions Completed</span>
              </div>
            </div>

            <div class="tutor-stat-item">
              <div class="tutor-stat-icon" style="display: flex; align-items: center; justify-content: center; color: #F59E0B;">${Icons.star(22)}</div>
              <div class="tutor-stat-info-col">
                <span class="tutor-stat-num">${tutor.rating ? tutor.rating.toFixed(1) : '5.0'}</span>
                <span class="tutor-stat-label">Rating (${tutor.reviews_count || 0} Reviews)</span>
              </div>
            </div>

            <div class="tutor-stat-item">
              <div class="tutor-stat-icon" style="display: flex; align-items: center; justify-content: center; color: var(--gold-700);">${Icons.gem(22)}</div>
              <div class="tutor-stat-info-col">
                <span class="tutor-stat-num">${this.getTutorRateDisplay(tutor)}</span>
                <span class="tutor-stat-label">Subject Hourly Rate</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 2-Column Content Grid -->
        <div class="tutor-profile-grid">
          <!-- Left Main Column -->
          <div class="tutor-profile-main-col">
            <!-- Biography Card -->
            <div class="tutor-profile-card">
              <h2 class="tutor-profile-card-title">
                <span style="display: inline-flex; align-items: center; color: var(--gold-700);">${Icons.book(18)}</span>
                <span>Biography &amp; Mentorship Philosophy</span>
              </h2>
              <p style="font-size: 0.8666rem; line-height: 1.75; color: var(--charcoal-900); margin-bottom: 1.25rem;">
                ${tutor.bio || 'Expert educator committed to rigorous conceptual instruction and academic empowerment.'}
              </p>
              <div class="tutor-philosophy-callout" style="border-left: 3px solid var(--gold-600); padding: 0.85rem 1.15rem; border-radius: 0 var(--radius-sm) var(--radius-sm) 0;">
                <p style="font-size: 0.7666rem; font-weight: 600; margin: 0; display: flex; align-items: center; gap: 0.35rem;">
                  <span style="color: var(--gold-600); display: inline-flex;">${Icons.sparkle(13)}</span> First-Principles Instruction: Lessons prioritize deep analytical understanding over memorization shortcuts.
                </p>
              </div>
            </div>

            ${tutor.intro_video_file ? `
              <!-- Tutor Introduction Video -->
              <div class="tutor-profile-card">
                <h2 class="tutor-profile-card-title">
                  <span style="display: inline-flex; align-items: center; color: var(--gold-700);">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>
                  </span>
                  <span>Tutor Introduction Video</span>
                </h2>
                <div style="border-radius: 12px; overflow: hidden; border: 1px solid rgba(198,138,40,0.25); background: #0F172A;">
                  <video src="${escapeHtmlStr(tutor.intro_video_file)}" controls playsinline preload="metadata"
                    style="width: 100%; max-height: 440px; display: block; object-fit: contain; background: #0F172A;">
                  </video>
                </div>
                ${tutor.intro_video_filename ? `<div style="margin-top: 0.45rem; font-size: 0.72rem; color: var(--text-secondary);">${escapeHtmlStr(tutor.intro_video_filename)}</div>` : ''}
              </div>
            ` : ''}

            <!-- Academic Qualifications Card -->
            <div class="tutor-profile-card">
              <h2 class="tutor-profile-card-title">
                <span style="display: inline-flex; align-items: center; color: var(--gold-700);">${Icons.graduationCap(18)}</span>
                <span>Academic Qualifications &amp; Pedagogy Vetting</span>
              </h2>
              <div style="display: flex; flex-direction: column; gap: 0.85rem;">
                <div style="display: flex; align-items: flex-start; gap: 0.85rem;">
                  <span style="display: inline-flex; align-items: center; color: var(--gold-700); margin-top: 2px;">${Icons.landmark(18)}</span>
                  <div>
                    <strong style="color: var(--charcoal-950); font-size: 0.8666rem;">${tutor.institution || 'University Faculty'}</strong>
                    <p style="font-size: 0.7666rem; color: var(--text-secondary); margin: 0.2rem 0 0 0;">Highest Credential: ${tutor.highest_degree || 'Advanced Degree'}</p>
                  </div>
                </div>
                <div style="display: flex; align-items: flex-start; gap: 0.85rem;">
                  <span style="display: inline-flex; align-items: center; color: var(--gold-700); margin-top: 2px;">${Icons.shield(18)}</span>
                  <div>
                    <strong style="color: var(--charcoal-950); font-size: 0.8666rem;">Identity &amp; Degree Verified</strong>
                    <p style="font-size: 0.7666rem; color: var(--text-secondary); margin: 0.2rem 0 0 0;">Official transcripts, teaching pedigree, and identity authenticated by the Aviora Academic Board.</p>
                  </div>
                </div>
              </div>
            </div>

            <!-- Subjects & Target Grades Card -->
            <div class="tutor-profile-card">
              <h2 class="tutor-profile-card-title">
                <span style="display: inline-flex; align-items: center; color: var(--gold-700);">${Icons.target(18)}</span>
                <span>Subjects &amp; Target Grade Levels</span>
              </h2>
              <div style="margin-bottom: 1.25rem;">
                <h4 style="font-size: 0.7666rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.65rem;">Instructional Disciplines:</h4>
                <div style="display: flex; flex-wrap: wrap; gap: 0.5rem;">
                  ${subjectsTags}
                </div>
              </div>
              <div>
                <h4 style="font-size: 0.7666rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gold-800); margin-bottom: 0.65rem;">Target Grade Competencies:</h4>
                <div style="display: flex; flex-wrap: wrap; gap: 0.5rem;">
                  ${gradeLevelsTags}
                </div>
              </div>
            </div>

            <!-- Student Reviews Card -->
            <div class="tutor-profile-card">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem; border-bottom: 1px solid rgba(0,0,0,0.06); padding-bottom: 0.75rem;">
                <h2 style="font-size: 1.1666rem; font-weight: 700; color: var(--charcoal-950); margin: 0; display: flex; align-items: center; gap: 0.6rem;">
                  <span style="display: inline-flex; align-items: center; color: #F59E0B;">${Icons.star(18)}</span>
                  <span>Previous Student Ratings &amp; Reviews</span>
                </h2>
                <span class="badge-gold" style="display: inline-flex; align-items: center; gap: 0.3rem;">${Icons.star(13)} ${tutor.rating ? tutor.rating.toFixed(1) : '5.0'} (${tutor.reviews?.length || 0})</span>
              </div>
              <div class="tutor-reviews-list">
                ${reviewsHtml}
              </div>
            </div>
          </div>

          <!-- Right Sidebar (Schedule & Quick Message) -->
          <div class="tutor-profile-sidebar">
            <!-- Weekly Schedule Card -->
            <div class="tutor-profile-card" style="padding: 1.75rem;">
              <h2 class="tutor-profile-card-title" style="margin-bottom: 0.75rem;">
                <span style="display: inline-flex; align-items: center; color: var(--gold-700);">${Icons.calendar(18)}</span>
                <span>Weekly Availability Schedule</span>
              </h2>
              <p style="font-size: 0.7366rem; color: var(--text-secondary); margin-bottom: 1rem;">
                ${displayTz !== timezone
                  ? `Times adjusted to your timezone (<strong style="color: var(--gold-800);">${tzAbbr}</strong> — tutor is based in ${country} (${tutorAbbr})).`
                  : `Standard weekly time slots open for 1-on-1 sessions (${tzAbbr}):`}
              </p>
              <table class="tutor-schedule-table">
                <tbody>
                  ${scheduleRowsHtml}
                </tbody>
              </table>

            </div>


          </div>
        </div>
      `;

      // Attach event listeners on the generated page
      document.getElementById('full-profile-back-btn')?.addEventListener('click', () => {
        window.location.hash = '#tutors';
      });

      document.getElementById('hero-message-tutor-btn')?.addEventListener('click', () => {
        this.openMessageModal(tutor.id);
      });



      document.getElementById('hero-book-tutor-btn')?.addEventListener('click', () => {
        this.openBookingModal(tutor.id);
      });



    } catch (err) {
      container.innerHTML = `
        <div style="text-align: center; padding: 4rem 0;">
          <p style="color: #EF4444; font-size: 1.0166rem; margin-bottom: 1rem;">Could not load tutor profile: ${err.message}</p>
          <button class="btn btn-primary btn-sm" onclick="window.location.hash = '#tutors'">Return to Tutors Directory</button>
        </div>
      `;
    }
  },

  setupMessengerListeners() {
    const messageModalClose = document.getElementById('tutor-message-modal-close');
    if (messageModalClose) {
      messageModalClose.addEventListener('click', () => this.closeMessageModal());
    }

    const messageOverlay = document.getElementById('tutor-message-modal');
    if (messageOverlay) {
      messageOverlay.addEventListener('click', (e) => {
        if (e.target === messageOverlay) this.closeMessageModal();
      });
    }



    if (this._messengerListenersBound) return;
    this._messengerListenersBound = true;

    // Quick Prompt Chips
    document.querySelectorAll('.quick-prompt-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const input = document.getElementById('messenger-chat-input');
        if (input) {
          input.value = chip.dataset.prompt || '';
          input.focus();
          input.dispatchEvent(new Event('input'));
        }
      });
    });

    // Auto-resizing textarea and Enter-to-send
    const input = document.getElementById('messenger-chat-input');
    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const form = document.getElementById('messenger-composer-form');
          if (form) form.dispatchEvent(new Event('submit', { cancelable: true }));
        }
      });
      input.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 100) + 'px';
      });
    }

    // Messenger Form Submit
    const composerForm = document.getElementById('messenger-composer-form');
    if (composerForm) {
      composerForm.addEventListener('submit', (e) => this.handleMessengerSend(e));
    }
  },

  async openMessageModal(tutorId) {
    let forceAdminUserId = null;
    if (tutorId && typeof tutorId === 'object' && tutorId.isAdminContact) {
      forceAdminUserId = tutorId.userId || null;
      tutorId = null;
    }

    if (!forceAdminUserId && (!this.allTutors || this.allTutors.length === 0)) {
      try {
        const data = await API.getTutors();
        if (data && data.tutors) {
          this.allTutors = (data.tutors || []).map(t => ({
            ...t,
            subjects: this.getTutorActiveSubjects ? this.getTutorActiveSubjects(t) : (t.subjects || [])
          }));
        }
      } catch (e) { }
    }

    let tutor = null;

    if (forceAdminUserId) {
      try {
        const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
        const admRes = await fetch(`/api/student/admin-contact?user_id=${encodeURIComponent(forceAdminUserId)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        if (admRes.ok) {
          const admData = await admRes.json();
          if (admData && admData.tutor) tutor = { ...admData.tutor, isAdminContact: true };
        }
      } catch (e) {}
    }

    // If 'latest' or unspecified, look up the last tutor who interacted with this student
    if (!tutor && (!tutorId || tutorId === 'latest')) {
      try {
        const myMsgs = await API.getStudentMessages();
        const threadList = (myMsgs && (myMsgs.messages || myMsgs.chats || []));
        if (threadList && threadList.length > 0) {
          const lastMsg = threadList[threadList.length - 1];
          const foundId = lastMsg.tutor_profile_id || lastMsg.tutor_user_id || (lastMsg.sender_role === 'tutor' ? lastMsg.sender_id : lastMsg.receiver_id);
          if (foundId) {
            tutorId = foundId;
          }
        }
      } catch (e) { }
    }

    // Try finding by id, user_id, or name match in allTutors
    if (!tutor && this.allTutors && this.allTutors.length > 0 && tutorId && tutorId !== 'latest') {
      const queryStr = String(tutorId).toLowerCase().trim();
      tutor = this.allTutors.find(t =>
        String(t.id) === queryStr ||
        String(t.user_id) === queryStr ||
        (t.name && (t.name.toLowerCase() === queryStr || t.name.toLowerCase().includes(queryStr)))
      );
    }

    // If not found in allTutors, query Tutor API or Admin Support Contact API
    if (!tutor && tutorId && tutorId !== 'latest') {
      try {
        const res = await API.getTutorById(tutorId);
        if (res && res.tutor) tutor = res.tutor;
      } catch (e) {
        // Fallback to admin/employee messaging peer if ID corresponds to Aviora Administration
        try {
          const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
          const admRes = await fetch(`/api/student/admin-contact?user_id=${encodeURIComponent(tutorId)}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {}
          });
          if (admRes.ok) {
            const admData = await admRes.json();
            if (admData && admData.tutor) tutor = admData.tutor;
          }
        } catch (err2) {}
      }
    }

    // Fallback to first available tutor if still not found
    if (!tutor && this.allTutors && this.allTutors.length > 0) {
      tutor = this.allTutors[0];
    }

    if (!tutor) return;
    this.currentChatTutor = tutor;

    const modal = document.getElementById('tutor-message-modal');
    if (!modal) return;

    // Clear previous poll interval if any
    if (this.messengerPollInterval) {
      clearInterval(this.messengerPollInterval);
      this.messengerPollInterval = null;
    }

    // Update Header Profile
    const avatarEl = document.getElementById('messenger-tutor-avatar');
    const nameEl = document.getElementById('messenger-tutor-name');
    const headlineEl = document.getElementById('messenger-tutor-headline');
    const idInput = document.getElementById('direct-message-tutor-id');
    const chatInput = document.getElementById('messenger-chat-input');
    const activeSenderEl = document.getElementById('messenger-active-sender');

    const avatarUrl = tutor.avatar_url || tutor.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80';
    if (avatarEl) avatarEl.src = avatarUrl;
    if (nameEl) nameEl.textContent = tutor.name;
    if (headlineEl) headlineEl.textContent = tutor.headline || tutor.subject || 'Verified Faculty Specialist';
    if (idInput) idInput.value = tutor.id;
    if (chatInput) {
      chatInput.placeholder = `Type a message to ${tutor.name.split(' ')[0]}...`;
      chatInput.value = '';
      chatInput.style.height = 'auto';
    }

    const user = Auth.currentUser;
    if (activeSenderEl) {
      activeSenderEl.textContent = user ? `Chatting as: ${user.name}` : `Direct 1-on-1 Line`;
    }

    this._lastThreadRenderSig = '';
    this._lastThreadCount = 0;

    // Load authentic messages from server (real-time student <-> tutor or admin conversation)
    if (this.messengerPollInterval) {
      clearInterval(this.messengerPollInterval);
      this.messengerPollInterval = null;
    }

    this._chatStateSeq = (this._chatStateSeq || 0) + 1;

    const fetchChatMessages = async () => {
      if (this._chatFetchInFlight) return;
      this._chatFetchInFlight = true;
      const fetchStartSeq = this._chatStateSeq || 0;
      const targetKey = String(tutor.user_id || tutor.id);
      try {
        let res = null;
        if (tutor.isAdminContact) {
          const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
          const admMsgRes = await fetch(`/api/student/messages/admin/${encodeURIComponent(tutor.user_id || tutor.id)}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            cache: 'no-store'
          });
          if (admMsgRes.ok) res = await admMsgRes.json();
        } else {
          res = await API.getTutorMessages(tutor.id);
        }
        // Guard against stale response if user switched/closed modal or sent a newer message while fetch was in flight
        if (!this.currentChatTutor || String(this.currentChatTutor.user_id || this.currentChatTutor.id) !== targetKey) {
          return;
        }
        if ((this._chatStateSeq || 0) !== fetchStartSeq) {
          return;
        }
        if (res && Array.isArray(res.messages)) {
          const serverMsgs = res.messages;
          const preservedLocal = (this.activeChatThread || []).filter(m => {
            const idStr = String(m?.id || '');
            const isPending = idStr.startsWith('msg-') && (m.status === 'sending' || m.status === 'failed');
            const isRecentConfirmed = !idStr.startsWith('msg-') && m._confirmedAt && (Date.now() - m._confirmedAt < 15000);
            if (!isPending && !isRecentConfirmed) return false;
            return !serverMsgs.some(sm =>
              String(sm.id) === idStr ||
              ((sm.content || sm.text || '') === (m.content || m.text || '') && (sm.attachment_url || null) === (m.attachment_url || null))
            );
          });
          const merged = [...serverMsgs, ...preservedLocal];
          this.activeChatThread = merged;
          try {
            localStorage.setItem(`aviora_tutor_chat_${tutor.id}`, JSON.stringify(serverMsgs));
          } catch (_) {}
          const tutorIsOnline = res.tutor ? !!res.tutor.is_online : false;
          this.updateMessengerTutorStatus(tutorIsOnline);
          this.renderMessengerThread(merged, tutor, tutorIsOnline);
          return;
        }
      } catch (e) {
        // Keep currently loaded thread if already present instead of wiping it
        if (Array.isArray(this.activeChatThread) && this.activeChatThread.length > 0) {
          return;
        }
      } finally {
        this._chatFetchInFlight = false;
      }

      if (!Array.isArray(this.activeChatThread) || this.activeChatThread.length === 0) {
        const threadKey = `aviora_tutor_chat_${tutor.id}`;
        const localThread = JSON.parse(localStorage.getItem(threadKey) || '[]');
        this.activeChatThread = localThread;
        this.renderMessengerThread(localThread, tutor, false);
      }
    };

    this.refreshActiveChatFn = fetchChatMessages;
    await fetchChatMessages();

    // Fallback poll every 3s only when native SSE subscription is unavailable/closed
    this.messengerPollInterval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const sseActive = typeof Auth !== 'undefined' && Auth.realtimeMsgSource && Auth.realtimeMsgSource.readyState === EventSource.OPEN && !Auth._sseDisabledServerless;
      if (sseActive) return;
      fetchChatMessages();
    }, 3000);

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';

    setTimeout(() => {
      this.scrollMessengerToBottom();
      if (chatInput) chatInput.focus();
    }, 120);
  },

  refreshActiveChatFromStream() {
    const modal = document.getElementById('tutor-message-modal');
    if (modal && modal.classList.contains('active') && this.currentChatTutor && typeof this.refreshActiveChatFn === 'function') {
      this.refreshActiveChatFn();
    }
  },

  handleRealtimeMessageEvent(ev) {
    if (!ev || !['message_new', 'messages_delivered', 'messages_read', 'presence_update'].includes(ev.type)) return;
    const modal = document.getElementById('tutor-message-modal');
    const isModalOpen = Boolean(modal && modal.classList.contains('active') && this.currentChatTutor);
    if (isModalOpen && ev.type === 'message_new' && ev.message) {
      const targetUid = Number(this.currentChatTutor.user_id || this.currentChatTutor.id);
      const isForThisChat = Number(ev.sender_id) === targetUid || Number(ev.receiver_id) === targetUid;
      if (isForThisChat) {
        const myId = Number((typeof Auth !== 'undefined' && Auth.currentUser?.id) || 0);
        const incoming = {
          ...ev.message,
          sender: Number(ev.message.sender_id) === myId ? 'student' : 'tutor',
          senderName: ev.message.sender_name || ev.message.senderName || this.currentChatTutor.name,
          text: ev.message.content || ev.message.text || '',
          time: ev.message.time || (ev.message.created_at ? new Date(ev.message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
        };
        const thread = Array.isArray(this.activeChatThread) ? [...this.activeChatThread] : [];
        const existingIdx = thread.findIndex(m => String(m.id) === String(incoming.id));
        if (existingIdx >= 0) {
          thread[existingIdx] = { ...thread[existingIdx], ...incoming };
        } else {
          const pendingIdx = thread.findIndex(m =>
            String(m.id || '').startsWith('msg-') &&
            (m.status === 'sending' || m.status === 'sent' || m.status === 'delivered') &&
            (m.content || m.text || '') === (incoming.content || incoming.text || '')
          );
          if (pendingIdx >= 0) {
            thread[pendingIdx] = incoming;
          } else {
            thread.push(incoming);
          }
        }
        this._chatStateSeq = (this._chatStateSeq || 0) + 1;
        this.activeChatThread = thread;
        this.renderMessengerThread(thread, this.currentChatTutor, this.currentChatTutorOnline);
        return;
      }
    }
    if (ev.type !== 'message_new') {
      this.refreshActiveChatFromStream();
    }
  },

  closeMessageModal() {
    const modal = document.getElementById('tutor-message-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    }
    if (this.messengerPollInterval) {
      clearInterval(this.messengerPollInterval);
      this.messengerPollInterval = null;
    }
    this.refreshActiveChatFn = null;
    this.activeChatThread = null;
    this._lastThreadRenderSig = '';
    this._lastThreadCount = 0;
  },

  renderMessengerThread(thread, tutor, tutorIsOnline = false) {
    const threadContainer = document.getElementById('messenger-messages-thread');
    if (!threadContainer || !tutor) return;

    const dedupedThread = [];
    const seenIds = new Set();
    const seenContentTime = new Set();
    for (const item of (thread || [])) {
      const k = String(item?.id || '');
      if (k && seenIds.has(k)) continue;
      const body = String(item?.text || item?.content || '').trim();
      const attUrl = String(item?.attachment_url || '');
      const tBucket = item?.created_at ? String(item.created_at).slice(0, 19) : String(item?.time || '');
      const contentKey = `${item?.sender || ''}|${body}|${attUrl}|${tBucket}`;
      if ((body || attUrl) && tBucket && seenContentTime.has(contentKey)) continue;
      if (k) seenIds.add(k);
      if (tBucket) seenContentTime.add(contentKey);
      dedupedThread.push(item);
    }
    thread = dedupedThread;

    const sig = `${tutor.id}|${tutorIsOnline ? 1 : 0}|${thread.map(m => `${m.id}:${m.status}:${m.is_read ? 1 : 0}:${(m.text || m.content || '').length}`).join(',')}`;
    if (this._lastThreadRenderSig === sig && threadContainer.children.length > 0) {
      return;
    }
    const chatBody = document.getElementById('messenger-chat-body');
    const wasNearBottom = !chatBody || (chatBody.scrollHeight - chatBody.scrollTop - chatBody.clientHeight < 100);
    const prevCount = this._lastThreadCount || 0;
    this._lastThreadRenderSig = sig;
    this._lastThreadCount = (thread || []).length;

    if (!thread || thread.length === 0) {
      threadContainer.innerHTML = `
        <div class="messenger-modal-empty-state" style="text-align: center; padding: 2.5rem 1rem; color: var(--text-secondary);">
          <div class="messenger-modal-empty-icon" style="margin-bottom: 0.5rem; color: var(--gold-700);">${Icons.message(30)}</div>
          <h4 class="messenger-modal-empty-title" style="font-size: 0.8666rem; font-weight: 700; color: var(--charcoal-900); margin-bottom: 0.25rem;">Direct 1-on-1 Conversation</h4>
          <p class="messenger-modal-empty-desc" style="font-size: 0.7366rem; max-width: 320px; margin: 0 auto; line-height: 1.45;">This thread is private between you and ${this.escapeHtml(tutor.name)}. Send a message below to connect.</p>
        </div>
      `;
      return;
    }

    const tutorAvatar = tutor.avatar_url || tutor.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80';

    threadContainer.innerHTML = thread.map(m => {
      const msgId = m.id;
      const isEditedTag = m.is_edited ? '<span class="messenger-edited-tag" style="margin-left: 4px;">(edited)</span>' : '';

      if (m.sender === 'tutor') {
        return `
          <div class="messenger-message incoming" id="tutor-modal-msg-${msgId}">
            <img src="${tutorAvatar}" alt="${tutor.name}" class="messenger-avatar-small" />
            <div class="messenger-bubble-wrap">
              <div class="messenger-bubble">
                <div class="messenger-bubble-sender">${this.escapeHtml(tutor.name)}</div>
                ${m.text || m.content ? `<div class="messenger-bubble-text" id="tutor-modal-text-${msgId}">${this.formatMessageText(m.text || m.content || '')}</div>` : ''}
                ${this.renderAttachmentHtml(m)}
                <div class="messenger-bubble-time">${m.time || ''} ${isEditedTag}</div>
              </div>
            </div>
          </div>
        `;
      } else {
        let statusHtml = '';
        if (m.status === 'seen' || m.is_read === 1) {
          statusHtml = `<span>${m.time || ''} • Seen</span>`;
        } else if (m.status === 'delivered' || tutorIsOnline) {
          statusHtml = `<span>${m.time || ''} • Delivered</span> <span style="color: #10B981; display: inline-flex; vertical-align: middle;">${Icons.check(11)}</span>`;
        } else {
          statusHtml = `<span>${m.time || ''} • Sent</span>`;
        }

        return `
          <div class="messenger-message outgoing" id="tutor-modal-msg-${msgId}">
            <div class="messenger-bubble-wrap">
              <div class="messenger-bubble">
                ${m.text || m.content ? `<div class="messenger-bubble-text" id="tutor-modal-text-${msgId}">${this.formatMessageText(m.text || m.content || '')}</div>` : ''}
                ${this.renderAttachmentHtml(m)}
                <div class="messenger-bubble-time" style="display: flex; align-items: center; justify-content: flex-end; gap: 4px;">
                  ${statusHtml}
                  ${isEditedTag}
                </div>
              </div>
            </div>
          </div>
        `;
      }
    }).join('');

    if (wasNearBottom || thread.length > prevCount || prevCount === 0) {
      this.scrollMessengerToBottom();
    }
  },

  pendingMessageAttachment: null,

  triggerPictureUpload() {
    const input = document.getElementById('modal-messenger-pic-input');
    if (input) input.click();
  },

  triggerFileUpload() {
    const input = document.getElementById('modal-messenger-doc-input');
    if (input) input.click();
  },

  insertLinkPrompt() {
    const url = prompt('Enter website link URL (e.g. https://...):', 'https://');
    if (url && url.trim() && url.trim() !== 'https://') {
      const input = document.getElementById('messenger-chat-input');
      if (input) {
        const val = input.value;
        const prefix = val && !val.endsWith(' ') ? ' ' : '';
        input.value = val + prefix + url.trim() + ' ';
        input.focus();
      }
    }
  },

  async handleAttachmentUpload(inputEl, isImage) {
    const file = inputEl.files && inputEl.files[0];
    if (!file) return;

    if (file.size > 25 * 1024 * 1024) {
      showToast('File size exceeds the 25MB limit.', 'error');
      inputEl.value = '';
      return;
    }

    try {
      showToast(`Uploading ${isImage ? 'picture' : 'file'}...`, 'info');
      const formData = new FormData();
      formData.append('file', file);

      const res = await API.uploadMessageAttachment(formData);
      if (res && res.fileUrl) {
        this.pendingMessageAttachment = {
          url: res.fileUrl,
          name: res.fileName || file.name,
          type: res.fileType || file.type,
          size: res.fileSize || file.size
        };
        this.renderAttachmentPreview();
        showToast(`${isImage ? 'Picture' : 'File'} ready to send.`, 'success');
      }
    } catch (err) {
      showToast(err.message || 'Attachment upload failed.', 'error');
    } finally {
      inputEl.value = '';
    }
  },

  renderAttachmentPreview() {
    const previewEl = document.getElementById('modal-composer-attachment-preview');
    if (!previewEl) return;
    if (!this.pendingMessageAttachment) {
      previewEl.innerHTML = '';
      previewEl.style.display = 'none';
      return;
    }

    const att = this.pendingMessageAttachment;
    const isImg = (att.type && att.type.startsWith('image/')) || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(att.name);

    previewEl.style.display = 'flex';
    previewEl.className = 'messenger-attachment-preview';
    previewEl.innerHTML = `
      ${isImg ? `
        <img src="${att.url}" alt="Preview" class="messenger-attachment-thumb" />
      ` : `
        <div class="messenger-attachment-icon-chip">${Icons.file(18)}</div>
      `}
      <div class="messenger-attachment-info">
        <span class="messenger-attachment-name">${this.escapeHtml(att.name)}</span>
        <span class="messenger-attachment-meta">${this.formatFileSize(att.size)} • Ready to send</span>
      </div>
      <button type="button" class="messenger-attachment-remove" onclick="Tutors.removeAttachment()" title="Remove attachment">✕</button>
    `;
  },

  removeAttachment() {
    this.pendingMessageAttachment = null;
    this.renderAttachmentPreview();
  },

  async handleMessengerSend(e) {
    if (e) e.preventDefault();
    if (!this.currentChatTutor) return;

    const input = document.getElementById('messenger-chat-input');
    const text = input ? input.value.trim() : '';
    const attachment = this.pendingMessageAttachment;

    if (!text && !attachment) return;
    if (this._isSendingModalMsg) return;
    this._isSendingModalMsg = true;

    const tutor = this.currentChatTutor;
    const user = Auth.currentUser;
    const senderName = user?.name || 'Student';
    const senderEmail = user?.email || 'student@aviora.edu';
    const threadKey = `aviora_tutor_chat_${tutor.id}`;

    // Clear input & pending attachment
    if (input) {
      input.value = '';
      input.style.height = 'auto';
    }
    this.pendingMessageAttachment = null;
    this.renderAttachmentPreview();

    // Add student message immediately with 'sending' status until DB confirms
    this._chatStateSeq = (this._chatStateSeq || 0) + 1;
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const isOnline = !!this.currentChatTutorOnline;

    const studentMsg = {
      id: 'msg-' + Date.now(),
      sender: 'student',
      senderName: senderName,
      text: text,
      content: text,
      attachment_url: attachment ? attachment.url : null,
      attachment_name: attachment ? attachment.name : null,
      attachment_type: attachment ? attachment.type : null,
      attachment_size: attachment ? attachment.size : null,
      time: timeStr,
      status: 'sending',
      is_read: 0
    };

    let thread = Array.isArray(this.activeChatThread) ? [...this.activeChatThread] : [];
    thread.push(studentMsg);
    this.activeChatThread = thread;
    try {
      localStorage.setItem(threadKey, JSON.stringify(thread));
    } catch (e) { }

    // Re-render student bubble immediately
    this.renderMessengerThread(thread, tutor, isOnline);

    // Real-Time Delivery: Save directly to the database for this tutor or admin support contact
    try {
      let res = null;
      const msgPayload = {
        name: senderName,
        email: senderEmail,
        subject: `Direct Chat with ${tutor.name}`,
        message: text,
        attachment_url: attachment ? attachment.url : null,
        attachment_name: attachment ? attachment.name : null,
        attachment_type: attachment ? attachment.type : null,
        attachment_size: attachment ? attachment.size : null
      };
      if (tutor.isAdminContact) {
        const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
        const admPost = await fetch(`/api/student/messages/admin/${encodeURIComponent(tutor.user_id || tutor.id)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify(msgPayload)
        });
        const admJson = await admPost.json().catch(() => ({}));
        if (!admPost.ok) {
          throw new Error(admJson.error || 'Failed to send message to Administration.');
        }
        res = admJson;
      } else {
        res = await API.sendMessageToTutor(tutor.id, msgPayload);
      }
      if (res && res.message) {
        this._chatStateSeq = (this._chatStateSeq || 0) + 1;
        const confirmedId = res.message.id;
        const confirmedStatus = res.message.status || (isOnline ? 'delivered' : 'sent');
        const currentThread = Array.isArray(this.activeChatThread) ? [...this.activeChatThread] : thread;
        const alreadyHasConfirmed = currentThread.some(m => m !== studentMsg && String(m.id) === String(confirmedId));
        if (alreadyHasConfirmed) {
          this.activeChatThread = currentThread.filter(m => m !== studentMsg);
        } else {
          studentMsg.id = confirmedId;
          studentMsg.status = confirmedStatus;
          studentMsg._confirmedAt = Date.now();
          this.activeChatThread = currentThread;
        }
        if (res.tutor) {
          this.updateMessengerTutorStatus(res.tutor.is_online);
        }
        try {
          localStorage.setItem(threadKey, JSON.stringify(this.activeChatThread));
        } catch (e) { }
        this.renderMessengerThread(this.activeChatThread, tutor, this.currentChatTutorOnline);
      } else {
        throw new Error('Server did not confirm message delivery.');
      }
    } catch (err) {
      studentMsg.status = 'failed';
      this.activeChatThread = thread;
      this.renderMessengerThread(thread, tutor, isOnline);
      showToast(err.message || 'Failed to send message. Please try again.', 'error');
    } finally {
      this._isSendingModalMsg = false;
    }
  },

  scrollMessengerToBottom() {
    const chatBody = document.getElementById('messenger-chat-body');
    if (chatBody) {
      chatBody.scrollTop = chatBody.scrollHeight;
    }
  },

  escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  },

  formatMessageText(text) {
    if (!text) return '';
    let escaped = this.escapeHtml(text);
    const urlRegex = /(https?:\/\/[^\s<]+[^<.,:;"')\]\s])/g;
    escaped = escaped.replace(urlRegex, (url) => {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="messenger-bubble-link">${url}</a>`;
    });
    return escaped.replace(/\n/g, '<br>');
  },

  formatFileSize(bytes) {
    if (!bytes || isNaN(bytes)) return '';
    const b = Number(bytes);
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  },

  renderAttachmentHtml(m) {
    if (!m || !m.attachment_url) return '';
    const isImg = (m.attachment_type && m.attachment_type.startsWith('image/')) ||
      /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(m.attachment_url) ||
      /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(m.attachment_name || '');
    if (isImg) {
      return `
        <div class="messenger-bubble-img-wrap">
          <img src="${m.attachment_url}" alt="${this.escapeHtml(m.attachment_name || 'Photo')}" class="messenger-bubble-img" onclick="window.open('${m.attachment_url}', '_blank')" title="Click to view full image" />
        </div>
      `;
    } else {
      return `
        <a href="${m.attachment_url}" download="${this.escapeHtml(m.attachment_name || 'download')}" target="_blank" rel="noopener noreferrer" class="messenger-file-attachment" title="Click to download file">
          <div class="messenger-file-icon">
            ${Icons.file(20)}
          </div>
          <div class="messenger-file-details">
            <span class="messenger-file-name">${this.escapeHtml(m.attachment_name || 'File Attachment')}</span>
            <span class="messenger-file-size">${m.attachment_size ? this.formatFileSize(m.attachment_size) : 'Click to download'}</span>
          </div>
          <div class="messenger-file-download-icon">
            ${Icons.externalLink(15)}
          </div>
        </a>
      `;
    }
  },

  async openProfileModal(tutorId) {
    // Navigate directly to the dedicated full profile page!
    this.navigateToProfile(tutorId);
  },

  closeProfileModal() {
    const modal = document.getElementById('tutor-profile-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    }
  },

  studentSubscription: null,
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(),
  selectedDate: null,
  selectedTime: null,
  paymentMethod: 'subscription',

  getTutorDateBlocks(tutor, dateStr, dayOfWeekName) {
    if (!tutor) return [];
    const sched = tutor.availability_schedule || {
      Monday: ['09:00 - 12:00', '14:00 - 17:00'],
      Tuesday: ['10:00 - 13:00', '15:00 - 18:00'],
      Wednesday: ['09:00 - 12:00', '14:00 - 17:00'],
      Thursday: ['13:00 - 18:00'],
      Friday: ['09:00 - 15:00']
    };
    if (dateStr && sched.date_hours && Object.prototype.hasOwnProperty.call(sched.date_hours, dateStr)) {
      return Array.isArray(sched.date_hours[dateStr]) ? sched.date_hours[dateStr] : [];
    }
    if (dayOfWeekName && Object.prototype.hasOwnProperty.call(sched, dayOfWeekName)) {
      return Array.isArray(sched[dayOfWeekName]) ? sched[dayOfWeekName] : [];
    }
    return [];
  },

  isTutorDateOccupied(tutor, dateStr, dayOfWeekName) {
    if (!tutor || !dateStr) return false;
    const unavailList = Array.isArray(tutor.unavailable_dates) ? tutor.unavailable_dates : [];
    if (unavailList.includes(dateStr)) return true;
    const sched = tutor.availability_schedule || {};
    if (Array.isArray(sched.unavailable_dates) && sched.unavailable_dates.includes(dateStr)) return true;
    if (sched.date_modes && sched.date_modes[dateStr] === 'unavailable') return true;
    if (sched.date_hours && Array.isArray(sched.date_hours[dateStr]) && sched.date_hours[dateStr].length === 0) return true;
    const occSlots = Array.isArray(tutor.occupied_slots) ? tutor.occupied_slots : [];
    if (occSlots.some(s => s.date === dateStr && s.time_slot === 'ALL_DAY')) return true;
    return false;
  },

  getTutorSlotOccupancyState(tutor, dateStr, dayOfWeekName, slotHour) {
    if (!tutor) return { occupied: false, booked: false };
    const parseTimeHour24 = (rawTime) => {
      const m = String(rawTime || '').match(/(\d{1,2}):\d{2}(?:\s*-\s*\d{1,2}:\d{2})?\s*(AM|PM)?/i);
      if (!m) return null;
      let h = parseInt(m[1], 10);
      const ampm = m[2] ? m[2].toUpperCase() : null;
      if (ampm === 'PM' && h < 12) h += 12;
      if (ampm === 'AM' && h === 12) h = 0;
      return h;
    };
    const bookedSlots = Array.isArray(tutor.booked_slots) ? tutor.booked_slots : [];
    const isBooked = bookedSlots.some(b => {
      const bDate = b.date || b.scheduled_date;
      if (bDate !== dateStr) return false;
      const bHour = parseTimeHour24(b.time || b.scheduled_time);
      return bHour !== null && bHour === slotHour;
    });
    if (isBooked) return { occupied: true, booked: true, reason: 'Booked' };

    const occSlots = Array.isArray(tutor.occupied_slots) ? tutor.occupied_slots : [];
    const isOccupied = occSlots.some(o => {
      const matchesDay = (o.date && o.date === dateStr) || (!o.date && o.day_of_week === dayOfWeekName);
      if (!matchesDay) return false;
      if (o.time_slot === 'ALL_DAY') return true;
      const h = parseTimeHour24(o.time_slot);
      return h !== null && h === slotHour;
    });
    if (isOccupied) return { occupied: true, booked: false, reason: 'Occupied' };
    return { occupied: false, booked: false, reason: null };
  },

  async openBookingModal(tutorId) {
    // 1. Resolve selected tutor
    let tutor = null;
    if (this.allTutors && this.allTutors.length > 0) {
      tutor = this.allTutors.find(t => t.id == tutorId || t.user_id == tutorId);
    }
    if (!tutor && tutorId) {
      try {
        const freshData = await API.getTutors();
        if (freshData && Array.isArray(freshData.tutors) && freshData.tutors.length > 0) {
          this.allTutors = freshData.tutors;
          tutor = this.allTutors.find(t => t.id == tutorId || t.user_id == tutorId);
        }
      } catch (e) { }
    }

    if (tutorId) {
      sessionStorage.setItem('preferred_booking_tutor_id', tutorId);
      sessionStorage.setItem('booking_tutor_source', 'find_tutor');
    }

    if (typeof StudentSub !== 'undefined') {
      if (tutor) StudentSub.selectedTutor = tutor;
      StudentSub.tutorSelectionLocked = true;
    }

    if (tutor && typeof Auth !== 'undefined' && Auth.selectWalletEntity && Auth.isTutorBookedInWallet) {
      const uid = tutor.user_id || tutor.id;
      if (Auth.isTutorBookedInWallet(uid)) {
        Auth.selectWalletEntity(`tutor_${uid}`);
      }
    }

    // 2. Lead to the subscription plan
    window.location.hash = '#subscriptions';
    if (typeof Router !== 'undefined' && Router.handleRoute) {
      Router.handleRoute();
    }
    if (typeof StudentSub !== 'undefined' && StudentSub.highlightBookingWithTutor) {
      StudentSub.highlightBookingWithTutor(tutorId, true);
    }
    return;
  },

  async legacyOpenSingleBookingModal(tutorId) {
    const user = Auth.currentUser;

    if (!user) {
      if (tutorId) {
        sessionStorage.setItem('pending_booking_tutor_id', tutorId);
      }
      showToast('Please create an account or sign in to book your tutoring session.', 'info');
      if (typeof Auth !== 'undefined' && Auth.closeModal) {
        Auth.closeModal();
      }
      this.closeMessageModal();
      window.location.hash = '#signup';
      window.scrollTo(0, 0);
      return;
    }

    if (user.role !== 'student') {
      showToast('You are currently signed in as a ' + user.role + '. Please use a student account to book a tutoring session.', 'warning');
      return;
    }

    // Refresh tutors from API so tutor calendar/time-slot edits are immediately reflected
    try {
      const freshData = await API.getTutors();
      if (freshData && Array.isArray(freshData.tutors) && freshData.tutors.length > 0) {
        this.allTutors = freshData.tutors;
      }
    } catch (e) {
      // Fallback to cached tutors
    }

    const tutor = this.allTutors.find(t => t.id == tutorId || t.user_id == tutorId) || this.allTutors[0];
    if (!tutor) {
      showToast('Tutor not found.', 'error');
      return;
    }

    this.selectedTutor = tutor;
    this.selectedDate = null;
    this.selectedTime = null;
    this.paymentMethod = 'subscription';

    const modal = document.getElementById('booking-modal');
    const tutorHeader = document.getElementById('booking-tutor-header');
    const subjectSelect = document.getElementById('booking-subject-select');
    const subCard = document.getElementById('booking-subscription-status-card');

    if (!modal) return;

    // 1. Fetch Student Subscription Status to display in modal
    try {
      const subRes = await API.getStudentSubscription();
      this.studentSubscription = this.isSubscriptionValid(subRes.activeSubscription) ? subRes.activeSubscription : null;
    } catch (err) {
      this.studentSubscription = null;
    }

    // 2. Render Subscription Status Card inside booking modal
    if (subCard) {
      if (this.studentSubscription && this.studentSubscription.status === 'active') {
        const remaining = this.studentSubscription.lessons_remaining;
        const total = this.studentSubscription.lessons_total;
        const hasCredits = remaining > 0;
        subCard.className = 'booking-sub-card';
        subCard.innerHTML = `
          <div class="booking-sub-meta">
            <div class="booking-sub-icon">${Icons.gem(20)}</div>
            <div>
              <div class="booking-sub-title">Active Subscription: ${this.studentSubscription.plan_name}</div>
              <div class="booking-sub-desc">
                <strong>${remaining}</strong> of ${total} lessons remaining • Valid until ${this.studentSubscription.formatted_expires_at || 'cycle end'}
              </div>
            </div>
          </div>
          <div class="booking-sub-badge ${hasCredits ? 'active' : 'empty'}">
            <span>${hasCredits ? '● Active' : '○ 0 Credits'}</span>
            <span>(${remaining} remaining)</span>
          </div>
        `;
      } else {
        subCard.className = 'booking-sub-card inactive';
        subCard.innerHTML = `
          <div class="booking-sub-meta">
            <div class="booking-sub-icon">${Icons.creditCard(20)}</div>
            <div>
              <div class="booking-sub-title">No Active Subscription Plan</div>
              <div class="booking-sub-desc">
                0 lesson credits available. Sessions are billed at ${(typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(tutor.hourly_rate, tutor) : `$${tutor.hourly_rate.toFixed(2)}`}/50 min standard rate.
              </div>
            </div>
          </div>
          <div class="booking-sub-badge empty">
            <span>○ Standard Billing</span>
          </div>
        `;
      }
    }

    // 3. Render Tutor Header inside booking modal
    if (tutorHeader) {
      tutorHeader.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 1rem;">
          <div style="display: flex; align-items: center; gap: 1rem;">
            <img src="${tutor.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80'}" style="width: 52px; height: 52px; border-radius: var(--radius-md); object-fit: cover; border: 2px solid var(--gold-500);" />
            <div>
              <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                <h4 style="color: var(--charcoal-950); font-size: 1.0666rem; margin: 0;">${tutor.name}</h4>
                <div style="display: inline-flex; gap: 0.25rem; flex-wrap: wrap;">
                  ${(tutor.subjects || []).map(s => `<span class="badge-gold" style="font-size: 0.6233rem; padding: 0.12rem 0.4rem; font-weight: 600;">${s}</span>`).join('')}
                </div>
              </div>
              <p style="color: var(--gold-800); font-size: 0.7666rem; font-weight: 600; margin: 0.2rem 0 0 0;">${tutor.headline || tutor.institution || 'Verified Educator'} • ${(typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(tutor.hourly_rate, tutor, { perHour: true }) : `$${tutor.hourly_rate}/hour`}</p>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <label style="font-size: 0.7166rem; font-weight: 600; color: var(--charcoal-600);">Switch Tutor:</label>
            <select id="booking-tutor-switcher" class="form-control" style="width: auto; padding: 0.35rem 0.65rem; font-size: 0.7366rem;">
              ${this.allTutors.map(t => `<option value="${t.id}" ${t.id === tutor.id ? 'selected' : ''}>${t.name} (${(typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(t.hourly_rate, t, { perHour: true }) : `$${t.hourly_rate}/hr`})</option>`).join('')}
            </select>
          </div>
        </div>
      `;

      const switcher = document.getElementById('booking-tutor-switcher');
      if (switcher) {
        switcher.addEventListener('change', (e) => {
          this.openBookingModal(e.target.value);
        });
      }
    }

    // 4. Populate Subjects for Selected Tutor (with individual subject rates)
    if (subjectSelect) {
      subjectSelect.innerHTML = (tutor.subjects || []).map(s => {
        const sRate = this.getTutorSubjectRate(tutor, s);
        const fRate = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(sRate, tutor, { perHour: true }) : `$${sRate.toFixed(2)}/hr`;
        return `<option value="${s}">${s} (${fRate})</option>`;
      }).join('');
      subjectSelect.onchange = () => {
        const chosenSubj = subjectSelect.value;
        const chosenRate = this.getTutorSubjectRate(tutor, chosenSubj);
        const rateHeadlineEl = document.getElementById('booking-tutor-rate-display');
        if (rateHeadlineEl) {
          const fRate = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(chosenRate, tutor, { perHour: true }) : `$${chosenRate.toFixed(2)}/hour`;
          rateHeadlineEl.textContent = `${fRate} (${chosenSubj})`;
        }
      };
    }

    // 5. Reset to Step 1 & Initialize Calendar
    this.showStep(1);

    const now = new Date();
    this.calYear = now.getFullYear();
    this.calMonth = now.getMonth();
    this.renderCalendar();

    // 6. Reset Slots Container & Button
    const slotsContainer = document.getElementById('booking-slots-container');
    if (slotsContainer) {
      slotsContainer.innerHTML = '<div style="color: var(--charcoal-500); font-size: 0.7666rem; grid-column: 1 / -1; padding: 0.5rem 0;">Please select an available date on the calendar above.</div>';
    }
    const dateLabel = document.getElementById('booking-selected-date-label');
    if (dateLabel) dateLabel.textContent = 'Please pick an available date above';

    const gotoPayBtn = document.getElementById('btn-goto-payment');
    if (gotoPayBtn) gotoPayBtn.disabled = true;

    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  },

  closeBookingModal() {
    const modal = document.getElementById('booking-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    }
  },

  showStep(step) {
    const step1 = document.getElementById('booking-step-schedule');
    const step2 = document.getElementById('booking-step-payment');
    const step3 = document.getElementById('booking-step-paypal');
    const title = document.getElementById('booking-modal-title');
    const subtitle = document.getElementById('booking-step-subtitle');

    if (step1) step1.style.display = (step === 1) ? 'block' : 'none';
    if (step2) step2.style.display = (step === 2) ? 'block' : 'none';
    if (step3) step3.style.display = (step === 3) ? 'block' : 'none';

    if (step === 1) {
      if (title) title.textContent = 'Book Tutoring Session';
      if (subtitle) subtitle.textContent = 'Step 1 of 3: Select Date & Available 50-Min Slot';
    } else if (step === 3) {
      if (title) title.textContent = 'Complete Payment & Upload Proof';
      if (subtitle) subtitle.textContent = 'Step 3 of 3: Choose PayPal or GCash, send exact amount & upload screenshot proof';
    } else {
      if (title) title.textContent = 'Select Payment Method';
      if (subtitle) subtitle.textContent = 'Step 2 of 3: Review Booking & Continue to Payment';
    }
  },

  renderCalendar() {
    const grid = document.getElementById('cal-days-grid');
    const label = document.getElementById('cal-month-label');
    if (!grid) return;

    const monthDate = new Date(this.calYear, this.calMonth, 1);
    if (label) {
      label.textContent = monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }

    grid.innerHTML = '';

    const firstDayIndex = monthDate.getDay();
    const daysInMonth = new Date(this.calYear, this.calMonth + 1, 0).getDate();
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    // Today at midnight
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
      const isDateOccupied = !isPast && this.isTutorDateOccupied(this.selectedTutor, dateStr, dayOfWeekName);
      const blocks = this.getTutorDateBlocks(this.selectedTutor, dateStr, dayOfWeekName);
      const hasTutorSchedule = !isDateOccupied && blocks.length > 0;
      const isAvailable = !isPast && hasTutorSchedule;

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cal-day-cell';

      if (isToday) cell.classList.add('is-today');

      if (isDateOccupied) {
        cell.classList.add('date-occupied');
        if (isSelected) cell.classList.add('selected');
        cell.title = 'Not Available / Date Occupied — Tutor marked this date as unavailable';
        cell.innerHTML = `<span>${day}</span><span class="cal-occupied-tag">Unavail</span>`;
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
    this.selectedTime = null;

    // Highlight selected cell
    this.renderCalendar();

    // Format date header
    const parsedDate = new Date(dateStr + 'T00:00:00');
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayName = dayNames[parsedDate.getDay()];
    const dateFormatted = parsedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

    const label = document.getElementById('booking-selected-date-label');
    const slotsContainer = document.getElementById('booking-slots-container');
    const gotoPayBtn = document.getElementById('btn-goto-payment');
    if (gotoPayBtn) gotoPayBtn.disabled = true;

    const isDateOccupied = this.isTutorDateOccupied(this.selectedTutor, dateStr, dayName);
    if (isDateOccupied) {
      if (label) label.innerHTML = `<span style="color: #DC2626; font-weight: 700; display: inline-flex; align-items: center; gap: 0.35rem;">${Icons.ban(13)} ${dateFormatted} — Not Available / Date Occupied</span>`;
      if (slotsContainer) {
        slotsContainer.innerHTML = `
          <div class="student-date-occupied-notice" style="grid-column: 1 / -1; background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: var(--radius-md); padding: 0.9rem 1rem; color: #B91C1C; font-size: 0.7566rem; display: flex; align-items: center; gap: 0.6rem;">
            <span style="display: flex; align-items: center; color: #DC2626;">${Icons.ban(18)}</span>
            <div>
              <strong>Not Available / Date Occupied:</strong> ${this.escapeHtml(this.selectedTutor?.name || 'This tutor')} has marked <strong>${dateFormatted}</strong> as unavailable. Please select another available date on the calendar.
            </div>
          </div>
        `;
      }
      return;
    }

    const blocks = this.getTutorDateBlocks(this.selectedTutor, dateStr, dayName);
    const sched = this.selectedTutor?.availability_schedule || {};
    const dateMode = (sched.date_modes && sched.date_modes[dateStr]) || (sched.day_modes && sched.day_modes[dayName]) || null;
    const modeLabel = dateMode === 'all_day' ? ' • Available All Day' : (blocks.length > 0 ? ` • ${blocks.join(', ')}` : '');
    if (label) label.textContent = `${dateFormatted}${modeLabel}`;

    // Generate 50-minute time slots from tutor's configured hours
    const slots = [];
    blocks.forEach(b => {
      const parts = String(b).split('-').map(s => s.trim());
      if (parts.length === 2) {
        const startH = parseInt(parts[0].split(':')[0], 10);
        const endH = parseInt(parts[1].split(':')[0], 10);
        for (let h = startH; h < endH; h++) {
          const slotStart = `${String(h).padStart(2, '0')}:00`;
          const slotEnd = `${String(h).padStart(2, '0')}:50`;
          slots.push({
            start: slotStart,
            end: slotEnd,
            key: `${slotStart} - ${slotEnd}`,
            hour: h
          });
        }
      }
    });

    if (!slotsContainer) return;

    if (slots.length === 0) {
      slotsContainer.innerHTML = '<div style="color: var(--charcoal-500); font-size: 0.7666rem; grid-column: 1 / -1;">No slots scheduled on this day.</div>';
      return;
    }

    slotsContainer.innerHTML = '';
    const now = Date.now();

    slots.forEach(slot => {
      // Check 3-hour notice rule
      const slotDateTime = new Date(`${dateStr}T${slot.start}:00`).getTime();
      const isUnder3Hours = (slotDateTime - now) < (3 * 60 * 60 * 1000);
      const occState = this.getTutorSlotOccupancyState(this.selectedTutor, dateStr, dayName, slot.hour);

      // 12-hour format label
      const h = slot.hour;
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      const displayLabel = `${String(h12).padStart(2, '0')}:00 - ${String(h12).padStart(2, '0')}:50 ${ampm}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot-pill-btn';
      if (occState.occupied) {
        btn.disabled = true;
        btn.classList.add('slot-occupied');
        btn.innerHTML = `<span>${displayLabel}</span><span class="slot-sub" style="color: var(--danger); font-size: 0.6233rem; display: inline-flex; align-items: center; gap: 0.2rem;">${Icons.ban(10)} ${occState.reason || 'Unavailable'}</span>`;
      } else if (isUnder3Hours) {
        btn.disabled = true;
        btn.innerHTML = `<span>${displayLabel}</span><span class="slot-sub" style="color: var(--danger); font-size: 0.6233rem;">&lt; 3h notice</span>`;
      } else {
        btn.innerHTML = `<span>${displayLabel}</span><span class="slot-sub">50 min class</span>`;
        btn.addEventListener('click', () => {
          document.querySelectorAll('.slot-pill-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.selectedTime = slot.key;
          if (gotoPayBtn) gotoPayBtn.disabled = false;
        });
      }
      slotsContainer.appendChild(btn);
    });
  },

  goToPaymentStep() {
    if (!this.selectedDate || !this.selectedTime) {
      showToast('Please choose an available date and 50-minute time slot.', 'warning');
      return;
    }

    const subject = document.getElementById('booking-subject-select')?.value || 'Tutoring Session';
    const activeRate = this.getTutorSubjectRate(this.selectedTutor, subject);
    const parsedDate = new Date(this.selectedDate + 'T00:00:00');
    const dateFormatted = parsedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

    // Populate order summary
    const fmtRateDisp = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.formatTutorRate(activeRate, this.selectedTutor)
      : `$${activeRate.toFixed(2)}`;
    document.getElementById('pay-summary-tutor').textContent = `${this.selectedTutor.name} (${this.selectedTutor.highest_degree || 'Verified Educator'})`;
    document.getElementById('pay-summary-subject').textContent = `${subject} (${fmtRateDisp}/hr)`;
    document.getElementById('pay-summary-datetime').textContent = `${dateFormatted} • ${this.selectedTime}`;
    document.getElementById('pay-summary-amount').textContent = fmtRateDisp;
    const paypalAmtLbl = document.getElementById('pay-paypal-amount-label');
    if (paypalAmtLbl) {
      paypalAmtLbl.textContent = fmtRateDisp;
    }

    // Configure Payment Choices based on Subscription Status
    const subOption = document.getElementById('pay-opt-subscription');
    const paypalOption = document.getElementById('pay-opt-paypal');
    const walletOptionEl = document.getElementById('pay-opt-wallet');
    const subCardBox = document.getElementById('pay-method-sub-card');
    const paypalCardBox = document.getElementById('pay-method-paypal-card');
    const walletCardEl = document.getElementById('pay-method-wallet-card');
    const subDesc = document.getElementById('pay-sub-credit-desc');
    const payText = document.getElementById('btn-pay-text');

    const hasActiveCredits = this.studentSubscription &&
      this.studentSubscription.status === 'active' &&
      this.studentSubscription.lessons_remaining > 0;

    if (walletOptionEl) walletOptionEl.checked = false;
    if (walletCardEl) walletCardEl.classList.remove('selected');

    if (hasActiveCredits) {
      const remaining = this.studentSubscription.lessons_remaining;
      if (subOption) {
        subOption.disabled = false;
        subOption.checked = true;
      }
      if (paypalOption) paypalOption.checked = false;
      this.paymentMethod = 'subscription';

      if (subCardBox) {
        subCardBox.classList.add('selected');
        subCardBox.classList.remove('disabled');
      }
      if (paypalCardBox) paypalCardBox.classList.remove('selected');

      if (subDesc) {
        const zeroFmt = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(0) : '$0.00';
        subDesc.textContent = `Deduct 1 lesson from your active plan (${remaining} lessons remaining) — ${zeroFmt} due today`;
      }
      if (payText) payText.textContent = 'Confirm Booking (Use 1 Lesson Credit)';
    } else {
      if (subOption) {
        subOption.disabled = true;
        subOption.checked = false;
      }
      if (paypalOption) paypalOption.checked = true;
      this.paymentMethod = 'paypal';

      if (subCardBox) {
        subCardBox.classList.add('disabled');
        subCardBox.classList.remove('selected');
      }
      if (paypalCardBox) paypalCardBox.classList.add('selected');

      if (subDesc) subDesc.textContent = 'No subscription lesson credits remaining on your account.';
      if (payText) payText.textContent = `Continue to Payment Step (${fmtRateDisp}) →`;
    }

    // Configure Wallet Option (Display balance specifically associated with the selected tutor)
    const walletOption = document.getElementById('pay-opt-wallet');
    const walletCardBox = document.getElementById('pay-method-wallet-card');
    const walletBalLabel = document.getElementById('pay-wallet-balance-label');
    const walletDesc = document.getElementById('pay-wallet-credit-desc');
    const walletStatusSub = document.getElementById('pay-wallet-status-sub');
    const tutorWalletBal = (typeof Auth !== 'undefined' && Auth.getTutorWalletBalance)
      ? Auth.getTutorWalletBalance(this.selectedTutor?.user_id || this.selectedTutor?.id, this.selectedTutor)
      : ((Auth.currentUser && parseFloat(Auth.currentUser.wallet_balance)) || 0);
    const totalWalletBal = (Auth.currentUser && parseFloat(Auth.currentUser.wallet_balance)) || 0;

    if (this.selectedTutor && typeof Auth !== 'undefined' && Auth.selectWalletEntity && Auth.isTutorBookedInWallet) {
      const uid = this.selectedTutor.user_id || this.selectedTutor.id;
      if (Auth.isTutorBookedInWallet(uid)) {
        Auth.selectWalletEntity(`tutor_${uid}`);
      }
    }

    const fmtBal = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(tutorWalletBal) : `$${tutorWalletBal.toFixed(2)}`;
    const fmtZero = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(0) : '$0.00';
    if (walletBalLabel) walletBalLabel.textContent = fmtBal;

    const otherCreditTutor = (Auth.walletDetails?.tutor_credits || []).find(tc => tc.balance > 0);
    const eligibleTutorName = (otherCreditTutor && otherCreditTutor.name) || (Auth.walletTutor && Auth.walletTutor.name) || 'another tutor';

    if (tutorWalletBal <= 0 && totalWalletBal <= 0) {
      if (walletCardBox) walletCardBox.style.opacity = '0.55';
      if (walletOption) walletOption.disabled = true;
      if (walletDesc) walletDesc.textContent = `Balance with ${this.selectedTutor.name}: ${fmtZero}. A new lesson can only be booked with wallet credit if you have a balance for this tutor.`;
      if (walletStatusSub) {
        walletStatusSub.textContent = `${fmtZero} Tutor Balance`;
        walletStatusSub.style.color = 'var(--charcoal-500)';
      }
    } else if (tutorWalletBal <= 0 && totalWalletBal > 0) {
      if (walletCardBox) {
        walletCardBox.classList.add('disabled');
        walletCardBox.style.opacity = '0.55';
        walletCardBox.style.cursor = 'not-allowed';
      }
      if (walletOption) walletOption.disabled = true;
      if (walletDesc) walletDesc.textContent = `Balance with ${this.selectedTutor.name}: $0.00. Your existing wallet credit is associated with ${eligibleTutorName} or Aviora Buddy.`;
      if (walletStatusSub) {
        walletStatusSub.textContent = '$0.00 for This Tutor';
        walletStatusSub.style.color = 'var(--danger)';
      }
    } else if (tutorWalletBal >= activeRate) {
      if (walletCardBox) {
        walletCardBox.classList.remove('disabled');
        walletCardBox.style.opacity = '1';
        walletCardBox.style.cursor = 'pointer';
      }
      if (walletOption) walletOption.disabled = false;
      if (walletDesc) walletDesc.textContent = `Use ${activeRate.toFixed(2)} from your ${tutorWalletBal.toFixed(2)} credited balance associated with ${this.selectedTutor.name}.`;
      if (walletStatusSub) {
        walletStatusSub.textContent = 'Eligible Tutor Balance';
        walletStatusSub.style.color = 'var(--success)';
      }
    } else {
      if (walletCardBox) walletCardBox.style.opacity = '0.65';
      if (walletOption) walletOption.disabled = true;
      if (walletDesc) walletDesc.textContent = `Balance for ${this.selectedTutor.name}: ${tutorWalletBal.toFixed(2)} (Insufficient for this ${activeRate.toFixed(2)} lesson)`;
      if (walletStatusSub) {
        walletStatusSub.textContent = `${tutorWalletBal.toFixed(2)} Available`;
        walletStatusSub.style.color = 'var(--charcoal-500)';
      }
    }

    this.showStep(2);
  },

  selectPaymentMethod(method) {
    const subject = document.getElementById('booking-subject-select')?.value;
    const activeRate = this.getTutorSubjectRate(this.selectedTutor, subject);
    const tutorWalletBal = (typeof Auth !== 'undefined' && Auth.getTutorWalletBalance)
      ? Auth.getTutorWalletBalance(this.selectedTutor?.user_id || this.selectedTutor?.id, this.selectedTutor)
      : ((Auth.currentUser && parseFloat(Auth.currentUser.wallet_balance)) || 0);

    if (method === 'wallet') {
      if (tutorWalletBal <= 0) {
        showToast(`You have $0.00 wallet credit associated with ${this.selectedTutor?.name || 'this tutor'}.`, 'warning');
        return;
      }
      if (tutorWalletBal < activeRate) {
        showToast(`Insufficient wallet credit for ${this.selectedTutor?.name || 'this tutor'} (${tutorWalletBal.toFixed(2)} available, ${activeRate.toFixed(2)} required).`, 'warning');
        return;
      }
    }

    this.paymentMethod = method;
    const subCardBox = document.getElementById('pay-method-sub-card');
    const walletCardBox = document.getElementById('pay-method-wallet-card');
    const paypalCardBox = document.getElementById('pay-method-paypal-card');
    const payText = document.getElementById('btn-pay-text');

    const subRadio = document.getElementById('pay-opt-subscription');
    const walletRadio = document.getElementById('pay-opt-wallet');
    const paypalRadio = document.getElementById('pay-opt-paypal');

    if (subRadio) subRadio.checked = (method === 'subscription');
    if (walletRadio) walletRadio.checked = (method === 'wallet');
    if (paypalRadio) paypalRadio.checked = (method === 'paypal');

    if (subCardBox) subCardBox.classList.toggle('selected', method === 'subscription');
    if (walletCardBox) walletCardBox.classList.toggle('selected', method === 'wallet');
    if (paypalCardBox) paypalCardBox.classList.toggle('selected', method === 'paypal');

    const fmtRateDisp = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.formatTutorRate(activeRate, this.selectedTutor) : `$${activeRate.toFixed(2)}`;
    if (payText) {
      if (method === 'subscription') {
        payText.textContent = 'Confirm Booking (Use 1 Lesson Credit)';
      } else if (method === 'wallet') {
        payText.textContent = `Pay ${fmtRateDisp} with Wallet Credit & Confirm`;
      } else {
        payText.textContent = `Continue to Payment Step (${fmtRateDisp}) →`;
      }
    }
  },

  async handlePaymentSubmit() {
    if (!this.selectedTutor || !this.selectedDate || !this.selectedTime) {
      showToast('Missing booking details. Please try again.', 'error');
      return;
    }

    const subject = document.getElementById('booking-subject-select')?.value;
    const notes = document.getElementById('booking-notes')?.value.trim() || '';
    const submitBtn = document.getElementById('btn-confirm-payment');

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span>Processing Booking &amp; Invoice...</span>';
      }

      if (this.paymentMethod === 'paypal' && typeof AvioraPayments !== 'undefined' && AvioraPayments.startInlinePaymentFlow) {
        await AvioraPayments.startInlinePaymentFlow({
          containerId: 'booking-paypal-inline-container',
          invoicePayload: {
            item_type: 'single_lesson',
            tutor_user_id: this.selectedTutor.user_id,
            subject,
            requested_date: this.selectedDate,
            requested_time: this.selectedTime,
            duration_hours: 1.0,
            notes
          }
        });
        this.showStep(3);
        return;
      }

      const payload = {
        tutor_user_id: this.selectedTutor.user_id,
        subject,
        requested_date: this.selectedDate,
        requested_time: this.selectedTime,
        duration_hours: 1.0,
        notes,
        payment_method: this.paymentMethod,
        student_timezone: (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getViewerTimezone === 'function')
          ? AvioraGeo.getViewerTimezone()
          : Intl.DateTimeFormat().resolvedOptions().timeZone
      };

      const res = await API.createRequest(payload);
      this.closeBookingModal();
      showToast(res.message, 'success');
      if (typeof res.new_wallet_balance !== 'undefined' && typeof Auth !== 'undefined' && Auth.updateWalletBalance) {
        Auth.updateWalletBalance(res.new_wallet_balance, res.wallet_tutor, res.wallet_details);
      }

      // Refresh student dashboard if on dashboard
      if (typeof Student !== 'undefined' && Student.loadDashboard) {
        await Student.loadDashboard();
      }

      // Navigate to student portal to view confirmed booking

      window.location.hash = '#student-portal';
      Router.handleRoute();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span id="btn-pay-text">Confirm &amp; Complete Payment</span>';
      }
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

  async renderTutorsSubBanner() {
    const banner = document.getElementById('tutors-student-sub-banner');
    if (!banner) return;

    const user = Auth.currentUser;
    if (!user || user.role !== 'student') {
      banner.style.display = 'none';
      return;
    }

    try {
      const res = await API.getStudentSubscription();
      const sub = this.isSubscriptionValid(res.activeSubscription) ? res.activeSubscription : null;
      if (sub && sub.status === 'active') {
        banner.className = 'booking-sub-card';
        banner.style.display = 'flex';
        banner.innerHTML = `
          <div class="booking-sub-meta">
            <div class="booking-sub-icon">${Icons.gem(20)}</div>
            <div>
              <div class="booking-sub-title">Your Subscription Status: Active • ${sub.plan_name}</div>
              <div class="booking-sub-desc">
                You have <strong>${sub.lessons_remaining}</strong> of ${sub.lessons_total} lessons remaining (Valid until ${sub.formatted_expires_at || 'cycle end'}). Select any educator below to schedule!
              </div>
            </div>
          </div>
          <div class="booking-sub-badge active">
            <span>● ${sub.lessons_remaining} Lesson Credits</span>
          </div>
        `;
      } else {
        banner.className = 'booking-sub-card inactive';
        banner.style.display = 'flex';
        banner.innerHTML = `
          <div class="booking-sub-meta">
            <div class="booking-sub-icon">${Icons.book(20)}</div>
            <div>
              <div class="booking-sub-title">Choose Your Tutor</div>
              <div class="booking-sub-desc">
                Select an educator below to book a 50-minute session, or check out our <a href="#subscriptions" style="color: var(--gold-800); font-weight: 700; text-decoration: underline;">Subscription Packages</a> for bundled lesson savings.
              </div>
            </div>
          </div>
          <a href="#subscriptions" class="btn btn-outline-gold btn-sm">Explore Plans</a>
        `;
      }
    } catch (e) {
      banner.style.display = 'none';
    }
  }
};

window.Tutors = Tutors;
