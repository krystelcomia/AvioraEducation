/**
 * AVIORA EDUCATION - DEDICATED CLASS SETUP & LESSON BOOKING PAGE LOGIC
 */

const BookLesson = {
  allTutors: [],
  selectedTutor: null,
  selectedSubject: '',
  selectedDate: null,
  selectedTime: null,
  selectedSlots: [],
  studentSubscription: null,
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(),
  paymentMethod: 'subscription',
  preferWalletMode: false,
  fromWalletRedirect: false,
  _isSubmitting: false,

  async init() {
    this.setupEventListeners();
    await this.loadPage();
  },

  setupEventListeners() {
    if (this._eventsInitialized) return;
    this._eventsInitialized = true;

    // Calendar month nav
    const prevBtn = document.getElementById('page-cal-prev');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        this.calMonth--;
        if (this.calMonth < 0) {
          this.calMonth = 11;
          this.calYear--;
        }
        this.renderCalendar();
      });
    }

    const nextBtn = document.getElementById('page-cal-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        this.calMonth++;
        if (this.calMonth > 11) {
          this.calMonth = 0;
          this.calYear++;
        }
        this.renderCalendar();
      });
    }

    // Subject select change
    const subjSelect = document.getElementById('page-booking-subject-select');
    if (subjSelect) {
      subjSelect.addEventListener('change', (e) => {
        this.selectedSubject = e.target.value;
        this.syncSelectedSubjectPricing();
      });
    }

    // Payment method choices
    const paySubCard = document.getElementById('page-pay-method-sub');
    if (paySubCard) {
      paySubCard.addEventListener('click', () => {
        if (!this.studentSubscription || this.studentSubscription.lessons_remaining <= 0) return;
        const opt = document.getElementById('page-pay-opt-sub');
        if (opt) opt.checked = true;
        this.setPaymentMethod('subscription');
      });
    }

    const payWalletCard = document.getElementById('page-pay-method-wallet');
    if (payWalletCard) {
      payWalletCard.addEventListener('click', () => {
        const opt = document.getElementById('page-pay-opt-wallet');
        if (opt && !opt.disabled) {
          opt.checked = true;
          this.setPaymentMethod('wallet');
        } else {
          const tutorWalletBal = this.getSelectedTutorCreditBalance();
          const requiredAmt = this.selectedSlots.length > 0 ? this.getTotalSelectedCost() : this.getSingleLessonPrice();
          const selTutorName = this.selectedTutor ? this.selectedTutor.name : 'this tutor';
          const otherCreditTutor = (Auth.walletDetails?.tutor_credits || []).find(tc => tc.balance > 0);

          if (tutorWalletBal <= 0 && otherCreditTutor) {
            showToast(`You have $0.00 credit with ${selTutorName}. Your remaining wallet credit ($${otherCreditTutor.balance.toFixed(2)}) is locked exclusively to ${otherCreditTutor.name}.`, 'warning');
          } else if (tutorWalletBal <= 0) {
            showToast(`No prepaid wallet credit available for ${selTutorName}.`, 'warning');
          } else {
            showToast(`Insufficient credit for ${selTutorName}: $${tutorWalletBal.toFixed(2)} available vs $${requiredAmt.toFixed(2)} needed.`, 'warning');
          }
        }
      });
    }

    // Confirm & Complete Payment button
    const confirmBtn = document.getElementById('btn-page-confirm-booking');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => this.handleBookingSubmit());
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

  getSelectedTutorCreditBalance(tutor = this.selectedTutor) {
    if (!tutor || typeof Auth === 'undefined' || !Auth.getTutorWalletBalance) return 0;
    const uid = tutor.user_id || tutor.id;
    return Math.round((parseFloat(Auth.getTutorWalletBalance(uid, tutor)) || 0) * 100) / 100;
  },

  getSingleLessonPrice() {
    return Math.round((this.getTutorSubjectRate(this.selectedTutor, this.selectedSubject) || 0) * 100) / 100;
  },

  getTotalSelectedCost() {
    if (!this.selectedSlots || this.selectedSlots.length === 0) return 0;
    return Math.round((this.selectedSlots.length * this.getSingleLessonPrice()) * 100) / 100;
  },

  isMultiSlotWalletActive() {
    if (!this.selectedTutor) return false;
    const singlePrice = this.getSingleLessonPrice();
    const tutorBal = this.getSelectedTutorCreditBalance();
    return this.paymentMethod === 'wallet' || (this.preferWalletMode && singlePrice > 0 && tutorBal >= singlePrice);
  },

  async loadPage() {
    const user = Auth.currentUser;
    if (!user) {
      showToast('Please sign in to set up and book a lesson.', 'info');
      window.location.hash = '#login';
      return;
    }

    // Parse URL parameters (#book-lesson?tutor_id=2&use_wallet=1)
    const hashParts = window.location.hash.split('?');
    let preselectedId = null;
    let useWalletParam = false;
    if (hashParts.length > 1) {
      const params = new URLSearchParams(hashParts[1]);
      preselectedId = params.get('tutor_id') || params.get('tutorId') || params.get('id');
      useWalletParam = params.get('use_wallet') === '1' || params.get('wallet') === '1';
    }
    this.fromWalletRedirect = Boolean(useWalletParam);
    this.preferWalletMode = Boolean(useWalletParam);

    // 1. Fetch Subscription, Wallet & Tutors in parallel for immediate DB accuracy
    const [subRes, , data] = await Promise.all([
      API.getStudentSubscription().catch(() => ({ activeSubscription: null })),
      (Auth.refreshWallet ? Auth.refreshWallet() : Promise.resolve()),
      API.getTutors().catch(() => ({ tutors: [] }))
    ]);

    this.studentSubscription = this.isSubscriptionValid(subRes?.activeSubscription) ? subRes.activeSubscription : null;
    this.renderSubscriptionCard();
    this.allTutors = data?.tutors || [];

    if (this.allTutors.length === 0) {
      const list = document.getElementById('page-tutor-selection-list');
      if (list) list.innerHTML = '<div style="color: var(--charcoal-500); padding: 1rem;">No tutors currently available.</div>';
      return;
    }

    if (!preselectedId && useWalletParam) {
      const firstCreditTutor = (Auth.walletDetails?.tutor_credits || []).find(tc => tc.balance > 0);
      preselectedId = firstCreditTutor?.tutor_id || Auth.walletTutor?.id || user.wallet_tutor_id || null;
    }

    let defaultTutor = this.allTutors[0];
    if (preselectedId) {
      const found = this.allTutors.find(t => t.user_id == preselectedId) || this.allTutors.find(t => t.id == preselectedId);
      if (found) defaultTutor = found;
    }

    this.renderTutorPicker();
    this.selectTutor(defaultTutor, { preserveWalletIntent: true });

    const selItem = document.querySelector(`.tutor-picker-item[data-tutor-id="${defaultTutor.id}"]`);
    if (selItem && typeof selItem.scrollIntoView === 'function') {
      selItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  },

  renderSubscriptionCard() {
    const card = document.getElementById('page-booking-subscription-card');
    if (!card) return;

    if (this.studentSubscription && this.studentSubscription.status === 'active') {
      const remaining = this.studentSubscription.lessons_remaining;
      const total = this.studentSubscription.lessons_total;
      const hasCredits = remaining > 0;
      card.className = 'booking-sub-card';
      card.innerHTML = `
        <div class="booking-sub-meta">
          <div class="booking-sub-icon">${Icons.gem(20)}</div>
          <div>
            <div class="booking-sub-title">Your Subscription Status: Active • ${this.studentSubscription.plan_name}</div>
            <div class="booking-sub-desc">
              You have <strong>${remaining}</strong> of ${total} lessons remaining • Valid until ${this.studentSubscription.formatted_expires_at || 'cycle end'}.
              ${hasCredits ? ' You can book this session using 1 lesson credit ($0.00 charge today)!' : ' 0 credits remaining on this cycle.'}
            </div>
          </div>
        </div>
        <div class="booking-sub-badge ${hasCredits ? 'active' : 'empty'}">
          <span>${hasCredits ? '● Active' : '○ 0 Credits'}</span>
          <span>(${remaining} lesson${remaining === 1 ? '' : 's'} remaining)</span>
        </div>
      `;
    } else {
      card.className = 'booking-sub-card inactive';
      card.innerHTML = `
        <div class="booking-sub-meta">
          <div class="booking-sub-icon">${Icons.creditCard(20)}</div>
          <div>
            <div class="booking-sub-title">Your Subscription Status: No Active Plan</div>
            <div class="booking-sub-desc">
              0 lesson credits available. Lessons will be billed per session with Credit or Debit card upon checkout.
            </div>
          </div>
        </div>
        <div class="booking-sub-badge empty">
          <span>○ Standard Card Billing</span>
        </div>
      `;
    }
  },

  renderTutorPicker() {
    const container = document.getElementById('page-tutor-selection-list');
    if (!container) return;

    container.innerHTML = this.allTutors.map(t => {
      const tCredit = this.getSelectedTutorCreditBalance(t);
      const creditBadgeHtml = tCredit > 0
        ? `<div class="tutor-credit-chip">Wallet Credit: $${tCredit.toFixed(2)}</div>`
        : '';
      return `
      <div class="tutor-picker-item ${this.selectedTutor?.id === t.id ? 'selected' : ''}" data-tutor-id="${t.id}">
        <div class="tutor-picker-meta">
          <img src="${t.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'}" alt="${t.name}" class="tutor-picker-avatar" />
          <div style="min-width: 0;">
            <div class="tutor-picker-name">${t.name}</div>
            <div class="tutor-picker-sub">${t.headline || t.institution || 'Verified Specialist'}</div>
            <div style="font-size: 0.6366rem; color: var(--gold-800); font-weight: 600; margin-top: 0.15rem; display: flex; align-items: center; gap: 0.2rem;">${Icons.star(12)} ${t.rating ? t.rating.toFixed(1) : '5.0'} (${t.reviews_count || 0} reviews)</div>
            ${creditBadgeHtml}
          </div>
        </div>
        <div class="tutor-picker-rate">
          <div class="tutor-picker-price">$${t.hourly_rate}</div>
          <div class="tutor-picker-badge">per 50-min</div>
        </div>
      </div>
    `;
    }).join('');

    container.querySelectorAll('.tutor-picker-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.tutorId;
        const tutor = this.allTutors.find(t => t.id == id);
        if (tutor) this.selectTutor(tutor, { preserveWalletIntent: false });
      });
    });
  },

  renderWalletTutorBanner() {
    const banner = document.getElementById('page-wallet-tutor-banner');
    if (!banner || !this.selectedTutor) {
      if (banner) banner.style.display = 'none';
      return;
    }

    const tutor = this.selectedTutor;
    const tutorCredit = this.getSelectedTutorCreditBalance(tutor);
    if (tutorCredit <= 0 && !this.fromWalletRedirect) {
      banner.style.display = 'none';
      return;
    }

    const singlePrice = this.getSingleLessonPrice();
    const fmtRate = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.formatTutorRate(singlePrice, tutor)
      : `$${singlePrice.toFixed(2)}`;
    const queuedCount = this.selectedSlots.length;
    const queuedCost = this.paymentMethod === 'wallet' ? this.getTotalSelectedCost() : 0;
    const remainingAfter = Math.max(0, Math.round((tutorCredit - queuedCost) * 100) / 100);
    const fullLessonsPossible = singlePrice > 0 ? Math.floor(tutorCredit / singlePrice) : 0;
    const isShortForNext = (tutorCredit > 0 && tutorCredit < singlePrice) ||
      (this.paymentMethod === 'wallet' && queuedCount > 0 && remainingAfter > 0 && remainingAfter < singlePrice);

    banner.style.display = 'flex';
    banner.innerHTML = `
      <div class="wallet-tutor-banner-profile">
        <img src="${tutor.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'}" alt="${tutor.name}" class="wallet-tutor-banner-avatar" />
        <div style="min-width: 0;">
          <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap; margin-bottom: 0.2rem;">
            <span class="badge-gold" style="font-size: 0.6233rem;">Selected Tutor Prepaid Credit</span>
            <span style="font-size: 0.6366rem; font-weight: 700; color: var(--gold-800);">${Icons.star(12)} ${tutor.rating ? tutor.rating.toFixed(1) : '5.0'} • ${fmtRate} / 50-min</span>
          </div>
          <div style="font-size: 0.9666rem; font-weight: 800; color: var(--charcoal-950);">${tutor.name}</div>
          <div style="font-size: 0.7166rem; color: var(--charcoal-600);">${tutor.headline || tutor.institution || 'Verified University Educator'}</div>
          <div style="font-size: 0.6466rem; color: ${isShortForNext ? '#92400E' : 'var(--charcoal-600)'}; margin-top: 0.25rem; font-weight: 600;">
            ${tutorCredit <= 0
              ? `No remaining wallet balance for ${tutor.name}. Use PayPal / GCash or Subscription below.`
              : tutorCredit < singlePrice
                ? `Remaining credit $${tutorCredit.toFixed(2)} is below 1 full lesson (${fmtRate}). Use PayPal / GCash or Subscription.`
                : `Prepaid credit locked exclusively to ${tutor.name} — covers up to ${fullLessonsPossible} full lesson${fullLessonsPossible === 1 ? '' : 's'} (${queuedCount > 0 && this.paymentMethod === 'wallet' ? 'click slots to add or remove lessons' : 'select dates & slots below'}).`}
          </div>
        </div>
      </div>
      <div class="wallet-tutor-banner-stats">
        <div class="wallet-tutor-stat-box">
          <div class="wallet-tutor-stat-label">Available Credit</div>
          <div class="wallet-tutor-stat-val" id="banner-tutor-credit-available">$${tutorCredit.toFixed(2)}</div>
        </div>
        <div class="wallet-tutor-stat-box">
          <div class="wallet-tutor-stat-label">Queued Booking</div>
          <div class="wallet-tutor-stat-val" id="banner-tutor-queued-cost" style="color: var(--charcoal-900);">${queuedCount} ($${(queuedCount * singlePrice).toFixed(2)})</div>
        </div>
        <div class="wallet-tutor-stat-box">
          <div class="wallet-tutor-stat-label">Remaining After</div>
          <div class="wallet-tutor-stat-val" id="banner-tutor-credit-remaining" style="color: ${remainingAfter > 0 && remainingAfter < singlePrice ? '#B45309' : '#059669'};">$${remainingAfter.toFixed(2)}</div>
        </div>
      </div>
    `;
  },

  renderSelectedSlotsSummary() {
    const box = document.getElementById('page-selected-slots-box');
    const summaryDT = document.getElementById('page-pay-summary-datetime');
    const summaryDuration = document.getElementById('page-pay-summary-duration');
    const summaryAmountLabel = document.getElementById('page-pay-summary-amount-label');
    const summaryAmount = document.getElementById('page-pay-summary-amount');
    const paypalAmount = document.getElementById('page-pay-paypal-amount');
    const walletAfterRow = document.getElementById('page-pay-summary-wallet-row');
    const walletAfterVal = document.getElementById('page-pay-summary-wallet-after');
    const insNote = document.getElementById('page-wallet-insufficiency-note');

    const singlePrice = this.getSingleLessonPrice();
    const fmtSingle = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.formatTutorRate(singlePrice, this.selectedTutor)
      : `$${singlePrice.toFixed(2)}`;
    const count = this.selectedSlots.length;
    const totalCost = count > 0 ? this.getTotalSelectedCost() : singlePrice;
    const fmtTotal = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.formatTutorRate(totalCost, this.selectedTutor)
      : `$${totalCost.toFixed(2)}`;
    const tutorCredit = this.getSelectedTutorCreditBalance();
    const remainingAfter = Math.max(0, Math.round((tutorCredit - (this.paymentMethod === 'wallet' && count > 0 ? totalCost : 0)) * 100) / 100);

    if (box) {
      if (count === 0) {
        box.style.display = 'none';
        box.innerHTML = '';
      } else {
        const canAddMoreWallet = this.paymentMethod === 'wallet' && remainingAfter >= singlePrice;
        box.style.display = 'block';
        box.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem;">
            <span style="font-size: 0.6766rem; font-weight: 800; color: var(--charcoal-900); text-transform: uppercase; letter-spacing: 0.03em;">Selected Lesson${count > 1 ? 's' : ''} (${count})</span>
            ${count > 1 ? '<button type="button" onclick="BookLesson.clearQueuedSlots()" style="border:none;background:transparent;color:var(--gold-800);font-size:0.6366rem;font-weight:700;cursor:pointer;">Clear All</button>' : ''}
          </div>
          ${canAddMoreWallet ? `<div style="font-size: 0.6233rem; color: var(--gold-800); font-weight: 600; margin-top: 0.2rem;">You can select additional date/time slots within your $${remainingAfter.toFixed(2)} remaining balance.</div>` : ''}
          <div class="selected-slots-list">
            ${this.selectedSlots.map((s, idx) => `
              <div class="selected-slot-pill">
                <div style="min-width: 0;">
                  <div style="font-weight: 700; color: var(--charcoal-900);">${s.formattedDateTime}</div>
                  <div style="font-size: 0.6233rem; color: var(--charcoal-500);">Lesson #${idx + 1} • ${fmtSingle}</div>
                </div>
                <button type="button" class="selected-slot-remove" title="Remove slot" onclick="BookLesson.removeQueuedSlot(${idx})">×</button>
              </div>
            `).join('')}
          </div>
        `;
      }
    }

    if (summaryDT) {
      if (count === 0) {
        summaryDT.textContent = '-';
      } else if (count === 1) {
        summaryDT.textContent = this.selectedSlots[0].formattedDateTime;
      } else {
        summaryDT.textContent = `${count} lessons queued (see list above)`;
      }
    }
    if (summaryDuration) {
      summaryDuration.textContent = count > 1 ? `${count} × 50 Minutes` : '50 Minutes';
    }
    if (summaryAmountLabel) {
      summaryAmountLabel.textContent = count > 1 ? `Total (${count} Lessons):` : 'Session Amount:';
    }
    if (summaryAmount) summaryAmount.textContent = count > 0 ? fmtTotal : fmtSingle;
    if (paypalAmount) paypalAmount.textContent = fmtSingle;

    if (walletAfterRow && walletAfterVal) {
      if (tutorCredit > 0 && this.paymentMethod === 'wallet' && count > 0) {
        walletAfterRow.style.display = 'flex';
        walletAfterVal.textContent = `$${remainingAfter.toFixed(2)}`;
        walletAfterVal.style.color = remainingAfter < singlePrice ? '#B45309' : '#059669';
      } else {
        walletAfterRow.style.display = 'none';
      }
    }

    if (insNote) {
      const selTutorName = this.selectedTutor ? this.selectedTutor.name : 'this tutor';
      const hasSubCredits = this.studentSubscription && this.studentSubscription.status === 'active' && this.studentSubscription.lessons_remaining > 0;
      const altOptionsText = hasSubCredits
        ? 'available payment options below (Active Subscription Credit or PayPal / GCash)'
        : 'PayPal / GCash below (or purchase an Aviora Subscription plan)';

      if (tutorCredit > 0 && tutorCredit < singlePrice) {
        const shortfall = Math.max(0, Math.round((singlePrice - tutorCredit) * 100) / 100);
        insNote.style.display = 'block';
        insNote.innerHTML = `<strong>Insufficient Credit for Full Lesson:</strong> Your remaining balance with <strong>${selTutorName}</strong> is <strong>$${tutorCredit.toFixed(2)}</strong> ($${shortfall.toFixed(2)} short for a $${singlePrice.toFixed(2)} lesson). Unused credits stay saved in your account — choose ${altOptionsText}.`;
      } else if (this.paymentMethod === 'wallet' && count > 0 && remainingAfter > 0 && remainingAfter < singlePrice) {
        const shortfall = Math.max(0, Math.round((singlePrice - remainingAfter) * 100) / 100);
        insNote.style.display = 'block';
        insNote.innerHTML = `<strong>Remaining Balance After Booking: $${remainingAfter.toFixed(2)}</strong> — insufficient for another complete $${singlePrice.toFixed(2)} lesson with ${selTutorName} ($${shortfall.toFixed(2)} short). Confirm these ${count} lesson(s) now, and book additional sessions via ${altOptionsText}.`;
      } else {
        insNote.style.display = 'none';
        insNote.innerHTML = '';
      }
    }
  },

  removeQueuedSlot(index) {
    if (!Array.isArray(this.selectedSlots) || index < 0 || index >= this.selectedSlots.length) return;
    this.selectedSlots.splice(index, 1);
    const last = this.selectedSlots[this.selectedSlots.length - 1] || null;
    if (last) {
      this.selectedDate = last.date;
      this.selectedTime = last.time;
    } else {
      this.selectedTime = null;
    }
    this.renderCalendar();
    this.refreshSlotButtonStates();
    this.configurePaymentOptions();
    this.renderWalletTutorBanner();
    this.renderSelectedSlotsSummary();
    this.updateButtonText();
  },

  clearQueuedSlots() {
    this.selectedSlots = [];
    this.selectedTime = null;
    this.renderCalendar();
    this.refreshSlotButtonStates();
    this.configurePaymentOptions();
    this.renderWalletTutorBanner();
    this.renderSelectedSlotsSummary();
    this.updateButtonText();
  },

  refreshSlotButtonStates() {
    const buttons = document.querySelectorAll('#page-booking-slots-container .slot-pill-btn[data-slot-date][data-slot-key]');
    buttons.forEach(btn => {
      const sDate = btn.dataset.slotDate;
      const sKey = btn.dataset.slotKey;
      const isActive = this.selectedSlots.some(s => s.date === sDate && s.time === sKey);
      btn.classList.toggle('active', isActive);
    });
  },

  getTutorSubjectRate(tutor, subjectName) {
    if (!tutor) return 50;
    const baseRate = Number(tutor.hourly_rate) || 50;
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

  syncSelectedSubjectPricing() {
    if (!this.selectedTutor) return;
    const activeRate = this.getTutorSubjectRate(this.selectedTutor, this.selectedSubject);
    const fmtRate = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.formatTutorRate(activeRate, this.selectedTutor)
      : `$${activeRate.toFixed(2)}`;
    const subjSummary = document.getElementById('page-pay-summary-subject');
    const calTutorLabel = document.getElementById('page-cal-tutor-label');

    if (subjSummary) subjSummary.textContent = `${this.selectedSubject || 'Tutoring Session'} (${fmtRate}/hr)`;
    if (calTutorLabel) calTutorLabel.textContent = `Showing live schedule for ${this.selectedTutor.name} • ${fmtRate}/hour (${this.selectedSubject})`;

    this.configurePaymentOptions();
    this.renderWalletTutorBanner();
    this.renderSelectedSlotsSummary();
    this.updateButtonText();
  },

  selectTutor(tutor, opts = {}) {
    if (!opts.preserveWalletIntent) {
      this.fromWalletRedirect = false;
      this.preferWalletMode = false;
    }
    this.selectedTutor = tutor;
    this.selectedDate = null;
    this.selectedTime = null;
    this.selectedSlots = [];
    this.showCheckoutStep('review');

    // Update active highlight in picker list
    document.querySelectorAll('.tutor-picker-item').forEach(item => {
      item.classList.toggle('selected', item.dataset.tutorId == tutor.id);
    });

    const tutorBadge = document.getElementById('selected-tutor-badge');
    if (tutorBadge) tutorBadge.textContent = tutor.name;

    // Populate Subjects with individual rates
    const subjSelect = document.getElementById('page-booking-subject-select');
    if (subjSelect) {
      subjSelect.innerHTML = (tutor.subjects || []).map(s => {
        const sRate = this.getTutorSubjectRate(tutor, s);
        return `<option value="${s}">${s} ($${sRate.toFixed(2)}/hr)</option>`;
      }).join('');
      this.selectedSubject = subjSelect.value;
    }

    const activeRate = this.getTutorSubjectRate(tutor, this.selectedSubject);
    const calTutorLabel = document.getElementById('page-cal-tutor-label');
    if (calTutorLabel) calTutorLabel.textContent = `Showing live schedule for ${tutor.name} • $${activeRate.toFixed(2)}/hour`;

    // Reset calendar & slots
    const now = new Date();
    this.calYear = now.getFullYear();
    this.calMonth = now.getMonth();
    this.renderCalendar();

    const slotsContainer = document.getElementById('page-booking-slots-container');
    if (slotsContainer) {
      slotsContainer.innerHTML = '<div style="color: var(--charcoal-500); font-size: 0.7666rem; grid-column: 1 / -1; padding: 0.5rem 0;">Please select an available date on the calendar above.</div>';
    }
    const dateLabel = document.getElementById('page-booking-date-label');
    if (dateLabel) dateLabel.textContent = 'Select a date above';

    // Update Order Summary
    const fmtRate = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.formatTutorRate(activeRate, tutor)
      : `$${activeRate.toFixed(2)}`;
    const summaryTutor = document.getElementById('page-pay-summary-tutor');
    const summarySubj = document.getElementById('page-pay-summary-subject');

    if (summaryTutor) summaryTutor.textContent = `${tutor.name} (${tutor.highest_degree || 'Specialist'})`;
    if (summarySubj) summarySubj.textContent = `${this.selectedSubject || (tutor.subjects && tutor.subjects[0]) || 'Tutoring Session'} (${fmtRate}/hr)`;

    // Configure payment radio availability, banner, and slots summary
    this.configurePaymentOptions();
    this.renderWalletTutorBanner();
    this.renderSelectedSlotsSummary();
    this.updateButtonText();
  },

  renderCalendar() {
    const grid = document.getElementById('page-cal-days-grid');
    const label = document.getElementById('page-cal-month-label');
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

    for (let i = 0; i < firstDayIndex; i++) {
      const blank = document.createElement('div');
      blank.className = 'cal-day-cell other-month';
      grid.appendChild(blank);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const cellDate = new Date(this.calYear, this.calMonth, day);
      const cellTime = cellDate.getTime();
      const dayOfWeekName = dayNames[cellDate.getDay()];
      const isPast = cellTime < todayMidnight;
      const isToday = cellTime === todayMidnight;

      const dateStr = `${this.calYear}-${String(this.calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isSelected = this.selectedDate === dateStr;
      const isDateOccupied = !isPast && typeof Tutors !== 'undefined' && Tutors.isTutorDateOccupied(this.selectedTutor, dateStr, dayOfWeekName);
      const hasQueuedOnDate = this.selectedSlots.some(s => s.date === dateStr);
      const blocks = typeof Tutors !== 'undefined'
        ? Tutors.getTutorDateBlocks(this.selectedTutor, dateStr, dayOfWeekName)
        : ((this.selectedTutor?.availability_schedule || {})[dayOfWeekName] || []);
      const hasTutorSchedule = !isDateOccupied && blocks.length > 0;
      const isAvailable = !isPast && hasTutorSchedule;

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cal-day-cell';

      if (isToday) cell.classList.add('is-today');
      if (hasQueuedOnDate) cell.classList.add('has-queued-slot');

      if (isDateOccupied) {
        cell.classList.add('date-occupied');
        if (isSelected) cell.classList.add('selected');
        cell.title = 'Not Available / Date Occupied — Tutor marked this date as unavailable';
        cell.innerHTML = `<span>${day}</span><span class="cal-occupied-tag">Unavail</span>`;
        cell.addEventListener('click', () => {
          this.selectDate(dateStr);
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
          this.selectDate(dateStr);
        });
      }

      grid.appendChild(cell);
    }
  },

  selectDate(dateStr) {
    this.selectedDate = dateStr;

    this.renderCalendar();

    const parsedDate = new Date(dateStr + 'T00:00:00');
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayName = dayNames[parsedDate.getDay()];
    const dateFormatted = parsedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

    const label = document.getElementById('page-booking-date-label');
    const slotsContainer = document.getElementById('page-booking-slots-container');
    this.updateButtonText();

    const isDateOccupied = typeof Tutors !== 'undefined' && Tutors.isTutorDateOccupied(this.selectedTutor, dateStr, dayName);
    if (isDateOccupied) {
      if (label) label.innerHTML = `<span style="color: #DC2626; font-weight: 700; display: inline-flex; align-items: center; gap: 0.35rem;">${Icons.ban(13)} ${dateFormatted} — Not Available / Date Occupied</span>`;
      if (slotsContainer) {
        slotsContainer.innerHTML = `
          <div class="student-date-occupied-notice" style="grid-column: 1 / -1; background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: var(--radius-md); padding: 0.9rem 1rem; color: #B91C1C; font-size: 0.7566rem; display: flex; align-items: center; gap: 0.6rem;">
            <span style="display: flex; align-items: center; color: #DC2626;">${Icons.ban(18)}</span>
            <div>
              <strong>Not Available / Date Occupied:</strong> ${this.selectedTutor?.name || 'This tutor'} has marked <strong>${dateFormatted}</strong> as unavailable. Please select another available date on the calendar.
            </div>
          </div>
        `;
      }
      return;
    }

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
      const converted = AvioraGeo.getConvertedSlotsForStudent(dateStr, this.selectedTutor, studentTz, 50);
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
            const slotEnd = `${String(h).padStart(2, '0')}:50`;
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
      slotsContainer.innerHTML = '<div style="color: var(--charcoal-500); font-size: 0.7666rem; grid-column: 1 / -1;">No slots available on this day.</div>';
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
      // 3-hour minimum notice
      const slotDateTime = slot.rawUtc || new Date(`${dateStr}T${slot.start}:00`).getTime();
      const isUnder3Hours = (slotDateTime - now) < (3 * 60 * 60 * 1000);
      const occState = typeof Tutors !== 'undefined'
        ? Tutors.getTutorSlotOccupancyState(this.selectedTutor, slot.tutorDate || dateStr, slot.tutorDayName || dayName, slot.tutorHour ?? slot.hour)
        : { occupied: false };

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
        btn.dataset.slotDate = dateStr;
        btn.dataset.slotKey = slot.key;
        if (this.selectedSlots.some(s => s.date === dateStr && s.time === slot.key)) {
          btn.classList.add('active');
        }
        btn.innerHTML = `<span>${displayLabel}</span><span class="slot-sub">50 min class</span>`;
        btn.addEventListener('click', () => {
          this.selectSlot(slot.key, `${dateFormatted} at ${displayLabel}`, dateStr, displayLabel);
        });
      }
      slotsContainer.appendChild(btn);
    });
  },

  selectSlot(slotKey, formattedDateTime, dateStr = this.selectedDate, displayLabel = slotKey) {
    if (!dateStr) return;
    const singlePrice = this.getSingleLessonPrice();
    const tutorCredit = this.getSelectedTutorCreditBalance();
    const tutorName = this.selectedTutor ? this.selectedTutor.name : 'this tutor';

    if (this.isMultiSlotWalletActive()) {
      const existingIdx = this.selectedSlots.findIndex(s => s.date === dateStr && s.time === slotKey);
      if (existingIdx !== -1) {
        this.selectedSlots.splice(existingIdx, 1);
      } else {
        if (this.selectedSlots.length >= 20) {
          showToast('Maximum 20 lessons per booking batch.', 'warning');
          return;
        }
        const currentCost = this.getTotalSelectedCost();
        const projectedCost = Math.round((currentCost + singlePrice) * 100) / 100;
        if (projectedCost > tutorCredit) {
          const remainingLeft = Math.max(0, Math.round((tutorCredit - currentCost) * 100) / 100);
          showToast(
            `Remaining credit for ${tutorName} is $${remainingLeft.toFixed(2)} — insufficient for another $${singlePrice.toFixed(2)} lesson. Confirm these ${this.selectedSlots.length} session(s) first or switch to PayPal / Subscription for additional lessons.`,
            'warning'
          );
          return;
        }
        this.selectedSlots.push({
          date: dateStr,
          time: slotKey,
          displayLabel,
          formattedDateTime
        });
      }
    } else {
      this.selectedSlots = [{
        date: dateStr,
        time: slotKey,
        displayLabel,
        formattedDateTime
      }];
    }

    const lastSlot = this.selectedSlots[this.selectedSlots.length - 1] || null;
    this.selectedDate = lastSlot ? lastSlot.date : dateStr;
    this.selectedTime = lastSlot ? lastSlot.time : null;

    this.renderCalendar();
    this.refreshSlotButtonStates();
    this.configurePaymentOptions();
    this.renderWalletTutorBanner();
    this.renderSelectedSlotsSummary();
    this.updateButtonText();
  },

  configurePaymentOptions() {
    const subOption = document.getElementById('page-pay-opt-sub');
    const paypalOption = document.getElementById('page-pay-opt-paypal');
    const walletOptEl = document.getElementById('page-pay-opt-wallet');
    const subCardBox = document.getElementById('page-pay-method-sub');
    const paypalCardBox = document.getElementById('page-pay-method-paypal');
    const walletCardEl = document.getElementById('page-pay-method-wallet');
    const subDesc = document.getElementById('page-pay-sub-desc');

    const hasActiveCredits = this.studentSubscription &&
                             this.studentSubscription.status === 'active' &&
                             this.studentSubscription.lessons_remaining > 0;

    const tutorWalletBal = this.getSelectedTutorCreditBalance();
    const totalWalletBal = (Auth.currentUser && parseFloat(Auth.currentUser.wallet_balance)) || 0;
    const singlePrice = this.getSingleLessonPrice();
    const queuedCount = this.selectedSlots.length;
    const requiredWalletAmt = queuedCount > 0 ? this.getTotalSelectedCost() : singlePrice;

    if (this.selectedTutor && typeof Auth !== 'undefined' && Auth.selectWalletEntity && Auth.isTutorBookedInWallet) {
      const uid = this.selectedTutor.user_id || this.selectedTutor.id;
      if (Auth.isTutorBookedInWallet(uid)) {
        Auth.selectWalletEntity(`tutor_${uid}`);
      }
    }

    // Configure Wallet Option (Display balance specifically associated with the selected tutor)
    const walletBalLabel = document.getElementById('page-pay-wallet-balance');
    const walletDesc = document.getElementById('page-pay-wallet-desc');
    const walletStatus = document.getElementById('page-pay-wallet-status');

    if (walletBalLabel) walletBalLabel.textContent = `$${tutorWalletBal.toFixed(2)}`;

    const otherCreditTutor = (Auth.walletDetails?.tutor_credits || []).find(tc => tc.balance > 0);
    const eligibleTutorName = (otherCreditTutor && otherCreditTutor.name) || (Auth.walletTutor && Auth.walletTutor.name) || 'another tutor';
    const selTutorName = this.selectedTutor ? this.selectedTutor.name : 'this tutor';
    const canUseWallet = tutorWalletBal > 0 && tutorWalletBal >= requiredWalletAmt;

    if (tutorWalletBal <= 0 && totalWalletBal <= 0) {
      if (walletCardEl) {
        walletCardEl.classList.add('disabled');
        walletCardEl.style.opacity = '0.55';
        walletCardEl.style.cursor = 'not-allowed';
      }
      if (walletOptEl) walletOptEl.disabled = true;
      if (walletDesc) walletDesc.textContent = `Balance with ${selTutorName}: $0.00. A new lesson can only be booked with wallet credit if you have a balance for this tutor.`;
      if (walletStatus) {
        walletStatus.textContent = '$0.00 Tutor Balance';
        walletStatus.style.color = 'var(--charcoal-500)';
      }
    } else if (tutorWalletBal <= 0 && totalWalletBal > 0) {
      if (walletCardEl) {
        walletCardEl.classList.add('disabled');
        walletCardEl.style.opacity = '0.55';
        walletCardEl.style.cursor = 'not-allowed';
      }
      if (walletOptEl) walletOptEl.disabled = true;
      if (walletDesc) walletDesc.textContent = `Balance with ${selTutorName}: $0.00. Your existing wallet credit is locked to ${eligibleTutorName} or Aviora Buddy.`;
      if (walletStatus) {
        walletStatus.textContent = '$0.00 for This Tutor';
        walletStatus.style.color = 'var(--danger)';
      }
    } else if (canUseWallet) {
      const remainingAfter = Math.max(0, Math.round((tutorWalletBal - requiredWalletAmt) * 100) / 100);
      if (walletCardEl) {
        walletCardEl.classList.remove('disabled');
        walletCardEl.style.opacity = '1';
        walletCardEl.style.cursor = 'pointer';
      }
      if (walletOptEl) walletOptEl.disabled = false;
      if (walletDesc) {
        walletDesc.textContent = queuedCount > 1
          ? `Deduct $${requiredWalletAmt.toFixed(2)} (${queuedCount} lessons) from $${tutorWalletBal.toFixed(2)} — $${remainingAfter.toFixed(2)} left for ${selTutorName}.`
          : `Use $${requiredWalletAmt.toFixed(2)} from $${tutorWalletBal.toFixed(2)} credited to ${selTutorName} — $${remainingAfter.toFixed(2)} remaining.`;
      }
      if (walletStatus) {
        walletStatus.textContent = 'Eligible Tutor Balance';
        walletStatus.style.color = 'var(--success)';
      }
    } else {
      const shortfall = Math.max(0, Math.round((requiredWalletAmt - tutorWalletBal) * 100) / 100);
      if (walletCardEl) {
        walletCardEl.classList.add('disabled');
        walletCardEl.style.opacity = '0.65';
        walletCardEl.style.cursor = 'not-allowed';
      }
      if (walletOptEl) walletOptEl.disabled = true;
      if (walletDesc) walletDesc.textContent = `Balance for ${selTutorName}: $${tutorWalletBal.toFixed(2)} ($${shortfall.toFixed(2)} short for $${requiredWalletAmt.toFixed(2)}). Choose another payment option.`;
      if (walletStatus) {
        walletStatus.textContent = `$${tutorWalletBal.toFixed(2)} Remaining`;
        walletStatus.style.color = '#B45309';
      }
    }

    if (hasActiveCredits) {
      const remaining = this.studentSubscription.lessons_remaining;
      if (subOption) subOption.disabled = false;
      if (subCardBox) subCardBox.classList.remove('disabled');
      if (subDesc) {
        subDesc.textContent = `Deduct 1 lesson from your active plan (${remaining} lessons remaining) — $0.00 due today`;
      }
    } else {
      if (subOption) {
        subOption.disabled = true;
        subOption.checked = false;
      }
      if (subCardBox) {
        subCardBox.classList.add('disabled');
        subCardBox.classList.remove('selected');
      }
      if (subDesc) subDesc.textContent = 'No subscription lesson credits remaining on your account.';
    }

    // Decide active selected payment method cleanly:
    // Priority: explicit wallet redirect with sufficient tutor credit > stay on wallet if still eligible > subscription (for <=1 slot) > paypal
    let chosenMethod = this.paymentMethod;
    if (this.preferWalletMode && canUseWallet) {
      chosenMethod = 'wallet';
    } else if (chosenMethod === 'wallet' && canUseWallet) {
      chosenMethod = 'wallet';
    } else if (hasActiveCredits && queuedCount <= 1 && chosenMethod !== 'paypal') {
      chosenMethod = 'subscription';
    } else if (!canUseWallet && chosenMethod === 'wallet') {
      chosenMethod = hasActiveCredits && queuedCount <= 1 ? 'subscription' : 'paypal';
    } else if (!chosenMethod || (chosenMethod === 'subscription' && !hasActiveCredits)) {
      chosenMethod = canUseWallet && tutorWalletBal >= singlePrice ? 'wallet' : 'paypal';
    }

    this.paymentMethod = chosenMethod;
    if (subOption) subOption.checked = (chosenMethod === 'subscription');
    if (walletOptEl) walletOptEl.checked = (chosenMethod === 'wallet');
    if (paypalOption) paypalOption.checked = (chosenMethod === 'paypal');
    if (subCardBox) subCardBox.classList.toggle('selected', chosenMethod === 'subscription');
    if (walletCardEl) walletCardEl.classList.toggle('selected', chosenMethod === 'wallet');
    if (paypalCardBox) paypalCardBox.classList.toggle('selected', chosenMethod === 'paypal');

    this.updateButtonText();
  },

  setPaymentMethod(method) {
    const tutorWalletBal = this.getSelectedTutorCreditBalance();
    const queuedCount = this.selectedSlots.length;
    const singlePrice = this.getSingleLessonPrice();
    const requiredAmt = queuedCount > 0 ? this.getTotalSelectedCost() : singlePrice;

    if (method === 'wallet') {
      if (tutorWalletBal <= 0) {
        showToast(`You have $0.00 wallet credit associated with ${this.selectedTutor ? this.selectedTutor.name : 'this tutor'}.`, 'warning');
        return;
      }
      if (tutorWalletBal < requiredAmt) {
        showToast(`Insufficient wallet credit for ${this.selectedTutor ? this.selectedTutor.name : 'this tutor'} ($${tutorWalletBal.toFixed(2)} available, $${requiredAmt.toFixed(2)} required).`, 'warning');
        return;
      }
      this.preferWalletMode = true;
    } else {
      this.preferWalletMode = false;
      if (this.selectedSlots.length > 1) {
        this.selectedSlots = [this.selectedSlots[this.selectedSlots.length - 1]];
        const kept = this.selectedSlots[0];
        this.selectedDate = kept.date;
        this.selectedTime = kept.time;
        showToast('Single-lesson mode applies to PayPal / Subscription — kept your latest selected slot.', 'info');
      }
    }

    this.paymentMethod = method;
    const subCardBox = document.getElementById('page-pay-method-sub');
    const walletCardBox = document.getElementById('page-pay-method-wallet');
    const paypalCardBox = document.getElementById('page-pay-method-paypal');

    const subRadio = document.getElementById('page-pay-opt-sub');
    const walletRadio = document.getElementById('page-pay-opt-wallet');
    const paypalRadio = document.getElementById('page-pay-opt-paypal');

    if (subRadio) subRadio.checked = (method === 'subscription');
    if (walletRadio) walletRadio.checked = (method === 'wallet');
    if (paypalRadio) paypalRadio.checked = (method === 'paypal');

    if (subCardBox) subCardBox.classList.toggle('selected', method === 'subscription');
    if (walletCardBox) walletCardBox.classList.toggle('selected', method === 'wallet');
    if (paypalCardBox) paypalCardBox.classList.toggle('selected', method === 'paypal');

    this.renderCalendar();
    this.refreshSlotButtonStates();
    this.renderWalletTutorBanner();
    this.renderSelectedSlotsSummary();
    this.updateButtonText();
  },

  updateButtonText() {
    const confirmBtn = document.getElementById('btn-page-confirm-booking');
    const btnText = document.getElementById('page-btn-pay-text');
    if (!btnText) return;

    const count = this.selectedSlots.length;
    if (count === 0) {
      if (confirmBtn) confirmBtn.disabled = true;
      btnText.textContent = 'Please Select a Date & Time Slot First';
      return;
    }

    const totalCost = this.getTotalSelectedCost();
    const tutorCredit = this.getSelectedTutorCreditBalance();

    if (this.paymentMethod === 'wallet' && totalCost > tutorCredit) {
      if (confirmBtn) confirmBtn.disabled = true;
      btnText.textContent = `Insufficient Credit ($${tutorCredit.toFixed(2)} Available vs $${totalCost.toFixed(2)})`;
      return;
    }

    if (confirmBtn) confirmBtn.disabled = false;

    const disp = (typeof AvioraCurrency !== 'undefined')
      ? AvioraCurrency.formatTutorRate(totalCost, this.selectedTutor)
      : `$${totalCost.toFixed(2)}`;

    if (this.paymentMethod === 'subscription') {
      btnText.textContent = 'Confirm Booking (Use 1 Lesson Credit — $0.00)';
    } else if (this.paymentMethod === 'wallet') {
      btnText.textContent = count > 1
        ? `Confirm ${count} Lessons (${disp} from Wallet Credit)`
        : `Pay ${disp} with Wallet Credit & Confirm`;
    } else {
      btnText.textContent = `Continue to Payment Step (${disp}) →`;
    }
  },

  showCheckoutStep(step = 'review') {
    const revEl = document.getElementById('page-checkout-review-body');
    const ppEl = document.getElementById('page-checkout-paypal-body');
    if (step === 'paypal') {
      if (revEl) revEl.style.display = 'none';
      if (ppEl) ppEl.style.display = 'block';
    } else {
      if (revEl) revEl.style.display = 'block';
      if (ppEl) ppEl.style.display = 'none';
    }
  },

  async handleBookingSubmit() {
    if (this._isSubmitting) return;
    if (!this.selectedTutor || this.selectedSlots.length === 0) {
      showToast('Please select a tutor, date, and 50-minute time slot.', 'warning');
      return;
    }

    const subject = document.getElementById('page-booking-subject-select')?.value;
    if (!subject) {
      showToast('Please choose a subject for this session.', 'warning');
      return;
    }

    const notes = document.getElementById('page-booking-notes')?.value.trim() || '';
    const submitBtn = document.getElementById('btn-page-confirm-booking');
    const viewerTz = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getViewerTimezone === 'function')
      ? AvioraGeo.getViewerTimezone()
      : Intl.DateTimeFormat().resolvedOptions().timeZone;
    const primarySlot = this.selectedSlots[0];

    try {
      this._isSubmitting = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span>Processing Booking &amp; Invoice...</span>';
      }

      if (this.paymentMethod === 'paypal' && typeof AvioraPayments !== 'undefined' && AvioraPayments.startInlinePaymentFlow) {
        await AvioraPayments.startInlinePaymentFlow({
          containerId: 'page-booking-paypal-inline-container',
          invoicePayload: {
            item_type: 'single_lesson',
            tutor_user_id: this.selectedTutor.user_id,
            subject,
            requested_date: primarySlot.date,
            requested_time: primarySlot.time,
            duration_hours: 1.0,
            notes
          }
        });
        this.showCheckoutStep('paypal');
        return;
      }

      const idempotencyKey = `bk_${this.selectedTutor.user_id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let res = null;

      if (this.paymentMethod === 'wallet') {
        const tutorWalletBal = this.getSelectedTutorCreditBalance();
        const totalCost = this.getTotalSelectedCost();
        if (totalCost > tutorWalletBal) {
          showToast(`Insufficient credit for ${this.selectedTutor.name}: $${tutorWalletBal.toFixed(2)} available vs $${totalCost.toFixed(2)} required.`, 'warning');
          return;
        }

        if (this.selectedSlots.length > 1 && typeof API.createBatchWalletRequests === 'function') {
          res = await API.createBatchWalletRequests({
            tutor_user_id: this.selectedTutor.user_id,
            subject,
            notes,
            student_timezone: viewerTz,
            idempotency_key: idempotencyKey,
            bookings: this.selectedSlots.map(s => ({
              requested_date: s.date,
              requested_time: s.time,
              duration_hours: 1.0,
              subject
            }))
          });
        } else {
          res = await API.createRequest({
            tutor_user_id: this.selectedTutor.user_id,
            subject,
            requested_date: primarySlot.date,
            requested_time: primarySlot.time,
            duration_hours: 1.0,
            notes,
            payment_method: 'wallet',
            idempotency_key: idempotencyKey,
            student_timezone: viewerTz
          });
        }
      } else {
        res = await API.createRequest({
          tutor_user_id: this.selectedTutor.user_id,
          subject,
          requested_date: primarySlot.date,
          requested_time: primarySlot.time,
          duration_hours: 1.0,
          notes,
          payment_method: this.paymentMethod,
          student_timezone: viewerTz
        });
      }

      showToast(res.message, 'success');
      if (typeof res.new_wallet_balance !== 'undefined' && typeof Auth !== 'undefined' && Auth.updateWalletBalance) {
        Auth.updateWalletBalance(res.new_wallet_balance, res.wallet_tutor, res.wallet_details);
      }
      if (typeof Auth !== 'undefined' && Auth.refreshWallet) {
        await Auth.refreshWallet();
      }

      this.selectedSlots = [];
      this.selectedTime = null;

      // Refresh student dashboard data
      if (typeof Student !== 'undefined' && Student.loadDashboard) {
        await Student.loadDashboard();
      }

      // Navigate to student portal where new class will be visible on the schedule
      window.location.hash = '#student-portal';
      Router.handleRoute();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      this._isSubmitting = false;
      if (submitBtn) {
        submitBtn.innerHTML = '<span id="page-btn-pay-text"></span>';
        this.updateButtonText();
      }
    }
  }
};
