/**
 * AVIORA BUDDY - 2-STUDENT CO-LEARNING & INTERACTIVE BATTLE STUDIO
 * Supports 2-student sessions ($6 flat fee per participant)
 * Peer-to-peer duo co-learning mode ($6 flat fee), full game suite, conversational questions, chat, and whiteboard.
 */

const AvioraBuddy = {
  activeSession: null,
  allSessions: [],
  peersList: [],
  currentGame: 'quiz_bee', // 'quiz_bee' | 'math_duel' | 'word_scramble' | 'concept_match' | 'logic_quest' | 'discussion' | 'whiteboard'
  
  // Conversational Questions State (Randomized, DB-backed per-student unique history)
  currentQuestionFilter: 'all',
  currentConversationalQuestion: null,
  currentQuestionOwnerKey: null,
  questionLoading: false,
  questionExhausted: false,
  totalRemainingQuestions: null,
  remainingInCategory: null,
  questionCategories: [
    { key: 'all', label: 'Any Topic', icon: '✨' },
    { key: 'lifestyle_habits', label: 'Lifestyle & Habits', icon: '🌿' },
    { key: 'routines', label: 'Daily Routines', icon: '☀️' },
    { key: 'hobbies_interests', label: 'Hobbies & Interests', icon: '🎨' },
    { key: 'experiences', label: 'Experiences', icon: '✈️' },
    { key: 'preferences', label: 'Personal Preferences', icon: '💛' }
  ],
  
  // Game States
  quizIndex: 0,
  quizScores: { student1: 0, student2: 0, streak: 0 },
  mathCurrentIndex: 0,
  mathScores: { student1: 0, student2: 0 },
  scrambleIndex: 0,
  conceptFlipped: [],
  conceptMatched: [],
  whiteboardCtx: null,
  isDrawing: false,
  whiteboardColor: '#C68A28',
  whiteboardSize: 3,

  // Poll intervals
  chatPollTimer: null,
  classTimerInterval: null,
  classSecondsLeft: 30 * 60, // 30-Minute Aviora Buddy Call
  _promptedRateSessions: new Set(),
  _pendingRateModalSessionId: null,
  _cancelInFlightIds: new Set(),
  _policyTicker: null,

  // Question Banks
  quizBank: [
    {
      question: "What is the derivative of f(x) = 3x³ - 5x² + 7x - 9?",
      options: ["9x² - 10x + 7", "9x³ - 10x² + 7", "6x² - 10x + 7", "3x² - 5x + 7"],
      correct: 0,
      subject: "Calculus",
      explanation: "Using the power rule: d/dx(3x³) = 9x², d/dx(-5x²) = -10x, d/dx(7x) = 7, d/dx(-9) = 0."
    },
    {
      question: "According to Newton's Second Law, if net force on a 4 kg mass is 20 N, what is its acceleration?",
      options: ["2.0 m/s²", "5.0 m/s²", "80 m/s²", "0.2 m/s²"],
      correct: 1,
      subject: "Physics Mechanics",
      explanation: "a = F / m = 20 N / 4 kg = 5.0 m/s²."
    },
    {
      question: "Which organelle is responsible for cellular ATP synthesis via oxidative phosphorylation?",
      options: ["Golgi apparatus", "Ribosome", "Mitochondria", "Endoplasmic reticulum"],
      correct: 2,
      subject: "Biology / Biochemistry",
      explanation: "The mitochondria is the cellular energy powerhouse generating ATP."
    },
    {
      question: "What is the worst-case time complexity of searching in a balanced Binary Search Tree (AVL / Red-Black)?",
      options: ["O(1)", "O(n)", "O(log n)", "O(n log n)"],
      correct: 2,
      subject: "Computer Science",
      explanation: "Because the tree is balanced, tree height is log₂(n), yielding O(log n) operations."
    },
    {
      question: "In economics and statistics, what represents the proportion of variance explained by a regression model?",
      options: ["P-value", "R-squared (R²)", "Standard Deviation", "T-statistic"],
      correct: 1,
      subject: "Statistics",
      explanation: "R² (Coefficient of Determination) measures the proportion of variance in the dependent variable explained by independent variables."
    },
    {
      question: "Which literary device involves attributing human traits or emotions to inanimate objects or nature?",
      options: ["Synecdoche", "Personification", "Metonymy", "Hyperbole"],
      correct: 1,
      subject: "Literature",
      explanation: "Personification endows non-human entities with human attributes."
    }
  ],

  mathDuelBank: [
    { equation: "Solve for x:  3x + 14 = 41", answer: "9", hint: "Subtract 14 then divide by 3" },
    { equation: "Calculate:  16 × 15", answer: "240", hint: "16 × 10 + 16 × 5" },
    { equation: "What is:  √324 + 12", answer: "30", hint: "18 + 12" },
    { equation: "Solve:  2x² = 72  (Positive x)", answer: "6", hint: "x² = 36" },
    { equation: "Evaluate:  log₁₀(10,000)", answer: "4", hint: "10⁴ = 10,000" },
    { equation: "Compute:  45% of 200", answer: "90", hint: "0.45 × 200" }
  ],

  scrambleBank: [
    { scrambled: "H E O T Y P S I H S", answer: "HYPOTHESIS", clue: "A testable scientific explanation or proposition." },
    { scrambled: "E T N M M U M O", answer: "MOMENTUM", clue: "Quantity of motion of a moving body (mass × velocity)." },
    { scrambled: "M H T I R O G L A", answer: "ALGORITHM", clue: "A step-by-step procedure for solving a problem in computing." },
    { scrambled: "V I T A V L E A N C E", answer: "EQUIVALENCE", clue: "The condition of being equal in value, function, or meaning." },
    { scrambled: "S T I O S I M", answer: "MITOSIS", clue: "A type of cell division resulting in two daughter cells." }
  ],

  conceptPairs: [
    { id: 1, text: "F = m · a", matchKey: "newton2" },
    { id: 2, text: "Newton's 2nd Law", matchKey: "newton2" },
    { id: 3, text: "E = m · c²", matchKey: "relativity" },
    { id: 4, text: "Mass-Energy Equivalence", matchKey: "relativity" },
    { id: 5, text: "O(log n)", matchKey: "binarysearch" },
    { id: 6, text: "Binary Search Complexity", matchKey: "binarysearch" },
    { id: 7, text: "Mitochondria", matchKey: "powerhouse" },
    { id: 8, text: "Cell Powerhouse (ATP)", matchKey: "powerhouse" },
    { id: 9, text: "pH < 7", matchKey: "acidic" },
    { id: 10, text: "Acidic Solution", matchKey: "acidic" },
    { id: 11, text: "∫ eˣ dx", matchKey: "expintegral" },
    { id: 12, text: "eˣ + C", matchKey: "expintegral" }
  ],

  resetQuestionState() {
    this.currentConversationalQuestion = null;
    this.currentQuestionOwnerKey = null;
    this.questionLoading = false;
    this.questionExhausted = false;
    this.totalRemainingQuestions = null;
    this.remainingInCategory = null;
    this.currentQuestionFilter = 'all';
  },

  getAuthUser() {
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) ? Auth.currentUser : null;
    if (u) return u;
    try {
      return (typeof Storage !== 'undefined' && Storage.getUser) ? Storage.getUser() : null;
    } catch (e) {
      return null;
    }
  },

  isAuthenticatedUser() {
    const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : null;
    return Boolean(token);
  },

  redirectGuestJoinAttempt() {
    this.closeModal('modal-join-buddy-code');
    const joinInp = document.getElementById('input-buddy-join-code');
    if (joinInp) {
      joinInp.value = '';
      joinInp.disabled = true;
    }
    if (typeof showToast === 'function') {
      showToast('Please log in to your account before entering an Aviora Buddy join code.', 'info');
    }
    window.location.hash = '#login';
  },

  async init() {
    this.setupEventListeners();
    await this.loadBuddyHub();
  },

  setupEventListeners() {
    // Whiteboard canvas setup
    const canvas = document.getElementById('buddy-whiteboard-canvas');
    if (canvas && !canvas.dataset.bound) {
      canvas.dataset.bound = 'true';
      this.whiteboardCtx = canvas.getContext('2d');
      this.initWhiteboard(canvas);
    }

    // Modal click outside
    ['modal-create-buddy-peer', 'modal-join-buddy-code', 'modal-rate-buddy-partner'].forEach(id => {
      const el = document.getElementById(id);
      if (el && !el.dataset.bound) {
        el.dataset.bound = 'true';
        el.addEventListener('click', (e) => {
          if (e.target === el) el.classList.remove('active');
        });
      }
    });

    // Strict guest code-entry guard on join code input
    const joinCodeInp = document.getElementById('input-buddy-join-code');
    if (joinCodeInp && !joinCodeInp.dataset.bound) {
      joinCodeInp.dataset.bound = 'true';
      const guardInput = (e) => {
        if (!this.isAuthenticatedUser()) {
          e.preventDefault();
          joinCodeInp.blur();
          this.redirectGuestJoinAttempt();
        }
      };
      joinCodeInp.addEventListener('focus', guardInput);
      joinCodeInp.addEventListener('input', guardInput);
    }
  },

  async loadBuddyHub() {
    try {
      const token = Storage.getToken();
      if (!token) {
        this.renderGuestHub();
        return;
      }

      const res = await fetch('/api/buddy/sessions', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load buddy hub');
      }

      this.allSessions = data.sessions || [];
      this.peersList = data.peers || [];

      this.renderHub(data);

      // Deep-link from notification (#aviora-buddy?session=... or #aviora-buddy?rateSession=...)
      if (await this.handleNotificationLink()) {
        return;
      }

      // Display first active scheduled session, or unrated completed session, or show pending admin setup state
      const activeSession = this.allSessions.find(s => s.status === 'active');
      const unratedCompleted = this.allSessions.find(s => s.status === 'completed' && s.student2_id && !s.my_rating);
      const anyCompleted = this.allSessions.find(s => s.status === 'completed');
      if (activeSession) {
        await this.selectSession(activeSession.id);
      } else if (unratedCompleted) {
        await this.selectSession(unratedCompleted.id);
      } else if (anyCompleted) {
        await this.selectSession(anyCompleted.id);
      } else if (this.allSessions.length > 0) {
        this.renderPendingAdminSetup(this.allSessions[0]);
      } else {
        this.renderSandboxDemo();
      }
    } catch (err) {
      console.warn('Aviora Buddy load error:', err);
      this.renderGuestHub();
    }
  },

  renderGuestHub() {
    this.closeModal('modal-join-buddy-code');
    this.closeModal('modal-create-buddy-peer');
    const joinInp = document.getElementById('input-buddy-join-code');
    if (joinInp) {
      joinInp.value = '';
      joinInp.disabled = true;
    }

    const listContainer = document.getElementById('buddy-my-sessions-list');
    if (listContainer) {
      listContainer.innerHTML = `
        <div class="buddy-empty-state" style="padding: 2.5rem; text-align: center; border-radius: 14px; border: 1.5px dashed rgba(198, 138, 40, 0.35);">
          <div style="font-size: 1.9166rem; margin-bottom: 0.5rem;">👥</div>
          <h4 style="font-family: var(--font-heading); font-size: 1.0666rem; color: var(--charcoal-900); margin-bottom: 0.35rem;">Experience Aviora Buddy for $6</h4>
          <p style="color: var(--text-secondary); font-size: 0.7966rem; max-width: 480px; margin: 0 auto 1.25rem;">
            Join two students in a single classroom for interactive quiz bees, math duels, conversational discussion questions, and live co-learning. Coordinated and scheduled by our administrator at a flat $6 rate!
          </p>
          <a href="#login" class="btn btn-primary btn-sm" style="font-weight: 700;">Sign In to Aviora Buddy ($6)</a>
        </div>
      `;
    }
    // Render interactive demo sandbox so guests can test the games right away
    this.renderSandboxDemo();
  },

  renderHub(data) {
    const joinInp = document.getElementById('input-buddy-join-code');
    if (joinInp && this.isAuthenticatedUser()) {
      joinInp.disabled = false;
    }

    const listContainer = document.getElementById('buddy-my-sessions-list');
    if (!listContainer) return;

    if (!data.sessions || data.sessions.length === 0) {
      listContainer.innerHTML = `
        <div class="buddy-empty-state" style="padding: 2.5rem; text-align: center; border-radius: 14px; border: 1.5px dashed rgba(198, 138, 40, 0.35);">
          <div style="font-size: 1.9166rem; margin-bottom: 0.5rem;">⚡</div>
          <h4 style="font-family: var(--font-heading); font-size: 1.1166rem; color: var(--charcoal-900); margin-bottom: 0.35rem;">No Active Buddy Sessions Yet</h4>
          <p style="color: var(--text-secondary); font-size: 0.7966rem; max-width: 480px; margin: 0 auto 1.25rem;">
            Ready to learn and compete with a buddy for $6? Set up a session with a faculty educator or launch a peer study battle below!
          </p>
          <div style="display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap;">
            <button class="btn btn-primary btn-sm" onclick="AvioraBuddy.openPeerModal()">⚡ Book Aviora Buddy Session ($6)</button>
          </div>
        </div>
      `;
      this.renderSandboxDemo();
      return;
    }

    listContainer.innerHTML = data.sessions.map(s => {
      const isCancelled = s.status === 'cancelled';
      const isCompleted = s.status === 'completed';
      const isPending = s.status === 'pending' || !s.scheduled_date || /pending/i.test(String(s.scheduled_date || ''));
      const cancelState = this.getSessionCancellationState(s);
      const hasSlot2 = !!s.student2_name;
      const isSelected = this.activeSession && this.activeSession.id === s.id;
      const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
      const isEnrolled = currentUserId && (s.student1_id === currentUserId || s.student2_id === currentUserId);
      const canRateNow = isCompleted && isEnrolled && s.student2_id && !s.my_rating;
      const isInFlight = this._cancelInFlightIds && this._cancelInFlightIds.has(String(s.id));

      return `
        <div class="buddy-card ${isSelected ? 'active' : ''}">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.75rem; flex-wrap: wrap; gap: 0.4rem;">
            <div style="display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;">
              ${isCancelled 
                ? '<span class="badge" style="background: rgba(239, 68, 68, 0.15); color: #EF4444; border: 1px solid rgba(239, 68, 68, 0.35); font-size: 0.6233rem; font-weight: 800; padding: 0.2rem 0.55rem; border-radius: 999px;">✕ Cancelled</span>'
                : (isCompleted
                    ? '<span class="badge" style="background: rgba(16, 185, 129, 0.16); color: #059669; border: 1px solid rgba(16, 185, 129, 0.4); font-size: 0.6233rem; font-weight: 800; padding: 0.2rem 0.55rem; border-radius: 999px;">✓ Completed</span>'
                    : (isPending 
                        ? '<span class="badge" style="background: rgba(198, 138, 40, 0.15); color: var(--gold-800); border: 1px solid rgba(198, 138, 40, 0.4); font-size: 0.6233rem; font-weight: 800; padding: 0.2rem 0.55rem; border-radius: 999px;">⏳ Pending Schedule</span>'
                        : (s.code_sent_at
                            ? '<span class="badge" style="background: rgba(5, 150, 105, 0.14); color: #047857; border: 1px solid rgba(5, 150, 105, 0.4); font-size: 0.6233rem; font-weight: 800; padding: 0.2rem 0.55rem; border-radius: 999px;">✓ Code/Link Sent</span>'
                            : '<span class="badge-gold" style="font-size: 0.6233rem; font-weight: 800;">✓ Scheduled &amp; Active</span>')))
              }
              <span style="font-size: 0.6233rem; font-weight: 800; background: rgba(198, 138, 40, 0.15); color: var(--gold-800); border: 1px solid rgba(198, 138, 40, 0.35); padding: 0.15rem 0.45rem; border-radius: 4px;">⏱️ 30m Call</span>
            </div>
            <span style="font-family: monospace; font-size: 0.6766rem; background: rgba(0,0,0,0.06); padding: 0.2rem 0.5rem; border-radius: 4px; font-weight: 700;">
              Code: ${this.escapeHtml(s.session_code)}
            </span>
          </div>

          <h4 style="font-family: var(--font-heading); font-size: 1.0666rem; font-weight: 800; color: var(--charcoal-900); margin-bottom: 0.35rem;">
            ${this.escapeHtml(s.subject)}
          </h4>
          <p style="color: var(--text-secondary); font-size: 0.7366rem; margin-bottom: 0.75rem; line-height: 1.45;">
            ${this.escapeHtml(s.topic || 'Quiz Bee, Speed Equations & Conversational Questions')}
          </p>

          ${isCancelled ? `
            <div style="background: rgba(239, 68, 68, 0.06); border-left: 3px solid #EF4444; border-radius: 6px; padding: 0.75rem 0.9rem; font-size: 0.6966rem; color: #991B1B; margin-bottom: 0.85rem; line-height: 1.5;">
              <strong>Session Cancelled:</strong> ${this.escapeHtml(s.cancellation_reason || 'This session has been cancelled.')}
              ${s.cancelled_at ? `<div style="margin-top: 0.25rem; font-size: 0.6466rem; color: #7F1D1D;">Cancelled at: ${new Date(String(s.cancelled_at).includes('T') ? s.cancelled_at : `${s.cancelled_at}Z`).toLocaleString()}</div>` : ''}
            </div>
          ` : (isPending ? `
            <div style="background: rgba(198, 138, 40, 0.08); border-left: 3px solid var(--gold-600); border-radius: 6px; padding: 0.75rem 0.9rem; font-size: 0.6966rem; color: var(--charcoal-800); margin-bottom: 0.85rem; line-height: 1.5;">
              <strong>Awaiting Admin Setup:</strong> Once the admin has set up the students in Aviora Buddy, a date and time for the 30-minute session will be provided, along with a code to be used for accessing the Aviora Buddy class.
              <div class="buddy-deadline-note" data-buddy-deadline-id="${s.id}" style="margin-top: 0.4rem; padding-top: 0.35rem; border-top: 1px dashed rgba(198, 138, 40, 0.3); font-size: 0.6566rem; font-weight: 700; color: #92400E;">
                ⏰ Cancellation Policy: Cancel anytime before Admin schedules date &amp; time (3h+ cutoff applies once scheduled).
              </div>
            </div>
          ` : `
            <div style="background: rgba(16, 185, 129, 0.06); border-left: 3px solid #10B981; border-radius: 6px; padding: 0.75rem 0.9rem; font-size: 0.6966rem; color: #065F46; margin-bottom: 0.85rem; line-height: 1.5;">
              <div style="font-weight: 800; color: #065F46; margin-bottom: 0.2rem;">${isCompleted ? '✓ Session Completed (30-Min Call)' : '✓ Admin Setup Confirmed (30-Min Call)'}</div>
              <div><strong>Confirmed Date &amp; Time:</strong> ${this.escapeHtml(s.scheduled_date)} (${this.escapeHtml(s.scheduled_time)})</div>
              <div style="font-family: monospace; font-size: 0.7666rem; font-weight: 800; color: var(--gold-800); margin-top: 0.3rem;">
                Aviora Buddy Session Meeting Code: ${this.escapeHtml(s.session_code)}
              </div>
              ${s.meeting_link ? `
                <div style="margin-top: 0.35rem; display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                  <span style="font-weight: 700; color: #065F46;">Meeting Link:</span>
                  ${String(s.meeting_link).trim().startsWith('http')
                    ? `<a href="${this.escapeHtml(s.meeting_link)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="padding: 0.2rem 0.6rem; font-size: 0.66rem;">Open Meeting Link</a>`
                    : `<span style="font-family: monospace; font-weight: 700;">${this.escapeHtml(s.meeting_link)}</span>`}
                  <button type="button" class="btn btn-outline-gold btn-sm" style="padding: 0.2rem 0.55rem; font-size: 0.66rem;" onclick="navigator.clipboard && navigator.clipboard.writeText('${this.escapeHtml(s.meeting_link)}').then(() => showToast('Meeting link copied!', 'success'))">Copy Link</button>
                </div>
              ` : ''}
              ${!isCompleted ? `
                <div class="buddy-deadline-note ${cancelState.canCancel ? 'is-open' : 'is-closed'}" data-buddy-deadline-id="${s.id}" data-cutoff-ms="${cancelState.cutoffMs || ''}" style="margin-top: 0.45rem; padding: 0.35rem 0.55rem; border-radius: 6px; font-size: 0.6566rem; font-weight: 700; ${cancelState.canCancel ? 'background: rgba(16, 185, 129, 0.12); color: #065F46; border: 1px solid rgba(16, 185, 129, 0.3);' : 'background: rgba(239, 68, 68, 0.09); color: #991B1B; border: 1px solid rgba(239, 68, 68, 0.25);'}">
                  ${this.escapeHtml(cancelState.deadlineNotice)}
                </div>
              ` : ''}
              ${(s.my_rating || s.partner_rating) ? `
                <div style="margin-top: 0.45rem; padding-top: 0.45rem; border-top: 1px dashed rgba(16, 185, 129, 0.35); display: flex; flex-direction: column; gap: 0.2rem;">
                  ${s.my_rating ? `<div style="color: #065F46;"><strong>Your Rating Given:</strong> ${'★'.repeat(s.my_rating.rating)}${'☆'.repeat(5 - s.my_rating.rating)} (${s.my_rating.rating}/5)</div>` : ''}
                  ${s.partner_rating ? `<div style="color: var(--gold-800);"><strong>Rating Received from ${this.escapeHtml(s.partner_rating.reviewer_name)}:</strong> ${'★'.repeat(s.partner_rating.rating)}${'☆'.repeat(5 - s.partner_rating.rating)} (${s.partner_rating.rating}/5)</div>` : ''}
                </div>
              ` : ''}
            </div>
          `)}

          <div style="display: flex; align-items: center; justify-content: space-between; padding: 0.75rem 0; border-top: 1px dashed var(--border-light); border-bottom: 1px dashed var(--border-light); margin-bottom: 1rem;">
            <div style="display: flex; align-items: center; gap: 0.5rem;">
              <div style="display: flex; align-items: center;">
                <img src="${s.student1_avatar || '/assets/favicon.png'}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; border: 2px solid var(--gold-400);" title="${this.escapeHtml(s.student1_name || 'Student 1')}" />
                <img src="${s.student2_avatar || '/assets/favicon.png'}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; border: 2px solid ${hasSlot2 ? '#10B981' : 'rgba(0,0,0,0.2)'}; margin-left: -10px;" title="${this.escapeHtml(s.student2_name || 'Awaiting Partner')}" />
              </div>
              <div style="font-size: 0.6966rem;">
                <div style="font-weight: 700; color: var(--charcoal-900);">${this.escapeHtml(s.student1_name || 'Student 1')} &amp; ${this.escapeHtml(s.student2_name || 'Open Slot')}</div>
                <div style="color: var(--text-secondary); font-size: 0.6366rem;">2-Student 30-Min Co-Learning</div>
              </div>
            </div>
            <div style="text-align: right;">
              <span style="font-size: 1.0166rem; font-weight: 900; color: var(--gold-700); font-family: var(--font-heading);">$6.00</span>
              <div style="font-size: 0.6233rem; color: var(--text-secondary);">flat duo rate</div>
            </div>
          </div>

          <div style="display: flex; gap: 0.65rem; align-items: center; flex-wrap: wrap;">
            ${isCancelled ? `
              <button class="btn btn-secondary btn-sm" disabled style="flex: 1; opacity: 0.7; cursor: not-allowed; font-size: 0.7166rem; justify-content: center;">
                ✕ Session Cancelled
              </button>
            ` : (isCompleted ? `
              <button class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.selectSession(${s.id})" style="flex: 1; font-weight: 700; font-size: 0.7166rem; justify-content: center;">
                📋 View Completed Session
              </button>
              ${canRateNow ? `
                <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.openPartnerRatingModal(${s.id})" style="font-weight: 800; font-size: 0.7166rem;">
                  ⭐ Rate Your Buddy
                </button>
              ` : ''}
            ` : (isPending ? `
              <button class="btn btn-secondary btn-sm" disabled style="flex: 1; opacity: 0.75; cursor: not-allowed; font-size: 0.7166rem; justify-content: center;">
                ⏳ Awaiting Admin Setup
              </button>
              <button type="button" class="btn btn-outline-danger btn-sm buddy-cancel-btn" data-buddy-cancel-id="${s.id}" onclick="AvioraBuddy.promptCancelSession(${s.id})" ${isInFlight ? 'disabled aria-disabled="true"' : ''} title="Cancel Session (Full $6.00 refund before schedule lock)" style="padding: 0.35rem 0.65rem; font-size: 0.6966rem; border-color: rgba(239, 68, 68, 0.4); color: #EF4444; font-weight: 700;">
                ${isInFlight ? 'Cancelling...' : 'Cancel'}
              </button>
            ` : `
              <button class="btn btn-primary btn-sm" onclick="AvioraBuddy.selectSession(${s.id})" style="flex: 1; font-weight: 700; font-size: 0.7166rem; justify-content: center;">
                🎮 Access 30-Min Class
              </button>
              ${(cancelState.canCancel && !isInFlight) ? `
                <button type="button" class="btn btn-outline-danger btn-sm buddy-cancel-btn" data-buddy-cancel-id="${s.id}" data-cutoff-ms="${cancelState.cutoffMs || ''}" onclick="AvioraBuddy.promptCancelSession(${s.id})" title="Allowed until ${this.escapeHtml(cancelState.deadlineDisplay)}" style="padding: 0.35rem 0.65rem; font-size: 0.6966rem; border-color: rgba(239, 68, 68, 0.4); color: #EF4444; font-weight: 700;">
                  Cancel
                </button>
              ` : `
                <button type="button" class="btn btn-secondary btn-sm buddy-cancel-btn" disabled aria-disabled="true" data-buddy-cancel-id="${s.id}" title="${this.escapeHtml(cancelState.deadlineNotice)}" style="padding: 0.35rem 0.65rem; font-size: 0.6966rem; border-color: rgba(148, 163, 184, 0.45); color: #64748B; background: rgba(148, 163, 184, 0.1); font-weight: 700; opacity: 0.65; cursor: not-allowed; pointer-events: none;">
                  ${isInFlight ? 'Cancelling...' : 'Cancel Closed'}
                </button>
              `}
            `))}
            <button class="btn btn-outline-gold btn-sm" onclick="navigator.clipboard.writeText('${this.escapeHtml(s.session_code)}'); showToast('Buddy code ${this.escapeHtml(s.session_code)} copied to clipboard!', 'success');" title="Copy Specific Admin Code" style="padding: 0.35rem 0.6rem;">
              📋 Copy Code
            </button>
          </div>
        </div>
      `;
    }).join('');
    this.ensureCancellationTicker();
  },

  getSessionCancellationState(session) {
    if (!session) {
      return { canCancel: false, isPending: false, cutoffMs: null, hoursUntil: -Infinity, deadlineDisplay: '', deadlineNotice: 'Cancellation Closed' };
    }
    const status = String(session.status || '').toLowerCase();
    const isCancelled = status === 'cancelled';
    const isCompleted = status === 'completed';
    const isPending = status === 'pending' || !session.scheduled_date || /pending|tbd/i.test(String(session.scheduled_date));
    const policy = session.cancellation_policy || null;

    let cutoffMs = (policy && typeof policy.cutoff_deadline_ms === 'number') ? policy.cutoff_deadline_ms : null;
    let hoursUntil = (policy && typeof policy.start_at_ms === 'number')
      ? ((policy.start_at_ms - Date.now()) / (1000 * 60 * 60))
      : Infinity;

    if (!isPending && cutoffMs === null && session.scheduled_date && !/pending|tbd/i.test(String(session.scheduled_date))) {
      const firstSeg = String(session.scheduled_time || '00:00').split(/\s*[-–—]\s*/)[0].trim();
      const ampmMatch = firstSeg.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      let h = null;
      let m = null;
      if (ampmMatch) {
        h = parseInt(ampmMatch[1], 10);
        m = parseInt(ampmMatch[2], 10);
        const mer = ampmMatch[3].toUpperCase();
        if (mer === 'PM' && h < 12) h += 12;
        if (mer === 'AM' && h === 12) h = 0;
      } else {
        const tm = firstSeg.match(/(\d{1,2}):(\d{2})/);
        if (tm) {
          h = parseInt(tm[1], 10);
          m = parseInt(tm[2], 10);
        }
      }
      const dp = String(session.scheduled_date).split('-');
      if (h !== null && m !== null && dp.length === 3) {
        const dt = new Date(parseInt(dp[0], 10), parseInt(dp[1], 10) - 1, parseInt(dp[2], 10), h, m, 0);
        if (!isNaN(dt.getTime())) {
          cutoffMs = dt.getTime() - (3 * 60 * 60 * 1000);
          hoursUntil = (dt.getTime() - Date.now()) / (1000 * 60 * 60);
        }
      }
    }

    let deadlineDisplay = (policy && policy.deadline_display) ? policy.deadline_display : '';
    if (!deadlineDisplay && cutoffMs) {
      try {
        deadlineDisplay = new Date(cutoffMs).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        });
      } catch (e) {}
    }

    const canCancel = !isCancelled && !isCompleted && (
      isPending || (cutoffMs !== null ? Date.now() <= cutoffMs : hoursUntil >= 3)
    );

    let deadlineNotice = '';
    if (isPending) {
      deadlineNotice = '⏰ Cancellation Policy: Cancel anytime before Admin confirms date & time (3h+ cutoff applies once scheduled).';
    } else if (canCancel) {
      deadlineNotice = `⏰ Cancel by: ${deadlineDisplay || 'at least 3 hours before start time'}`;
    } else if (hoursUntil <= 0) {
      deadlineNotice = `🔒 Cancellation Closed: Session date/time has passed${deadlineDisplay ? ` (Cutoff was ${deadlineDisplay})` : ''}`;
    } else {
      deadlineNotice = `🔒 Cancellation Closed: 3h cutoff passed${deadlineDisplay ? ` (${deadlineDisplay})` : ''}`;
    }

    return {
      canCancel,
      isPending,
      cutoffMs,
      hoursUntil,
      deadlineDisplay,
      deadlineNotice
    };
  },

  ensureCancellationTicker() {
    if (this._policyTicker) return;
    this._policyTicker = setInterval(() => {
      const now = Date.now();
      document.querySelectorAll('.buddy-cancel-btn[data-cutoff-ms]').forEach(btn => {
        const cutoff = Number(btn.dataset.cutoffMs);
        if (cutoff && !isNaN(cutoff) && now > cutoff && !btn.disabled) {
          btn.disabled = true;
          btn.setAttribute('aria-disabled', 'true');
          btn.removeAttribute('onclick');
          btn.style.opacity = '0.65';
          btn.style.cursor = 'not-allowed';
          btn.style.pointerEvents = 'none';
          btn.style.color = '#64748B';
          btn.style.borderColor = 'rgba(148, 163, 184, 0.45)';
          btn.style.background = 'rgba(148, 163, 184, 0.1)';
          btn.textContent = 'Cancel Closed';
          btn.title = 'Cancellation Closed — 3h cutoff passed';
        }
      });
      document.querySelectorAll('.buddy-deadline-note.is-open[data-cutoff-ms]').forEach(el => {
        const cutoff = Number(el.dataset.cutoffMs);
        if (cutoff && !isNaN(cutoff) && now > cutoff) {
          el.classList.remove('is-open');
          el.classList.add('is-closed');
          el.style.background = 'rgba(239, 68, 68, 0.09)';
          el.style.color = '#991B1B';
          el.style.borderColor = 'rgba(239, 68, 68, 0.25)';
          el.textContent = '🔒 Cancellation Closed: 3h cutoff passed';
        }
      });
    }, 15000);
  },

  async selectSession(sessionId) {
    try {
      const token = Storage.getToken();
      const res = await fetch(`/api/buddy/session/${sessionId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      this.activeSession = data.session;

      // If pending admin setup, display awaiting setup card instead of active game duel
      if (data.session.status === 'pending' || data.is_pending_setup) {
        this.renderPendingAdminSetup(data.session);
        return;
      }

      this.renderArena(data.session, data.messages || []);
      
      // Start chat polling
      this.startChatPoll(sessionId);

      const arena = document.getElementById('buddy-arena-section');
      if (arena) {
        arena.scrollIntoView({ behavior: 'instant', block: 'start' });
      }
    } catch (e) {
      console.warn('Select session error:', e);
      showToast(e.message || 'Could not load session details.', 'error');
    }
  },

  renderPendingAdminSetup(session) {
    const pendingContainer = document.getElementById('buddy-arena-pending-content');
    const activeContainer = document.getElementById('buddy-arena-active-content');
    const arenaSection = document.getElementById('buddy-arena-section');
    if (arenaSection) arenaSection.style.display = 'block';
    if (activeContainer) activeContainer.style.display = 'none';
    if (!pendingContainer) return;

    pendingContainer.style.display = 'block';
    pendingContainer.innerHTML = `
      <div style="padding: 2.75rem 2rem; text-align: center; color: #FFFFFF; background: linear-gradient(135deg, #18181B 0%, #27272A 100%); border-radius: 16px; border: 1.5px solid rgba(198, 138, 40, 0.4); box-shadow: var(--shadow-md);">
        <div style="display: inline-flex; align-items: center; gap: 0.5rem; background: rgba(198, 138, 40, 0.18); border: 1px solid rgba(198, 138, 40, 0.45); color: #F59E0B; padding: 0.35rem 0.95rem; border-radius: 999px; font-size: 0.6966rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 1.25rem;">
          ⏳ Awaiting Admin Setup
        </div>
        
        <h2 style="font-family: var(--font-heading); font-size: 1.6666rem; font-weight: 900; color: #FAF7F2; margin-bottom: 0.5rem;">
          ${this.escapeHtml(session.subject)}
        </h2>
        <div style="font-size: 0.8166rem; color: #D1D5DB; margin-bottom: 1.5rem;">
          ${this.escapeHtml(session.topic || 'Peer Study, Quiz Bee Duel & Conversational Questions')}
        </div>

        <div style="max-width: 620px; margin: 0 auto 1.75rem; background: rgba(0, 0, 0, 0.35); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 12px; padding: 1.25rem 1.5rem; text-align: left; line-height: 1.6;">
          <div style="display: flex; align-items: flex-start; gap: 0.75rem; margin-bottom: 0.85rem;">
            <span style="font-size: 1.1666rem;">ℹ️</span>
            <div style="font-size: 0.7966rem; color: #F3F4F6;">
              Once the admin has set up the students in Aviora Buddy, a date and time for the session will be provided, along with a code to be used for accessing the Aviora Buddy class.
            </div>
          </div>

        </div>

        <div style="display: flex; justify-content: center; gap: 1.5rem; flex-wrap: wrap; margin-bottom: 1.75rem;">
          <div style="text-align: left; background: rgba(255, 255, 255, 0.05); padding: 0.85rem 1.25rem; border-radius: 10px; min-width: 190px;">
            <div style="font-size: 0.6366rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">Student 1</div>
            <div style="font-size: 0.8366rem; font-weight: 700; color: #FFFFFF; margin-top: 0.15rem;">${this.escapeHtml(session.student1_name || 'Enrolled Student')}</div>
          </div>
          <div style="text-align: left; background: rgba(255, 255, 255, 0.05); padding: 0.85rem 1.25rem; border-radius: 10px; min-width: 190px;">
            <div style="font-size: 0.6366rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">Student 2</div>
            <div style="font-size: 0.8366rem; font-weight: 700; color: #F59E0B; margin-top: 0.15rem;">${session.student2_name ? this.escapeHtml(session.student2_name) : 'Admin Pairing in Progress'}</div>
          </div>
          <div style="text-align: left; background: rgba(255, 255, 255, 0.05); padding: 0.85rem 1.25rem; border-radius: 10px; min-width: 190px;">
            <div style="font-size: 0.6366rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">Date, Time &amp; Access Code</div>
            <div style="font-size: 0.8366rem; font-weight: 700; color: #F59E0B; margin-top: 0.15rem;">Pending Admin Setup</div>
          </div>
        </div>

        <div style="display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.loadBuddyHub()" style="background: rgba(255,255,255,0.15); color: #FFFFFF; border: none; font-weight: 700;">
            ↻ Refresh Admin Status
          </button>
          <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.openJoinCodeModal()" style="font-weight: 700;">
            🔑 Enter Specific Admin Code
          </button>
        </div>
      </div>
    `;
  },

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  renderSandboxDemo() {
    const defaultSession = {
      id: 9999,
      session_code: 'DEMO-PLAY',
      session_type: 'peer_study',
      subject: 'AP Calculus & Physics Battle Arena ($6)',
      topic: 'Live Quiz Bee, Equation Duel & Collaborative Whiteboard (30m Call)',
      scheduled_date: '2026-10-30',
      scheduled_time: '15:00 - 15:30 (30m)',
      duration_minutes: 30,
      student1_name: (Auth.currentUser ? Auth.currentUser.name : 'Student 1'),
      student1_avatar: (Auth.currentUser ? Auth.currentUser.avatar_url : '/assets/favicon.png'),
      student1_attended: 1,
      student2_name: 'Buddy Peer (Sophia)',
      student2_avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
      student2_attended: 1,
      tutor_name: null,
      room_status: 'open'
    };
    this.activeSession = defaultSession;
    this.renderArena(defaultSession, [
      { sender_name: 'Aviora AI Buddy Bot', message: 'Welcome to Aviora Buddy ($6 • 30-Minute Live Call)! Switch tabs above to challenge your buddy in Quiz Bees, Math Duels, Word Scrambles, or draw on the Whiteboard!' }
    ]);
  },

  startClassTimer() {
    if (this.classTimerInterval) clearInterval(this.classTimerInterval);
    if (this.activeSession && this.activeSession.status === 'completed') {
      this.classSecondsLeft = 0;
      this.updateTimerDisplay();
      return;
    }
    this.classSecondsLeft = 30 * 60; // 30-minute call
    this.updateTimerDisplay();
    this.classTimerInterval = setInterval(() => {
      if (this.classSecondsLeft > 0) {
        this.classSecondsLeft--;
        this.updateTimerDisplay();
      } else {
        clearInterval(this.classTimerInterval);
        this.classTimerInterval = null;
        showToast('30-Minute Aviora Buddy call duration concluded.', 'info');
        if (this.activeSession && this.activeSession.id !== 9999 && this.activeSession.status === 'active') {
          this.finishSession(this.activeSession.id, true);
        }
      }
    }, 1000);
  },

  updateTimerDisplay() {
    const mins = Math.floor(this.classSecondsLeft / 60);
    const secs = this.classSecondsLeft % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const timerBadge = document.getElementById('buddy-arena-call-timer');
    if (timerBadge) {
      timerBadge.innerHTML = `⏱️ ${formatted} (30m Call)`;
    }
    const videoTimer = document.getElementById('buddy-video-call-timer');
    if (videoTimer) {
      videoTimer.textContent = formatted;
    }
  },

  renderAttendanceBanner(session) {
    const bannerContainer = document.getElementById('buddy-arena-attendance-banner');
    if (!bannerContainer) return;

    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isStudent1 = session.student1_id === currentUserId;
    const isStudent2 = session.student2_id === currentUserId;

    const s1Attended = !!session.student1_attended;
    const s2Attended = !!session.student2_attended;

    // Current user's attendance status & partner's attendance status
    const partnerAttended = isStudent1 ? s2Attended : (isStudent2 ? s1Attended : false);
    const userRefunded = isStudent1 ? !!session.student1_refunded : (isStudent2 ? !!session.student2_refunded : false);
    const partnerName = isStudent1 ? (session.student2_name || 'Study Partner') : (session.student1_name || 'Study Partner');

    let html = `
      <div style="background: rgba(0, 0, 0, 0.4); border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 10px; padding: 0.65rem 0.95rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.65rem;">
        <div style="display: flex; align-items: center; gap: 0.85rem; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 0.4rem;">
            <span style="font-size: 0.6466rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">${this.escapeHtml(session.student1_name || 'Student 1')}:</span>
            ${s1Attended 
              ? '<span class="badge" style="background: rgba(16, 185, 129, 0.2); color: #34D399; border: 1px solid rgba(16, 185, 129, 0.4); font-size: 0.6233rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">✓ Present</span>'
              : '<span class="badge" style="background: rgba(239, 68, 68, 0.15); color: #F87171; border: 1px solid rgba(239, 68, 68, 0.3); font-size: 0.6233rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">⏳ Awaiting</span>'
            }
          </div>
          <div style="display: flex; align-items: center; gap: 0.4rem;">
            <span style="font-size: 0.6466rem; color: #9CA3AF; text-transform: uppercase; font-weight: 700;">${this.escapeHtml(session.student2_name || 'Student 2')}:</span>
            ${s2Attended 
              ? '<span class="badge" style="background: rgba(16, 185, 129, 0.2); color: #34D399; border: 1px solid rgba(16, 185, 129, 0.4); font-size: 0.6233rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">✓ Present</span>'
              : '<span class="badge" style="background: rgba(239, 68, 68, 0.15); color: #F87171; border: 1px solid rgba(239, 68, 68, 0.3); font-size: 0.6233rem; font-weight: 700; padding: 0.12rem 0.45rem; border-radius: 4px;">⏳ Awaiting</span>'
            }
          </div>
        </div>

        <div style="font-size: 0.6566rem; color: #D1D5DB; display: flex; align-items: center; gap: 0.45rem;">
          <span style="display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #10B981;"></span>
          <span>30-Minute Live Call Active</span>
        </div>
      </div>
    `;

    // If current student attended while partner has not attended
    if ((isStudent1 || isStudent2) && !partnerAttended) {
      if (userRefunded) {
        html += `
          <div style="margin-top: 0.55rem; background: rgba(16, 185, 129, 0.14); border: 1.5px solid #10B981; border-radius: 8px; padding: 0.65rem 0.95rem; color: #34D399; font-size: 0.7166rem; display: flex; align-items: center; gap: 0.65rem;">
            <span style="font-size: 1.0666rem;">💰</span>
            <div>
              <strong>Partner No-Show Refund Claimed ($6.00):</strong> This amount has been credited to your in-app wallet balance (non-withdrawable).
            </div>
          </div>
        `;
      } else {
        html += `
          <div style="margin-top: 0.55rem; background: rgba(198, 138, 40, 0.15); border: 1.5px solid var(--gold-400); border-radius: 8px; padding: 0.75rem 0.95rem; color: #FAF7F2; display: flex; align-items: center; justify-content: space-between; gap: 0.85rem; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 0.65rem;">
              <span style="font-size: 1.1666rem;">⏱️</span>
              <div style="font-size: 0.7166rem; line-height: 1.45;">
                <div style="font-weight: 800; color: #F59E0B; margin-bottom: 0.15rem;">Partner Attendance Notice: ${this.escapeHtml(partnerName)} has not joined</div>
                <div style="color: #D1D5DB;">Under Aviora policy, since you attended while your partner did not, you are eligible for a <strong>$6.00 refund</strong> credited to your in-app wallet (non-withdrawable).</div>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.claimPartnerNoShowRefund(${session.id})" style="font-weight: 800; white-space: nowrap; font-size: 0.6966rem; padding: 0.4rem 0.85rem;">
              💰 Claim $6 Wallet Refund
            </button>
          </div>
        `;
      }
    }

    bannerContainer.innerHTML = html;
  },

  async claimPartnerNoShowRefund(sessionId) {
    try {
      const token = Storage.getToken();
      const res = await fetch(`/api/buddy/session/${sessionId}/partner-noshow-refund`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to claim partner no-show refund.');

      // Update wallet balance across student UI
      if (typeof Auth !== 'undefined' && data.wallet_balance !== undefined) {
        Auth.updateWalletBalance(data.wallet_balance, data.wallet_details?.tutorInfo || null, data.wallet_details || null);
        if (Auth.selectWalletEntity) {
          Auth.selectWalletEntity(`buddy_${sessionId}`);
        }
      }

      showToast(data.message || 'Partner no-show refund credited! $6.00 added to your in-app wallet.', 'success');

      if (this.activeSession && this.activeSession.id === sessionId) {
        const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
        if (this.activeSession.student1_id === currentUserId) {
          this.activeSession.student1_refunded = 1;
        } else {
          this.activeSession.student2_refunded = 1;
        }
        this.renderAttendanceBanner(this.activeSession);
      }
    } catch (err) {
      console.error('Claim partner no-show refund error:', err);
      showToast(err.message || 'Could not claim refund.', 'error');
    }
  },

  async promptCancelSession(sessionId, scheduledDate, scheduledTime) {
    const idKey = String(sessionId);
    if (this._cancelInFlightIds && this._cancelInFlightIds.has(idKey)) {
      return;
    }

    const session = (this.allSessions || []).find(x => String(x.id) === idKey) || {
      id: sessionId,
      scheduled_date: scheduledDate,
      scheduled_time: scheduledTime,
      status: scheduledDate && !/pending/i.test(String(scheduledDate)) ? 'active' : 'pending'
    };

    if (String(session.status || '').toLowerCase() === 'cancelled') {
      if (typeof showToast === 'function') showToast('This Aviora Buddy session has already been cancelled.', 'info');
      await this.loadBuddyHub();
      return;
    }

    const state = this.getSessionCancellationState(session);
    if (!state.canCancel) {
      if (typeof showToast === 'function') {
        showToast(state.deadlineNotice.replace(/^🔒\s*/, '') || 'Cancellation is only allowed at least 3 hours before scheduled start time.', 'warning');
      }
      await this.loadBuddyHub();
      return;
    }

    const confirmMsg = state.isPending
      ? 'This Aviora Buddy booking is still awaiting Admin scheduling. Cancelling now issues a full $6.00 credit to your non-withdrawable in-app wallet. Proceed with cancellation?'
      : `You are within the allowed cancellation window (at least 3 hours before scheduled start time${state.deadlineDisplay ? `; deadline: ${state.deadlineDisplay}` : ''}). Cancelling issues a full $6.00 credit to your non-withdrawable in-app wallet. Proceed with cancellation?`;

    const performCancel = async () => {
      if (!this._cancelInFlightIds) this._cancelInFlightIds = new Set();
      if (this._cancelInFlightIds.has(idKey)) return;
      this._cancelInFlightIds.add(idKey);
      document.querySelectorAll(`.buddy-cancel-btn[data-buddy-cancel-id="${sessionId}"]`).forEach(btn => {
        btn.disabled = true;
        btn.textContent = 'Cancelling...';
      });

      try {
        const data = (typeof API !== 'undefined' && API.cancelBuddySession)
          ? await API.cancelBuddySession(sessionId)
          : await (async () => {
              const token = Storage.getToken();
              const res = await fetch(`/api/buddy/session/${sessionId}/cancel`, {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({})
              });
              const parsed = await res.json();
              if (!res.ok) throw new Error(parsed.error || 'Failed to cancel session.');
              return parsed;
            })();

        if (data.refund_credited && typeof Auth !== 'undefined' && data.wallet_balance !== undefined) {
          Auth.updateWalletBalance(data.wallet_balance, data.wallet_details?.tutorInfo || null, data.wallet_details || null);
          if (Auth.selectWalletEntity) {
            Auth.selectWalletEntity(`buddy_${sessionId}`);
          }
        }

        if (typeof showToast === 'function') {
          showToast(data.message || 'Aviora Buddy session cancelled successfully.', 'success');
        }
        await this.loadBuddyHub();
        if (typeof Student !== 'undefined' && Student.loadDashboard) {
          Student.loadDashboard().catch(() => {});
        }
        if (typeof Auth !== 'undefined' && Auth.loadNotifications) {
          Auth.loadNotifications();
        }
        if (typeof Admin !== 'undefined' && Auth?.currentUser?.role === 'admin') {
          Admin.loadDashboardMetrics?.();
          Admin.loadBuddySessions?.(Admin.currentBuddyFilter || 'all');
        }
      } catch (err) {
        console.error('Cancel session error:', err);
        if (typeof showToast === 'function') {
          showToast(err.message || 'Failed to cancel Aviora Buddy session.', 'error');
        }
        await this.loadBuddyHub();
      } finally {
        this._cancelInFlightIds.delete(idKey);
      }
    };

    if (typeof showConfirm === 'function') {
      showConfirm('Cancel Aviora Buddy Session', confirmMsg, performCancel);
    } else if (confirm(confirmMsg)) {
      await performCancel();
    }
  },

  renderArena(session, messages) {
    const arenaContainer = document.getElementById('buddy-arena-section');
    if (!arenaContainer) return;
    arenaContainer.style.display = 'block';

    const pendingContainer = document.getElementById('buddy-arena-pending-content');
    const activeContainer = document.getElementById('buddy-arena-active-content');
    if (pendingContainer) pendingContainer.style.display = 'none';
    if (activeContainer) activeContainer.style.display = 'block';

    // Update Topbar
    const titleEl = document.getElementById('buddy-arena-title');
    const codeEl = document.getElementById('buddy-arena-code-badge');
    const schedEl = document.getElementById('buddy-arena-schedule-badge');
    const s1NameEl = document.getElementById('buddy-player1-name');
    const s1AvatarEl = document.getElementById('buddy-player1-avatar');
    const s2NameEl = document.getElementById('buddy-player2-name');
    const s2AvatarEl = document.getElementById('buddy-player2-avatar');

    if (titleEl) titleEl.textContent = session.subject;
    if (codeEl) codeEl.textContent = `Code: ${session.session_code} • Limited to 2 People`;
    if (schedEl) {
      if (session.scheduled_date && session.scheduled_date !== 'Pending Admin Scheduling') {
        schedEl.textContent = `📅 ${session.scheduled_date} • ⏰ ${session.scheduled_time}`;
      } else {
        schedEl.textContent = '📅 Admin Confirmed Schedule (30m)';
      }
    }
    if (s1NameEl) s1NameEl.textContent = session.student1_name || 'Student 1';
    if (s1AvatarEl && session.student1_avatar) s1AvatarEl.src = session.student1_avatar;
    if (s2NameEl) s2NameEl.textContent = session.student2_name || 'Student 2';
    if (s2AvatarEl && session.student2_avatar) s2AvatarEl.src = session.student2_avatar;

    // Start 30-Minute Live Call Countdown Timer
    this.startClassTimer();

    // Render Attendance Status & Partner No-Show Refund Banner
    this.renderAttendanceBanner(session);

    // Render Post-Session Peer Rating Banner & Finish/Rate Header Control
    this.updateArenaPostSessionControls(session);
    this.renderPostSessionBanner(session);

    // Render Chat
    this.renderChatMessages(messages);

    // Render Current Game Tab
    this.switchGameTab(this.currentGame);
  },

  switchGameTab(gameKey) {
    this.currentGame = gameKey;

    document.querySelectorAll('.buddy-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.game === gameKey);
    });

    const stage = document.getElementById('buddy-game-stage');
    if (!stage) return;

    if (gameKey === 'quiz_bee') {
      this.renderQuizBee(stage);
    } else if (gameKey === 'math_duel') {
      this.renderMathDuel(stage);
    } else if (gameKey === 'word_scramble') {
      this.renderWordScramble(stage);
    } else if (gameKey === 'concept_match') {
      this.renderConceptMatch(stage);
    } else if (gameKey === 'logic_quest') {
      this.renderLogicQuest(stage);
    } else if (gameKey === 'discussion') {
      this.renderConversationalQuestions(stage);
    } else if (gameKey === 'whiteboard') {
      this.renderWhiteboard(stage);
    } else if (gameKey === 'video_call') {
      this.renderVideoCall(stage);
    }
  },

  // ==========================================
  // GAME 1: QUIZ BEE CHAMPIONSHIP
  // ==========================================
  renderQuizBee(stage) {
    const q = this.quizBank[this.quizIndex % this.quizBank.length];
    stage.innerHTML = `
      <div style="width: 100%; max-width: 680px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; color: rgba(255,255,255,0.7); font-size: 0.7566rem;">
          <span class="badge-gold" style="font-size: 0.6366rem; font-weight: 800;">🐝 Academic Quiz Bee • Question ${(this.quizIndex % this.quizBank.length) + 1} of ${this.quizBank.length}</span>
          <span>Category: <strong style="color: var(--gold-300);">${q.subject}</strong></span>
        </div>

        <div class="quiz-question-box">
          <h3 style="font-size: 1.1666rem; font-weight: 800; color: #FFFFFF; line-height: 1.5; margin: 0;">
            ${q.question}
          </h3>
        </div>

        <div class="quiz-options-grid" id="quiz-options-container">
          ${q.options.map((opt, idx) => `
            <button type="button" class="quiz-option-btn" onclick="AvioraBuddy.handleQuizAnswer(${idx})">
              <span style="width: 28px; height: 28px; border-radius: 50%; background: rgba(255,255,255,0.08); display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 0.6966rem;">
                ${['A', 'B', 'C', 'D'][idx]}
              </span>
              <span>${opt}</span>
            </button>
          `).join('')}
        </div>

        <div id="quiz-feedback-box" style="margin-top: 1.25rem; min-height: 48px; text-align: center;"></div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid rgba(255,255,255,0.08);">
          <div style="font-size: 0.7166rem; color: rgba(255,255,255,0.6);">
            Streak Bonus: <strong style="color: var(--gold-400);">+${this.quizScores.streak * 20} pts</strong>
          </div>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.nextQuizQuestion()" style="font-weight: 700;">
            Next Question →
          </button>
        </div>
      </div>
    `;
  },

  handleQuizAnswer(selectedIndex) {
    const q = this.quizBank[this.quizIndex % this.quizBank.length];
    const isCorrect = selectedIndex === q.correct;
    const buttons = document.querySelectorAll('#quiz-options-container .quiz-option-btn');
    const feedbackBox = document.getElementById('quiz-feedback-box');

    buttons.forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === q.correct) {
        btn.classList.add('correct');
      } else if (idx === selectedIndex) {
        btn.classList.add('wrong');
      }
    });

    if (isCorrect) {
      this.quizScores.student1 += 100 + (this.quizScores.streak * 20);
      this.quizScores.streak++;
      if (feedbackBox) {
        feedbackBox.innerHTML = `
          <div style="background: rgba(16, 185, 129, 0.2); border: 1px solid #10B981; color: #34D399; padding: 0.65rem 1rem; border-radius: 8px; font-size: 0.7566rem; font-weight: 700;">
            ✓ Correct! +${100 + (this.quizScores.streak * 20)} pts awarded! ${q.explanation}
          </div>
        `;
      }
      showToast('Correct! Great job on ' + q.subject, 'success');
    } else {
      this.quizScores.streak = 0;
      if (feedbackBox) {
        feedbackBox.innerHTML = `
          <div style="background: rgba(239, 68, 68, 0.2); border: 1px solid #EF4444; color: #F87171; padding: 0.65rem 1rem; border-radius: 8px; font-size: 0.7566rem; font-weight: 600;">
            ✕ Incorrect. Correct answer was ${['A', 'B', 'C', 'D'][q.correct]}. ${q.explanation}
          </div>
        `;
      }
    }

    this.updateScoreboardDisplay();
  },

  nextQuizQuestion() {
    this.quizIndex++;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) this.renderQuizBee(stage);
  },

  // ==========================================
  // GAME 2: MATH DUEL (EQUATION SPRINT)
  // ==========================================
  renderMathDuel(stage) {
    const item = this.mathDuelBank[this.mathCurrentIndex % this.mathDuelBank.length];
    stage.innerHTML = `
      <div class="math-duel-board">
        <span class="badge-gold" style="font-size: 0.6366rem; font-weight: 800;">🔢 Math Duel • Round ${(this.mathCurrentIndex % this.mathDuelBank.length) + 1} of ${this.mathDuelBank.length}</span>
        
        <div class="math-equation-display">${item.equation}</div>

        <p style="color: rgba(255,255,255,0.7); font-size: 0.7566rem; margin-bottom: 1.5rem;">
          Hint: <em>${item.hint}</em>. Type the exact solution and hit Submit!
        </p>

        <form onsubmit="event.preventDefault(); AvioraBuddy.submitMathAnswer();" class="math-duel-input-wrap">
          <input type="text" id="math-duel-input" class="form-control" placeholder="Type solution..." autocomplete="off" style="background: rgba(0,0,0,0.4); border: 1.5px solid rgba(198, 138, 40, 0.4); color: #fff; font-weight: 800; font-size: 1.0666rem; text-align: center;" autofocus />
          <button type="submit" class="btn btn-primary" style="font-weight: 800; padding: 0 1.25rem;">Submit</button>
        </form>

        <div id="math-feedback-box" style="margin-top: 1.25rem; min-height: 40px;"></div>

        <div style="margin-top: 1.5rem; display: flex; justify-content: center;">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.nextMathRound()">Skip / Next Equation →</button>
        </div>
      </div>
    `;
    setTimeout(() => {
      const inp = document.getElementById('math-duel-input');
      if (inp) inp.focus();
    }, 100);
  },

  submitMathAnswer() {
    const input = document.getElementById('math-duel-input');
    if (!input) return;
    const userVal = input.value.trim().toLowerCase();
    const item = this.mathDuelBank[this.mathCurrentIndex % this.mathDuelBank.length];
    const feedback = document.getElementById('math-feedback-box');

    if (userVal === item.answer.toLowerCase()) {
      this.quizScores.student1 += 150;
      if (feedback) {
        feedback.innerHTML = `<span style="color: #34D399; font-weight: 800; font-size: 0.8666rem;">🎉 Spot on! +150 Points!</span>`;
      }
      showToast('Math Duel Winner! +150 Points!', 'success');
      this.updateScoreboardDisplay();
      setTimeout(() => this.nextMathRound(), 1200);
    } else {
      if (feedback) {
        feedback.innerHTML = `<span style="color: #F87171; font-weight: 700; font-size: 0.7966rem;">Not quite. Try again or check the hint!</span>`;
      }
    }
  },

  nextMathRound() {
    this.mathCurrentIndex++;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) this.renderMathDuel(stage);
  },

  // ==========================================
  // GAME 3: WORD SCRAMBLE (VOCAB MASTER)
  // ==========================================
  renderWordScramble(stage) {
    const item = this.scrambleBank[this.scrambleIndex % this.scrambleBank.length];
    const letters = item.scrambled.split(' ');

    stage.innerHTML = `
      <div style="width: 100%; max-width: 600px; text-align: center; background: rgba(255,255,255,0.04); border: 1px solid rgba(198, 138, 40, 0.25); border-radius: 16px; padding: 2.25rem;">
        <span class="badge-gold" style="font-size: 0.6366rem; font-weight: 800;">🔤 Vocabulary Scramble • Word ${(this.scrambleIndex % this.scrambleBank.length) + 1}</span>
        
        <p style="color: var(--gold-300); font-size: 0.8366rem; margin: 1rem 0 0.5rem 0; font-weight: 600;">
          "${item.clue}"
        </p>

        <div class="scramble-tiles-container">
          ${letters.map(l => `<div class="scramble-letter-tile">${l}</div>`).join('')}
        </div>

        <form onsubmit="event.preventDefault(); AvioraBuddy.submitScramble();" style="display: flex; gap: 0.75rem; max-width: 360px; margin: 1rem auto 0;">
          <input type="text" id="scramble-input" class="form-control" placeholder="Type unscrambled word..." style="background: rgba(0,0,0,0.4); border: 1.5px solid rgba(198, 138, 40, 0.4); color: #fff; font-weight: 800; text-transform: uppercase; text-align: center;" />
          <button type="submit" class="btn btn-primary" style="font-weight: 800;">Solve</button>
        </form>

        <div id="scramble-feedback" style="min-height: 38px; margin-top: 1rem;"></div>

        <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.nextScramble()" style="margin-top: 0.5rem;">Next Word →</button>
      </div>
    `;
  },

  submitScramble() {
    const input = document.getElementById('scramble-input');
    if (!input) return;
    const val = input.value.trim().toUpperCase();
    const item = this.scrambleBank[this.scrambleIndex % this.scrambleBank.length];
    const fb = document.getElementById('scramble-feedback');

    if (val === item.answer) {
      this.quizScores.student1 += 120;
      if (fb) fb.innerHTML = `<span style="color: #34D399; font-weight: 800;">✓ Correct! Word: ${item.answer} (+120 pts)</span>`;
      showToast('Unscrambled correctly! +120 pts', 'success');
      this.updateScoreboardDisplay();
      setTimeout(() => this.nextScramble(), 1200);
    } else {
      if (fb) fb.innerHTML = `<span style="color: #F87171; font-weight: 600;">Incorrect unscramble. Keep trying!</span>`;
    }
  },

  nextScramble() {
    this.scrambleIndex++;
    const stage = document.getElementById('buddy-game-stage');
    if (stage) this.renderWordScramble(stage);
  },

  // ==========================================
  // GAME 4: CONCEPT MATCH (MEMORY TILES)
  // ==========================================
  renderConceptMatch(stage) {
    this.conceptFlipped = [];
    this.conceptMatched = [];

    // Shuffle tiles
    const shuffled = [...this.conceptPairs].sort(() => Math.random() - 0.5);

    stage.innerHTML = `
      <div style="width: 100%; max-width: 680px; text-align: center;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem;">
          <span class="badge-gold" style="font-size: 0.6366rem; font-weight: 800;">🃏 Concept Match • Pair Scientific Laws &amp; Formulas</span>
          <span style="font-size: 0.7166rem; color: rgba(255,255,255,0.7);" id="concept-match-counter">Pairs Matched: 0 / 6</span>
        </div>

        <div class="concept-match-grid" id="concept-match-grid">
          ${shuffled.map(t => `
            <div class="concept-tile" id="tile-${t.id}" data-id="${t.id}" data-key="${t.matchKey}" onclick="AvioraBuddy.handleTileClick(${t.id}, '${t.matchKey}')">
              <span class="tile-hidden-content" style="display: none;">${t.text}</span>
              <span class="tile-back">✦</span>
            </div>
          `).join('')}
        </div>

        <div style="margin-top: 1.5rem;">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.switchGameTab('concept_match')">🔄 Reset Board</button>
        </div>
      </div>
    `;
  },

  handleTileClick(tileId, matchKey) {
    if (this.conceptMatched.includes(tileId)) return;
    if (this.conceptFlipped.length >= 2) return;
    if (this.conceptFlipped.find(t => t.id === tileId)) return;

    const tileEl = document.getElementById(`tile-${tileId}`);
    if (!tileEl) return;

    tileEl.classList.add('flipped');
    const content = tileEl.querySelector('.tile-hidden-content');
    const back = tileEl.querySelector('.tile-back');
    if (content) content.style.display = 'block';
    if (back) back.style.display = 'none';

    this.conceptFlipped.push({ id: tileId, key: matchKey });

    if (this.conceptFlipped.length === 2) {
      const [first, second] = this.conceptFlipped;
      if (first.key === second.key) {
        // Matched!
        setTimeout(() => {
          document.getElementById(`tile-${first.id}`)?.classList.add('matched');
          document.getElementById(`tile-${second.id}`)?.classList.add('matched');
          this.conceptMatched.push(first.id, second.id);
          this.quizScores.student1 += 150;
          this.conceptFlipped = [];
          this.updateScoreboardDisplay();

          const counter = document.getElementById('concept-match-counter');
          if (counter) counter.textContent = `Pairs Matched: ${this.conceptMatched.length / 2} / 6`;

          if (this.conceptMatched.length === this.conceptPairs.length) {
            showToast('All 6 Concept Pairs Matched! Outstanding memory & physics fluency!', 'success');
          }
        }, 350);
      } else {
        // Not a match: flip back
        setTimeout(() => {
          [first, second].forEach(item => {
            const el = document.getElementById(`tile-${item.id}`);
            if (el) {
              el.classList.remove('flipped');
              const c = el.querySelector('.tile-hidden-content');
              const b = el.querySelector('.tile-back');
              if (c) c.style.display = 'none';
              if (b) b.style.display = 'block';
            }
          });
          this.conceptFlipped = [];
        }, 900);
      }
    }
  },

  // ==========================================
  // GAME 5: LOGIC & CODE RIDDLE QUEST
  // ==========================================
  renderLogicQuest(stage) {
    stage.innerHTML = `
      <div style="width: 100%; max-width: 640px; background: rgba(255,255,255,0.04); border: 1px solid rgba(198, 138, 40, 0.25); border-radius: 16px; padding: 2.25rem; text-align: center;">
        <span class="badge-gold" style="font-size: 0.6366rem; font-weight: 800;">🧩 Logic &amp; Code Riddle Quest</span>
        
        <h3 style="color: #FFFFFF; font-size: 1.1666rem; margin: 1.25rem 0 0.75rem 0; line-height: 1.5;">
          "I am a function that calls myself to solve smaller sub-problems until a base condition is met. What programming paradigm am I?"
        </h3>

        <div style="display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap; margin: 1.5rem 0;">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(true)">Recursion</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(false)">Iteration</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(false)">Polymorphism</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.answerLogic(false)">Encapsulation</button>
        </div>

        <div id="logic-feedback" style="min-height: 40px;"></div>
      </div>
    `;
  },

  answerLogic(isCorrect) {
    const fb = document.getElementById('logic-feedback');
    if (isCorrect) {
      this.quizScores.student1 += 100;
      if (fb) fb.innerHTML = `<span style="color: #34D399; font-weight: 800;">✓ Correct! Recursion solves problems through self-reference and base cases. (+100 pts)</span>`;
      showToast('Correct logic answer! +100 pts', 'success');
      this.updateScoreboardDisplay();
    } else {
      if (fb) fb.innerHTML = `<span style="color: #F87171; font-weight: 600;">Not quite. Hint: A function calling itself!</span>`;
    }
  },

  // ==========================================
  // GAME 6: NATURAL CONVERSATIONAL QUESTIONS (DB-TRACKED PER STUDENT)
  // ==========================================
  async loadNextConversationalQuestion(categoryKey = this.currentQuestionFilter) {
    if (this.questionLoading) return;
    this.questionLoading = true;
    const targetCategory = categoryKey || 'all';
    const authUser = this.getAuthUser();
    const userId = (authUser && authUser.id) ? authUser.id : (this.isAuthenticatedUser() ? 'auth' : 'guest');
    const sessId = (this.activeSession && this.activeSession.id) ? this.activeSession.id : null;
    const ownerKey = `${userId}|${sessId || 'demo'}`;

    const stage = document.getElementById('buddy-game-stage');
    if (stage && this.currentGame === 'discussion') {
      this.renderConversationalQuestions(stage);
    }

    try {
      let res = null;
      if (this.isAuthenticatedUser() && typeof API !== 'undefined' && API.getNextBuddyQuestion) {
        res = await API.getNextBuddyQuestion({
          category: targetCategory,
          session_id: sessId
        });
      } else if (typeof API !== 'undefined' && API.previewBuddyQuestion) {
        res = await API.previewBuddyQuestion(targetCategory, this.currentConversationalQuestion?.question_key || '');
      }

      if (res) {
        if (Array.isArray(res.categories) && res.categories.length > 0) {
          this.questionCategories = res.categories;
        }
        this.currentQuestionOwnerKey = ownerKey;
        this.questionExhausted = Boolean(res.exhausted || !res.question);
        this.currentConversationalQuestion = res.question || null;
        this.totalRemainingQuestions = typeof res.total_remaining === 'number' ? res.total_remaining : null;
        this.remainingInCategory = typeof res.remaining_in_category === 'number' ? res.remaining_in_category : null;
      }
    } catch (err) {
      console.warn('Could not load conversational question:', err);
      if (typeof showToast === 'function') {
        showToast(err.message || 'Unable to load a fresh conversational prompt right now.', 'error');
      }
    } finally {
      this.questionLoading = false;
      const stageAfter = document.getElementById('buddy-game-stage');
      if (stageAfter && this.currentGame === 'discussion') {
        this.renderConversationalQuestions(stageAfter);
      }
    }
  },

  filterQuestions(categoryKey) {
    this.currentQuestionFilter = categoryKey || 'all';
    this.questionExhausted = false;
    this.loadNextConversationalQuestion(this.currentQuestionFilter);
  },

  pickRandomQuestion() {
    this.loadNextConversationalQuestion(this.currentQuestionFilter);
  },

  async toggleDiscussed() {
    const q = this.currentConversationalQuestion;
    if (!q || !q.question_key) return;
    const nextState = !q.discussed;
    q.discussed = nextState;

    const stage = document.getElementById('buddy-game-stage');
    if (stage) {
      this.renderConversationalQuestions(stage);
    }

    if (this.isAuthenticatedUser() && typeof API !== 'undefined' && API.markBuddyQuestionDiscussed) {
      try {
        await API.markBuddyQuestionDiscussed({
          question_key: q.question_key,
          discussed: nextState
        });
      } catch (e) {}
    }
  },

  sendQuestionToChat() {
    const q = this.currentConversationalQuestion;
    if (!q || !q.question) return;
    const msg = `💬 ${q.category_label} (${q.prompt_topic}):\n"${q.question}"`;
    this.sendChatMessage(msg);
    if (typeof showToast === 'function') {
      showToast('Conversational prompt shared in Buddy Chat!', 'success');
    }
  },

  renderConversationalQuestions(stage) {
    const authUser = this.getAuthUser();
    const userId = (authUser && authUser.id) ? authUser.id : (this.isAuthenticatedUser() ? 'auth' : 'guest');
    const sessId = (this.activeSession && this.activeSession.id) ? this.activeSession.id : 'demo';
    const ownerKey = `${userId}|${sessId}`;

    // Automatically draw a fresh unseen prompt when a user logs in, switches accounts, or enters a new session
    if (this.currentQuestionOwnerKey !== ownerKey && !this.questionLoading && !this.questionExhausted) {
      this.loadNextConversationalQuestion(this.currentQuestionFilter);
    }

    const filterPills = (Array.isArray(this.questionCategories) && this.questionCategories.length > 0)
      ? this.questionCategories
      : [
          { key: 'all', label: 'Any Topic', icon: '✨' },
          { key: 'lifestyle_habits', label: 'Lifestyle & Habits', icon: '🌿' },
          { key: 'routines', label: 'Daily Routines', icon: '☀️' },
          { key: 'hobbies_interests', label: 'Hobbies & Interests', icon: '🎨' },
          { key: 'experiences', label: 'Experiences', icon: '✈️' },
          { key: 'preferences', label: 'Personal Preferences', icon: '💛' }
        ];

    const filterPillsHtml = filterPills.map(f => `
      <button type="button"
              class="discussion-filter-pill ${this.currentQuestionFilter === f.key ? 'active' : ''}"
              onclick="AvioraBuddy.filterQuestions('${this.escapeHtml(f.key)}')">
        ${this.escapeHtml(f.icon || '')} ${this.escapeHtml(f.label)}
      </button>
    `).join('');

    const q = this.currentConversationalQuestion;
    let bodyCardHtml = '';

    if (this.questionLoading) {
      bodyCardHtml = `
        <div class="revealed-question-card" style="text-align: center; padding: 2.5rem 1.75rem;">
          <div style="font-size: 1.4166rem; margin-bottom: 0.6rem;">✨</div>
          <div style="font-family: var(--font-heading); font-size: 1.0166rem; font-weight: 800; color: #FFFFFF;">Picking a fresh conversation starter...</div>
          <p style="font-size: 0.7566rem; color: rgba(255,255,255,0.68); margin: 0.35rem 0 0;">Choosing an unseen prompt tailored to your account history.</p>
        </div>
      `;
    } else if (this.questionExhausted || !q) {
      const hasOtherCategories = this.currentQuestionFilter !== 'all' && Number(this.totalRemainingQuestions) > 0;
      bodyCardHtml = `
        <div class="revealed-question-card" style="text-align: center; padding: 2.25rem 1.75rem;">
          <div style="font-size: 1.6666rem; margin-bottom: 0.55rem;">🎉</div>
          <div class="revealed-question-title" style="margin-bottom: 0.45rem;">
            ${hasOtherCategories ? 'You Have Explored Every Prompt in This Topic' : 'You Have Explored All Available Prompts'}
          </div>
          <p style="color: rgba(255,255,255,0.82); font-size: 0.8366rem; max-width: 500px; margin: 0 auto 1.25rem; line-height: 1.55;">
            ${hasOtherCategories
              ? 'Every prompt in this topic has already appeared on your account, so nothing is repeated. Switch back to Any Topic to continue with fresh unseen conversations!'
              : 'Every single conversational prompt in the pool has already been presented on your account across your sessions—zero repeats guaranteed.'}
          </p>
          ${hasOtherCategories ? `
            <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.filterQuestions('all')" style="font-weight: 700;">
              ✨ Switch to Any Topic
            </button>
          ` : ''}
        </div>
      `;
    } else {
      const followUps = Array.isArray(q.follow_ups) ? q.follow_ups : [];
      const followUpsHtml = followUps.map(pt => `<li>${this.escapeHtml(pt)}</li>`).join('');
      const isDiscussed = Boolean(q.discussed);

      bodyCardHtml = `
        <div class="revealed-question-card">
          <div class="revealed-question-topbar">
            <div class="revealed-question-meta">
              <span class="revealed-question-badge">${this.escapeHtml(q.category_label)}</span>
              <span class="badge-accent" style="font-size: 0.6366rem; font-weight: 700;">${this.escapeHtml(q.prompt_topic)}</span>
              ${isDiscussed ? '<span class="badge-gold" style="font-size: 0.6233rem; background: rgba(16, 185, 129, 0.18); border-color: rgba(16, 185, 129, 0.4); color: #34D399; font-weight: 700;">✓ Talked About</span>' : ''}
            </div>
            <div>
              <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.pickRandomQuestion()" style="font-size: 0.6666rem; padding: 0.25rem 0.65rem;">
                🎲 Fresh Prompt
              </button>
            </div>
          </div>

          <div class="revealed-question-text">
            "${this.escapeHtml(q.question)}"
          </div>

          ${followUpsHtml ? `
            <div class="revealed-guide-box">
              <div class="revealed-guide-header">
                <span>💡</span>
                <span>Natural Follow-Up Sparks:</span>
              </div>
              <ul class="revealed-guide-list">
                ${followUpsHtml}
              </ul>
            </div>
          ` : ''}

          <div class="revealed-actions-row">
            <div class="revealed-actions-left">
              <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.sendQuestionToChat()" style="display: inline-flex; align-items: center; gap: 0.4rem; font-weight: 700;">
                <span>💬</span>
                <span>Share Prompt in Buddy Chat</span>
              </button>
              <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.toggleDiscussed()" style="font-weight: 600;">
                ${isDiscussed ? '✓ Marked as Discussed' : 'Mark as Discussed'}
              </button>
            </div>

            <div class="revealed-actions-right">
              <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.pickRandomQuestion()" style="padding: 0.35rem 0.85rem; font-weight: 700;">
                Next Fresh Question →
              </button>
            </div>
          </div>
        </div>
      `;
    }

    stage.innerHTML = `
      <div class="conversational-board">
        <div class="conversational-header-box">
          <div class="conversational-title">
            <span>💬</span>
            <span>Conversational Questions</span>
          </div>
          <div class="conversational-subtitle">
            Enjoy spontaneous, natural conversations about daily routines, lifestyle habits, hobbies, experiences, and personal preferences—always fresh and never repeated on your account.
          </div>
          <div class="discussion-filter-pills">
            ${filterPillsHtml}
          </div>
        </div>

        ${bodyCardHtml}
      </div>
    `;
  },

  renderDiscussionTopics(stage) {
    this.renderConversationalQuestions(stage);
  },


  // ==========================================
  // SHARED WHITEBOARD
  // ==========================================
  renderWhiteboard(stage) {
    stage.innerHTML = `
      <div class="whiteboard-wrapper">
        <div class="whiteboard-toolbar">
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <span style="font-size: 0.6666rem; font-weight: 700; color: #4B5563;">Ink Color:</span>
            <input type="color" value="${this.whiteboardColor}" onchange="AvioraBuddy.whiteboardColor = this.value" style="width: 28px; height: 28px; border: none; border-radius: 4px; cursor: pointer;" />
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#C68A28'" style="padding: 0.2rem 0.5rem; font-size: 0.6366rem;">Gold</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#1F2937'" style="padding: 0.2rem 0.5rem; font-size: 0.6366rem;">Charcoal</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#10B981'" style="padding: 0.2rem 0.5rem; font-size: 0.6366rem;">Emerald</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.whiteboardColor = '#FFFFFF'" style="padding: 0.2rem 0.5rem; font-size: 0.6366rem;">Eraser</button>
          </div>
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="AvioraBuddy.clearWhiteboard()" style="padding: 0.2rem 0.65rem; font-size: 0.6566rem;">Clear Canvas</button>
          </div>
        </div>
        <canvas id="buddy-whiteboard-canvas"></canvas>
      </div>
    `;

    setTimeout(() => {
      const c = document.getElementById('buddy-whiteboard-canvas');
      if (c) {
        c.width = c.offsetWidth || 680;
        c.height = 360;
        this.whiteboardCtx = c.getContext('2d');
        this.initWhiteboard(c);
      }
    }, 60);
  },

  initWhiteboard(canvas) {
    let lastX = 0;
    let lastY = 0;

    const startDraw = (e) => {
      this.isDrawing = true;
      const rect = canvas.getBoundingClientRect();
      lastX = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
      lastY = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
    };

    const draw = (e) => {
      if (!this.isDrawing || !this.whiteboardCtx) return;
      const rect = canvas.getBoundingClientRect();
      const curX = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
      const curY = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;

      this.whiteboardCtx.beginPath();
      this.whiteboardCtx.moveTo(lastX, lastY);
      this.whiteboardCtx.lineTo(curX, curY);
      this.whiteboardCtx.strokeStyle = this.whiteboardColor;
      this.whiteboardCtx.lineWidth = this.whiteboardColor === '#FFFFFF' ? 16 : this.whiteboardSize;
      this.whiteboardCtx.lineCap = 'round';
      this.whiteboardCtx.stroke();

      lastX = curX;
      lastY = curY;
    };

    const stopDraw = () => {
      this.isDrawing = false;
    };

    canvas.addEventListener('mousedown', startDraw);
    canvas.addEventListener('mousemove', draw);
    canvas.addEventListener('mouseup', stopDraw);
    canvas.addEventListener('mouseleave', stopDraw);

    canvas.addEventListener('touchstart', startDraw, { passive: true });
    canvas.addEventListener('touchmove', draw, { passive: true });
    canvas.addEventListener('touchend', stopDraw);
  },

  clearWhiteboard() {
    const canvas = document.getElementById('buddy-whiteboard-canvas');
    if (canvas && this.whiteboardCtx) {
      this.whiteboardCtx.clearRect(0, 0, canvas.width, canvas.height);
    }
  },

  // ==========================================
  // VIDEO / AUDIO CALL INTERFACE (30-Minute Call)
  // ==========================================
  renderVideoCall(stage) {
    const mins = Math.floor(this.classSecondsLeft / 60);
    const secs = this.classSecondsLeft % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    stage.innerHTML = `
      <div style="width: 100%; max-width: 680px; text-align: center;">
        <div style="margin-bottom: 1.25rem; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 0.85rem 1.25rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.75rem;">
          <div style="text-align: left;">
            <div style="font-weight: 800; color: #FFFFFF; font-size: 0.8666rem;">Live 30-Minute Duo Call</div>
            <div style="font-size: 0.6566rem; color: #9CA3AF;">Audio &amp; HD Video Co-Learning Room</div>
          </div>
          <div style="background: rgba(16, 185, 129, 0.18); border: 1px solid rgba(16, 185, 129, 0.4); color: #34D399; font-weight: 800; font-size: 0.8166rem; padding: 0.35rem 0.85rem; border-radius: 8px;">
            ⏱️ <span id="buddy-video-call-timer">${formatted}</span> (30m Call)
          </div>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 1.5rem;">
          <div style="background: #1A1F26; border: 2px solid var(--gold-400); border-radius: 14px; padding: 2rem 1rem; position: relative;">
            <img src="${this.activeSession?.student1_avatar || '/assets/favicon.png'}" style="width: 72px; height: 72px; border-radius: 50%; object-fit: cover; margin-bottom: 0.75rem; border: 2px solid var(--gold-400);" />
            <div style="font-weight: 800; color: #fff;">${this.escapeHtml(this.activeSession?.student1_name || 'Student 1')}</div>
            <div style="font-size: 0.6566rem; color: #10B981; margin-top: 0.25rem;">● Audio/Video Active</div>
          </div>

          <div style="background: #1A1F26; border: 2px solid #10B981; border-radius: 14px; padding: 2rem 1rem; position: relative;">
            <img src="${this.activeSession?.student2_avatar || '/assets/favicon.png'}" style="width: 72px; height: 72px; border-radius: 50%; object-fit: cover; margin-bottom: 0.75rem; border: 2px solid #10B981;" />
            <div style="font-weight: 800; color: #fff;">${this.escapeHtml(this.activeSession?.student2_name || 'Buddy Peer')}</div>
            <div style="font-size: 0.6566rem; color: #10B981; margin-top: 0.25rem;">● Audio/Video Active</div>
          </div>
        </div>

        <div style="display: flex; gap: 0.75rem; justify-content: center; align-items: center; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="showToast('Microphone toggled', 'info')">🎙️ Mute / Unmute</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="showToast('Camera toggled', 'info')">📹 Camera</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="showToast('Screen sharing initialized', 'info')">🖥️ Share Screen</button>
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraBuddy.switchGameTab('quiz_bee')">Return to Games</button>
        </div>
      </div>
    `;
  },

  updateScoreboardDisplay() {
    const s1El = document.getElementById('buddy-player1-score');
    const s2El = document.getElementById('buddy-player2-score');
    if (s1El) s1El.textContent = this.quizScores.student1;
    if (s2El) s2El.textContent = this.quizScores.student2;
  },

  // ==========================================
  // IN-SESSION CHAT SYSTEM
  // ==========================================
  renderChatMessages(messages) {
    const container = document.getElementById('buddy-chat-messages-container');
    if (!container) return;

    const currentUserName = Auth.currentUser ? Auth.currentUser.name : '';

    container.innerHTML = (messages || []).map(m => {
      const isOwn = currentUserName && m.sender_name === currentUserName;
      return `
        <div class="buddy-chat-bubble ${isOwn ? 'own' : ''}">
          <div class="buddy-chat-bubble-author">${m.sender_name}</div>
          <div>${escapeHtmlStr(m.message)}</div>
        </div>
      `;
    }).join('');

    container.scrollTop = container.scrollHeight;
  },

  async sendChatMessage(msgText = null) {
    const input = document.getElementById('buddy-chat-input');
    const text = msgText || (input ? input.value.trim() : '');
    if (!text) return;

    if (input) input.value = '';

    if (!this.activeSession || this.activeSession.id === 9999) {
      // Demo session local append
      const container = document.getElementById('buddy-chat-messages-container');
      if (container) {
        const bubble = document.createElement('div');
        bubble.className = 'buddy-chat-bubble own';
        bubble.innerHTML = `<div class="buddy-chat-bubble-author">${Auth.currentUser ? Auth.currentUser.name : 'You'}</div><div>${escapeHtmlStr(text)}</div>`;
        container.appendChild(bubble);
        container.scrollTop = container.scrollHeight;
      }
      return;
    }

    try {
      const token = Storage.getToken();
      const res = await fetch(`/api/buddy/session/${this.activeSession.id}/message`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ message: text })
      });
      const data = await res.json();
      if (res.ok && data.messages) {
        this.renderChatMessages(data.messages);
      }
    } catch (e) {
      console.warn('Send chat message error:', e);
    }
  },

  sendReaction(reaction) {
    this.sendChatMessage(reaction);
  },

  startChatPoll(sessionId) {
    if (this.chatPollTimer) clearInterval(this.chatPollTimer);
    if (!sessionId || sessionId === 9999) return;

    this.chatPollTimer = setInterval(async () => {
      try {
        const token = Storage.getToken();
        if (!token) return;
        const res = await fetch(`/api/buddy/session/${sessionId}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (res.ok) {
          if (data.messages) {
            this.renderChatMessages(data.messages);
          }
          if (data.session) {
            this.activeSession = data.session;
            this.renderAttendanceBanner(data.session);
            this.updateArenaPostSessionControls(data.session);
            this.renderPostSessionBanner(data.session);
            const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
            const isEnrolled = currentUserId && (data.session.student1_id === currentUserId || data.session.student2_id === currentUserId);
            if (
              data.session.status === 'completed' &&
              isEnrolled &&
              data.session.student2_id &&
              !data.session.my_rating &&
              !this._promptedRateSessions.has(sessionId)
            ) {
              this._promptedRateSessions.add(sessionId);
              this.openPartnerRatingModal(sessionId);
            }
          }
        }
      } catch (e) {}
    }, 4000);
  },

  // ==========================================
  // MODAL CREATION WORKFLOWS ($6)
  // ==========================================
  openPeerModal() {
    if (!this.isAuthenticatedUser()) {
      this.closeModal('modal-create-buddy-peer');
      if (typeof showToast === 'function') {
        showToast('Please log in to your account to book Aviora Buddy and proceed with transactions.', 'info');
      }
      window.location.hash = '#login';
      return;
    }

    const modal = document.getElementById('modal-create-buddy-peer');
    if (!modal) return;

    // Select Aviora Buddy in student wallet so the balance for Aviora Buddy appears
    if (typeof Auth !== 'undefined') {
      if (Auth.selectWalletEntity) {
        Auth.selectWalletEntity('buddy_all');
      }
      const buddyBal = Auth.getBuddyWalletBalance ? Auth.getBuddyWalletBalance() : 0;
      const fmt = (typeof AvioraCurrency !== 'undefined') ? AvioraCurrency.format(buddyBal) : `$${buddyBal.toFixed(2)}`;
      const balEl = document.getElementById('buddy-modal-wallet-balance');
      const useWrap = document.getElementById('buddy-modal-use-wallet-wrap');
      const useChk = document.getElementById('buddy-peer-use-wallet');
      const paypalChk = document.getElementById('buddy-peer-use-paypal');
      const submitBtn = document.getElementById('btn-submit-buddy-peer');
      if (balEl) balEl.textContent = fmt;

      const syncBuddyPayState = () => {
        const usingWallet = Boolean(useChk && useChk.checked);
        if (paypalChk) paypalChk.checked = !usingWallet;
        if (submitBtn) {
          submitBtn.textContent = usingWallet
            ? 'Pay $6.00 with Buddy Wallet & Submit Booking →'
            : 'Continue to Payment Step ($6.00) →';
        }
      };

      if (useWrap) {
        if (buddyBal >= 6.00) {
          useWrap.style.display = 'flex';
          if (useChk) {
            useChk.checked = true;
            useChk.onchange = syncBuddyPayState;
          }
        } else {
          useWrap.style.display = 'none';
          if (useChk) useChk.checked = false;
        }
      }
      syncBuddyPayState();
    }

    // Populate peers dropdown
    const select = document.getElementById('buddy-peer-select');
    if (select) {
      select.innerHTML = `
        <option value="">Admin Match (Pair with a compatible peer student)</option>
        ${this.peersList.map(p => `<option value="${p.id}">${p.name} — ${p.grade_level || 'Student'}</option>`).join('')}
      `;
    }

    const dateInp = document.getElementById('buddy-peer-date');
    if (dateInp) {
      dateInp.value = new Date().toISOString().split('T')[0];
    }

    this.showPeerStep(1);
    modal.classList.add('active');
  },

  showPeerStep(step = 1) {
    const s1 = document.getElementById('buddy-step-setup');
    const s2 = document.getElementById('buddy-step-payment');
    if (s1) s1.style.display = (step === 2) ? 'none' : 'block';
    if (s2) s2.style.display = (step === 2) ? 'block' : 'none';
  },

  openJoinCodeModal() {
    if (!this.isAuthenticatedUser()) {
      this.redirectGuestJoinAttempt();
      return;
    }
    const modal = document.getElementById('modal-join-buddy-code');
    const inp = document.getElementById('input-buddy-join-code');
    if (inp) inp.disabled = false;
    if (modal) modal.classList.add('active');
    setTimeout(() => {
      if (inp) inp.focus();
    }, 60);
  },

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('active');
  },

  async submitPeerSession() {
    const peerSelect = document.getElementById('buddy-peer-select');
    const subjectInp = document.getElementById('buddy-peer-subject');
    const topicInp = document.getElementById('buddy-peer-topic');
    const dateInp = document.getElementById('buddy-peer-date');
    const timeInp = document.getElementById('buddy-peer-time');
    const useWalletChk = document.getElementById('buddy-peer-use-wallet');
    const usePayPal = !(useWalletChk && useWalletChk.checked);

    const payload = {
      student2_id: peerSelect && peerSelect.value ? peerSelect.value : null,
      subject: subjectInp && subjectInp.value.trim() ? subjectInp.value.trim() : 'AP Calculus & Co-Learning Studio',
      topic: topicInp && topicInp.value.trim() ? topicInp.value.trim() : 'Quiz Bee, Math Duel & Conversational Questions',
      scheduled_date: dateInp && dateInp.value ? dateInp.value : 'Pending Admin Scheduling',
      scheduled_time: timeInp && timeInp.value ? timeInp.value : 'Pending Admin Scheduling',
      payment_method: usePayPal ? 'paypal' : 'wallet'
    };

    try {
      const token = Storage.getToken();
      if (!token) {
        showToast('Please log in with your student account to book Aviora Buddy ($6).', 'info');
        window.location.hash = '#login';
        return;
      }

      if (usePayPal && typeof AvioraPayments !== 'undefined' && AvioraPayments.startInlinePaymentFlow) {
        await AvioraPayments.startInlinePaymentFlow({
          containerId: 'buddy-paypal-inline-container',
          invoicePayload: {
            item_type: 'buddy_session',
            student2_id: payload.student2_id,
            subject: payload.subject,
            topic: payload.topic,
            requested_date: payload.scheduled_date,
            requested_time: payload.scheduled_time
          }
        });
        this.showPeerStep(2);
        return;
      }

      const res = await fetch('/api/buddy/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (typeof Auth !== 'undefined' && data.wallet_balance !== undefined) {
        Auth.updateWalletBalance(data.wallet_balance, data.wallet_details?.tutorInfo || null, data.wallet_details || null);
      }

      showToast(data.message || 'Aviora Buddy booking submitted! Status: Pending Admin Scheduling.', 'success');
      this.closeModal('modal-create-buddy-peer');
      await this.loadBuddyHub();

      if (data.session && data.session.status === 'active') {
        this.selectSession(data.session.id);
      }
    } catch (e) {
      showToast(e.message || 'Failed to book Aviora Buddy session.', 'error');
    }
  },

  async submitJoinCode() {
    if (!this.isAuthenticatedUser()) {
      this.redirectGuestJoinAttempt();
      return;
    }

    const input = document.getElementById('input-buddy-join-code');
    if (!input || !input.value.trim()) {
      showToast('Please enter your Buddy Code (e.g. BUDDY-7482)', 'warning');
      return;
    }

    try {
      const token = Storage.getToken();
      if (!token) {
        this.redirectGuestJoinAttempt();
        return;
      }

      const res = await fetch('/api/buddy/join', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ session_code: input.value.trim().toUpperCase() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      showToast(data.message || 'Access granted to your Aviora Buddy class!', 'success');
      this.closeModal('modal-join-buddy-code');
      await this.loadBuddyHub();

      if (data.session_id) {
        this.selectSession(data.session_id);
      }
    } catch (e) {
      showToast(e.message || 'Failed to join buddy session.', 'error');
    }
  },

  // ==========================================
  // POST-SESSION COMPLETION & PEER RATING WORKFLOW
  // ==========================================
  async handleNotificationLink(rawHash = null) {
    const h = rawHash || window.location.hash || '';
    if (!h.includes('?')) return false;
    const params = new URLSearchParams(h.split('?')[1] || '');
    const codeParam = params.get('code');
    if (codeParam) {
      const joinModal = document.getElementById('modal-join-buddy-code');
      const joinInp = document.getElementById('input-buddy-join-code');
      if (joinInp) joinInp.value = String(codeParam).trim().toUpperCase();
      if (joinModal) {
        joinModal.classList.add('active');
        joinModal.style.display = 'flex';
      }
      if (joinInp) setTimeout(() => joinInp.focus(), 60);
      return true;
    }
    const rateSessionId = params.get('rateSession');
    const sessionIdParam = params.get('session');
    const targetId = rateSessionId || sessionIdParam;
    if (!targetId) return false;

    const numId = parseInt(targetId, 10);
    if (Number.isNaN(numId)) return false;

    await this.selectSession(numId);
    if (rateSessionId && this.activeSession && this.activeSession.status === 'completed' && !this.activeSession.my_rating && this.activeSession.student2_id) {
      this.openPartnerRatingModal(numId);
    }
    return true;
  },

  updateArenaPostSessionControls(session) {
    const finishBtn = document.getElementById('btn-buddy-finish-session');
    const liveStatus = document.getElementById('buddy-arena-live-status');
    const isDemo = !session || session.id === 9999;
    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isEnrolled = Boolean(currentUserId && session && (session.student1_id === currentUserId || session.student2_id === currentUserId));

    if (liveStatus) {
      if (session && session.status === 'completed') {
        liveStatus.textContent = '✓ Session Completed';
        liveStatus.style.color = '#34D399';
      } else {
        liveStatus.textContent = '● Live 30-Min Call Arena';
        liveStatus.style.color = '#10B981';
      }
    }

    if (!finishBtn) return;
    if (isDemo || !session || !isEnrolled || session.status === 'cancelled' || session.status === 'pending') {
      finishBtn.style.display = 'none';
      return;
    }

    if (session.status === 'active') {
      finishBtn.style.display = 'inline-flex';
      finishBtn.textContent = '✓ Complete Session & Rate Buddy';
    } else if (session.status === 'completed' && session.student2_id && !session.my_rating) {
      finishBtn.style.display = 'inline-flex';
      finishBtn.textContent = '⭐ Rate Your Buddy';
    } else {
      finishBtn.style.display = 'none';
    }
  },

  renderPostSessionBanner(session) {
    const banner = document.getElementById('buddy-arena-post-session-banner');
    if (!banner) return;

    if (!session || session.id === 9999 || session.status !== 'completed') {
      banner.innerHTML = '';
      return;
    }

    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isStudent1 = session.student1_id === currentUserId;
    const isStudent2 = session.student2_id === currentUserId;
    if (!isStudent1 && !isStudent2) {
      banner.innerHTML = '';
      return;
    }

    const partnerName = isStudent1 ? (session.student2_name || 'Your Buddy Partner') : (session.student1_name || 'Your Buddy Partner');
    const hasPartner = Boolean(isStudent1 ? session.student2_id : session.student1_id);
    const myRating = session.my_rating;
    const partnerRating = session.partner_rating;

    banner.innerHTML = `
      <div style="background: rgba(198, 138, 40, 0.14); border: 1.5px solid rgba(198, 138, 40, 0.45); border-radius: 10px; padding: 0.75rem 1rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.85rem;">
        <div style="font-size: 0.7366rem; color: #FAF7F2; line-height: 1.5;">
          <div style="font-weight: 800; color: #F59E0B;">★ Post-Session Experience &amp; Peer Rating</div>
          ${myRating ? `
            <div>You rated <strong>${this.escapeHtml(partnerName)}</strong>: <strong style="color: #FBBF24;">${'★'.repeat(myRating.rating)}${'☆'.repeat(5 - myRating.rating)}</strong> (${myRating.rating}/5)${myRating.comment ? ` — "${this.escapeHtml(myRating.comment)}"` : ''}</div>
          ` : (hasPartner ? `
            <div>This session is complete. Rate your experience with <strong>${this.escapeHtml(partnerName)}</strong> — your rating is delivered via notification!</div>
          ` : `
            <div>This session is complete.</div>
          `)}
          ${partnerRating ? `
            <div style="margin-top: 0.25rem; color: #34D399;"><strong>${this.escapeHtml(partnerRating.reviewer_name)}</strong> rated you: <strong>${'★'.repeat(partnerRating.rating)}${'☆'.repeat(5 - partnerRating.rating)}</strong> (${partnerRating.rating}/5)${partnerRating.comment ? ` — "${this.escapeHtml(partnerRating.comment)}"` : ''}</div>
          ` : ''}
        </div>
        ${(!myRating && hasPartner) ? `
          <button type="button" class="btn btn-primary btn-sm" onclick="AvioraBuddy.openPartnerRatingModal(${session.id})" style="font-weight: 800; white-space: nowrap;">
            ⭐ Rate ${this.escapeHtml(partnerName)}
          </button>
        ` : ''}
      </div>
    `;
  },

  handleFinishOrRateClick() {
    if (!this.activeSession || this.activeSession.id === 9999) return;
    if (this.activeSession.status === 'completed') {
      this.openPartnerRatingModal(this.activeSession.id);
      return;
    }
    const doFinish = () => this.finishSession(this.activeSession.id, false);
    if (typeof showConfirm === 'function') {
      showConfirm(
        'Complete Aviora Buddy Session?',
        'Mark this Aviora Buddy session as completed so both you and your partner can rate your experience with each other?',
        doFinish,
        { confirmText: 'Complete & Rate Buddy' }
      );
    } else {
      doFinish();
    }
  },

  async finishSession(sessionId, isAutoTimeout = false) {
    try {
      const res = await API.completeBuddySession(sessionId);
      if (res.session) {
        this.activeSession = res.session;
      }
      if (this.classTimerInterval) {
        clearInterval(this.classTimerInterval);
        this.classTimerInterval = null;
      }
      this.classSecondsLeft = 0;
      this.updateTimerDisplay();

      await this.loadBuddyHub();
      await this.selectSession(sessionId);

      if (!isAutoTimeout) {
        showToast(res.message || 'Session completed! Rate your buddy experience now.', 'success');
      }
      if (this.activeSession && this.activeSession.student2_id && !this.activeSession.my_rating) {
        this._promptedRateSessions.add(sessionId);
        this.openPartnerRatingModal(sessionId);
      }
    } catch (err) {
      showToast(err.message || 'Could not complete Aviora Buddy session.', 'error');
    }
  },

  openPartnerRatingModal(sessionId) {
    const session = (this.activeSession && Number(this.activeSession.id) === Number(sessionId))
      ? this.activeSession
      : (this.allSessions || []).find(s => Number(s.id) === Number(sessionId));

    if (!session) {
      showToast('Aviora Buddy session details not found.', 'error');
      return;
    }
    if (session.my_rating) {
      showToast('You have already rated your buddy for this session.', 'info');
      return;
    }

    const currentUserId = Auth.currentUser ? Auth.currentUser.id : null;
    const isStudent1 = session.student1_id === currentUserId;
    const partnerName = isStudent1 ? (session.student2_name || 'Your Buddy Partner') : (session.student1_name || 'Your Buddy Partner');

    const modal = document.getElementById('modal-rate-buddy-partner');
    const titleEl = document.getElementById('buddy-rate-modal-title');
    const subEl = document.getElementById('buddy-rate-modal-subtitle');
    const sessInp = document.getElementById('buddy-rate-session-id');
    const commentInp = document.getElementById('buddy-rate-comment');

    if (sessInp) sessInp.value = String(session.id);
    if (titleEl) titleEl.textContent = `Rate Experience with ${partnerName}`;
    if (subEl) {
      subEl.textContent = `Session: ${session.subject} (${session.session_code}). Your rating will be delivered directly to ${partnerName} via notifications.`;
    }
    if (commentInp) commentInp.value = '';
    this.setPartnerRatingStar(5);

    if (modal) modal.classList.add('active');
  },

  setPartnerRatingStar(score) {
    const val = Math.max(1, Math.min(5, parseInt(score, 10) || 5));
    const hiddenInp = document.getElementById('buddy-rate-score');
    if (hiddenInp) hiddenInp.value = String(val);

    document.querySelectorAll('#buddy-rate-stars-row .buddy-star-btn').forEach(btn => {
      const s = parseInt(btn.dataset.star, 10);
      btn.style.color = s <= val ? '#F59E0B' : '#D1D5DB';
    });

    const labels = {
      1: '1 / 5 Stars — Needs Improvement',
      2: '2 / 5 Stars — Fair',
      3: '3 / 5 Stars — Good Partner',
      4: '4 / 5 Stars — Great Collaboration',
      5: '5 / 5 Stars — Outstanding Partner'
    };
    const labelEl = document.getElementById('buddy-rate-stars-label');
    if (labelEl) labelEl.textContent = labels[val] || `${val} / 5 Stars`;
  },

  async submitPartnerRating() {
    const sessionId = document.getElementById('buddy-rate-session-id')?.value;
    const rating = parseInt(document.getElementById('buddy-rate-score')?.value || '5', 10);
    const comment = (document.getElementById('buddy-rate-comment')?.value || '').trim();
    const submitBtn = document.getElementById('btn-submit-buddy-rating');

    if (!sessionId) return;

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Sending Rating...';
      }
      const res = await API.rateBuddyPartner(sessionId, { rating, comment });
      showToast(res.message || 'Rating sent to your buddy via notifications!', 'success');
      this.closeModal('modal-rate-buddy-partner');
      if (res.session) {
        this.activeSession = res.session;
      }
      await this.loadBuddyHub();
      await this.selectSession(sessionId);
      if (typeof NotificationsUI !== 'undefined' && NotificationsUI.fetchNotifications) {
        NotificationsUI.fetchNotifications();
      }
    } catch (err) {
      showToast(err.message || 'Failed to submit rating.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send Rating & Notify Partner →';
      }
    }
  }
};