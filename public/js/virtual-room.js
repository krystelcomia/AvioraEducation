/**
 * AVIORA EDUCATION - LIVE VIRTUAL CLASSROOM & REAL-TIME 1-ON-1 CALL ENGINE
 * Light-Mode Architecture:
 * - Real-time two-way WebRTC video, audio, and screen sharing with automatic ICE restart & reconnect
 * - Elapsed / Expected timer (00:01 / 50:00) with non-blocking 50m alert (NEVER auto-terminates calls)
 * - Automatic real-time conversation transcription capturing BOTH tutor and student voices
 * - Complete transcript Save, Copy & Download in TXT, PDF, and DOCX persisted to Student & Tutor records
 * - Instant SSE + Polling Classroom Chat with history persistence, delivery indicators & retry queue
 * - Refresh / Reconnect session recovery so transient network drops never lose chat or transcripts
 */

const VirtualRoom = {
  activeSessionId: null,
  isInterviewMode: false,
  sessionData: null,
  currentUserRole: null, // 'student' | 'tutor' | 'admin' | 'applicant'
  localStream: null,
  remoteStream: null,
  screenStream: null,
  peerConnection: null,
  timerInterval: null,
  waitingPollInterval: null,
  chatPollInterval: null,
  transcriptPollInterval: null,
  signalingPollInterval: null,
  heartbeatPollInterval: null,
  audioVisualizerContext: null,
  lastSignalTimestamp: 0,
  isMicMuted: false,
  isVideoOff: false,
  isScreenSharing: false,
  isPresentationPinned: false,
  isChatOpen: false,
  isTranscriptDrawerOpen: false,
  isBgDrawerOpen: false,
  isNotifMenuOpen: false,
  selectedBgPreset: 'none',
  appliedBgPreset: 'none',
  rawCameraStream: null,
  bgSourceVideo: null,
  bgOutputCanvas: null,
  bgMaskCanvas: null,
  bgProcessRaf: null,
  bgPreviewRaf: null,
  bgProcessedStream: null,
  bgSceneCache: {},
  selfieSegmentation: null,
  selfieSegmentationLoading: false,
  latestSegMask: null,
  notifSoundEnabled: true,
  unreadChatCount: 0,
  peerInRoom: false,
  peerConnected: false,
  peerMicMuted: false,
  peerVideoOff: false,
  isCameraDenied: false,
  isMicDenied: false,
  isUsingFallbackVideo: false,
  cameraSender: null,
  audioSender: null,
  screenSender: null,
  cameraTransceiver: null,
  screenTransceiver: null,
  dataChannel: null,
  remoteCameraStream: null,
  remoteAudioStream: null,
  remoteScreenStream: null,
  remoteCameraTrackId: null,
  remoteScreenTrackId: null,
  remoteScreenStreamId: null,
  remoteCameraMid: null,
  remoteScreenMid: null,
  remoteScreenActive: false,
  remoteVideoTracks: new Map(),
  _makingOffer: false,
  _ignoreOffer: false,
  _isSettingRemoteAnswerPending: false,
  _renegotiateQueued: false,
  _webrtcReady: false,
  _hasSentInitialOffer: false,
  _joiningPromise: null,
  _joiningSessionKey: null,
  _offerSeq: 0,
  _activeOfferSeq: 0,
  _videoListenersBound: false,
  _queuedIceSignals: [],
  _signalBatchTimer: null,
  _signalSendChain: null,
  _signalPollTimer: null,
  _iceRecoveryTimer: null,
  postClassRating: 5,
  pendingIceCandidates: [],

  // Resilient Timing, Chat & Multi-Speaker Transcript State
  roomStartedClientMs: 0,
  roomStartedServerMs: null,
  serverClockOffsetMs: 0,
  _lastRenderedTimerSec: -1,
  expectedDurationSeconds: 3000,
  durationNotifiedLocal: false,
  chatMessages: [],
  lastChatMessageId: 0,
  pendingChatQueue: [],
  transcriptItems: [],
  lastTranscriptId: 0,
  pendingTranscriptQueue: [],
  speechRecognition: null,
  isTranscribing: false,
  connectionState: 'connected', // 'connected' | 'reconnecting' | 'offline'
  _networkBound: false,

  // Multi-region STUN + Dynamic TURN support (/api/webrtc/ice-servers)
  rtcConfig: {
    iceCandidatePoolSize: 4,
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ]
  },

  async fetchIceConfig() {
    if (typeof API === 'undefined' || !API.getWebRtcIceServers) return;
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 1200) : null;
      const res = await Promise.race([
        API.getWebRtcIceServers(),
        new Promise(r => setTimeout(() => r(null), 1200))
      ]);
      if (timer) clearTimeout(timer);
      if (res && Array.isArray(res.iceServers) && res.iceServers.length > 0) {
        this.rtcConfig = {
          iceCandidatePoolSize: res.iceCandidatePoolSize || 4,
          iceServers: res.iceServers
        };
      }
    } catch (e) {}
  },

  isHostRole() {
    return this.isInterviewMode ? (this.currentUserRole === 'admin') : (this.currentUserRole === 'tutor');
  },

  getRoomApi() {
    return this.isInterviewMode ? {
      getDetails: (id) => API.getInterviewRoom(id),
      open: (id) => API.openInterviewRoom(id),
      end: (id) => API.endInterviewRoom(id),
      getMessages: (id, afterId) => API.getInterviewRoomMessages(id, afterId),
      sendMessage: (id, body) => API.sendInterviewRoomMessage(id, body),
      sendSignal: (id, body) => API.sendInterviewRoomSignal(id, body),
      getSignals: (id, since) => API.getInterviewRoomSignals(id, since),
      sendHeartbeat: (id, body) => API.sendInterviewRoomHeartbeat(id, body),
      leave: (id) => API.leaveInterviewRoomPresence(id),
      notify: (id) => API.notifyApplicantToJoinInterview(id)
    } : {
      getDetails: (id) => API.getRoomDetails(id),
      open: (id) => API.openRoom(id),
      end: (id) => API.endRoom(id),
      getMessages: (id, afterId) => API.getRoomMessages(id, afterId),
      sendMessage: (id, body) => API.sendRoomMessage(id, body),
      sendSignal: (id, body) => API.sendRoomSignal(id, body),
      getSignals: (id, since) => API.getRoomSignals(id, since),
      sendHeartbeat: (id, body) => API.sendRoomHeartbeat(id, body),
      leave: (id) => API.leaveRoomPresence(id),
      notify: (id) => API.notifyStudentToJoinRoom(id)
    };
  },

  persistActiveSessionMarker() {
    try {
      if (!this.activeSessionId) return;
      sessionStorage.setItem('aviora_active_vroom_id', String(this.activeSessionId));
      sessionStorage.setItem('aviora_active_vroom_role', String(this.currentUserRole || ''));
      sessionStorage.setItem('aviora_active_vroom_interview', this.isInterviewMode ? '1' : '0');
    } catch (e) {}
  },

  clearActiveSessionMarker() {
    try {
      sessionStorage.removeItem('aviora_active_vroom_id');
      sessionStorage.removeItem('aviora_active_vroom_role');
      sessionStorage.removeItem('aviora_active_vroom_interview');
    } catch (e) {}
  },

  bindNetworkListeners() {
    if (this._networkBound) return;
    this._networkBound = true;
    window.addEventListener('offline', () => {
      if (!this.activeSessionId) return;
      this.setConnectionIndicator('offline', 'Offline — Queuing');
      const banner = document.getElementById('vroom-chat-status-banner');
      if (banner) banner.style.display = 'block';
    });
    window.addEventListener('online', () => {
      if (!this.activeSessionId) return;
      this.setConnectionIndicator('reconnecting', 'Reconnecting...');
      this.recoverAfterConnectivityChange();
    });
    window.addEventListener('pagehide', () => {
      if (!this.activeSessionId) return;
      const token = (typeof Auth !== 'undefined' && Auth.token) || localStorage.getItem('aviora_token');
      const leaveUrl = this.isInterviewMode
        ? `/api/interviews/${this.activeSessionId}/room/leave`
        : `/api/sessions/${this.activeSessionId}/room/leave`;
      try {
        if (token && typeof fetch === 'function') {
          fetch(leaveUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: '{}',
            keepalive: true
          }).catch(() => {});
        }
      } catch (e) {}
      this.stopAllMediaTracks();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !this.activeSessionId) return;
      ['vroom-local-video', 'vroom-peer-video', 'vroom-screen-video', 'vroom-peer-audio'].forEach(id => {
        const el = document.getElementById(id);
        if (el && el.srcObject && el.paused && typeof el.play === 'function') {
          el.play().catch(() => {});
        }
      });
      this.pushImmediateSyncHeartbeat();
    });
    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
      navigator.mediaDevices.addEventListener('devicechange', async () => {
        if (!this.activeSessionId || this.isVideoOff || !this.isUsingFallbackVideo) return;
        const recovered = await this.reacquireCameraTrack();
        if (recovered) {
          this.syncLocalVideoVisibility();
          this.updateLocalCameraButtonUI();
          this.pushImmediateSyncHeartbeat();
        }
      });
    }
  },

  async recoverAfterConnectivityChange() {
    if (!this.activeSessionId) return;
    const banner = document.getElementById('vroom-chat-status-banner');
    if (banner) banner.style.display = 'none';
    await this.flushOfflineQueues();
    await this.loadMessages(false);
    if (!this.isInterviewMode) {
      await this.pollTranscriptUpdates();
    }
    if (this.peerConnection && ['failed', 'disconnected'].includes(this.peerConnection.iceConnectionState)) {
      if (this.isHostRole()) {
        await this.renegotiateOffer({ iceRestart: true });
      }
    }
    this.setConnectionIndicator('connected', 'Connected');
  },

  setConnectionIndicator(state, label) {
    this.connectionState = state;
    const pill = document.getElementById('vroom-conn-pill');
    const txt = document.getElementById('vroom-conn-pill-text');
    if (pill) {
      pill.classList.remove('is-reconnecting', 'is-offline');
      if (state === 'reconnecting') pill.classList.add('is-reconnecting');
      if (state === 'offline') pill.classList.add('is-offline');
    }
    if (txt && label) txt.textContent = label;
  },

  playNotificationChime() {
    if (!this.notifSoundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(587.33, now);
      osc1.frequency.setValueAtTime(880, now + 0.12);
      osc1.connect(gain);
      osc1.start(now);
      osc1.stop(now + 0.36);
      setTimeout(() => { try { ctx.close(); } catch (e) {} }, 500);
    } catch (e) {}
  },

  /**
   * Main entrypoint for Tutor Application Interviews
   */
  async joinInterviewRoom(appId) {
    this.isInterviewMode = true;
    this.activeSessionId = appId;
    try {
      let data = await API.getInterviewRoom(appId);
      this.sessionData = data;
      this.currentUserRole = data.current_user_role;

      if (!data.is_open) {
        if (this.currentUserRole === 'admin') {
          const res = await API.openInterviewRoom(appId);
          showToast(res.message || 'Virtual interview call started!', 'success');
          data = await API.getInterviewRoom(appId);
          this.sessionData = data;
          await this.launchClassroom(data);
        } else if (data.interview_room_status === 'ended') {
          this.clearActiveSessionMarker();
          this.activeSessionId = null;
          this.isInterviewMode = false;
        } else {
          this.showWaitingRoom(data);
        }
        return;
      }

      await this.launchClassroom(data);
    } catch (err) {
      this.isInterviewMode = false;
      this.clearActiveSessionMarker();
      console.error('Failed to join interview call:', err);
      showToast(err.message || 'Unable to connect to virtual interview call.', 'error');
    }
  },

  /**
   * Main entrypoint when clicking "Join Class"
   */
  async joinRoom(sessionId, preferredRole = null) {
    if (typeof Auth !== 'undefined' && Auth.currentUser && Auth.currentUser.status && Auth.currentUser.status !== 'active') {
      if (typeof showToast === 'function') {
        showToast('Your Account is Suspended. You cannot attend classes while your account is suspended.', 'error');
      }
      return;
    }
    const key = `session:${sessionId}`;
    if (
      !this.isInterviewMode &&
      this.activeSessionId &&
      String(this.activeSessionId) === String(sessionId) &&
      document.getElementById('virtual-room-modal')?.classList.contains('active') &&
      this.peerConnection &&
      this.peerConnection.signalingState !== 'closed'
    ) {
      return;
    }
    if (this._joiningPromise && this._joiningSessionKey === key) {
      return this._joiningPromise;
    }

    this._joiningSessionKey = key;
    this._joiningPromise = (async () => {
      this.isInterviewMode = false;
      this.activeSessionId = sessionId;

      try {
        const data = await API.getRoomDetails(sessionId);
        this.sessionData = data;
        this.currentUserRole = preferredRole || data.current_user_role;

        if (data.room_status === 'ended') {
          this.clearActiveSessionMarker();
          this.activeSessionId = null;
          showToast('This class session has already ended.', 'info');
          return;
        }

        if (!data.is_open) {
          if (this.currentUserRole === 'tutor') {
            this.promptTutorToOpen(data);
          } else {
            this.showWaitingRoom(data);
          }
          return;
        }

        await this.launchClassroom(data);
      } catch (err) {
        this.clearActiveSessionMarker();
        console.error('Failed to join virtual room:', err);
        showToast(err.message || 'Unable to connect to virtual room.', 'error');
      } finally {
        if (this._joiningSessionKey === key) {
          this._joiningPromise = null;
          this._joiningSessionKey = null;
        }
      }
    })();

    return this._joiningPromise;
  },

  async openRoomAsTutor(sessionId) {
    if (typeof Teacher !== 'undefined' && Teacher.isApproved && !Teacher.isApproved()) {
      showToast('Account Under Review: Launching live virtual classroom sessions is locked until your tutor account is approved by an administrator.', 'warning');
      return;
    }
    try {
      const res = await API.openRoom(sessionId);
      showToast(res.message || 'Virtual room opened! Class is now live.', 'success');
      await this.joinRoom(sessionId, 'tutor');
    } catch (err) {
      console.error('Failed to open virtual room:', err);
      showToast(err.message || 'Failed to open virtual room.', 'error');
    }
  },

  promptTutorToOpen(data) {
    const modal = document.getElementById('virtual-room-tutor-prompt-modal');
    if (!modal) {
      if (confirm(`Open the virtual classroom for ${data.session.subject} with ${data.session.student_name}?`)) {
        this.openRoomAsTutor(data.session.id);
      }
      return;
    }

    const titleEl = document.getElementById('vroom-tutor-prompt-title');
    const descEl = document.getElementById('vroom-tutor-prompt-desc');
    const durMins = data.duration_minutes || 50;
    if (titleEl) titleEl.textContent = `Open Virtual Room: ${data.session.subject}`;
    if (descEl) {
      descEl.innerHTML = `Student: <strong>${escapeHtmlStr(data.session.student_name)}</strong><br>Scheduled: <strong>${data.session.requested_date} at ${data.session.requested_time}</strong><br><br>Opening the classroom notifies the student to join and starts your ${durMins}-minute session timer.`;
    }

    const openBtn = document.getElementById('vroom-tutor-prompt-open-btn');
    if (openBtn) {
      openBtn.onclick = () => {
        this.closeModal('virtual-room-tutor-prompt-modal');
        this.openRoomAsTutor(data.session.id);
      };
    }

    modal.classList.add('active');
  },

  showWaitingRoom(data) {
    this.closeModal('virtual-room-modal');
    const modal = document.getElementById('virtual-room-waiting-modal');
    if (!modal) {
      showToast(`Waiting for educator ${data.session.tutor_name} to open the virtual room.`, 'info');
      return;
    }

    const tutorAvatar = document.getElementById('vroom-wait-tutor-avatar');
    const tutorName = document.getElementById('vroom-wait-tutor-name');
    const subject = document.getElementById('vroom-wait-subject');
    const sched = document.getElementById('vroom-wait-schedule');

    const durMins = data.duration_minutes || 50;
    const roomLabel = this.isInterviewMode
      ? `${data.session.requested_time || 'Scheduled Virtual Interview'}`
      : `${data.session.requested_date} • ${data.session.requested_time} (${durMins} Mins)`;
    if (tutorAvatar) tutorAvatar.src = data.session.tutor_avatar || '/assets/favicon.png';
    if (tutorName) tutorName.textContent = data.session.tutor_name;
    if (subject) subject.textContent = data.session.subject;
    if (sched) sched.textContent = roomLabel;

    modal.classList.add('active');

    if (this.waitingPollInterval) clearInterval(this.waitingPollInterval);
    const checkWaitingTransition = async () => {
      if (!this.activeSessionId) return;
      try {
        const check = await this.getRoomApi().getDetails(this.activeSessionId);
        if (check && check.room_status === 'ended') {
          this.closeWaitingModal();
          this.clearActiveSessionMarker();
          this.activeSessionId = null;
          showToast('This class session has already ended.', 'info');
          return;
        }
        const hostReady = this.isInterviewMode
          ? Boolean(check.is_open)
          : Boolean(check.is_open && (check.tutor_in_call || check.tutor_connected || check.room_started_at));
        if (hostReady) {
          this.closeWaitingModal();
          showToast(this.isInterviewMode ? 'Administrator has started the interview call! Connecting...' : 'Your educator has entered the live classroom! Connecting you now...', 'success');
          await this.launchClassroom(check);
        }
      } catch (e) {}
    };
    this._checkWaitingTransitionFn = checkWaitingTransition;
    this.waitingPollInterval = setInterval(checkWaitingTransition, 1500);
  },

  closeWaitingModal() {
    if (this.waitingPollInterval) {
      clearInterval(this.waitingPollInterval);
      this.waitingPollInterval = null;
    }
    this.closeModal('virtual-room-waiting-modal');
  },

  /**
   * Launch Live Classroom (Light Mode)
   */
  async launchClassroom(data) {
    this.sessionData = data;
    this.closeWaitingModal();
    this.stopAllMediaTracks();
    this.bindNetworkListeners();
    this.persistActiveSessionMarker();

    const modal = document.getElementById('virtual-room-modal');
    if (!modal) return;

    // Reset transient UI state (chat & transcript will hydrate from SQLite below)
    const endedOverlay = document.getElementById('vroom-ended-overlay');
    if (endedOverlay) endedOverlay.style.display = 'none';
    const endChoiceModal = document.getElementById('vroom-end-choice-modal');
    if (endChoiceModal) endChoiceModal.style.display = 'none';
    const durBanner = document.getElementById('vroom-duration-banner');
    if (durBanner) durBanner.style.display = 'none';

    this.isMicMuted = false;
    this.isVideoOff = false;
    this.isCameraDenied = false;
    this.isMicDenied = false;
    this.isUsingFallbackVideo = false;
    this.cameraSender = null;
    this.audioSender = null;
    this.screenSender = null;
    this.cameraTransceiver = null;
    this.screenTransceiver = null;
    this.dataChannel = null;
    this.remoteCameraStream = null;
    this.remoteAudioStream = null;
    this.remoteScreenStream = null;
    this.remoteCameraTrackId = null;
    this.remoteScreenTrackId = null;
    this.remoteScreenStreamId = null;
    this.remoteCameraMid = null;
    this.remoteScreenMid = null;
    this.remoteScreenActive = false;
    if (this.remoteVideoTracks) this.remoteVideoTracks.clear();
    else this.remoteVideoTracks = new Map();
    this._makingOffer = false;
    this._ignoreOffer = false;
    this._isSettingRemoteAnswerPending = false;
    this._renegotiateQueued = false;
    this._webrtcReady = false;
    this._hasSentInitialOffer = false;
    this._offerSeq = 0;
    this._activeOfferSeq = 0;
    this._queuedIceSignals = [];
    if (this._signalBatchTimer) {
      clearTimeout(this._signalBatchTimer);
      this._signalBatchTimer = null;
    }
    this._signalSendChain = null;
    this.roomStartedServerMs = null;
    this._lastRenderedTimerSec = -1;
    this.timerState = null;
    this.isScreenSharing = false;
    this.isPresentationPinned = false;
    const initScreenContainer = document.getElementById('vroom-screen-share-container');
    if (initScreenContainer) initScreenContainer.style.display = 'none';
    const initGrid = document.querySelector('.vroom-video-grid');
    if (initGrid) initGrid.classList.remove('has-screen-share', 'presentation-pinned');
    this.isChatOpen = false;
    this.isTranscriptDrawerOpen = false;
    this.isNotifMenuOpen = false;
    this.unreadChatCount = 0;
    this.peerConnected = false;
    this.peerMicMuted = false;
    this.peerVideoOff = false;
    this.pendingIceCandidates = [];
    this.lastSignalTimestamp = 0;
    this.durationNotifiedLocal = false;
    this.chatMessages = [];
    this.lastChatMessageId = 0;
    this.pendingChatQueue = [];
    this.transcriptItems = [];
    this.lastTranscriptId = 0;
    this.pendingTranscriptQueue = [];

    const chatDrawer = document.getElementById('vroom-chat-drawer');
    if (chatDrawer) chatDrawer.style.display = 'none';
    const transcriptDrawer = document.getElementById('vroom-transcript-drawer');
    if (transcriptDrawer) transcriptDrawer.style.display = 'none';
    const notifPop = document.getElementById('vroom-notif-popover');
    if (notifPop) notifPop.style.display = 'none';
    const captionBar = document.getElementById('vroom-live-caption-bar');
    if (captionBar) captionBar.style.display = 'none';
    const chatDot = document.getElementById('vroom-chat-unread-dot');
    if (chatDot) chatDot.style.display = 'none';
    const recDot = document.getElementById('vroom-transcript-rec-dot');
    if (recDot) recDot.style.display = 'none';

    this.setConnectionIndicator(
      !navigator.onLine ? 'offline' : 'reconnecting',
      !navigator.onLine ? 'Offline' : (data.peer_online ? 'Connecting Video...' : 'Waiting for Peer')
    );

    // Sync control button icons, badges & video state cleanly for light mode
    ['vroom-btn-mic', 'vroom-btn-video', 'vroom-btn-screen', 'vroom-btn-chat', 'vroom-btn-transcript', 'vroom-btn-notifications'].forEach(id => {
      const b = document.getElementById(id);
      if (b) {
        b.classList.remove('is-active', 'is-muted');
        b.style.background = '';
      }
    });
    const resetMicBtn = document.getElementById('vroom-btn-mic');
    if (resetMicBtn && typeof Icons !== 'undefined') {
      resetMicBtn.innerHTML = Icons.mic(20);
      resetMicBtn.title = 'Mute Microphone';
    }
    const resetVidBtn = document.getElementById('vroom-btn-video');
    if (resetVidBtn && typeof Icons !== 'undefined') {
      resetVidBtn.innerHTML = Icons.video(20);
      resetVidBtn.title = 'Turn Off Camera';
    }
    const localMicBadge = document.getElementById('vroom-local-mic-badge');
    if (localMicBadge) {
      localMicBadge.textContent = '🎙️ Mic On';
      localMicBadge.style.color = '#059669';
    }
    const localCamBadge = document.getElementById('vroom-local-cam-badge');
    if (localCamBadge) {
      localCamBadge.textContent = '📹 Cam On';
      localCamBadge.style.color = '#059669';
    }

    const isInterview = !!this.isInterviewMode;
    const isHost = this.isHostRole();
    const isTutor = !isInterview && (this.currentUserRole === 'tutor');
    const durMins = data.duration_minutes || 50;

    const peer = isHost ? {
      name: data.session.student_name,
      role: isInterview ? 'Tutor Applicant' : 'Student',
      avatar: data.session.student_avatar
    } : {
      name: data.session.tutor_name,
      role: isInterview ? 'Aviora Administrator' : 'Faculty Educator',
      avatar: data.session.tutor_avatar
    };

    const me = isHost ? {
      name: data.session.tutor_name,
      role: isInterview ? 'Administrator (You)' : 'Tutor (You)',
      avatar: data.session.tutor_avatar
    } : {
      name: data.session.student_name,
      role: isInterview ? 'Applicant (You)' : 'Student (You)',
      avatar: data.session.student_avatar
    };

    const subjectEl = document.getElementById('vroom-header-subject');
    const sublineEl = document.getElementById('vroom-header-subline');
    const peerNameEl = document.getElementById('vroom-peer-name');
    const peerRoleBadge = document.getElementById('vroom-peer-role-badge');
    const peerAvatar = document.getElementById('vroom-peer-avatar');
    const localNameEl = document.getElementById('vroom-local-name');
    const localAvatar = document.getElementById('vroom-local-avatar');

    if (subjectEl) subjectEl.textContent = isInterview ? `${data.session.subject} • Interview` : `${data.session.subject} • ${durMins}-Min Class`;
    if (sublineEl) sublineEl.textContent = isInterview ? 'Aviora Virtual Interview' : `1-on-1 Session with ${peer.name}`;
    if (peerNameEl) peerNameEl.textContent = peer.name;
    if (peerRoleBadge) peerRoleBadge.textContent = peer.role;
    if (peerAvatar) peerAvatar.src = peer.avatar || '/assets/favicon.png';

    if (localNameEl) localNameEl.textContent = me.name;
    if (localAvatar) localAvatar.src = me.avatar || '/assets/favicon.png';
    const localLabelText = document.getElementById('vroom-local-label-text');
    if (localLabelText) localLabelText.textContent = `${me.name} (You)`;

    this.peerInRoom = !!data.peer_online;
    this.updatePeerPresenceUI(this.peerInRoom, peer.name);

    const pingBtn = document.getElementById('vroom-btn-ping-student');
    if (pingBtn) {
      pingBtn.style.display = 'inline-flex';
    }

    const endBtn = document.getElementById('vroom-end-call-btn');
    if (endBtn) {
      endBtn.style.display = 'inline-flex';
      if (isInterview) {
        if (isHost) {
          endBtn.innerHTML = `${Icons.phoneOff(16)} <span>End Call</span>`;
          endBtn.onclick = () => this.confirmEndInterviewCall();
        } else {
          endBtn.innerHTML = `${Icons.phoneOff(16)} <span>Leave Call</span>`;
          endBtn.onclick = () => this.leaveRoom();
        }
      } else if (isTutor) {
        endBtn.innerHTML = `${Icons.phoneOff(16)} <span>End Call</span>`;
        endBtn.onclick = () => this.confirmEndClass();
      } else {
        endBtn.innerHTML = `${Icons.phoneOff(16)} <span>Leave Room</span>`;
        endBtn.onclick = () => this.confirmStudentEndCall();
      }
    }

    const topCloseBtn = document.getElementById('vroom-top-close-btn');
    if (topCloseBtn) {
      topCloseBtn.style.display = 'inline-flex';
      topCloseBtn.onclick = () => this.handleCloseClick();
    }

    // Both Tutor and Student see Save, Copy & Download (TXT/PDF/DOCX); only Tutor gets Send Notification
    const transcriptBtn = document.getElementById('vroom-btn-transcript');
    if (transcriptBtn) transcriptBtn.style.display = isInterview ? 'none' : 'inline-flex';
    const transcriptActions = document.getElementById('vroom-transcript-actions');
    if (transcriptActions) transcriptActions.style.display = isInterview ? 'none' : 'flex';
    const sendRecordBtn = document.getElementById('vroom-btn-send-transcript');
    if (sendRecordBtn) sendRecordBtn.style.display = isTutor ? 'inline-flex' : 'none';

    this.togglePinPresentation(false);
    this.bindVideoElementListeners();
    modal.classList.add('active');

    // Hydrate initial peer media, screen-share & pin states if peer is already active in room
    this.syncRemoteStateFromServer(data);

    // Synchronize timer with server state (continuous running once conversation starts)
    this.syncTimerFromServer(
      data.timer_state || (data.both_connected ? 'running' : 'waiting'),
      data.elapsed_seconds || 0,
      durMins,
      {
        serverNowMs: data.server_now_ms || null,
        roomStartedAtMs: data.room_started_at_ms || null
      }
    );

    // Ensure Auth SSE stream is live for instant delivery before handshake starts
    if (typeof Auth !== 'undefined' && typeof Auth.connectRealtimeMessages === 'function') {
      Auth.connectRealtimeMessages();
    }

    const launchSessionId = data.session.id;
    this._inLiveCall = false;

    // Start presence & timer synchronization immediately in parallel with media & ICE config
    this.startHeartbeat();

    // Hydrate chat & transcripts concurrently so they never block camera/WebRTC connection speed
    if (!isInterview) {
      this.hydrateTranscriptFromServer(data);
      this.initAutoTranscription();
      this.startTranscriptPolling();
    }
    this.loadMessages(true).catch(() => {});
    this.startChatPolling();

    // Initialize camera/mic and fetch ICE config in parallel, then launch WebRTC immediately
    await Promise.all([
      this.fetchIceConfig(),
      this.initLocalMedia()
    ]);

    if (String(this.activeSessionId) !== String(launchSessionId)) return;
    await this.initWebRTC();
    if (String(this.activeSessionId) !== String(launchSessionId)) return;

    this._inLiveCall = true;
    await this.pushImmediateSyncHeartbeat();
  },

  handleRealtimeEvent(ev) {
    if (!ev || !this.activeSessionId) return;
    if (ev.type === 'room_signal' && Array.isArray(ev.signals)) {
      if (!!ev.is_interview !== !!this.isInterviewMode) return;
      const targetId = ev.is_interview ? ev.application_id : ev.request_id;
      if (String(targetId) !== String(this.activeSessionId)) return;
      if (Number(ev.fromId) === Number(Auth?.currentUser?.id)) return;
      this.processIncomingSignals(ev.signals);
      return;
    }

    if (ev.type === 'live_class_status' && !this.isInterviewMode && String(ev.request_id) === String(this.activeSessionId)) {
      const waitModal = document.getElementById('virtual-room-waiting-modal');
      if (ev.active && waitModal && waitModal.classList.contains('active') && typeof this._checkWaitingTransitionFn === 'function') {
        this._checkWaitingTransitionFn();
      }
      return;
    }

    if (ev.type === 'room_state_sync' && !this.isInterviewMode && String(ev.request_id) === String(this.activeSessionId)) {
      if (Number(ev.fromId) === Number(Auth?.currentUser?.id)) return;
      const waitModal = document.getElementById('virtual-room-waiting-modal');
      if (waitModal && waitModal.classList.contains('active') && typeof this._checkWaitingTransitionFn === 'function') {
        this._checkWaitingTransitionFn();
        return;
      }
      this.peerInRoom = true;
      const peerName = this.isHostRole()
        ? (this.sessionData?.session?.student_name || 'Student')
        : (this.sessionData?.session?.tutor_name || 'Educator');
      this.syncRemoteStateFromServer(ev);
      this.updatePeerPresenceUI(true, peerName);
      if (ev.timer_state) {
        this.syncTimerFromServer(
          ev.timer_state,
          ev.elapsed_seconds || 0,
          ev.duration_minutes || Math.round((this.expectedDurationSeconds || 3000) / 60),
          {
            serverNowMs: ev.server_now_ms || null,
            roomStartedAtMs: ev.room_started_at_ms || null
          }
        );
      }
      return;
    }

    if (ev.type === 'room_chat_message' && ev.message) {
      if (!!ev.is_interview !== !!this.isInterviewMode) return;
      const targetId = ev.is_interview ? ev.application_id : ev.request_id;
      if (String(targetId) !== String(this.activeSessionId)) return;
      this.mergeIncomingChatMessages([ev.message], true);
      return;
    }

    if (!this.isInterviewMode && ev.type === 'room_transcript_entry' && ev.entry && String(ev.request_id) === String(this.activeSessionId)) {
      this.mergeTranscriptEntries([ev.entry], true);
      return;
    }

    if (!this.isInterviewMode && ev.type === 'room_duration_reached' && String(ev.request_id) === String(this.activeSessionId)) {
      this.notifyScheduledDurationReached(ev.duration_minutes || 50, ev.message);
      return;
    }

    if (!this.isInterviewMode && ev.type === 'room_peer_alert' && String(ev.request_id) === String(this.activeSessionId)) {
      if (Number(ev.sender_id) !== Number(Auth?.currentUser?.id)) {
        this.playNotificationChime();
        showToast(`🔔 ${ev.sender_name || 'Participant'} sent an attention alert in the classroom.`, 'info');
      }
      return;
    }

    if (!this.isInterviewMode && ev.type === 'room_call_ended' && String(ev.request_id) === String(this.activeSessionId)) {
      if (Number(ev.ended_by) !== Number(Auth?.currentUser?.id) && this.currentUserRole === 'student') {
        this.clearActiveSessionMarker();
        this.stopAllMediaTracks();
        this.showPostClassOverlay();
        showToast('Your educator has ended the class.', 'info');
      }
    }
  },

  handleCloseClick() {
    if (this.isInterviewMode) {
      if (this.isHostRole()) this.confirmEndInterviewCall();
      else this.leaveRoom();
      return;
    }

    const overlay = document.getElementById('vroom-ended-overlay');
    if (overlay && overlay.style.display === 'flex') {
      if (this.currentUserRole === 'tutor') {
        const commentsInput = document.getElementById('vroom-tutor-ended-comments');
        const comments = commentsInput ? commentsInput.value.trim() : '';
        if (!comments) {
          const errorEl = document.getElementById('vroom-tutor-comments-error');
          if (errorEl) errorEl.style.display = 'block';
          if (commentsInput) {
            commentsInput.style.borderColor = '#DC2626';
            commentsInput.focus();
          }
          showToast('Please provide comments or choose "Later" to return to the dashboard.', 'warning');
          return;
        }
      }
      this.clearActiveSessionMarker();
      this.stopAllMediaTracks();
      this.activeSessionId = null;
      this.closeModal('virtual-room-modal');
      return;
    }

    // Closing the modal with X leaves the call temporarily while keeping the session open so both can rejoin
    this.leaveRoom();
  },

  confirmStudentEndCall() {
    if (!confirm('Leave this call? Your class session remains active and you can rejoin anytime.')) return;
    this.saveTranscriptSilently();
    this.leaveRoom();
  },

  bindVideoElementListeners() {
    if (this._videoListenersBound) return;
    this._videoListenersBound = true;
    const peerVideo = document.getElementById('vroom-peer-video');
    if (peerVideo) {
      ['loadedmetadata', 'loadeddata', 'playing', 'canplay', 'resize'].forEach(evt => {
        peerVideo.addEventListener(evt, () => {
          if (!this.activeSessionId) return;
          if (peerVideo.videoWidth > 0 && peerVideo.videoHeight > 0 && peerVideo.readyState >= 2) {
            if (!this.peerConnected) {
              this.peerConnected = true;
              this.setConnectionIndicator('connected', 'Connected');
              const peerName = this.isHostRole()
                ? (this.sessionData?.session?.student_name || 'Student')
                : (this.sessionData?.session?.tutor_name || 'Educator');
              this.updatePeerPresenceUI(true, peerName);
            }
          }
          this.syncPeerVideoVisibility();
        });
      });
    }
    const screenVideo = document.getElementById('vroom-screen-video');
    if (screenVideo) {
      ['loadedmetadata', 'loadeddata', 'playing'].forEach(evt => {
        screenVideo.addEventListener(evt, () => {
          if (screenVideo.srcObject && screenVideo.paused && typeof screenVideo.play === 'function') {
            screenVideo.play().catch(() => {});
          }
        });
      });
    }
  },

  updatePeerPresenceUI(peerOnline, peerDisplayName) {
    const statusLabel = document.getElementById('vroom-peer-status-label');
    const statusDot = document.getElementById('vroom-peer-status-dot');
    const statusText = document.getElementById('vroom-peer-status-text');
    const waitingBox = document.getElementById('vroom-peer-waiting-box');
    const waitingText = document.getElementById('vroom-peer-waiting-text');
    const remoteVideo = document.getElementById('vroom-peer-video');
    const remoteFallback = document.getElementById('vroom-peer-fallback');
    const isHost = this.isHostRole();

    if (!peerOnline && !this.peerConnected) {
      if (statusDot) statusDot.className = 'vroom-waiting-dot';
      if (statusText) {
        statusText.textContent = isHost ? (this.isInterviewMode ? 'Waiting for Applicant' : 'Waiting for Student') : 'Waiting for Tutor';
        statusText.style.color = '#9A6412';
      }
      if (waitingBox) waitingBox.style.display = 'flex';
      if (waitingText) {
        waitingText.textContent = isHost
          ? `Waiting for ${peerDisplayName || 'participant'} to join...`
          : `Waiting for ${peerDisplayName || 'instructor'}...`;
      }
      if (remoteVideo) {
        remoteVideo.style.display = 'none';
        remoteVideo.style.opacity = '0';
      }
      if (remoteFallback) remoteFallback.style.display = 'flex';
      this.setConnectionIndicator(!navigator.onLine ? 'offline' : 'reconnecting', !navigator.onLine ? 'Offline' : 'Waiting for Peer');
      this.updatePeerMediaBadges();
    } else if (!this.peerConnected) {
      if (statusLabel) statusLabel.style.background = 'rgba(255, 255, 255, 0.94)';
      if (statusDot) statusDot.className = 'vroom-waiting-dot';
      if (statusText) {
        statusText.textContent = `Connecting ${peerDisplayName || 'Video'}...`;
        statusText.style.color = '#9A6412';
      }
      if (waitingBox) waitingBox.style.display = 'none';
      this.setConnectionIndicator(!navigator.onLine ? 'offline' : 'reconnecting', !navigator.onLine ? 'Offline' : 'Connecting Video...');
      this.updatePeerMediaBadges();
      this.syncPeerVideoVisibility();
    } else {
      if (statusLabel) statusLabel.style.background = 'rgba(255, 255, 255, 0.94)';
      if (statusDot) statusDot.className = 'vroom-pulse-dot';
      if (statusText) {
        statusText.textContent = peerDisplayName || this.sessionData?.session?.tutor_name || 'Connected';
        statusText.style.color = '#047857';
      }
      if (waitingBox) waitingBox.style.display = 'none';
      this.setConnectionIndicator('connected', 'Connected');
      this.updatePeerMediaBadges();
      this.syncPeerVideoVisibility();
    }
  },

  syncPeerVideoVisibility() {
    const remoteVideo = document.getElementById('vroom-peer-video');
    const remoteFallback = document.getElementById('vroom-peer-fallback');
    if (!remoteVideo) return;

    const stream = this.remoteCameraStream || remoteVideo.srcObject;
    const videoTracks = (stream && stream.getVideoTracks) ? stream.getVideoTracks() : [];
    const hasLiveVideo = videoTracks.some(t => t.readyState === 'live');
    const hasUnmutedVideo = videoTracks.some(t => t.readyState === 'live' && !t.muted);
    const hasDecodedFrame = remoteVideo.videoWidth > 0 && remoteVideo.videoHeight > 0 && remoteVideo.readyState >= 2;
    const isTrackActive = !!(stream && hasLiveVideo && !this.peerVideoOff && (this.peerConnected || this.peerInRoom));

    if (isTrackActive) {
      if (remoteVideo.srcObject !== stream) remoteVideo.srcObject = stream;
      remoteVideo.style.display = 'block';
      if (typeof remoteVideo.play === 'function') remoteVideo.play().catch(() => {});

      if (hasDecodedFrame || (this.peerConnected && hasUnmutedVideo)) {
        remoteVideo.style.opacity = '1';
        remoteVideo.style.zIndex = '2';
        if (remoteFallback) remoteFallback.style.display = 'none';
      } else {
        // Keep video decoded in DOM behind fallback until frame #1 renders so container is never blank
        remoteVideo.style.opacity = '0';
        remoteVideo.style.zIndex = '0';
        if (remoteFallback) remoteFallback.style.display = 'flex';
      }
    } else {
      remoteVideo.style.display = 'none';
      remoteVideo.style.opacity = '0';
      remoteVideo.style.zIndex = '0';
      if (remoteFallback) remoteFallback.style.display = 'flex';
    }
  },

  syncLocalVideoVisibility() {
    const localVideo = document.getElementById('vroom-local-video');
    const localFallback = document.getElementById('vroom-local-fallback');
    const activeTrack = this.localStream && this.localStream.getVideoTracks && this.localStream.getVideoTracks()[0];
    const isTrackUsable = !!(activeTrack && activeTrack.readyState === 'live' && activeTrack.enabled !== false);

    if (localVideo) {
      localVideo.classList.toggle('vroom-no-mirror', Boolean(this.isUsingFallbackVideo));
      if (!this.isVideoOff && this.localStream && isTrackUsable) {
        if (localVideo.srcObject !== this.localStream) {
          localVideo.srcObject = this.localStream;
        }
        localVideo.style.display = 'block';
        if (typeof localVideo.play === 'function') localVideo.play().catch(() => {});
        if (localFallback) localFallback.style.display = 'none';
      } else {
        localVideo.style.display = 'none';
        if (localFallback) localFallback.style.display = 'flex';
      }
    } else if (localFallback) {
      localFallback.style.display = 'flex';
    }
  },

  updateLocalCameraButtonUI() {
    const camBadge = document.getElementById('vroom-local-cam-badge');
    if (camBadge) {
      camBadge.style.display = 'inline-flex';
      if (this.isCameraDenied && this.isVideoOff) {
        camBadge.textContent = '⚠️ Cam Blocked';
        camBadge.style.color = '#DC2626';
      } else {
        camBadge.textContent = this.isVideoOff ? '📷 Cam Off' : '📹 Cam On';
        camBadge.style.color = this.isVideoOff ? '#6B7280' : '#059669';
      }
    }

    const btn = document.getElementById('vroom-btn-video');
    if (btn && typeof Icons !== 'undefined') {
      btn.innerHTML = this.isVideoOff ? Icons.videoOff(20) : Icons.video(20);
      btn.classList.toggle('is-muted', this.isVideoOff);
      btn.title = this.isVideoOff ? 'Turn On Camera' : 'Turn Off Camera';
    }
  },

  async pingStudent() {
    if (!this.activeSessionId) return;
    try {
      const res = await this.getRoomApi().notify(this.activeSessionId);
      showToast(res?.message || '🔔 Alert sent to participant!', 'success');
    } catch (e) {
      showToast('Alert sent.', 'info');
    }
  },

  toggleNotificationsMenu(forceState = null) {
    const pop = document.getElementById('vroom-notif-popover');
    const btn = document.getElementById('vroom-btn-notifications');
    this.isNotifMenuOpen = forceState !== null ? Boolean(forceState) : !this.isNotifMenuOpen;
    if (pop) pop.style.display = this.isNotifMenuOpen ? 'block' : 'none';
    if (btn) btn.classList.toggle('is-active', this.isNotifMenuOpen);
  },

  toggleNotificationSound(enabled) {
    this.notifSoundEnabled = Boolean(enabled);
    showToast(this.notifSoundEnabled ? 'Notification chime enabled.' : 'Notification chime muted.', 'info');
  },

  syncRemoteStateFromServer(payload) {
    if (!payload) return;
    const peer = payload.peer || null;
    const now = Date.now();

    if (peer && (now - (this._lastDirectMediaStatusAt || 0)) > 1500) {
      this.peerMicMuted = peer.micActive === false;
      this.peerVideoOff = peer.cameraActive === false;
      this.updatePeerMediaBadges();
      this.syncPeerVideoVisibility();
    }

    if (!this.isScreenSharing && (now - (this._lastDirectScreenSignalAt || 0)) > 1500) {
      const screenContainer = document.getElementById('vroom-screen-share-container');
      const screenVideo = document.getElementById('vroom-screen-video');
      const grid = document.querySelector('.vroom-video-grid');

      if (peer && peer.isScreenSharing) {
        this.remoteScreenActive = true;
        if (peer.screenTrackId) this.remoteScreenTrackId = peer.screenTrackId;
        if (peer.screenStreamId) this.remoteScreenStreamId = peer.screenStreamId;
        if (screenContainer) screenContainer.style.display = 'flex';
        if (grid) grid.classList.add('has-screen-share');
        if (!this.isHostRole() && typeof payload.tutor_presentation_pinned === 'boolean' && (now - (this._lastDirectPinSignalAt || 0)) > 1500) {
          this.togglePinPresentation(payload.tutor_presentation_pinned);
        }
        this.refreshRemoteVideoRouting();
      } else if (this.remoteScreenActive && (!peer || !peer.isScreenSharing)) {
        this.remoteScreenActive = false;
        this.remoteScreenTrackId = null;
        this.remoteScreenStreamId = null;
        this.remoteScreenStream = null;
        if (screenVideo) screenVideo.srcObject = null;
        if (screenContainer) screenContainer.style.display = 'none';
        if (grid) grid.classList.remove('has-screen-share');
        this.togglePinPresentation(false);
        this.refreshRemoteVideoRouting();
      }
    }
  },

  pushImmediateSyncHeartbeat() {
    if (!this.activeSessionId) return Promise.resolve(null);
    const screenTrack = this.screenStream?.getVideoTracks?.()[0];
    return this.getRoomApi().sendHeartbeat(this.activeSessionId, {
      role: this.currentUserRole,
      cameraActive: !this.isVideoOff,
      micActive: !this.isMicMuted,
      isScreenSharing: this.isScreenSharing,
      screenTrackId: screenTrack ? screenTrack.id : null,
      screenStreamId: this.screenStream ? this.screenStream.id : null,
      isPresentationPinned: this.isPresentationPinned,
      inCall: Boolean(this._inLiveCall && this.activeSessionId)
    }).catch(() => null);
  },

  startHeartbeat() {
    if (this.heartbeatPollInterval) clearInterval(this.heartbeatPollInterval);

    const sendPulse = async () => {
      if (!this.activeSessionId) return;
      try {
        const reqSentMs = Date.now();
        const screenTrack = this.screenStream?.getVideoTracks?.()[0];
        const res = await this.getRoomApi().sendHeartbeat(this.activeSessionId, {
          role: this.currentUserRole,
          cameraActive: !this.isVideoOff,
          micActive: !this.isMicMuted,
          isScreenSharing: this.isScreenSharing,
          screenTrackId: screenTrack ? screenTrack.id : null,
          screenStreamId: this.screenStream ? this.screenStream.id : null,
          isPresentationPinned: this.isPresentationPinned,
          inCall: Boolean(this._inLiveCall && this.activeSessionId)
        });
        const respMs = Date.now();

        if (this.connectionState === 'offline') {
          this.recoverAfterConnectivityChange();
        } else if (this.connectionState === 'reconnecting' && this.peerConnection && ['connected', 'completed'].includes(this.peerConnection.iceConnectionState)) {
          this.setConnectionIndicator('connected', 'Connected');
        }

        if (res && (res.room_status === 'ended' || res.timer_state === 'ended') && !this.isInterviewMode) {
          this.clearActiveSessionMarker();
          this.stopAllMediaTracks();
          if (this.currentUserRole === 'student') {
            this.showPostClassOverlay();
            showToast('Your educator has ended the class.', 'info');
          } else {
            this.showPostClassOverlay();
          }
          return;
        }

        if (res && typeof res.peerOnline !== 'undefined') {
          const wasOnline = this.peerInRoom;
          this.peerInRoom = !!res.peerOnline;
          const peerName = this.isHostRole()
            ? (this.sessionData?.session?.student_name || 'Student')
            : (this.sessionData?.session?.tutor_name || 'Educator');

          if (!this.peerInRoom) {
            this.peerConnected = false;
            this.peerVideoOff = false;
            this.peerMicMuted = false;
          }

          this.syncRemoteStateFromServer(res);
          this.updatePeerPresenceUI(this.peerInRoom, peerName);

          if (!wasOnline && this.peerInRoom && this.isHostRole() && this._webrtcReady) {
            showToast(`${peerName} joined the classroom!`, 'success');
            this.playNotificationChime();
            const iceSt = this.peerConnection?.iceConnectionState || '';
            if (!['connected', 'completed'].includes(iceSt) && !this._makingOffer && !this._hasSentInitialOffer) {
              setTimeout(() => {
                if (this.activeSessionId && this.peerInRoom && !this._hasSentInitialOffer && !this._makingOffer) {
                  this.renegotiateOffer();
                }
              }, 300);
            }
          }
        }

        if (res && res.timer_state && !this.isInterviewMode) {
          this.syncTimerFromServer(
            res.timer_state,
            res.elapsed_seconds || 0,
            res.duration_minutes || Math.round((this.expectedDurationSeconds || 3000) / 60),
            {
              serverNowMs: res.server_now_ms || null,
              roomStartedAtMs: res.room_started_at_ms || null,
              reqSentMs,
              respMs
            }
          );
        }
      } catch (e) {
        if (!navigator.onLine) {
          this.setConnectionIndicator('offline', 'Offline — Queuing');
        } else {
          this.setConnectionIndicator('reconnecting', 'Reconnecting...');
        }
      }
    };

    sendPulse();
    this.heartbeatPollInterval = setInterval(sendPulse, 2500);
  },

  async acquireCameraAndMicStream({ videoOnly = false } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return { stream: null, videoTrack: null, audioTrack: null, cameraError: new Error('MediaDevices API unavailable') };
    }

    // Small settle wait if previous session just stopped a hardware webcam so OS driver unlocks cleanly
    if (this._hardwareReleasedAt && (Date.now() - this._hardwareReleasedAt) < 120) {
      await new Promise(r => setTimeout(r, 120));
    }

    let videoTrack = null;
    let audioTrack = null;
    let cameraError = null;
    let audioError = null;

    if (!videoOnly) {
      const attempts = [
        {
          video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 }, facingMode: 'user' },
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        },
        { video: true, audio: true }
      ];

      for (const constraints of attempts) {
        try {
          const combined = await navigator.mediaDevices.getUserMedia(constraints);
          videoTrack = combined.getVideoTracks()[0] || null;
          audioTrack = combined.getAudioTracks()[0] || null;
          if (videoTrack || audioTrack) {
            return { stream: combined, videoTrack, audioTrack, cameraError: null, audioError: null };
          }
        } catch (err) {
          cameraError = err;
          if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
            break;
          }
        }
      }
    }

    // Split camera & microphone requests so a blocked/missing mic never blocks the camera (and vice-versa)
    const videoConstraintsList = [
      { video: { width: { ideal: 960 }, height: { ideal: 540 }, facingMode: 'user' }, audio: false },
      { video: true, audio: false }
    ];
    for (let idx = 0; idx < videoConstraintsList.length; idx++) {
      try {
        const vs = await navigator.mediaDevices.getUserMedia(videoConstraintsList[idx]);
        videoTrack = vs.getVideoTracks()[0] || null;
        if (videoTrack) {
          cameraError = null;
          break;
        }
      } catch (err) {
        cameraError = err;
        if (err && err.name === 'NotReadableError' && idx === 0) {
          await new Promise(r => setTimeout(r, 250));
          continue;
        }
        if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
          break;
        }
      }
    }

    if (!videoOnly) {
      try {
        const as = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        audioTrack = as.getAudioTracks()[0] || null;
      } catch (err) {
        try {
          const asSimple = await navigator.mediaDevices.getUserMedia({ audio: true });
          audioTrack = asSimple.getAudioTracks()[0] || null;
        } catch (err2) {
          audioError = err2;
        }
      }
    }

    const assembled = new MediaStream();
    if (videoTrack) assembled.addTrack(videoTrack);
    if (audioTrack) assembled.addTrack(audioTrack);
    return { stream: assembled, videoTrack, audioTrack, cameraError, audioError };
  },

  bindLocalTrackLifecycle(videoTrack, audioTrack) {
    if (videoTrack) {
      videoTrack.onended = () => {
        if (!this.activeSessionId || this.isUsingFallbackVideo) return;
        this.isVideoOff = true;
        this.updateLocalCameraButtonUI();
        this.syncLocalVideoVisibility();
        this.sendRoomSignal({
          type: 'media-status',
          micActive: !this.isMicMuted,
          cameraActive: false
        });
        showToast('Camera disconnected or stopped. Click the camera button to reconnect.', 'warning');
      };
    }
    if (audioTrack) {
      audioTrack.onended = () => {
        if (!this.activeSessionId) return;
        const tag = document.getElementById('vroom-transcript-status-tag');
        if (tag) {
          tag.textContent = '⚠️ Mic Disconnected';
          tag.style.color = '#DC2626';
        }
        showToast('Microphone was disconnected. Voice transcription paused.', 'warning');
      };
    }
  },

  applyNoAudioFallbackUI(audioError) {
    this.isMicMuted = true;
    const micBtn = document.getElementById('vroom-btn-mic');
    if (micBtn && typeof Icons !== 'undefined') {
      micBtn.innerHTML = Icons.micOff(20);
      micBtn.classList.add('is-muted');
      micBtn.title = this.isMicDenied ? 'Microphone Permission Denied' : 'No Microphone Detected';
    }
    const micBadge = document.getElementById('vroom-local-mic-badge');
    if (micBadge) {
      micBadge.textContent = this.isMicDenied ? '⚠️ Mic Blocked' : '🔇 Muted';
      micBadge.style.color = '#DC2626';
    }
    if (audioError && (audioError.name === 'NotAllowedError' || audioError.name === 'PermissionDeniedError')) {
      showToast('Microphone permission denied. Please allow microphone access to speak.', 'warning');
    } else if (audioError) {
      showToast('No hardware microphone detected. Other controls will still work.', 'warning');
    }
  },

  async initLocalMedia() {
    this.isCameraDenied = false;
    this.isUsingFallbackVideo = false;

    try {
      if (navigator.permissions && navigator.permissions.query) {
        try {
          const camPerm = await navigator.permissions.query({ name: 'camera' });
          if (camPerm && camPerm.state === 'denied') this.isCameraDenied = true;
        } catch (e) {}
      }

      const { stream, videoTrack, audioTrack, cameraError, audioError } = await this.acquireCameraAndMicStream();
      const hasAudio = !!(audioTrack && audioTrack.readyState === 'live');
      const hasRealCamera = !!(videoTrack && videoTrack.readyState === 'live');
      this.isMicDenied = !hasAudio && !!(audioError && (audioError.name === 'NotAllowedError' || audioError.name === 'PermissionDeniedError'));

      if (hasRealCamera) {
        this.isCameraDenied = false;
        this.isUsingFallbackVideo = false;
        this.rawCameraStream = stream;
        this.localStream = stream;
        if (hasAudio) {
          this.setupAudioVisualizer(this.localStream, true);
        } else {
          this.applyNoAudioFallbackUI(audioError);
        }
        this.bindLocalTrackLifecycle(videoTrack, audioTrack);
        this.syncLocalVideoVisibility();
        this.updateLocalCameraButtonUI();
        return;
      }

      // Real camera could not be initialized cleanly — never substitute fake dummy video streams
      if (cameraError && (cameraError.name === 'NotAllowedError' || cameraError.name === 'PermissionDeniedError')) {
        this.isCameraDenied = true;
        showToast('Camera permission denied. Please allow camera access in browser settings and click Turn On Camera.', 'warning');
      } else if (cameraError && cameraError.name === 'NotReadableError') {
        showToast('Camera is currently busy in another app/tab. Close the other camera app and click Turn On Camera.', 'warning');
      } else if (cameraError) {
        showToast('No hardware camera detected. Audio will continue if microphone is available.', 'warning');
      }

      this.isUsingFallbackVideo = false;
      this.isVideoOff = true;
      this.localStream = new MediaStream();
      if (hasAudio && audioTrack) {
        audioTrack.enabled = !this.isMicMuted;
        this.localStream.addTrack(audioTrack);
      } else {
        this.applyNoAudioFallbackUI(audioError);
      }
      this.rawCameraStream = this.localStream;

      this.bindLocalTrackLifecycle(null, audioTrack);
      this.syncLocalVideoVisibility();
      this.updateLocalCameraButtonUI();
      if (hasAudio) this.setupAudioVisualizer(this.localStream, true);
    } catch (e) {
      console.warn('Failed to initialize local media stream:', e);
      this.isVideoOff = true;
      this.syncLocalVideoVisibility();
      this.updateLocalCameraButtonUI();
    }
  },

  async reacquireCameraTrack() {
    const { videoTrack, cameraError } = await this.acquireCameraAndMicStream({ videoOnly: true });
    if (!videoTrack || videoTrack.readyState !== 'live') {
      if (cameraError && (cameraError.name === 'NotAllowedError' || cameraError.name === 'PermissionDeniedError')) {
        this.isCameraDenied = true;
        showToast('Camera access is still blocked in your browser settings. Please allow Camera and try again.', 'warning');
      } else if (cameraError && cameraError.name === 'NotReadableError') {
        showToast('Camera is still in use by another app/tab.', 'warning');
      } else {
        showToast('No camera device found.', 'warning');
      }
      return null;
    }

    this.isCameraDenied = false;
    this.isUsingFallbackVideo = false;
    videoTrack.enabled = true;

    // Preserve active audio track while replacing video track
    const audioTracks = [];
    if (this.rawCameraStream) {
      this.rawCameraStream.getVideoTracks().forEach(t => { try { t.stop(); } catch (e) {} });
      this.rawCameraStream.getAudioTracks().forEach(t => audioTracks.push(t));
    }
    const nextRawStream = new MediaStream([videoTrack, ...audioTracks]);
    this.rawCameraStream = nextRawStream;
    this.bindLocalTrackLifecycle(videoTrack, null);

    if (this.appliedBgPreset && this.appliedBgPreset !== 'none') {
      this.localStream = nextRawStream;
      this.startBgVideoProcessing(this.appliedBgPreset);
    } else {
      await this.replaceOutgoingVideoTrack(videoTrack);
    }

    return videoTrack;
  },

  createFallbackVideoTrack(name) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    let frame = 0;
    const self = this;

    const render = () => {
      if (!self.activeSessionId) return;
      frame++;
      const grad = ctx.createLinearGradient(0, 0, 640, 360);
      grad.addColorStop(0, '#FFFDF9');
      grad.addColorStop(1, '#F5EFE3');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 640, 360);

      const pulse = 52 + Math.sin(frame * 0.05) * 4;
      const orbGrad = ctx.createRadialGradient(320, 155, 10, 320, 155, pulse);
      orbGrad.addColorStop(0, 'rgba(198, 138, 40, 0.28)');
      orbGrad.addColorStop(1, 'rgba(198, 138, 40, 0)');
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(320, 155, pulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#C68A28';
      ctx.beginPath();
      ctx.arc(320, 155, 40, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 22px Plus Jakarta Sans, Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const initials = (name || 'User').split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
      ctx.fillText(initials, 320, 155);

      ctx.fillStyle = '#14171E';
      ctx.font = '700 17px Plus Jakarta Sans, Inter, sans-serif';
      ctx.fillText(name || 'Participant', 320, 224);

      ctx.fillStyle = '#059669';
      ctx.font = '700 12px Plus Jakarta Sans, Inter, sans-serif';
      ctx.fillText('● LIVE AUDIO & VIDEO', 320, 250);

      requestAnimationFrame(render);
    };
    render();

    const stream = canvas.captureStream ? canvas.captureStream(24) : null;
    return stream ? stream.getVideoTracks()[0] : null;
  },

  setupAudioVisualizer(stream, isLocal) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx || !stream) return;
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) return;

      const audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.45;
      source.connect(analyser);

      const bufferLength = analyser.frequencyBinCount;
      const freqData = new Uint8Array(bufferLength);
      const timeData = new Uint8Array(analyser.fftSize);
      const sampleRate = audioCtx.sampleRate || 48000;
      const binHz = sampleRate / analyser.fftSize;
      const minSpeechBin = Math.max(1, Math.floor(250 / binHz));
      const maxSpeechBin = Math.min(bufferLength - 1, Math.ceil(3500 / binHz));

      let holdUntilMs = 0;
      let activeStartMs = 0;

      const checkVolume = () => {
        if (!this.activeSessionId) {
          try { audioCtx.close(); } catch (e) {}
          return;
        }
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(timeData);

        let speechSum = 0;
        let speechCount = 0;
        for (let i = minSpeechBin; i <= maxSpeechBin; i++) {
          speechSum += freqData[i];
          speechCount++;
        }
        const speechAvg = speechCount > 0 ? (speechSum / speechCount) : 0;

        let sqSum = 0;
        for (let i = 0; i < timeData.length; i++) {
          const centered = (timeData[i] - 128) / 128;
          sqSum += centered * centered;
        }
        const rms = Math.sqrt(sqSum / timeData.length);

        const nowMs = Date.now();
        const muted = isLocal ? this.isMicMuted : this.peerMicMuted;
        const energyDetected = !muted && (speechAvg > 12 || rms > 0.018);

        if (energyDetected) {
          if (!activeStartMs) activeStartMs = nowMs;
          holdUntilMs = nowMs + 220;
          if (isLocal) {
            this._lastLocalSpeechEnergyAt = nowMs;
            this._localAudioEnergyObserved = true;
          } else {
            this._lastPeerSpeechEnergyAt = nowMs;
            // Sustained peer voice (> 220ms) cleanly commits a genuine speaker turn change without breaking on clicks
            if ((nowMs - activeStartMs) >= 220) {
              const wasPeerTurn = !this._peerActivelySpeaking;
              this._peerActivelySpeaking = true;
              if (wasPeerTurn && this._speechBufferText) {
                this.flushBufferedSpeechUtterance();
              }
            }
          }
        } else if (nowMs >= holdUntilMs) {
          activeStartMs = 0;
          if (!isLocal) this._peerActivelySpeaking = false;
        }

        const isSpeaking = !muted && nowMs < holdUntilMs;
        const card = document.getElementById(isLocal ? 'vroom-local-card' : 'vroom-peer-card');
        const avatar = document.getElementById(isLocal ? 'vroom-local-avatar' : 'vroom-peer-avatar');

        if (card) {
          if (isSpeaking) {
            card.classList.add('vroom-speaking');
            if (avatar) avatar.classList.add('vroom-speaking-avatar');
          } else {
            card.classList.remove('vroom-speaking');
            if (avatar) avatar.classList.remove('vroom-speaking-avatar');
          }
        }
        requestAnimationFrame(checkVolume);
      };
      checkVolume();
    } catch (e) {}
  },

  toggleMic() {
    this.isMicMuted = !this.isMicMuted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach(track => {
        track.enabled = !this.isMicMuted;
      });
    }

    const btn = document.getElementById('vroom-btn-mic');
    if (btn) {
      btn.innerHTML = this.isMicMuted ? Icons.micOff(20) : Icons.mic(20);
      btn.classList.toggle('is-muted', this.isMicMuted);
      btn.title = this.isMicMuted ? 'Unmute Microphone' : 'Mute Microphone';
    }

    const badge = document.getElementById('vroom-local-mic-badge');
    if (badge) {
      badge.style.display = 'inline-flex';
      badge.textContent = this.isMicMuted ? '🔇 Muted' : '🎙️ Mic On';
      badge.style.color = this.isMicMuted ? '#DC2626' : '#059669';
    }

    if (!this.isInterviewMode) {
      if (this.isMicMuted) {
        if (this._unflushedInterimText) {
          this.queueFinalSpeechChunk(this._unflushedInterimText);
          this._unflushedInterimText = '';
        }
        this.flushBufferedSpeechUtterance();
        if (this.speechRecognition) {
          this._speechStopRequested = true;
          try { this.speechRecognition.stop(); } catch (e) {}
        }
        const tag = document.getElementById('vroom-transcript-status-tag');
        if (tag) {
          tag.textContent = '⏸️ Mic Muted';
          tag.style.color = '#D97706';
        }
      } else {
        this._speechStopRequested = false;
        if (this.speechRecognition) {
          try {
            this._speechProcessedResults = new Map();
            this.speechRecognition.start();
          } catch (e) {
            this.initAutoTranscription();
          }
        } else {
          this.initAutoTranscription();
        }
      }
    }

    this.pushFastPeerEvent({
      type: 'media-status',
      micActive: !this.isMicMuted,
      cameraActive: !this.isVideoOff
    });

    showToast(this.isMicMuted ? 'Microphone muted' : 'Microphone unmuted', 'info');
  },

  async toggleVideo() {
    const turningOn = this.isVideoOff;
    if (!turningOn) {
      // Turning Camera OFF cleanly
      this.isVideoOff = true;
      if (this.localStream) {
        this.localStream.getVideoTracks().forEach(track => { track.enabled = false; });
      }
      if (this.rawCameraStream && this.rawCameraStream !== this.localStream) {
        this.rawCameraStream.getVideoTracks().forEach(track => { track.enabled = false; });
      }
      this.syncLocalVideoVisibility();
      this.updateLocalCameraButtonUI();
      this.pushFastPeerEvent({
        type: 'media-status',
        micActive: !this.isMicMuted,
        cameraActive: false
      });
      showToast('Camera turned off', 'info');
      return;
    }

    // Turning Camera ON cleanly (re-enabling live track or re-acquiring real webcam if previously blocked/ended)
    const rawTracks = this.rawCameraStream ? this.rawCameraStream.getVideoTracks() : [];
    const hasLiveRaw = rawTracks.some(t => t.readyState === 'live');
    const needsHardwareAcquire = !hasLiveRaw || this.isCameraDenied;

    if (needsHardwareAcquire) {
      const recovered = await this.reacquireCameraTrack();
      if (!recovered && this.isCameraDenied) {
        this.isVideoOff = true;
        this.updateLocalCameraButtonUI();
        this.syncLocalVideoVisibility();
        return;
      }
    }

    this.isVideoOff = false;
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach(track => { track.enabled = true; });
    }
    if (this.rawCameraStream) {
      this.rawCameraStream.getVideoTracks().forEach(track => { track.enabled = true; });
    }
    if (this.appliedBgPreset && this.appliedBgPreset !== 'none' && !this.isUsingFallbackVideo && !this.bgProcessRaf) {
      this.startBgVideoProcessing(this.appliedBgPreset);
    }

    this.syncLocalVideoVisibility();
    this.updateLocalCameraButtonUI();

    this.pushFastPeerEvent({
      type: 'media-status',
      micActive: !this.isMicMuted,
      cameraActive: true
    });

    showToast('Camera turned on', 'info');
  },

  async toggleScreenShare() {
    if (this.isScreenSharing) {
      this.stopScreenShare();
      return;
    }

    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
        this.screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            frameRate: { ideal: 15, max: 24 },
            width: { max: 1920 },
            height: { max: 1080 }
          },
          audio: false
        });
        this.isScreenSharing = true;

        const screenContainer = document.getElementById('vroom-screen-share-container');
        const screenVideo = document.getElementById('vroom-screen-video');
        const grid = document.querySelector('.vroom-video-grid');
        if (screenVideo) {
          screenVideo.srcObject = this.screenStream;
          if (typeof screenVideo.play === 'function') screenVideo.play().catch(() => {});
        }
        if (screenContainer) screenContainer.style.display = 'flex';
        if (grid) grid.classList.add('has-screen-share');

        const btn = document.getElementById('vroom-btn-screen');
        if (btn) {
          btn.classList.add('is-active');
          btn.title = 'Stop Sharing Screen';
        }

        // Keep slide unpinned until user explicitly clicks the hover pin icon
        this.togglePinPresentation(false);

        const screenTrack = this.screenStream.getVideoTracks()[0];
        if (screenTrack && 'contentHint' in screenTrack) {
          try { screenTrack.contentHint = 'detail'; } catch (e) {}
        }

        const scrMid = this.screenTransceiver?.mid || null;
        if (this.peerConnection && screenTrack) {
          const canInstantReplace = Boolean(
            this.screenSender &&
            this.peerConnection.getTransceivers().some(tr =>
              tr.sender === this.screenSender &&
              tr.currentDirection &&
              tr.currentDirection !== 'stopped' &&
              ['sendrecv', 'sendonly'].includes(tr.currentDirection)
            )
          );

          if (this.screenSender && this.peerConnection.getSenders().includes(this.screenSender)) {
            await this.screenSender.replaceTrack(screenTrack);
          } else {
            this.screenSender = this.peerConnection.addTrack(screenTrack, this.screenStream);
          }
          await this.tuneSenderEncoding(this.screenSender, 1500000, 'maintain-resolution', 20);

          this.pushFastPeerEvent({
            type: 'screen-status',
            active: true,
            mid: scrMid,
            trackId: screenTrack.id,
            streamId: this.screenStream.id,
            isPinned: this.isPresentationPinned
          });
          if (!canInstantReplace) {
            await this.renegotiateOffer();
          }
        } else {
          this.pushFastPeerEvent({
            type: 'screen-status',
            active: true,
            mid: scrMid,
            trackId: screenTrack ? screenTrack.id : null,
            streamId: this.screenStream ? this.screenStream.id : null,
            isPinned: this.isPresentationPinned
          });
        }

        if (screenTrack) screenTrack.onended = () => this.stopScreenShare();
        showToast('Screen sharing started.', 'success');
      } else {
        showToast('Screen sharing is not supported in this browser.', 'warning');
      }
    } catch (err) {
      console.warn('Screen share canceled or failed:', err);
    }
  },

  async stopScreenShare() {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
      this.screenStream = null;
    }
    this.isScreenSharing = false;

    const screenContainer = document.getElementById('vroom-screen-share-container');
    const screenVideo = document.getElementById('vroom-screen-video');
    const grid = document.querySelector('.vroom-video-grid');
    if (screenVideo) screenVideo.srcObject = null;
    if (screenContainer) screenContainer.style.display = 'none';
    if (grid) grid.classList.remove('has-screen-share');

    const btn = document.getElementById('vroom-btn-screen');
    if (btn) {
      btn.classList.remove('is-active');
      btn.title = 'Share Screen';
    }

    this.togglePinPresentation(false);

    if (this.peerConnection && this.screenSender) {
      if (this.screenTransceiver && this.peerConnection.getTransceivers().includes(this.screenTransceiver)) {
        try { await this.screenSender.replaceTrack(null); } catch (e) {}
      } else {
        try { this.peerConnection.removeTrack(this.screenSender); } catch (e) {}
        this.screenSender = null;
        await this.renegotiateOffer();
      }
    }

    this.pushFastPeerEvent({ type: 'screen-status', active: false, isPinned: false });
    showToast('Screen sharing stopped.', 'info');
  },

  togglePinPresentation(forcedState = null) {
    this.isPresentationPinned = (forcedState !== null) ? Boolean(forcedState) : !this.isPresentationPinned;

    const grid = document.querySelector('.vroom-video-grid');
    const pinBtn = document.getElementById('vroom-btn-pin-screen');

    if (grid) grid.classList.toggle('presentation-pinned', this.isPresentationPinned);

    if (pinBtn) {
      pinBtn.classList.toggle('pinned', this.isPresentationPinned);
      const label = this.isPresentationPinned ? 'Unpin Slide' : 'Pin Slide';
      pinBtn.title = label;
      pinBtn.setAttribute('aria-label', label);
      pinBtn.setAttribute('aria-pressed', this.isPresentationPinned ? 'true' : 'false');
    }

    // When the tutor explicitly clicks the pin icon, synchronize layout across peers & persist state
    if (forcedState === null && this.isHostRole()) {
      this.pushFastPeerEvent({ type: 'pin-status', isPinned: this.isPresentationPinned });
    }
  },

  /**
   * Conversation Transcription (BOTH Tutor & Student Voices)
   */
  hydrateTranscriptFromServer(data) {
    if (Array.isArray(data?.transcript_entries) && data.transcript_entries.length > 0) {
      this.mergeTranscriptEntries(data.transcript_entries, false);
    } else if (this.activeSessionId) {
      this.pollTranscriptUpdates(true);
    }
  },

  async pollTranscriptUpdates(forceFull = false) {
    if (!this.activeSessionId || this.isInterviewMode) return;
    try {
      const res = await API.getRoomTranscript(this.activeSessionId, forceFull ? 0 : this.lastTranscriptId);
      if (res && Array.isArray(res.entries) && res.entries.length > 0) {
        this.mergeTranscriptEntries(res.entries, !forceFull && this.lastTranscriptId > 0);
      }
    } catch (e) {}
  },

  startTranscriptPolling() {
    if (this.transcriptPollInterval) clearInterval(this.transcriptPollInterval);
    let inFlight = false;
    this.transcriptPollInterval = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await this.pollTranscriptUpdates(false);
      } finally {
        inFlight = false;
      }
    }, 2000);
  },

  stopAutoTranscription(flushPending = true) {
    this._speechStopRequested = true;
    this._speechSessionToken = (this._speechSessionToken || 0) + 1;
    if (flushPending) {
      if (this._unflushedInterimText) {
        this.queueFinalSpeechChunk(this._unflushedInterimText);
        this._unflushedInterimText = '';
      }
      this.flushBufferedSpeechUtterance();
    } else {
      if (this._speechFlushTimer) {
        clearTimeout(this._speechFlushTimer);
        this._speechFlushTimer = null;
      }
      this._speechBufferText = '';
      this._unflushedInterimText = '';
    }

    if (this.speechRecognition) {
      const oldRec = this.speechRecognition;
      this.speechRecognition = null;
      try {
        oldRec.onstart = null;
        oldRec.onresult = null;
        oldRec.onerror = null;
        oldRec.onend = null;
        oldRec.stop();
      } catch (e) {}
    }
    this.isTranscribing = false;
  },

  pickBestSpeechAlternative(resultList) {
    if (!resultList || !resultList.length) return { transcript: '', confidence: 0 };
    let best = resultList[0];
    let bestScore = -Infinity;
    for (let j = 0; j < resultList.length; j++) {
      const alt = resultList[j];
      const text = String(alt?.transcript || '').trim();
      if (!text) continue;
      let score = (typeof alt.confidence === 'number' && alt.confidence > 0) ? alt.confidence : 0.72;
      if (/[a-zA-Z]{2,}/.test(text)) score += 0.05;
      if (/['.?,-]/.test(text)) score += 0.04;
      if (j === 0) score += 0.02;
      if (score > bestScore) {
        bestScore = score;
        best = alt;
      }
    }
    return {
      transcript: String(best?.transcript || '').trim(),
      confidence: typeof best?.confidence === 'number' ? best.confidence : 0
    };
  },

  stripOverlapBetweenChunks(baseText, nextText, minOverlapWords = 1) {
    const cleanBase = String(baseText || '').trim();
    const cleanNext = String(nextText || '').trim();
    if (!cleanBase || !cleanNext) return cleanNext;

    const toWordNorm = (w) => w.toLowerCase().replace(/^[^\w']+|[^\w']+$/g, '');
    const baseTokens = cleanBase.split(/\s+/);
    const nextTokens = cleanNext.split(/\s+/);
    const baseNorm = baseTokens.map(toWordNorm);
    const nextNorm = nextTokens.map(toWordNorm);

    const maxK = Math.min(8, baseNorm.length, nextNorm.length);
    for (let k = maxK; k >= minOverlapWords; k--) {
      let match = true;
      for (let idx = 0; idx < k; idx++) {
        if (!baseNorm[baseNorm.length - k + idx] || baseNorm[baseNorm.length - k + idx] !== nextNorm[idx]) {
          match = false;
          break;
        }
      }
      if (match) {
        return nextTokens.slice(k).join(' ').trim();
      }
    }
    return cleanNext;
  },

  normalizeSpokenText(rawText, prevSavedText = '', options = {}) {
    let text = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';

    const { allowSuffixOverlapTrim = false } = options;

    // 1. Restore natural English contractions and standalone 'I'
    const contractions = {
      dont: "don't", didnt: "didn't", doesnt: "doesn't", cant: "can't",
      wont: "won't", isnt: "isn't", arent: "aren't", wasnt: "wasn't",
      werent: "weren't", havent: "haven't", hasnt: "hasn't", hadnt: "hadn't",
      shouldnt: "shouldn't", wouldnt: "wouldn't", couldnt: "couldn't",
      im: "I'm", ive: "I've", youre: "you're", youve: "you've",
      youll: "you'll", youd: "you'd", theyre: "they're", theyve: "they've",
      theyll: "they'll", weve: "we've", thats: "that's", whats: "what's",
      whos: "who's", wheres: "where's", theres: "there's", heres: "here's",
      lets: "let's"
    };
    text = text.replace(/\b([A-Za-z]+)\b/g, (word) => {
      const low = word.toLowerCase();
      if (low === 'i') return 'I';
      if (contractions[low]) {
        const rep = contractions[low];
        if (word[0] === word[0].toUpperCase() && !rep.startsWith('I')) {
          return rep[0].toUpperCase() + rep.slice(1);
        }
        return rep;
      }
      return word;
    });

    // 2. Remove recognizer stutters / unnecessary consecutive duplicate words or short echoed phrases
    const keepRepeated = new Set(['very', 'really', 'so', 'too', 'many', 'yes', 'no', 'ha', 'oh', 'bye']);
    for (let pass = 0; pass < 3; pass++) {
      const before = text;
      text = text.replace(/\b([A-Za-z']{1,18})\s+\1\b/gi, (m, w) => {
        if (keepRepeated.has(w.toLowerCase())) return m;
        return w;
      });
      text = text.replace(/\b([A-Za-z0-9']+(?:\s+[A-Za-z0-9']+){1,4})\s+\1\b/gi, '$1');
      if (text === before) break;
    }

    // 3. Optionally strip multi-word boundary overlap against an immediately preceding saved chunk
    if (allowSuffixOverlapTrim && prevSavedText) {
      const trimmed = this.stripOverlapBetweenChunks(prevSavedText, text, 2);
      if (!trimmed) return '';
      text = trimmed;
    }

    // 4. Clean punctuation spacing & capitalization
    text = text
      .replace(/\s+([,.;:?!])/g, '$1')
      .replace(/([,.;:?!])([^\s"'\)\]])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) return '';

    text = text.charAt(0).toUpperCase() + text.slice(1);
    text = text.replace(/([.?!]\s+)([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());

    // 5. Append terminal punctuation if missing (question detection vs statement period)
    if (!/[.?!]$/.test(text)) {
      const strippedLead = text.replace(/^(?:(?:ok(?:ay)?|got\s+it|alright|right|yes|yeah|no|well|so|wait|sure|thanks|thank\s+you|hi|hello|hey|please|teacher|tutor|student)\s*,?\s*)+/i, '');
      const qTarget = strippedLead || text;
      const isQuestion = /^(?:who|what|when|where|why|how|which|whose|whom)\b/i.test(qTarget)
        || /^(?:is|are|was|were|do|does|did|can|could|would|will|have|has|had|should|shall|may)\s+(?:it|this|that|there|you|we|i|they|he|she|anyone|somebody|the|a|an)\b/i.test(qTarget)
        || /(?:,\s*(?:right|correct|okay|ok|isn't it|aren't you|don't you|didn't you|won't you|can't you)|(?:\b(?:any questions|make sense|makes sense|got it)\s*))$/i.test(text);
      text += isQuestion ? '?' : '.';
    }

    return text;
  },

  queueFinalSpeechChunk(rawChunk) {
    const piece = String(rawChunk || '').replace(/\s+/g, ' ').trim();
    if (!piece) return;

    if (this._speechBufferText) {
      const dedupedTail = this.stripOverlapBetweenChunks(this._speechBufferText, piece, 1);
      if (dedupedTail) {
        this._speechBufferText = `${this._speechBufferText} ${dedupedTail}`.replace(/\s+/g, ' ').trim();
      }
    } else {
      this._speechBufferText = piece;
    }

    if (this._speechFlushTimer) clearTimeout(this._speechFlushTimer);

    const wordsCount = this._speechBufferText.split(/\s+/).length;
    const hasTerminal = /[.?!]$/.test(piece);
    if ((hasTerminal && wordsCount >= 7) || wordsCount >= 26 || this._speechBufferText.length >= 175) {
      this.flushBufferedSpeechUtterance();
      return;
    }

    // Pause-aware debounce (~850ms) handles slow speaking and mid-sentence breathing pauses without splitting phrases
    this._speechFlushTimer = setTimeout(() => {
      this._speechFlushTimer = null;
      this.flushBufferedSpeechUtterance();
    }, 850);
  },

  flushBufferedSpeechUtterance() {
    if (this._speechFlushTimer) {
      clearTimeout(this._speechFlushTimer);
      this._speechFlushTimer = null;
    }
    const pending = String(this._speechBufferText || '').trim();
    this._speechBufferText = '';
    if (!pending) return;

    const myId = Auth?.currentUser?.id || 0;
    const lastMine = [...this.transcriptItems].reverse().find(x => Number(x.speaker_id) === Number(myId));
    const prevMineText = lastMine ? String(lastMine.spoken_text || lastMine.text || '') : '';
    const isExtendingPrev = prevMineText &&
      pending.toLowerCase().startsWith(prevMineText.toLowerCase().replace(/[.?!]+$/, '') + ' ');

    const normalized = this.normalizeSpokenText(pending, prevMineText, {
      allowSuffixOverlapTrim: !isExtendingPrev
    });
    if (normalized) {
      this.submitTranscriptUtterance(normalized);
    }

    const captionBar = document.getElementById('vroom-live-caption-bar');
    if (captionBar && !this._peerCaptionTimer && !this._unflushedInterimText) {
      captionBar.style.display = 'none';
    }
  },

  initAutoTranscription() {
    if (this.isInterviewMode) return;
    this.stopAutoTranscription(false);

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const tag = document.getElementById('vroom-transcript-status-tag');
    if (this.isMicDenied) {
      if (tag) {
        tag.textContent = '⚠️ Mic Permission Denied';
        tag.style.color = '#DC2626';
      }
      return;
    }
    if (!SpeechRec) {
      if (tag) {
        tag.textContent = '● Live Sync (Speech API unsupported here)';
        tag.style.color = '#6B7280';
      }
      return;
    }

    this._speechStopRequested = false;
    this._speechProcessedResults = new Map();
    this._unflushedInterimText = '';
    const sessionToken = ++this._speechSessionToken;

    try {
      const rec = new SpeechRec();
      this.speechRecognition = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.lang = 'en-US';

      rec.onstart = () => {
        if (sessionToken !== this._speechSessionToken) return;
        this.isTranscribing = true;
        const recDot = document.getElementById('vroom-transcript-rec-dot');
        if (recDot) recDot.style.display = 'block';
        if (tag) {
          tag.textContent = '● Listening (Both Voices)';
          tag.style.color = '#059669';
        }
      };

      rec.onresult = (event) => {
        if (sessionToken !== this._speechSessionToken || this.isMicMuted) return;
        for (const key of this._speechProcessedResults.keys()) {
          if (key >= event.results.length) this._speechProcessedResults.delete(key);
        }
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const bestAlt = this.pickBestSpeechAlternative(res);
          const text = bestAlt.transcript;
          if (!text) continue;

          if (res.isFinal) {
            const fp = text.toLowerCase();
            if (this._speechProcessedResults.get(i) === fp) continue;
            this._speechProcessedResults.set(i, fp);

            // Reject extreme static noise low-confidence 1-2 word artifacts
            const wordCount = text.split(/\s+/).length;
            if (bestAlt.confidence > 0 && bestAlt.confidence < 0.24 && wordCount <= 2) {
              continue;
            }
            this._unflushedInterimText = '';
            this.queueFinalSpeechChunk(text);
          } else {
            interim += (interim ? ' ' : '') + text;
          }
        }

        const cleanInterim = interim.trim();
        this._unflushedInterimText = cleanInterim;

        const captionBar = document.getElementById('vroom-live-caption-bar');
        const captionSpeaker = document.getElementById('vroom-live-caption-speaker');
        const captionText = document.getElementById('vroom-live-caption-text');
        const livePreview = [this._speechBufferText, cleanInterim].filter(Boolean).join(' ').trim();

        if (livePreview && !this.isMicMuted) {
          const speakerLabel = Auth?.currentUser?.name || (this.currentUserRole === 'tutor' ? 'Tutor' : 'Student');
          if (captionSpeaker) captionSpeaker.textContent = `🎙️ ${speakerLabel}`;
          if (captionText) captionText.textContent = livePreview;
          if (captionBar) captionBar.style.display = 'flex';
        } else if (captionBar && !this._peerCaptionTimer && !livePreview) {
          captionBar.style.display = 'none';
        }
      };

      rec.onerror = (event) => {
        if (sessionToken !== this._speechSessionToken) return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          this._speechStopRequested = true;
          this.isMicDenied = true;
          if (tag) {
            tag.textContent = '⚠️ Mic Permission Denied';
            tag.style.color = '#DC2626';
          }
          showToast('Microphone permission is required for voice transcription.', 'warning');
          return;
        }
        if (event.error === 'audio-capture') {
          this._speechStopRequested = true;
          if (tag) {
            tag.textContent = '⚠️ No Microphone Detected';
            tag.style.color = '#D97706';
          }
          return;
        }
        if (event.error !== 'no-speech' && event.error !== 'aborted') {
          console.warn('Speech recognition status:', event.error);
        }
      };

      rec.onend = () => {
        if (sessionToken !== this._speechSessionToken) return;
        // Preserve any trailing spoken interim words before session restart so nothing gets dropped on boundary pauses
        if (this._unflushedInterimText) {
          this.queueFinalSpeechChunk(this._unflushedInterimText);
          this._unflushedInterimText = '';
        }
        if (!this._speechStopRequested && this.activeSessionId && !this.isMicMuted && !this.isInterviewMode) {
          setTimeout(() => {
            if (sessionToken === this._speechSessionToken && !this._speechStopRequested && this.activeSessionId && !this.isMicMuted && this.speechRecognition) {
              this._speechProcessedResults = new Map();
              try { this.speechRecognition.start(); } catch (e) {}
            }
          }, 50);
        } else {
          this.flushBufferedSpeechUtterance();
          this.isTranscribing = false;
          if (tag && !this.isMicDenied) {
            tag.textContent = this.isMicMuted ? '⏸️ Paused (Mic Muted)' : '● Paused';
            tag.style.color = '#D97706';
          }
        }
      };

      rec.start();
    } catch (e) {
      console.warn('Failed to start speech recognition:', e);
    }
  },

  async submitTranscriptUtterance(text) {
    const cleanText = this.normalizeSpokenText(text);
    if (!cleanText || !this.activeSessionId) return;

    const stripNorm = (s) => String(s || '').toLowerCase().replace(/[^\w\s']/g, '').replace(/\s+/g, ' ').trim();
    const nextNorm = stripNorm(cleanText);
    if (!nextNorm) return;

    const nowMs = Date.now();
    if (this._lastUtteranceText === nextNorm && (nowMs - (this._lastUtteranceAt || 0)) < 3500) {
      return;
    }
    this._lastUtteranceText = nextNorm;
    this._lastUtteranceAt = nowMs;

    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const myId = Auth?.currentUser?.id || 0;
    const myName = Auth?.currentUser?.name || (this.currentUserRole === 'tutor' ? (this.sessionData?.session?.tutor_name || 'Tutor') : (this.sessionData?.session?.student_name || 'Student'));
    const myRole = this.currentUserRole === 'tutor' ? 'tutor' : 'student';
    const localKey = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const tempEntry = {
      id: localKey,
      speaker_id: myId,
      speaker_name: myName,
      speaker_role: myRole,
      spoken_text: cleanText,
      spoken_at_display: timeStr,
      pending: true
    };
    this.transcriptItems.push(tempEntry);
    this.renderTranscriptList();

    try {
      const res = await API.addRoomTranscriptEntry(this.activeSessionId, {
        text: cleanText,
        spoken_at_display: timeStr
      });
      if (res && res.entry) {
        const idx = this.transcriptItems.findIndex(t => t.id === localKey);
        const existingServerIdx = this.transcriptItems.findIndex(t => String(t.id) === String(res.entry.id));
        if (existingServerIdx >= 0) {
          this.transcriptItems[existingServerIdx] = res.entry;
          if (idx >= 0 && idx !== existingServerIdx) this.transcriptItems.splice(idx, 1);
        } else if (idx >= 0) {
          this.transcriptItems[idx] = res.entry;
        }
        const numId = Number(res.entry.id);
        if (numId > this.lastTranscriptId) this.lastTranscriptId = numId;
        this.dedupeTranscriptItems();
        this.renderTranscriptList();
        this.sendRoomSignal({ type: 'transcript-item', item: res.entry });
      }
    } catch (err) {
      this.pendingTranscriptQueue.push({ localKey, text: cleanText, timeStr });
    }
  },

  dedupeTranscriptItems() {
    const byId = new Map();
    for (const item of this.transcriptItems) {
      byId.set(String(item.id), item);
    }
    this.transcriptItems = Array.from(byId.values());
  },

  mergeTranscriptEntries(entries = [], flashCaption = false) {
    if (!Array.isArray(entries) || entries.length === 0) return;
    let changed = false;
    let latestPeerEntry = null;
    const myId = Auth?.currentUser?.id;

    for (const e of entries) {
      const numId = Number(e.id);
      if (numId && numId > this.lastTranscriptId) this.lastTranscriptId = numId;
      const alreadyIdx = this.transcriptItems.findIndex(x => String(x.id) === String(e.id));
      if (alreadyIdx >= 0) {
        if (this.transcriptItems[alreadyIdx].spoken_text !== e.spoken_text) {
          this.transcriptItems[alreadyIdx] = e;
          changed = true;
          if (Number(e.speaker_id) !== Number(myId)) {
            latestPeerEntry = e;
          }
        }
        continue;
      }

      // Replace optimistic temp entry if text & speaker match cleanly
      const pendingIdx = this.transcriptItems.findIndex(x =>
        x.pending && Number(x.speaker_id) === Number(e.speaker_id) && x.spoken_text === e.spoken_text
      );
      if (pendingIdx >= 0) {
        this.transcriptItems[pendingIdx] = e;
        changed = true;
      } else {
        this.transcriptItems.push(e);
        changed = true;
        if (Number(e.speaker_id) !== Number(myId)) {
          latestPeerEntry = e;
        }
      }
    }

    if (changed) {
      this.dedupeTranscriptItems();
      this.renderTranscriptList();
    }

    if (flashCaption && latestPeerEntry) {
      const captionBar = document.getElementById('vroom-live-caption-bar');
      const captionSpeaker = document.getElementById('vroom-live-caption-speaker');
      const captionText = document.getElementById('vroom-live-caption-text');
      if (captionSpeaker) captionSpeaker.textContent = `🎙️ ${latestPeerEntry.speaker_name}`;
      if (captionText) captionText.textContent = latestPeerEntry.spoken_text || latestPeerEntry.text || '';
      if (captionBar) captionBar.style.display = 'flex';
      clearTimeout(this._peerCaptionTimer);
      this._peerCaptionTimer = setTimeout(() => {
        if (captionBar) captionBar.style.display = 'none';
        this._peerCaptionTimer = null;
      }, 4000);
    }
  },

  renderTranscriptList() {
    const list = document.getElementById('vroom-transcript-list');
    if (!list) return;

    if (this.transcriptItems.length === 0) {
      list.innerHTML = `
        <div id="vroom-transcript-placeholder" style="color: #6B7280; font-size: 0.7166rem; text-align: center; padding: 2rem 1rem;">
          Listening to conversation... Both tutor and student speech will appear automatically here with speaker names and timestamps.
        </div>
      `;
      return;
    }

    const wasNearBottom = (list.scrollHeight - list.scrollTop - list.clientHeight) < 80;

    list.innerHTML = this.transcriptItems.map(item => {
      const role = String(item.speaker_role || item.role || 'tutor').toLowerCase();
      const isTutorSpeaker = role === 'tutor' || role === 'admin';
      const roleBadge = isTutorSpeaker ? 'Tutor' : 'Student';
      const speakerName = item.speaker_name || item.speaker || roleBadge;
      const timeStr = item.spoken_at_display || item.time || '';
      const spokenText = item.spoken_text || item.text || '';
      const bgTint = isTutorSpeaker ? '#FAF6EE' : '#ECFDF5';
      const borderCol = isTutorSpeaker ? '#C68A28' : '#10B981';
      const badgeCol = isTutorSpeaker ? '#9A6412' : '#047857';

      return `
        <div style="margin-bottom: 0.65rem; padding: 0.55rem 0.78rem; background: ${bgTint}; border-left: 3px solid ${borderCol}; border-radius: 10px;">
          <div style="font-size: 0.6366rem; color: ${badgeCol}; font-weight: 800; margin-bottom: 0.2rem; display: flex; justify-content: space-between; gap: 0.5rem;">
            <span>🎙️ ${escapeHtmlStr(speakerName)} <span style="opacity: 0.8; font-weight: 600;">(${roleBadge})</span></span>
            <span style="color: #6B7280; font-size: 0.6233rem; font-weight: 600;">${escapeHtmlStr(timeStr)}${item.pending ? ' • syncing' : ''}</span>
          </div>
          <div style="font-size: 0.7566rem; color: #14171E; line-height: 1.5; word-break: break-word;">
            ${escapeHtmlStr(spokenText)}
          </div>
        </div>
      `;
    }).join('');

    if (wasNearBottom || this.transcriptItems.length <= 3) {
      list.scrollTop = list.scrollHeight;
    }
  },

  toggleTranscriptDrawer() {
    this.isTranscriptDrawerOpen = !this.isTranscriptDrawerOpen;
    if (this.isNotifMenuOpen) this.toggleNotificationsMenu(false);
    if (this.isTranscriptDrawerOpen && this.isChatOpen) this.toggleChat();
    if (this.isTranscriptDrawerOpen && this.isBgDrawerOpen) this.toggleBgEffectsDrawer(false);

    const drawer = document.getElementById('vroom-transcript-drawer');
    const btn = document.getElementById('vroom-btn-transcript');
    if (drawer) drawer.style.display = this.isTranscriptDrawerOpen ? 'flex' : 'none';
    if (btn) btn.classList.toggle('is-active', this.isTranscriptDrawerOpen);
  },

  formatCompiledTranscript() {
    return this.transcriptItems.map(i => {
      const name = i.speaker_name || i.speaker || 'Participant';
      const role = i.speaker_role === 'student' ? 'Student' : (i.speaker_role === 'tutor' ? 'Tutor' : '');
      const time = i.spoken_at_display || i.time || '';
      const text = i.spoken_text || i.text || '';
      return `${time ? `[${time}] ` : ''}${name}${role ? ` (${role})` : ''}: ${text}`;
    }).join('\n\n');
  },

  async saveTranscriptSilently() {
    if (!this.activeSessionId || this.isInterviewMode || !this.transcriptItems.length) return;
    const fullText = this.formatCompiledTranscript();
    if (!fullText.trim()) return;
    await API.saveRoomTranscript(this.activeSessionId, { transcript: fullText }).catch(() => {});
  },

  async saveTranscript(andSendToStudent = false) {
    if (!this.activeSessionId) return;
    const fullText = this.formatCompiledTranscript();
    if (!fullText.trim()) {
      showToast('No conversation transcript recorded yet.', 'info');
      return;
    }

    const btnId = andSendToStudent ? 'vroom-btn-send-transcript' : 'vroom-btn-save-transcript';
    const btn = document.getElementById(btnId);
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = andSendToStudent ? 'Sending...' : 'Saving...';
    }

    try {
      if (andSendToStudent) {
        await API.sendRoomTranscriptToStudent(this.activeSessionId, { transcript: fullText });
        showToast('Transcript saved to records and sent to the student!', 'success');
      } else {
        await API.saveRoomTranscript(this.activeSessionId, { transcript: fullText });
        showToast('Transcript saved to lesson records!', 'success');
      }
    } catch (err) {
      showToast(err.message || 'Failed to save transcript.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  },

  copyTranscript() {
    const fullText = this.formatCompiledTranscript();
    if (!fullText.trim()) {
      showToast('No transcript to copy.', 'info');
      return;
    }
    navigator.clipboard.writeText(fullText).then(() => {
      showToast('Conversation transcript copied to clipboard!', 'success');
    }).catch(() => {
      showToast('Could not copy to clipboard.', 'error');
    });
  },

  async downloadTranscript(format = 'txt') {
    const fmt = ['txt', 'pdf', 'docx'].includes(String(format).toLowerCase()) ? String(format).toLowerCase() : 'txt';
    const subject = this.sessionData?.session?.subject || 'Lesson';

    if (this.activeSessionId) {
      try {
        await API.downloadTranscriptFile(this.activeSessionId, fmt, subject);
        showToast(`Downloaded transcript (${fmt.toUpperCase()}).`, 'success');
        return;
      } catch (err) {
        if (fmt !== 'txt') {
          showToast(err.message || `Failed to export ${fmt.toUpperCase()}.`, 'error');
          return;
        }
      }
    }

    // Offline client fallback for .txt
    const fullText = this.formatCompiledTranscript();
    if (!fullText.trim()) {
      showToast('No transcript available to download yet.', 'info');
      return;
    }
    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${subject.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Transcript.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Downloaded transcript (TXT).', 'success');
  },

  toggleFullscreen() {
    const modalWindow = document.querySelector('#virtual-room-modal .vroom-window');
    if (!modalWindow) return;

    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (!fsEl) {
      const req = modalWindow.requestFullscreen || modalWindow.webkitRequestFullscreen;
      if (req) req.call(modalWindow).catch(() => {});
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) exit.call(document).catch(() => {});
    }
  },

  /**
   * In-Room Live Chat Drawer (Instant SSE + Persistent Catch-Up Poll + Delivery State)
   */
  toggleChat() {
    this.isChatOpen = !this.isChatOpen;
    if (this.isNotifMenuOpen) this.toggleNotificationsMenu(false);
    if (this.isChatOpen && this.isTranscriptDrawerOpen) this.toggleTranscriptDrawer();
    if (this.isChatOpen && this.isBgDrawerOpen) this.toggleBgEffectsDrawer(false);

    const chatDrawer = document.getElementById('vroom-chat-drawer');
    const btn = document.getElementById('vroom-btn-chat');
    const dot = document.getElementById('vroom-chat-unread-dot');

    if (chatDrawer) chatDrawer.style.display = this.isChatOpen ? 'flex' : 'none';
    if (btn) btn.classList.toggle('is-active', this.isChatOpen);
    if (this.isChatOpen) {
      this.unreadChatCount = 0;
      if (dot) dot.style.display = 'none';
      const list = document.getElementById('vroom-chat-list');
      if (list) list.scrollTop = list.scrollHeight;
    }
  },

  async loadMessages(forceFull = false) {
    if (!this.activeSessionId) return;
    try {
      const afterId = forceFull ? 0 : this.lastChatMessageId;
      const res = await this.getRoomApi().getMessages(this.activeSessionId, afterId);
      if (forceFull) {
        this.chatMessages = [];
        this.lastChatMessageId = 0;
      }
      this.mergeIncomingChatMessages(res.messages || [], !forceFull && afterId > 0);
    } catch (e) {
      // Quietly handle transient network blip without throwing away UI state
    }
  },

  startChatPolling() {
    if (this.chatPollInterval) clearInterval(this.chatPollInterval);
    this.chatPollInterval = setInterval(() => this.loadMessages(false), 2200);
  },

  mergeIncomingChatMessages(incoming = [], notifyPeerIfNew = true) {
    if (!Array.isArray(incoming) || incoming.length === 0) {
      if (this.chatMessages.length === 0) this.renderMessages();
      return;
    }

    const myId = Auth?.currentUser?.id;
    let changed = false;
    let unreadAdded = 0;
    let latestIncomingFromPeer = null;

    for (const msg of incoming) {
      const numId = Number(msg.id);
      if (numId && numId > this.lastChatMessageId) this.lastChatMessageId = numId;

      const byServerId = numId ? this.chatMessages.findIndex(m => Number(m.id) === numId) : -1;
      if (byServerId >= 0) continue;

      const byClientId = msg.client_msg_id
        ? this.chatMessages.findIndex(m => m.client_msg_id && m.client_msg_id === msg.client_msg_id)
        : -1;

      if (byClientId >= 0) {
        this.chatMessages[byClientId] = { ...msg, delivery_status: 'delivered' };
        changed = true;
      } else {
        this.chatMessages.push({ ...msg, delivery_status: 'delivered' });
        changed = true;
        if (Number(msg.sender_id) !== Number(myId) && notifyPeerIfNew && !this.isChatOpen) {
          unreadAdded++;
          latestIncomingFromPeer = msg;
        }
      }
    }

    if (unreadAdded > 0) {
      this.unreadChatCount += unreadAdded;
      const dot = document.getElementById('vroom-chat-unread-dot');
      if (dot) {
        dot.style.display = 'inline-flex';
        dot.textContent = this.unreadChatCount > 9 ? '9+' : String(this.unreadChatCount);
      }
      this.playNotificationChime();
      if (latestIncomingFromPeer) {
        showToast(`💬 ${latestIncomingFromPeer.sender_name}: ${String(latestIncomingFromPeer.message || '').slice(0, 60)}`, 'info');
      }
    }

    if (changed || this.chatMessages.length === 0) {
      this.renderMessages();
    }
  },

  renderMessages() {
    const list = document.getElementById('vroom-chat-list');
    if (!list) return;

    if (this.chatMessages.length === 0) {
      list.innerHTML = `
        <div style="text-align: center; color: #6B7280; font-size: 0.7166rem; padding: 2rem 1rem;">
          No messages yet. Send notes, formulas, or questions anytime during class.
        </div>
      `;
      return;
    }

    const wasNearBottom = (list.scrollHeight - list.scrollTop - list.clientHeight) < 80;
    const currentUserId = Auth.currentUser?.id;

    list.innerHTML = this.chatMessages.map(m => {
      const isMe = (Number(m.sender_id) === Number(currentUserId));
      const timeStr = m.created_at ? new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      const roleLabel = m.sender_role === 'admin' ? 'Admin' : (this.isInterviewMode ? 'Applicant' : (m.sender_role === 'tutor' ? 'Tutor' : 'Student'));
      const bubbleBg = isMe ? 'linear-gradient(135deg, #D49A35 0%, #B87B1B 100%)' : '#F0ECE3';
      const bubbleTxt = isMe ? '#FFFFFF' : '#14171E';
      const statusHtml = isMe
        ? (m.delivery_status === 'failed'
            ? `<span style="color: #DC2626; font-size: 0.6233rem; font-weight: 700; margin-top: 3px;">Not sent • <a href="javascript:void(0)" onclick="VirtualRoom.retrySendMessage('${escapeQuotes(m.client_msg_id)}')" style="color: #B91C1C; text-decoration: underline;">Retry</a></span>`
            : (m.delivery_status === 'sending'
                ? `<span style="color: #9CA3AF; font-size: 0.6233rem; margin-top: 2px;">Sending...</span>`
                : `<span style="color: #059669; font-size: 0.6233rem; margin-top: 2px;">✓ Saved</span>`))
        : '';

      return `
        <div style="margin-bottom: 0.75rem; display: flex; flex-direction: column; align-items: ${isMe ? 'flex-end' : 'flex-start'};">
          <div style="display: flex; align-items: center; gap: 0.35rem; font-size: 0.6366rem; color: #9A6412; margin-bottom: 0.18rem;">
            <strong>${escapeHtmlStr(m.sender_name)}</strong>
            <span style="font-size: 0.6233rem; color: #6B7280;">• ${roleLabel} • ${timeStr}</span>
          </div>
          <div style="max-width: 84%; padding: 0.55rem 0.85rem; border-radius: ${isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px'}; font-size: 0.7566rem; line-height: 1.45; background: ${bubbleBg}; color: ${bubbleTxt}; word-break: break-word; box-shadow: 0 2px 8px rgba(20, 23, 30, 0.05);">
            ${escapeHtmlStr(m.message)}
          </div>
          ${statusHtml}
        </div>
      `;
    }).join('');

    if (wasNearBottom || this.chatMessages.length <= 4) {
      list.scrollTop = list.scrollHeight;
    }
  },

  async handleSendMessage(e) {
    e.preventDefault();
    const input = document.getElementById('vroom-chat-input');
    if (!input || !input.value.trim() || !this.activeSessionId) return;

    const text = input.value.trim();
    input.value = '';
    const clientMsgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const optimisticMsg = {
      id: clientMsgId,
      client_msg_id: clientMsgId,
      sender_id: Auth?.currentUser?.id,
      sender_name: Auth?.currentUser?.name || 'You',
      sender_role: this.currentUserRole || 'student',
      message: text,
      created_at: new Date().toISOString(),
      delivery_status: 'sending'
    };

    this.chatMessages.push(optimisticMsg);
    this.renderMessages();

    await this.transmitChatMessage(clientMsgId, text);
  },

  async transmitChatMessage(clientMsgId, text) {
    if (!this.activeSessionId) return;
    try {
      const res = await this.getRoomApi().sendMessage(this.activeSessionId, {
        message: text,
        client_msg_id: clientMsgId
      });
      if (res && res.message) {
        this.mergeIncomingChatMessages([{ ...res.message, client_msg_id: clientMsgId }], false);
      } else {
        await this.loadMessages(false);
      }
    } catch (err) {
      const idx = this.chatMessages.findIndex(m => m.client_msg_id === clientMsgId);
      if (idx >= 0) {
        this.chatMessages[idx].delivery_status = 'failed';
        this.renderMessages();
      }
      if (!this.pendingChatQueue.some(q => q.clientMsgId === clientMsgId)) {
        this.pendingChatQueue.push({ clientMsgId, text });
      }
      showToast(err.message || 'Message delivery failed — tap Retry or wait for reconnect.', 'error');
    }
  },

  async retrySendMessage(clientMsgId) {
    const item = this.chatMessages.find(m => m.client_msg_id === clientMsgId);
    if (!item) return;
    item.delivery_status = 'sending';
    this.renderMessages();
    this.pendingChatQueue = this.pendingChatQueue.filter(q => q.clientMsgId !== clientMsgId);
    await this.transmitChatMessage(clientMsgId, item.message);
  },

  async flushOfflineQueues() {
    if (!this.activeSessionId) return;
    if (this.pendingChatQueue.length > 0) {
      const items = [...this.pendingChatQueue];
      this.pendingChatQueue = [];
      for (const q of items) {
        await this.transmitChatMessage(q.clientMsgId, q.text);
      }
    }
    if (!this.isInterviewMode && this.pendingTranscriptQueue.length > 0) {
      const tItems = [...this.pendingTranscriptQueue];
      this.pendingTranscriptQueue = [];
      for (const t of tItems) {
        try {
          const res = await API.addRoomTranscriptEntry(this.activeSessionId, {
            text: t.text,
            spoken_at_display: t.timeStr
          });
          if (res && res.entry) {
            const idx = this.transcriptItems.findIndex(x => x.id === t.localKey);
            if (idx >= 0) this.transcriptItems[idx] = res.entry;
          }
        } catch (e) {
          this.pendingTranscriptQueue.push(t);
        }
      }
      this.dedupeTranscriptItems();
      this.renderTranscriptList();
    }
  },

  /**
   * WebRTC Peer Connection, Pre-Negotiated Dual Video Slots, DataChannel & Signaling
   */
  isRemoteScreenTrack(track, stream, mid = null) {
    if (!track) return false;
    if (mid && this.remoteScreenMid && mid === this.remoteScreenMid) return true;
    if (mid && this.remoteCameraMid && mid === this.remoteCameraMid) return false;
    if (this.remoteScreenTrackId && track.id === this.remoteScreenTrackId) return true;
    if (this.remoteScreenStreamId && stream && stream.id === this.remoteScreenStreamId) return true;
    if (this.remoteScreenActive && this.remoteCameraTrackId && track.id !== this.remoteCameraTrackId) return true;
    return false;
  },

  async tuneSenderEncoding(sender, maxBitrate, degradationPreference = 'balanced', maxFramerate = null) {
    if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return;
    try {
      const params = sender.getParameters() || {};
      if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (maxBitrate) params.encodings[0].maxBitrate = maxBitrate;
      if (maxFramerate) params.encodings[0].maxFramerate = maxFramerate;
      if (degradationPreference) params.degradationPreference = degradationPreference;
      await sender.setParameters(params);
    } catch (e) {}
  },

  bindDataChannel(channel) {
    if (!channel) return;
    this.dataChannel = channel;
    channel.onopen = () => {
      this.pushFastPeerEvent({
        type: 'media-status',
        micActive: !this.isMicMuted,
        cameraActive: !this.isVideoOff
      }, { persistServer: false });
      if (this.isScreenSharing && this.screenStream) {
        const sTrack = this.screenStream.getVideoTracks()[0];
        this.pushFastPeerEvent({
          type: 'screen-status',
          active: true,
          mid: this.screenTransceiver?.mid || null,
          trackId: sTrack ? sTrack.id : null,
          streamId: this.screenStream.id,
          isPinned: this.isPresentationPinned
        }, { persistServer: false });
      }
    };
    channel.onmessage = (event) => {
      if (!event?.data || !this.activeSessionId) return;
      try {
        const msg = JSON.parse(event.data);
        if (msg && msg.type) {
          this.processIncomingSignals([{
            fromId: 'dc',
            signal: msg,
            timestamp: msg.dcTs || Date.now()
          }]);
        }
      } catch (e) {}
    };
    channel.onclose = () => {
      if (this.dataChannel === channel) this.dataChannel = null;
    };
  },

  pushFastPeerEvent(signal, { persistServer = true } = {}) {
    if (!signal || !signal.type) return;
    if (this.dataChannel && this.dataChannel.readyState === 'open') {
      try {
        this.dataChannel.send(JSON.stringify({
          ...signal,
          epoch: this._localJoinEpoch || null,
          dcTs: Date.now()
        }));
      } catch (e) {}
    }
    if (persistServer) {
      this.sendRoomSignal(signal);
      this.pushImmediateSyncHeartbeat();
    }
  },

  refreshRemoteVideoRouting() {
    const remoteVideo = document.getElementById('vroom-peer-video');
    const screenVideo = document.getElementById('vroom-screen-video');
    const screenContainer = document.getElementById('vroom-screen-share-container');
    const grid = document.querySelector('.vroom-video-grid');

    let camEntry = null;
    let scrEntry = null;
    for (const entry of this.remoteVideoTracks.values()) {
      if (!entry?.track || entry.track.readyState === 'ended') continue;
      if (this.isRemoteScreenTrack(entry.track, entry.stream, entry.mid)) {
        scrEntry = entry;
      } else if (!this.remoteScreenMid || entry.mid !== this.remoteScreenMid) {
        if (!camEntry) camEntry = entry;
      }
    }

    if (scrEntry && this.remoteScreenActive) {
      const alreadyBoundScreen = screenVideo && screenVideo.srcObject &&
        screenVideo.srcObject.getVideoTracks().some(t => t.id === scrEntry.track.id);
      if (!alreadyBoundScreen) {
        this.remoteScreenStream = new MediaStream([scrEntry.track]);
        if (screenVideo) {
          screenVideo.muted = true;
          screenVideo.srcObject = this.remoteScreenStream;
          if (typeof screenVideo.play === 'function') screenVideo.play().catch(() => {});
        }
      }
      if (screenContainer) screenContainer.style.display = 'flex';
      if (grid) grid.classList.add('has-screen-share');
    }

    if (camEntry) {
      const alreadyBoundCam = remoteVideo && remoteVideo.srcObject &&
        remoteVideo.srcObject.getVideoTracks().some(t => t.id === camEntry.track.id);
      this.remoteCameraTrackId = camEntry.track.id;
      if (!alreadyBoundCam) {
        this.remoteCameraStream = new MediaStream([camEntry.track]);
        if (remoteVideo) {
          const peerAudioEl = document.getElementById('vroom-peer-audio');
          remoteVideo.muted = Boolean(peerAudioEl) || true;
          remoteVideo.srcObject = this.remoteCameraStream;
          if (typeof remoteVideo.play === 'function') remoteVideo.play().catch(() => {});
        }
      }
    } else if (!this.remoteVideoTracks.size && remoteVideo) {
      this.remoteCameraStream = null;
      remoteVideo.srcObject = null;
    }

    this.syncPeerVideoVisibility();
  },

  setupPeerConnectionObject() {
    if (this.peerConnection) {
      try { this.peerConnection.close(); } catch (e) {}
    }
    if (this.dataChannel) {
      try { this.dataChannel.close(); } catch (e) {}
      this.dataChannel = null;
    }
    if (this._iceRecoveryTimer) {
      clearTimeout(this._iceRecoveryTimer);
      this._iceRecoveryTimer = null;
    }

    this._makingOffer = false;
    this._ignoreOffer = false;
    this._isSettingRemoteAnswerPending = false;
    this._renegotiateQueued = false;
    this._activeOfferSeq = 0;
    this.pendingIceCandidates = [];
    this.cameraSender = null;
    this.audioSender = null;
    this.screenSender = null;
    this.cameraTransceiver = null;
    this.screenTransceiver = null;
    this.remoteVideoTracks.clear();
    this.remoteCameraTrackId = null;
    this.remoteCameraStream = null;
    this.remoteScreenStream = null;
    this.remoteAudioStream = null;

    // Clear stale ended streams from media elements so fresh tracks bind immediately
    const oldPeerVideo = document.getElementById('vroom-peer-video');
    if (oldPeerVideo) oldPeerVideo.srcObject = null;
    const oldPeerAudio = document.getElementById('vroom-peer-audio');
    if (oldPeerAudio) oldPeerAudio.srcObject = null;
    if (!this.isScreenSharing) {
      const oldScreenVideo = document.getElementById('vroom-screen-video');
      if (oldScreenVideo) oldScreenVideo.srcObject = null;
    }

    this.peerConnection = new RTCPeerConnection(this.rtcConfig);

    if (this.isHostRole()) {
      try {
        const dc = this.peerConnection.createDataChannel('aviora-sync', { ordered: true });
        this.bindDataChannel(dc);
      } catch (e) {}
    } else {
      this.peerConnection.ondatachannel = (event) => {
        if (event?.channel && event.channel.label === 'aviora-sync') {
          this.bindDataChannel(event.channel);
        }
      };
    }

    const aTrack = this.localStream?.getAudioTracks?.()[0] || null;
    const vTrack = this.localStream?.getVideoTracks?.()[0] || null;
    const sTrack = (this.isScreenSharing && this.screenStream) ? (this.screenStream.getVideoTracks()[0] || null) : null;

    if (this.isHostRole()) {
      // Pre-allocate deterministic audio + camera + screen transceivers so presentation toggling takes ~20ms without renegotiation
      try {
        const audioTr = this.peerConnection.addTransceiver(aTrack || 'audio', {
          direction: 'sendrecv',
          streams: (aTrack && this.localStream) ? [this.localStream] : []
        });
        this.audioSender = audioTr.sender;
      } catch (e) {
        if (aTrack) this.audioSender = this.peerConnection.addTrack(aTrack, this.localStream);
      }
      try {
        this.cameraTransceiver = this.peerConnection.addTransceiver(vTrack || 'video', {
          direction: 'sendrecv',
          streams: (vTrack && this.localStream) ? [this.localStream] : []
        });
        this.cameraSender = this.cameraTransceiver.sender;
      } catch (e) {
        if (vTrack) this.cameraSender = this.peerConnection.addTrack(vTrack, this.localStream);
      }
      try {
        this.screenTransceiver = this.peerConnection.addTransceiver(sTrack || 'video', {
          direction: 'sendrecv',
          streams: (sTrack && this.screenStream) ? [this.screenStream] : []
        });
        this.screenSender = this.screenTransceiver.sender;
      } catch (e) {
        if (sTrack) this.screenSender = this.peerConnection.addTrack(sTrack, this.screenStream);
      }
    } else {
      // Answerer attaches local tracks onto Host's negotiated sendrecv transceivers inside offer handling
      // so audio/camera/screen MIDs always stay aligned even if camera was initially off or denied.
      if (aTrack && this.localStream) {
        this.audioSender = null;
      }
    }

    if (this.cameraSender) this.tuneSenderEncoding(this.cameraSender, 700000, 'balanced', 24);
    if (this.screenSender && sTrack) this.tuneSenderEncoding(this.screenSender, 1500000, 'maintain-resolution', 20);

    this.peerConnection.ontrack = (event) => {
      const track = event.track;
      const mid = event.transceiver?.mid || null;
      const stream = (event.streams && event.streams[0]) || new MediaStream([track]);

      if (track.kind === 'audio') {
        this.remoteAudioStream = new MediaStream([track]);
        const peerAudioEl = document.getElementById('vroom-peer-audio');
        if (peerAudioEl) {
          peerAudioEl.srcObject = this.remoteAudioStream;
          if (typeof peerAudioEl.play === 'function') peerAudioEl.play().catch(() => {});
        }
        this.remoteStream = stream;
        this.setupAudioVisualizer(this.remoteAudioStream, false);
      } else if (track.kind === 'video') {
        this.remoteVideoTracks.set(track.id, { track, stream, streamId: stream.id, mid });
        if (!this.remoteStream) this.remoteStream = stream;
        track.onunmute = () => {
          this.refreshRemoteVideoRouting();
          this.syncPeerVideoVisibility();
        };
        track.onended = () => {
          this.remoteVideoTracks.delete(track.id);
          this.refreshRemoteVideoRouting();
        };
        this.refreshRemoteVideoRouting();
      }

      const peerName = this.isHostRole()
        ? (this.sessionData?.session?.student_name || 'Student')
        : (this.sessionData?.session?.tutor_name || 'Educator');
      this.peerInRoom = true;
      this.updatePeerPresenceUI(true, peerName);
    };

    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate && this.activeSessionId) {
        this.sendRoomSignal({ type: 'candidate', candidate: event.candidate });
      }
    };

    this.peerConnection.onconnectionstatechange = () => {
      if (!this.peerConnection || !this.activeSessionId) return;
      const cs = this.peerConnection.connectionState;
      if (cs === 'connected') {
        this.peerConnected = true;
        if (this._iceRecoveryTimer) {
          clearTimeout(this._iceRecoveryTimer);
          this._iceRecoveryTimer = null;
        }
        const peerName = this.isHostRole()
          ? (this.sessionData?.session?.student_name || 'Student')
          : (this.sessionData?.session?.tutor_name || 'Educator');
        this.updatePeerPresenceUI(true, peerName);
        this.pushFastPeerEvent({
          type: 'media-status',
          micActive: !this.isMicMuted,
          cameraActive: !this.isVideoOff
        }, { persistServer: false });
      } else if (cs === 'disconnected' || cs === 'failed') {
        this.peerConnected = false;
        this.setConnectionIndicator('reconnecting', 'Reconnecting media...');
        if (this.isHostRole() && cs === 'failed') {
          this.renegotiateOffer({ iceRestart: true });
        }
      }
    };

    this.peerConnection.oniceconnectionstatechange = () => {
      if (!this.peerConnection || !this.activeSessionId) return;
      const st = this.peerConnection.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        this.peerConnected = true;
        if (this._iceRecoveryTimer) {
          clearTimeout(this._iceRecoveryTimer);
          this._iceRecoveryTimer = null;
        }
        const peerName = this.isHostRole()
          ? (this.sessionData?.session?.student_name || 'Student')
          : (this.sessionData?.session?.tutor_name || 'Educator');
        this.updatePeerPresenceUI(true, peerName);
      } else if (st === 'disconnected' || st === 'failed') {
        this.peerConnected = false;
        this.setConnectionIndicator('reconnecting', 'Reconnecting media...');
        if (this.isHostRole()) {
          clearTimeout(this._iceRecoveryTimer);
          this._iceRecoveryTimer = setTimeout(() => {
            if (this.activeSessionId && this.peerConnection && ['disconnected', 'failed'].includes(this.peerConnection.iceConnectionState)) {
              this.renegotiateOffer({ iceRestart: true });
            }
          }, 1200);
        }
      }
    };
  },

  async initWebRTC() {
    try {
      if (typeof RTCPeerConnection === 'undefined') return;
      this._localJoinEpoch = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      this._lastPeerJoinEpoch = null;
      this._seenSignalKeys = new Set();
      this._webrtcReady = true;

      this.setupPeerConnectionObject();

      // Publish our fresh join epoch first so our signal cursor starts strictly at the server's
      // monotonic timestamp for this join (preventing stale offers/answers on quick rejoin/reload).
      const joinedRes = await this.sendRoomSignal({
        type: 'peer-joined',
        role: this.currentUserRole,
        joinEpoch: this._localJoinEpoch
      });
      this.lastSignalTimestamp = (joinedRes && typeof joinedRes.timestamp === 'number')
        ? joinedRes.timestamp
        : Date.now();

      this.startSignalingPoll();

      this.sendRoomSignal({
        type: 'media-status',
        micActive: !this.isMicMuted,
        cameraActive: !this.isVideoOff
      });
      if (this.isHostRole() && this.peerInRoom) {
        await this.renegotiateOffer();
      }
    } catch (e) {
      console.warn('WebRTC initialization note:', e);
    }
  },

  async renegotiateOffer(options = {}) {
    if (!this.peerConnection || !this.activeSessionId || this.peerConnection.signalingState === 'closed') return;
    if (this._makingOffer || this.peerConnection.signalingState !== 'stable') {
      this._renegotiateQueued = true;
      return;
    }
    this._makingOffer = true;
    try {
      const offer = await this.peerConnection.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
        iceRestart: Boolean(options.iceRestart)
      });
      if (this.peerConnection.signalingState !== 'stable') {
        this._renegotiateQueued = true;
        return;
      }
      await this.peerConnection.setLocalDescription(offer);
      if (this.isHostRole()) {
        if (this.cameraTransceiver?.mid) this.remoteCameraMid = this.cameraTransceiver.mid;
        if (this.screenTransceiver?.mid) this.remoteScreenMid = this.screenTransceiver.mid;
        this._hasSentInitialOffer = true;
      }
      const offerSeq = ++this._offerSeq;
      this._activeOfferSeq = offerSeq;
      await this.sendRoomSignal({
        type: 'offer',
        offerSeq,
        camMid: this.cameraTransceiver?.mid || null,
        scrMid: this.screenTransceiver?.mid || null,
        sdp: this.peerConnection.localDescription
      });

      // Schedule non-blocking ICE watchdog recovery if peer is present and media does not connect within 4.5s
      if (this.isHostRole()) {
        clearTimeout(this._iceRecoveryTimer);
        this._iceRecoveryTimer = setTimeout(() => {
          if (this.activeSessionId && this.peerInRoom && this.peerConnection &&
              !['connected', 'completed'].includes(this.peerConnection.iceConnectionState) &&
              !this._makingOffer) {
            this.renegotiateOffer({ iceRestart: true });
          }
        }, 4500);
      }
    } catch (e) {
      console.warn('WebRTC renegotiateOffer note:', e);
    } finally {
      this._makingOffer = false;
      if (this._renegotiateQueued && this.peerConnection && this.peerConnection.signalingState === 'stable') {
        this._renegotiateQueued = false;
        this.renegotiateOffer();
      }
    }
  },

  async flushPendingIceCandidates() {
    if (!this.peerConnection) return;
    while (this.pendingIceCandidates.length > 0) {
      const cand = this.pendingIceCandidates.shift();
      try {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(cand));
      } catch (e) {}
    }
  },

  async processIncomingSignals(signals = []) {
    if (!this.activeSessionId || !this.peerConnection || !Array.isArray(signals) || signals.length === 0) return;
    if (!this._seenSignalKeys) this._seenSignalKeys = new Set();

    for (const item of signals) {
      const { signal } = item;
      if (!signal || !signal.type) continue;

      const dedupeKey = `${item.fromId || ''}:${item.timestamp || ''}:${signal.type}:${signal.offerSeq || signal.joinEpoch || ''}`;
      if (item.fromId !== 'dc') {
        if (this._seenSignalKeys.has(dedupeKey)) continue;
        this._seenSignalKeys.add(dedupeKey);
        if (this._seenSignalKeys.size > 300) {
          this._seenSignalKeys = new Set(Array.from(this._seenSignalKeys).slice(-150));
        }
      }

      const isHost = this.isHostRole();
      const politePeer = !isHost;

      if (['offer', 'answer', 'candidate'].includes(signal.type)) {
        if (signal.targetEpoch && this._localJoinEpoch && signal.targetEpoch !== this._localJoinEpoch) {
          continue;
        }
        if (signal.epoch && this._lastPeerJoinEpoch && signal.epoch !== this._lastPeerJoinEpoch) {
          continue;
        }
        if (signal.epoch && !this._lastPeerJoinEpoch) {
          this._lastPeerJoinEpoch = signal.epoch;
        }
      }

      if (signal.type === 'peer-joined') {
        this.peerInRoom = true;
        const peerName = isHost
          ? (this.sessionData?.session?.student_name || 'Student')
          : (this.sessionData?.session?.tutor_name || 'Educator');
        const isFreshPeerEpoch = Boolean(signal.joinEpoch && signal.joinEpoch !== this._lastPeerJoinEpoch);
        const shouldResetPc = isFreshPeerEpoch && (
          this._hasSentInitialOffer ||
          (this.peerConnection && this.peerConnection.signalingState !== 'stable') ||
          (this.peerConnection && ['connected', 'completed', 'disconnected', 'failed'].includes(this.peerConnection.iceConnectionState))
        );
        if (isFreshPeerEpoch) {
          this._lastPeerJoinEpoch = signal.joinEpoch;
          if (shouldResetPc) {
            this.peerConnected = false;
            this._hasSentInitialOffer = false;
            this.setupPeerConnectionObject();
          }
        }
        this.updatePeerPresenceUI(true, peerName);
        this.sendRoomSignal({
          type: 'media-status',
          micActive: !this.isMicMuted,
          cameraActive: !this.isVideoOff
        });
        if (isHost) {
          await this.renegotiateOffer();
          if (this.isScreenSharing && this.screenStream) {
            const screenTrack = this.screenStream.getVideoTracks()[0];
            this.pushFastPeerEvent({
              type: 'screen-status',
              active: true,
              mid: this.screenTransceiver?.mid || null,
              trackId: screenTrack ? screenTrack.id : null,
              streamId: this.screenStream.id,
              isPinned: this.isPresentationPinned
            });
          }
        }
      } else if (signal.type === 'peer-left') {
        this._lastPeerJoinEpoch = null;
        this.pendingIceCandidates = [];
        this.peerInRoom = false;
        this.peerConnected = false;
        this.remoteVideoTracks.clear();
        this.remoteCameraTrackId = null;
        this.remoteCameraStream = null;
        if (!this.isScreenSharing && this.remoteScreenActive) {
          this.remoteScreenActive = false;
          this.remoteScreenTrackId = null;
          this.remoteScreenStreamId = null;
          this.remoteScreenStream = null;
          const sv = document.getElementById('vroom-screen-video');
          if (sv) sv.srcObject = null;
          const sc = document.getElementById('vroom-screen-share-container');
          if (sc) sc.style.display = 'none';
          const gr = document.querySelector('.vroom-video-grid');
          if (gr) gr.classList.remove('has-screen-share');
          this.togglePinPresentation(false);
        }
        const peerName = isHost
          ? (this.sessionData?.session?.student_name || 'Student')
          : (this.sessionData?.session?.tutor_name || 'Educator');
        this.syncPeerVideoVisibility();
        this.updatePeerPresenceUI(false, peerName);
      } else if (signal.type === 'offer' && signal.sdp) {
        const pc = this.peerConnection;
        const readyForOffer = !this._makingOffer && (pc.signalingState === 'stable' || this._isSettingRemoteAnswerPending);
        const offerCollision = !readyForOffer;
        this._ignoreOffer = !politePeer && offerCollision;
        if (this._ignoreOffer) continue;

        try {
          if (signal.camMid) this.remoteCameraMid = signal.camMid;
          if (signal.scrMid) this.remoteScreenMid = signal.scrMid;

          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));

          // Ensure negotiated transceivers stay sendrecv so Student can stream audio, camera & screen seamlessly
          const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
          const at = this.localStream?.getAudioTracks?.()[0] || null;
          const vt = this.localStream?.getVideoTracks?.()[0] || null;
          const st = (this.isScreenSharing && this.screenStream) ? (this.screenStream.getVideoTracks()[0] || null) : null;
          let matchedCam = false;
          let matchedScr = false;
          for (const tr of transceivers) {
            const kind = tr.receiver?.track?.kind || tr.sender?.track?.kind || '';
            if (kind === 'audio') {
              if (tr.direction === 'recvonly' || tr.direction === 'inactive') tr.direction = 'sendrecv';
              this.audioSender = tr.sender;
              if (at && tr.sender.track !== at) await tr.sender.replaceTrack(at).catch(() => {});
            } else if ((tr.mid && this.remoteScreenMid && tr.mid === this.remoteScreenMid) || (!this.remoteScreenMid && matchedCam && kind === 'video')) {
              matchedScr = true;
              this.screenTransceiver = tr;
              this.screenSender = tr.sender;
              if (tr.direction === 'recvonly' || tr.direction === 'inactive') tr.direction = 'sendrecv';
              if (st && tr.sender.track !== st) await tr.sender.replaceTrack(st).catch(() => {});
            } else if ((tr.mid && this.remoteCameraMid && tr.mid === this.remoteCameraMid) || (!this.remoteCameraMid && !matchedCam && kind === 'video')) {
              matchedCam = true;
              this.cameraTransceiver = tr;
              this.cameraSender = tr.sender;
              if (tr.direction === 'recvonly' || tr.direction === 'inactive') tr.direction = 'sendrecv';
              if (vt && tr.sender.track !== vt) await tr.sender.replaceTrack(vt).catch(() => {});
            }
          }
          if (this.cameraSender) this.tuneSenderEncoding(this.cameraSender, 700000, 'balanced', 24);
          if (this.screenSender && st) this.tuneSenderEncoding(this.screenSender, 1500000, 'maintain-resolution', 20);

          await this.flushPendingIceCandidates();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await this.sendRoomSignal({
            type: 'answer',
            offerSeq: signal.offerSeq || null,
            camMid: this.remoteCameraMid,
            scrMid: this.remoteScreenMid,
            sdp: pc.localDescription
          });
        } catch (err) {
          console.warn('WebRTC offer handling note:', err);
        }
      } else if (signal.type === 'answer' && signal.sdp) {
        if (signal.offerSeq && this._activeOfferSeq && signal.offerSeq !== this._activeOfferSeq) {
          continue;
        }
        const pc = this.peerConnection;
        if (pc.signalingState === 'have-local-offer') {
          try {
            this._isSettingRemoteAnswerPending = true;
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            this._isSettingRemoteAnswerPending = false;
            await this.flushPendingIceCandidates();
          } catch (err) {
            this._isSettingRemoteAnswerPending = false;
            console.warn('WebRTC answer handling note:', err);
          }
        }
      } else if (signal.type === 'candidate' && signal.candidate) {
        if (this._ignoreOffer) continue;
        if (this.peerConnection.remoteDescription && this.peerConnection.remoteDescription.type) {
          try {
            await this.peerConnection.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } catch (e) {}
        } else {
          this.pendingIceCandidates.push(signal.candidate);
        }
      } else if (signal.type === 'media-status') {
        this._lastDirectMediaStatusAt = Date.now();
        this.peerMicMuted = !signal.micActive;
        this.peerVideoOff = !signal.cameraActive;
        this.updatePeerMediaBadges();
        this.syncPeerVideoVisibility();
      } else if (signal.type === 'pin-status') {
        this._lastDirectPinSignalAt = Date.now();
        const grid = document.querySelector('.vroom-video-grid');
        if (!isHost && grid && grid.classList.contains('has-screen-share')) {
          this.togglePinPresentation(Boolean(signal.isPinned));
        }
      } else if (signal.type === 'screen-status') {
        this._lastDirectScreenSignalAt = Date.now();
        const screenContainer = document.getElementById('vroom-screen-share-container');
        const screenVideo = document.getElementById('vroom-screen-video');
        const grid = document.querySelector('.vroom-video-grid');
        if (signal.active) {
          this.remoteScreenActive = true;
          if (signal.mid) this.remoteScreenMid = signal.mid;
          this.remoteScreenTrackId = signal.trackId || null;
          this.remoteScreenStreamId = signal.streamId || null;
          if (screenContainer) screenContainer.style.display = 'flex';
          if (grid) grid.classList.add('has-screen-share');
          this.togglePinPresentation(Boolean(signal.isPinned));
          this.refreshRemoteVideoRouting();
        } else {
          this.remoteScreenActive = false;
          this.remoteScreenTrackId = null;
          this.remoteScreenStreamId = null;
          this.remoteScreenStream = null;
          if (screenVideo) screenVideo.srcObject = null;
          if (screenContainer) screenContainer.style.display = 'none';
          if (grid) grid.classList.remove('has-screen-share');
          this.togglePinPresentation(false);
          this.refreshRemoteVideoRouting();
        }
      } else if (signal.type === 'transcript-item' && signal.item) {
        this.mergeTranscriptEntries([signal.item], true);
      }
    }
  },

  startSignalingPoll() {
    if (this._signalPollTimer) clearTimeout(this._signalPollTimer);
    if (this.signalingPollInterval) clearInterval(this.signalingPollInterval);
    this.signalingPollInterval = null;
    this._signalingPollBusy = false;

    const runPoll = async () => {
      if (!this.activeSessionId || !this.peerConnection) return;
      if (!this._signalingPollBusy) {
        this._signalingPollBusy = true;
        try {
          const res = await this.getRoomApi().getSignals(this.activeSessionId, this.lastSignalTimestamp);
          const signals = res?.signals || [];
          for (const item of signals) {
            if (item.timestamp > this.lastSignalTimestamp) {
              this.lastSignalTimestamp = item.timestamp;
            }
          }
          if (signals.length > 0) {
            await this.processIncomingSignals(signals);
          }
        } catch (err) {}
        this._signalingPollBusy = false;
      }

      if (this.activeSessionId && this.peerConnection) {
        const iceSt = this.peerConnection.iceConnectionState || 'new';
        const nextDelay = ['connected', 'completed'].includes(iceSt) ? 900 : 350;
        this._signalPollTimer = setTimeout(runPoll, nextDelay);
      }
    };

    // Execute first signal check immediately at t=0ms (zero initial polling lag)
    runPoll();
  },

  enqueueSignalTransmission(fn) {
    const prev = this._signalSendChain || Promise.resolve();
    const next = prev.then(fn, fn);
    this._signalSendChain = next.catch(() => null);
    return next;
  },

  async flushQueuedIceSignals() {
    if (this._signalBatchTimer) {
      clearTimeout(this._signalBatchTimer);
      this._signalBatchTimer = null;
    }
    if (!this.activeSessionId || !this._queuedIceSignals || this._queuedIceSignals.length === 0) return null;
    const batch = this._queuedIceSignals.splice(0, this._queuedIceSignals.length);
    return await this.enqueueSignalTransmission(async () => {
      if (!this.activeSessionId) return null;
      try {
        return await this.getRoomApi().sendSignal(this.activeSessionId, { signals: batch });
      } catch (e) {
        return null;
      }
    });
  },

  async sendRoomSignal(signal) {
    if (!this.activeSessionId || !signal) return null;
    const enriched = {
      ...signal,
      epoch: signal.epoch || this._localJoinEpoch || null
    };
    if (['offer', 'answer', 'candidate'].includes(signal.type) && enriched.targetEpoch === undefined) {
      enriched.targetEpoch = this._lastPeerJoinEpoch || null;
    }

    if (enriched.type === 'candidate') {
      this._queuedIceSignals.push(enriched);
      if (!this._signalBatchTimer) {
        this._signalBatchTimer = setTimeout(() => { this.flushQueuedIceSignals(); }, 80);
      }
      return { queued: true };
    }

    // Flush any pending ICE candidates ahead of or with non-ICE control signals cleanly
    if (this._queuedIceSignals.length > 0) {
      this.flushQueuedIceSignals();
    }

    return await this.enqueueSignalTransmission(async () => {
      if (!this.activeSessionId) return null;
      try {
        return await this.getRoomApi().sendSignal(this.activeSessionId, { signal: enriched });
      } catch (e) {
        return null;
      }
    });
  },

  /**
   * Call Timer (00:01 / 50:00 format) — Synchronized across tutor & student via server epoch, NEVER auto-terminates
   */
  formatClockPair(elapsedSec, expectedSec) {
    const pad = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
    const elMins = Math.floor(elapsedSec / 60);
    const elRem = elapsedSec % 60;
    const expMins = Math.floor(expectedSec / 60);
    const expRem = expectedSec % 60;
    return `${pad(elMins)}:${pad(elRem)} / ${pad(expMins)}:${pad(expRem)}`;
  },

  updatePeerMediaBadges() {
    const micBadge = document.getElementById('vroom-peer-mic-badge');
    const camBadge = document.getElementById('vroom-peer-cam-badge');
    if (micBadge) {
      micBadge.style.display = this.peerInRoom ? 'inline-flex' : 'none';
      micBadge.textContent = this.peerMicMuted ? '🔇 Muted' : '🎙️ Mic On';
      micBadge.style.color = this.peerMicMuted ? '#DC2626' : '#059669';
    }
    if (camBadge) {
      camBadge.style.display = this.peerInRoom ? 'inline-flex' : 'none';
      camBadge.textContent = this.peerVideoOff ? '📷 Cam Off' : '📹 Cam On';
      camBadge.style.color = this.peerVideoOff ? '#6B7280' : '#059669';
    }
  },

  syncTimerFromServer(timerState = 'waiting', serverElapsedSeconds = 0, durationMinutes = 50, meta = {}) {
    this.expectedDurationSeconds = Math.max(60, Math.floor(Number(durationMinutes) || 50) * 60);
    const elapsed = Math.max(0, Math.floor(Number(serverElapsedSeconds) || 0));

    if (meta && typeof meta.serverNowMs === 'number' && meta.serverNowMs > 0) {
      const respAt = meta.respMs || Date.now();
      const rtt = (meta.reqSentMs && respAt >= meta.reqSentMs) ? Math.min(600, respAt - meta.reqSentMs) : 0;
      const estimatedServerNow = meta.serverNowMs + Math.round(rtt / 2);
      this.serverClockOffsetMs = estimatedServerNow - respAt;
    }

    const timerDisplay = document.getElementById('vroom-timer-display');
    const timerBox = document.getElementById('vroom-timer-box');
    const timerStatus = document.getElementById('vroom-timer-status');

    // Never allow transient/stale responses to revert an already running session timer back to 00:00 waiting
    if (timerState === 'waiting' && !this.roomStartedServerMs) {
      if (this.timerInterval) {
        clearInterval(this.timerInterval);
        this.timerInterval = null;
      }
      this.timerState = 'waiting';
      this._lastRenderedTimerSec = 0;
      if (timerDisplay) timerDisplay.textContent = this.formatClockPair(0, this.expectedDurationSeconds);
      if (timerBox) timerBox.classList.remove('is-overtime');
      if (timerStatus) {
        timerStatus.textContent = this.isHostRole() ? 'Waiting for Student' : 'Connecting...';
      }
      return;
    }

    if (timerState === 'paused' || timerState === 'ended') {
      if (this.timerInterval) {
        clearInterval(this.timerInterval);
        this.timerInterval = null;
      }
      this.timerState = timerState;
      this._lastRenderedTimerSec = elapsed;
      if (timerDisplay) timerDisplay.textContent = this.formatClockPair(elapsed, this.expectedDurationSeconds);
      if (timerBox) timerBox.classList.toggle('is-overtime', elapsed >= this.expectedDurationSeconds);
      if (timerStatus) {
        timerStatus.textContent = timerState === 'ended' ? 'Ended' : 'Paused';
      }
      return;
    }

    // Derive canonical server-epoch start timestamp
    const approxServerNow = Date.now() + (this.serverClockOffsetMs || 0);
    const derivedStartMs = (meta && typeof meta.roomStartedAtMs === 'number' && meta.roomStartedAtMs > 0)
      ? meta.roomStartedAtMs
      : (approxServerNow - elapsed * 1000);

    if (!this.roomStartedServerMs || Math.abs(this.roomStartedServerMs - derivedStartMs) >= 750) {
      this.roomStartedServerMs = derivedStartMs;
    }

    const wasRunning = this.timerState === 'running' && this.timerInterval;
    this.timerState = 'running';
    if (!wasRunning) {
      this.startTimer(elapsed, durationMinutes);
    } else {
      this.roomStartedClientMs = this.roomStartedServerMs - (this.serverClockOffsetMs || 0);
    }
  },

  startTimer(initialElapsedSeconds = 0, durationMinutes = 50) {
    if (this.timerInterval) clearInterval(this.timerInterval);

    const startOffset = Math.max(0, Math.floor(Number(initialElapsedSeconds) || 0));
    const approxServerNow = Date.now() + (this.serverClockOffsetMs || 0);
    if (!this.roomStartedServerMs) {
      this.roomStartedServerMs = approxServerNow - startOffset * 1000;
    }
    this.roomStartedClientMs = this.roomStartedServerMs - (this.serverClockOffsetMs || 0);
    this.expectedDurationSeconds = Math.max(60, Math.floor(Number(durationMinutes) || 50) * 60);
    this._lastRenderedTimerSec = -1;

    const timerDisplay = document.getElementById('vroom-timer-display');
    const timerBox = document.getElementById('vroom-timer-box');
    const timerStatus = document.getElementById('vroom-timer-status');

    const updateDisplay = () => {
      const serverNow = Date.now() + (this.serverClockOffsetMs || 0);
      const elapsed = Math.max(0, Math.floor((serverNow - this.roomStartedServerMs) / 1000));
      if (elapsed === this._lastRenderedTimerSec) return;
      this._lastRenderedTimerSec = elapsed;

      if (timerDisplay) {
        timerDisplay.textContent = this.formatClockPair(elapsed, this.expectedDurationSeconds);
      }

      const isOvertime = elapsed >= this.expectedDurationSeconds;
      if (timerBox) {
        timerBox.classList.toggle('is-overtime', isOvertime);
      }
      if (timerStatus) {
        timerStatus.textContent = isOvertime ? 'Overtime' : 'Live';
      }

      if (isOvertime && !this.durationNotifiedLocal) {
        const mins = Math.round(this.expectedDurationSeconds / 60);
        this.notifyScheduledDurationReached(mins);
      }
    };

    updateDisplay();
    // 250ms tick keeps both tutor & student switching seconds in lockstep (<250ms skew)
    this.timerInterval = setInterval(updateDisplay, 250);
  },

  notifyScheduledDurationReached(durationMinutes = 50, customMsg = null) {
    if (this.durationNotifiedLocal) return;
    this.durationNotifiedLocal = true;

    const msg = customMsg || `Your scheduled ${durationMinutes}-minute class duration has ended. You may continue the session if needed and click End Call when finished.`;
    const banner = document.getElementById('vroom-duration-banner');
    const bannerText = document.getElementById('vroom-duration-banner-text');
    if (bannerText) bannerText.textContent = msg;
    if (banner) banner.style.display = 'flex';

    this.playNotificationChime();
    showToast(msg, 'warning');
  },

  dismissDurationBanner() {
    const banner = document.getElementById('vroom-duration-banner');
    if (banner) banner.style.display = 'none';
  },

  /**
   * Post-Class Overlay (Shown ONLY when user manually clicks End Call)
   */
  showPostClassOverlay() {
    const overlay = document.getElementById('vroom-ended-overlay');
    if (!overlay) return;
    overlay.style.display = 'flex';

    const studentView = document.getElementById('vroom-ended-student-view');
    const tutorView = document.getElementById('vroom-ended-tutor-view');
    const successView = document.getElementById('vroom-ended-success-view');
    if (successView) successView.style.display = 'none';

    const isStudent = (this.currentUserRole === 'student');
    const session = this.sessionData?.session || {};

    if (isStudent && studentView) {
      if (tutorView) tutorView.style.display = 'none';
      studentView.style.display = 'block';

      const tutorNameEl = document.getElementById('vroom-rate-tutor-name');
      const tutorNameEl2 = document.getElementById('vroom-rate-tutor-name-2');
      const tutorAvatarEl = document.getElementById('vroom-rate-tutor-avatar');
      const tutorHeadlineEl = document.getElementById('vroom-rate-tutor-headline');
      const subjectBadge = document.getElementById('vroom-rate-subject-badge');

      if (tutorNameEl) tutorNameEl.textContent = session.tutor_name || 'Educator';
      if (tutorNameEl2) tutorNameEl2.textContent = session.tutor_name || 'Educator';
      if (tutorAvatarEl) tutorAvatarEl.src = session.tutor_avatar || '/assets/favicon.png';
      if (tutorHeadlineEl) tutorHeadlineEl.textContent = session.tutor_headline || 'Aviora Faculty Specialist';
      if (subjectBadge) subjectBadge.textContent = `${session.subject || 'Academic Mentorship'}`;

      const commentInput = document.getElementById('vroom-rating-comment');
      if (commentInput) {
        commentInput.value = '';
        commentInput.style.borderColor = '#E5E7EB';
      }
      const ratingError = document.getElementById('vroom-student-rating-error');
      if (ratingError) ratingError.style.display = 'none';
      const submitBtn = document.getElementById('vroom-submit-review-btn');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = 'Submit Rating &amp; Feedback →';
      }

      this.setPostClassRating(5);
      this.renderPostClassStars();
    } else if (tutorView) {
      if (studentView) studentView.style.display = 'none';
      tutorView.style.display = 'block';

      const studentNameEl = document.getElementById('vroom-tutor-ended-student-name');
      const studentAvatarEl = document.getElementById('vroom-tutor-ended-student-avatar');
      const subjectBadge = document.getElementById('vroom-tutor-ended-subject-badge');
      const commentsInput = document.getElementById('vroom-tutor-ended-comments');
      const errorEl = document.getElementById('vroom-tutor-comments-error');
      const transcriptBtn = document.getElementById('vroom-btn-use-transcript');
      const submitBtn = document.getElementById('vroom-btn-submit-tutor-comments');

      if (studentNameEl) studentNameEl.textContent = session.student_name || 'Student Scholar';
      if (studentAvatarEl) studentAvatarEl.src = session.student_avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=80&q=80';
      if (subjectBadge) subjectBadge.textContent = `${session.subject || 'Academic Lesson'}`;

      if (commentsInput) {
        commentsInput.value = session.lesson_summary || '';
        commentsInput.style.borderColor = '#E5E7EB';
        setTimeout(() => commentsInput.focus(), 120);
      }
      if (errorEl) errorEl.style.display = 'none';
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = 'Submit Comments &amp; Return to Dashboard →';
      }

      const hasTranscript = (this.transcriptItems && this.transcriptItems.length > 0) || (session.lesson_transcript && session.lesson_transcript.trim().length > 0);
      if (transcriptBtn) {
        transcriptBtn.style.display = hasTranscript ? 'inline-flex' : 'none';
      }
    }
  },

  async generateTutorPostComments() {
    if (!this.activeSessionId) return;
    const btn = document.getElementById('vroom-btn-ai-comments');
    const commentsInput = document.getElementById('vroom-tutor-ended-comments');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '✨ Generating...';
    }
    try {
      const res = await API.generateAISummary(this.activeSessionId);
      if (res && res.summary && commentsInput) {
        commentsInput.value = res.summary;
        commentsInput.style.borderColor = '#C68A28';
        const errorEl = document.getElementById('vroom-tutor-comments-error');
        if (errorEl) errorEl.style.display = 'none';
        showToast('AI lesson comments generated! Review and submit to conclude.', 'success');
      }
    } catch (e) {
      showToast(e.message || 'Failed to generate AI comments.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  },

  applyTutorPostTemplate() {
    const commentsInput = document.getElementById('vroom-tutor-ended-comments');
    if (!commentsInput) return;
    const session = this.sessionData?.session || {};
    const studentName = session.student_name || 'Student';
    const subject = session.subject || 'Lesson';
    const focus = session.notes || 'Curriculum mastery and problem-solving practice';

    commentsInput.value = `### 📚 ${subject} — 1-on-1 Lesson Summary & Comments\n` +
      `**Student:** ${studentName}\n` +
      `**Session Focus:** "${focus}"\n\n` +
      `#### 1. 🎯 Key Concepts Mastered\n` +
      `• Thorough review of foundational principles and diagnostic definitions.\n` +
      `• Addressed targeted questions regarding ${focus}.\n\n` +
      `#### 2. 💡 Recommendations & Next Steps\n` +
      `• Rework problems covered in today's class independently.\n` +
      `• Prepare follow-up questions before our next session.\n\n` +
      `#### 3. 🌟 Educator Feedback\n` +
      `Great engagement and focus today, ${studentName.split(' ')[0]}! Keep up the dedicated effort.`;

    commentsInput.style.borderColor = '#C68A28';
    const errorEl = document.getElementById('vroom-tutor-comments-error');
    if (errorEl) errorEl.style.display = 'none';
    showToast('Applied standard lesson comments template.', 'info');
  },

  useTranscriptInPostComments() {
    const commentsInput = document.getElementById('vroom-tutor-ended-comments');
    if (!commentsInput) return;
    const transcriptText = (this.transcriptItems && this.transcriptItems.length > 0)
      ? this.formatCompiledTranscript()
      : (this.sessionData?.session?.lesson_transcript || '');
    if (!transcriptText) {
      showToast('No transcript remarks available.', 'info');
      return;
    }
    const appendStr = `\n\n#### 🎙️ Session Conversation Transcript:\n${transcriptText}`;
    commentsInput.value = (commentsInput.value ? commentsInput.value.trim() : '') + appendStr;
    commentsInput.style.borderColor = '#C68A28';
    const errorEl = document.getElementById('vroom-tutor-comments-error');
    if (errorEl) errorEl.style.display = 'none';
    showToast('Inserted transcript remarks into comments.', 'success');
  },

  async submitTutorCommentsAndExit() {
    if (!this.activeSessionId) return;
    const commentsInput = document.getElementById('vroom-tutor-ended-comments');
    const errorEl = document.getElementById('vroom-tutor-comments-error');
    const submitBtn = document.getElementById('vroom-btn-submit-tutor-comments');

    const comments = commentsInput ? commentsInput.value.trim() : '';
    if (!comments) {
      if (errorEl) errorEl.style.display = 'block';
      if (commentsInput) {
        commentsInput.style.borderColor = '#DC2626';
        commentsInput.focus();
      }
      showToast('Please enter comments or choose "Later" to return to the dashboard.', 'warning');
      return;
    }

    if (errorEl) errorEl.style.display = 'none';
    const origHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = 'Submitting Comments...';
    }

    try {
      await API.saveAndSendLessonSummary(this.activeSessionId, { summary: comments });
      await this.saveTranscriptSilently();
      showToast('Comments & transcript saved! Concluding session...', 'success');

      setTimeout(() => {
        this.leaveRoom();
        window.location.hash = '#teacher-classes';
        if (typeof Teacher !== 'undefined' && Teacher.loadClasses) Teacher.loadClasses();
      }, 600);
    } catch (err) {
      showToast(err.message || 'Failed to submit comments.', 'error');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = origHtml;
      }
    }
  },

  skipTutorCommentsForLater() {
    this.saveTranscriptSilently();
    const commentsInput = document.getElementById('vroom-tutor-ended-comments');
    const draft = commentsInput ? commentsInput.value.trim() : '';
    if (draft && this.activeSessionId) {
      API.saveAndSendLessonSummary(this.activeSessionId, { summary: draft }).catch(() => {});
    }
    showToast('You can add or update lesson comments later from Class Record & Summary.', 'info');
    this.leaveRoom();
    window.location.hash = '#teacher-classes';
    if (typeof Teacher !== 'undefined' && Teacher.loadClasses) Teacher.loadClasses();
  },

  skipStudentRatingForLater() {
    this.leaveRoom();
    window.location.hash = '#student-lessons';
    if (typeof Student !== 'undefined' && Student.init) Student.init();
    showToast('You can rate your tutor and leave feedback later from Lesson History.', 'info');
  },

  renderPostClassStars() {
    const row = document.getElementById('vroom-star-row');
    if (!row) return;
    row.innerHTML = [1, 2, 3, 4, 5].map(starNum => `
      <button type="button" 
        class="vroom-star-btn ${starNum <= this.postClassRating ? '' : 'inactive'}" 
        data-star="${starNum}" 
        onclick="VirtualRoom.setPostClassRating(${starNum})" 
        onmouseenter="VirtualRoom.previewPostClassRating(${starNum})" 
        onmouseleave="VirtualRoom.restorePostClassRating()" 
        title="${starNum} Star${starNum > 1 ? 's' : ''}">
        ${Icons.star(30)}
      </button>
    `).join('');
  },

  setPostClassRating(rating) {
    this.postClassRating = Math.max(1, Math.min(5, parseInt(rating, 10) || 5));
    const captions = {
      1: '1.0 — Needs Improvement',
      2: '2.0 — Fair Mentorship',
      3: '3.0 — Good Experience',
      4: '4.0 — Very Good Session',
      5: '5.0 — Outstanding Mentorship'
    };
    const captionEl = document.getElementById('vroom-rating-caption');
    if (captionEl) captionEl.textContent = captions[this.postClassRating] || `${this.postClassRating}.0 Stars`;
    document.querySelectorAll('#vroom-star-row .vroom-star-btn').forEach((btn, idx) => {
      btn.classList.toggle('inactive', idx >= this.postClassRating);
    });
  },

  previewPostClassRating(rating) {
    document.querySelectorAll('#vroom-star-row .vroom-star-btn').forEach((btn, idx) => {
      btn.classList.toggle('inactive', idx >= rating);
    });
    const captions = {
      1: '1.0 — Needs Improvement',
      2: '2.0 — Fair Mentorship',
      3: '3.0 — Good Experience',
      4: '4.0 — Very Good Session',
      5: '5.0 — Outstanding Mentorship'
    };
    const captionEl = document.getElementById('vroom-rating-caption');
    if (captionEl) captionEl.textContent = captions[rating] || `${rating}.0 Stars`;
  },

  restorePostClassRating() {
    this.setPostClassRating(this.postClassRating);
  },

  async submitPostClassRating() {
    if (!this.activeSessionId) return;
    const rating = this.postClassRating || 5;
    const commentEl = document.getElementById('vroom-rating-comment');
    const comment = commentEl ? commentEl.value.trim() : '';
    const ratingError = document.getElementById('vroom-student-rating-error');
    const submitBtn = document.getElementById('vroom-submit-review-btn');

    if (!comment) {
      if (ratingError) ratingError.style.display = 'block';
      if (commentEl) {
        commentEl.focus();
        commentEl.style.borderColor = '#DC2626';
      }
      showToast('Please provide feedback for your tutor before submitting.', 'warning');
      return;
    }
    if (ratingError) ratingError.style.display = 'none';

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = 'Publishing Rating...';
      }
      const res = await API.submitReview(this.activeSessionId, { rating, comment });
      if (this.sessionData && this.sessionData.session) {
        this.sessionData.session.has_reviewed = true;
        if (res.tutor_profile_id) this.sessionData.session.tutor_profile_id = res.tutor_profile_id;
      }

      const studentView = document.getElementById('vroom-ended-student-view');
      const successView = document.getElementById('vroom-ended-success-view');
      const successStarsText = document.getElementById('vroom-success-stars-text');
      const successTutorName = document.getElementById('vroom-success-tutor-name');
      const successCommentQuote = document.getElementById('vroom-success-comment-quote');

      if (studentView) studentView.style.display = 'none';
      if (successView) successView.style.display = 'block';
      if (successStarsText) {
        successStarsText.innerHTML = `${Array.from({ length: rating }).map(() => Icons.star(16)).join('')} ${rating}-Star Rating (${rating}.0)`;
      }
      if (successTutorName) successTutorName.textContent = this.sessionData?.session?.tutor_name || 'your educator';
      if (successCommentQuote) {
        successCommentQuote.style.display = 'block';
        successCommentQuote.textContent = `"${comment}"`;
      }

      showToast(res.message || 'Rating & feedback submitted!', 'success');
      if (typeof Student !== 'undefined' && Student.init) Student.init();
      if (typeof Tutors !== 'undefined' && Tutors.fetchTutors) Tutors.fetchTutors();
    } catch (err) {
      showToast(err.message || 'Failed to submit review.', 'error');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = 'Submit Rating &amp; Feedback →';
      }
    }
  },

  async goToTutorProfile() {
    const tutorProfileId = this.sessionData?.session?.tutor_profile_id || this.sessionData?.session?.tutor_id;
    this.clearActiveSessionMarker();
    this.stopAllMediaTracks();
    this.activeSessionId = null;
    this.closeModal('virtual-room-modal');

    if (tutorProfileId) {
      window.location.hash = `#tutor-profile?id=${tutorProfileId}`;
      if (typeof Tutors !== 'undefined' && Tutors.loadFullProfilePage) {
        await Tutors.loadFullProfilePage(tutorProfileId);
      }
    } else {
      window.location.hash = '#tutors';
    }
  },

  async confirmEndInterviewCall() {
    if (!confirm('Are you sure you want to end this virtual interview call?')) return;
    await this.endInterviewCall();
  },

  async endInterviewCall() {
    const appId = this.activeSessionId;
    this.clearActiveSessionMarker();
    if (appId) await API.endInterviewRoom(appId).catch(() => {});
    this.stopAllMediaTracks();
    this.isInterviewMode = false;
    this.activeSessionId = null;
    this.closeModal('virtual-room-modal');
    showToast('Interview call ended.', 'success');
    if (typeof Admin !== 'undefined' && Admin.loadApplications) {
      Admin.loadApplications(Admin.currentAppFilter || 'all');
    }
  },

  async leaveRoom() {
    const wasInterview = !!this.isInterviewMode;
    this._inLiveCall = false;
    this.stopAutoTranscription(!wasInterview);
    this.clearActiveSessionMarker();
    const leavingId = this.activeSessionId;
    if (leavingId) {
      await this.getRoomApi().leave(leavingId).catch(() => {});
    }
    this.stopAllMediaTracks();
    this.isInterviewMode = false;
    this.activeSessionId = null;
    this.closeModal('virtual-room-modal');
    showToast(wasInterview ? 'Left the virtual interview room.' : 'Left the call. Session remains open so you can rejoin anytime.', 'info');

    const activeRole = (typeof Auth !== 'undefined' && Auth.currentUser?.role) ? Auth.currentUser.role : this.currentUserRole;
    if (activeRole === 'student' && typeof Student !== 'undefined' && Student.init && !wasInterview) {
      Student.init();
    } else if ((activeRole === 'tutor' || activeRole === 'teacher') && typeof Teacher !== 'undefined' && Teacher.loadTeacherDashboard && !wasInterview) {
      Teacher.loadTeacherDashboard();
    }
  },

  /**
   * Tutor End Call prompt: distinguishes leaving temporarily (rejoinable) vs ending permanently
   */
  confirmEndClass() {
    if (this.currentUserRole !== 'tutor') {
      showToast('Only your educator can permanently end the entire classroom.', 'info');
      return;
    }

    const choiceModal = document.getElementById('vroom-end-choice-modal');
    if (choiceModal) {
      choiceModal.style.display = 'flex';
      return;
    }

    if (confirm('Permanently END this class for both participants? (Click Cancel to stay or use Leave Room to rejoin later.)')) {
      this.executePermanentEndClass();
    }
  },

  handleEndChoice(action) {
    const choiceModal = document.getElementById('vroom-end-choice-modal');
    if (choiceModal) choiceModal.style.display = 'none';

    if (action === 'leave') {
      this.leaveRoom();
    } else if (action === 'end') {
      this.executePermanentEndClass();
    }
  },

  async executePermanentEndClass() {
    if (this.currentUserRole !== 'tutor') return;
    try {
      this._inLiveCall = false;
      this.stopAutoTranscription(true);
      this.clearActiveSessionMarker();
      await this.flushOfflineQueues();
      await this.saveTranscriptSilently();

      if (this.activeSessionId) {
        await API.endRoom(this.activeSessionId);
      }

      this.stopAllMediaTracks();
      this.showPostClassOverlay();
      showToast('Class ended cleanly. Transcripts saved to records.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to end virtual room.', 'error');
    }
  },

  leaveRoomAndOpenSummary() {
    const sId = this.activeSessionId;
    this.leaveRoom();
    if (typeof Teacher !== 'undefined' && Teacher.openSummaryModal && sId) {
      Teacher.openSummaryModal(sId);
    }
  },

  stopAllMediaTracks() {
    this._inLiveCall = false;
    this.stopAutoTranscription(false);

    this.stopBgVideoProcessing();
    this.stopBgPreviewLoop();
    if (this.rawCameraStream && this.rawCameraStream.getTracks().length > 0) {
      this._hardwareReleasedAt = Date.now();
      this.rawCameraStream.getTracks().forEach(t => t.stop());
      this.rawCameraStream = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(t => t.stop());
      this.screenStream = null;
    }
    this.cameraSender = null;
    this.audioSender = null;
    this.screenSender = null;
    this.cameraTransceiver = null;
    this.screenTransceiver = null;
    this.remoteCameraStream = null;
    this.remoteAudioStream = null;
    this.remoteScreenStream = null;
    this.remoteCameraTrackId = null;
    this.remoteScreenTrackId = null;
    this.remoteScreenStreamId = null;
    this.remoteCameraMid = null;
    this.remoteScreenMid = null;
    this.remoteScreenActive = false;
    this._webrtcReady = false;
    this._queuedIceSignals = [];
    if (this._signalBatchTimer) {
      clearTimeout(this._signalBatchTimer);
      this._signalBatchTimer = null;
    }
    this._signalSendChain = null;
    if (this._iceRecoveryTimer) {
      clearTimeout(this._iceRecoveryTimer);
      this._iceRecoveryTimer = null;
    }
    if (this._signalPollTimer) {
      clearTimeout(this._signalPollTimer);
      this._signalPollTimer = null;
    }
    if (this.dataChannel) {
      try { this.dataChannel.close(); } catch (e) {}
      this.dataChannel = null;
    }
    this.roomStartedServerMs = null;
    this._lastRenderedTimerSec = -1;
    this.timerState = null;
    if (this.remoteVideoTracks) this.remoteVideoTracks.clear();
    const localVideo = document.getElementById('vroom-local-video');
    if (localVideo) localVideo.srcObject = null;
    const peerVideo = document.getElementById('vroom-peer-video');
    if (peerVideo) peerVideo.srcObject = null;
    const peerAudio = document.getElementById('vroom-peer-audio');
    if (peerAudio) peerAudio.srcObject = null;
    this.isScreenSharing = false;
    this.isPresentationPinned = false;
    const screenContainer = document.getElementById('vroom-screen-share-container');
    if (screenContainer) screenContainer.style.display = 'none';
    const screenVideo = document.getElementById('vroom-screen-video');
    if (screenVideo) screenVideo.srcObject = null;
    const grid = document.querySelector('.vroom-video-grid');
    if (grid) grid.classList.remove('has-screen-share', 'presentation-pinned');
    this.remoteStream = null;
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.chatPollInterval) {
      clearInterval(this.chatPollInterval);
      this.chatPollInterval = null;
    }
    if (this.transcriptPollInterval) {
      clearInterval(this.transcriptPollInterval);
      this.transcriptPollInterval = null;
    }
    if (this.signalingPollInterval) {
      clearInterval(this.signalingPollInterval);
      this.signalingPollInterval = null;
    }
    if (this.heartbeatPollInterval) {
      clearInterval(this.heartbeatPollInterval);
      this.heartbeatPollInterval = null;
    }
    if (this.peerConnection) {
      try { this.peerConnection.close(); } catch (e) {}
      this.peerConnection = null;
    }
  },

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('active');
  },

  // ==========================================
  // CUSTOMIZABLE CALL BACKGROUND EFFECTS ENGINE
  // ==========================================
  BG_LABELS: {
    none: 'Original Background',
    blur: 'Background Blur',
    office: 'Office Background',
    workspace: 'Professional Workspace',
    home: 'Home Interior',
    cabin: 'Cozy Fireplace Cabin',
    library: 'Academic Library',
    studio: 'Aviora Gold Studio'
  },

  toggleBgEffectsDrawer(forceState = null) {
    const drawer = document.getElementById('vroom-bg-drawer');
    const btn = document.getElementById('vroom-btn-bg-effects');
    this.isBgDrawerOpen = forceState !== null ? Boolean(forceState) : !this.isBgDrawerOpen;
    if (drawer) drawer.style.display = this.isBgDrawerOpen ? 'flex' : 'none';
    if (btn) btn.classList.toggle('is-active', this.isBgDrawerOpen);

    if (this.isBgDrawerOpen) {
      // Keep only one organized side drawer open at a time
      const chatDrawer = document.getElementById('vroom-chat-drawer');
      const chatBtn = document.getElementById('vroom-btn-chat');
      const transDrawer = document.getElementById('vroom-transcript-drawer');
      const transBtn = document.getElementById('vroom-btn-transcript');
      if (chatDrawer) chatDrawer.style.display = 'none';
      if (chatBtn) chatBtn.classList.remove('is-active');
      this.isChatOpen = false;
      if (transDrawer) transDrawer.style.display = 'none';
      if (transBtn) transBtn.classList.remove('is-active');
      this.isTranscriptDrawerOpen = false;

      this.selectedBgPreset = this.appliedBgPreset || 'none';
      this.updateBgOptionSelectionUI();
      this.ensureSelfieSegmentation();
      this.startBgPreviewLoop();
    } else {
      this.stopBgPreviewLoop();
    }
  },

  selectBgPreset(presetId) {
    this.selectedBgPreset = presetId || 'none';
    this.updateBgOptionSelectionUI();
    if (this.selectedBgPreset !== 'none') {
      this.ensureSelfieSegmentation();
    }
  },

  updateBgOptionSelectionUI() {
    const grid = document.getElementById('vroom-bg-options-grid');
    if (grid) {
      grid.querySelectorAll('.vroom-bg-option').forEach(btn => {
        btn.classList.toggle('is-selected', btn.getAttribute('data-bg-id') === this.selectedBgPreset);
      });
    }
    const badge = document.getElementById('vroom-bg-preview-badge');
    if (badge) {
      const label = this.BG_LABELS[this.selectedBgPreset] || 'Original Background';
      badge.textContent = `Preview: ${label}`;
    }
  },

  async ensureSelfieSegmentation() {
    if (this.selfieSegmentation || this.selfieSegmentationLoading) return;
    this.selfieSegmentationLoading = true;
    try {
      if (typeof window.SelfieSegmentation === 'undefined') {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/selfie_segmentation.js';
          script.async = true;
          script.onload = resolve;
          script.onerror = reject;
          document.head.appendChild(script);
        });
      }
      if (typeof window.SelfieSegmentation === 'function') {
        const seg = new window.SelfieSegmentation({
          locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`
        });
        seg.setOptions({ modelSelection: 1, selfieMode: false });
        seg.onResults((results) => {
          if (results && results.segmentationMask) {
            this.latestSegMask = results.segmentationMask;
          }
        });
        this.selfieSegmentation = seg;
      }
    } catch (e) {
      console.warn('SelfieSegmentation unavailable; using canvas backdrop fallback:', e);
    } finally {
      this.selfieSegmentationLoading = false;
    }
  },

  ensureBgSourceVideo() {
    if (!this.rawCameraStream) return null;
    if (!this.bgSourceVideo) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      this.bgSourceVideo = v;
    }
    if (this.bgSourceVideo.srcObject !== this.rawCameraStream) {
      this.bgSourceVideo.srcObject = this.rawCameraStream;
      this.bgSourceVideo.play().catch(() => {});
    }
    return this.bgSourceVideo;
  },

  getVirtualBgSceneCanvas(presetId, width, height) {
    const cacheKey = `${presetId}_${width}x${height}`;
    if (this.bgSceneCache[cacheKey]) return this.bgSceneCache[cacheKey];

    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d');

    if (presetId === 'office') {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#E8EEF5');
      grad.addColorStop(1, '#CBD5E1');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillRect(width * 0.08, height * 0.1, width * 0.36, height * 0.56);
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(0, height * 0.72, width, height * 0.28);
      ctx.fillStyle = '#64748B';
      ctx.fillRect(width * 0.62, height * 0.18, width * 0.28, height * 0.48);
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(width * 0.65, height * 0.22, width * 0.22, height * 0.4);
    } else if (presetId === 'workspace') {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#F8FAFC');
      grad.addColorStop(1, '#E2E8F0');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(width * 0.12, height * 0.14, width * 0.28, height * 0.34);
      ctx.fillStyle = '#C68A28';
      ctx.fillRect(width * 0.14, height * 0.16, width * 0.24, height * 0.3);
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(width * 0.55, height * 0.22, width * 0.35, height * 0.04);
      ctx.fillRect(width * 0.55, height * 0.42, width * 0.35, height * 0.04);
      ctx.fillStyle = '#CBD5E1';
      ctx.fillRect(0, height * 0.74, width, height * 0.26);
    } else if (presetId === 'home') {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#FAF4E8');
      grad.addColorStop(1, '#EADBC4');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#D6C09E';
      ctx.fillRect(0, height * 0.68, width, height * 0.32);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(width * 0.1, height * 0.14, width * 0.24, height * 0.36);
      ctx.fillStyle = '#C68A28';
      ctx.fillRect(width * 0.13, height * 0.17, width * 0.18, height * 0.3);
      ctx.fillStyle = '#8C5E14';
      ctx.fillRect(width * 0.68, height * 0.52, width * 0.24, height * 0.22);
    } else if (presetId === 'cabin') {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#1F1612');
      grad.addColorStop(1, '#3B241A');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#2B3A4A';
      ctx.fillRect(width * 0.06, height * 0.08, width * 0.32, height * 0.52);
      ctx.fillRect(width * 0.62, height * 0.08, width * 0.32, height * 0.52);
      ctx.fillStyle = '#161210';
      ctx.fillRect(width * 0.14, height * 0.5, width * 0.16, height * 0.32);
      const fireGrad = ctx.createRadialGradient(width * 0.22, height * 0.68, 4, width * 0.22, height * 0.68, 44);
      fireGrad.addColorStop(0, '#FEF08A');
      fireGrad.addColorStop(0.5, '#F97316');
      fireGrad.addColorStop(1, 'rgba(249,115,22,0)');
      ctx.fillStyle = fireGrad;
      ctx.fillRect(width * 0.15, height * 0.55, width * 0.14, height * 0.22);
    } else if (presetId === 'library') {
      ctx.fillStyle = '#3E2723';
      ctx.fillRect(0, 0, width, height);
      for (let row = 0; row < 4; row++) {
        const y = height * (0.12 + row * 0.2);
        ctx.fillStyle = '#5D4037';
        ctx.fillRect(0, y, width, 10);
        for (let x = 20; x < width - 20; x += 26) {
          ctx.fillStyle = ['#8D6E63', '#A1887F', '#C68A28', '#795548', '#4E342E'][((x + row) % 5)];
          ctx.fillRect(x, y - 34, 18, 34);
        }
      }
    } else {
      const grad = ctx.createRadialGradient(width * 0.5, height * 0.35, 30, width * 0.5, height * 0.5, width * 0.7);
      grad.addColorStop(0, '#FFFDF7');
      grad.addColorStop(0.55, '#F6EBCD');
      grad.addColorStop(1, '#DFC486');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    this.bgSceneCache[cacheKey] = c;
    return c;
  },

  compositeBgFrame(ctx, width, height, presetId, sourceVideo) {
    if (!sourceVideo || sourceVideo.readyState < 2) {
      ctx.fillStyle = '#14171E';
      ctx.fillRect(0, 0, width, height);
      return;
    }

    if (presetId === 'none') {
      ctx.save();
      ctx.drawImage(sourceVideo, 0, 0, width, height);
      ctx.restore();
      return;
    }

    if (this.selfieSegmentation && this.latestSegMask) {
      ctx.save();
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(this.latestSegMask, 0, 0, width, height);
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(sourceVideo, 0, 0, width, height);

      ctx.globalCompositeOperation = 'destination-over';
      if (presetId === 'blur') {
        ctx.filter = 'blur(14px)';
        ctx.drawImage(sourceVideo, -16, -16, width + 32, height + 32);
        ctx.filter = 'none';
      } else {
        const bgCanvas = this.getVirtualBgSceneCanvas(presetId, width, height);
        ctx.drawImage(bgCanvas, 0, 0, width, height);
      }
      ctx.restore();
    } else {
      ctx.save();
      if (presetId === 'blur') {
        ctx.filter = 'blur(4px)';
        ctx.drawImage(sourceVideo, 0, 0, width, height);
        ctx.filter = 'none';
      } else {
        const bgCanvas = this.getVirtualBgSceneCanvas(presetId, width, height);
        ctx.drawImage(bgCanvas, 0, 0, width, height);
        ctx.globalAlpha = 0.88;
        ctx.drawImage(sourceVideo, width * 0.12, height * 0.06, width * 0.76, height * 0.88);
      }
      ctx.restore();
    }
  },

  startBgPreviewLoop() {
    this.stopBgPreviewLoop();
    const previewCanvas = document.getElementById('vroom-bg-preview-canvas');
    if (!previewCanvas) return;
    const ctx = previewCanvas.getContext('2d');
    const sourceVideo = this.ensureBgSourceVideo();
    let lastSegAt = 0;

    const tick = async () => {
      if (!this.isBgDrawerOpen) return;
      const now = performance.now();
      if (sourceVideo && sourceVideo.readyState >= 2 && this.selfieSegmentation && this.selectedBgPreset !== 'none' && now - lastSegAt >= 60) {
        lastSegAt = now;
        try { await this.selfieSegmentation.send({ image: sourceVideo }); } catch (e) {}
      }
      this.compositeBgFrame(ctx, previewCanvas.width, previewCanvas.height, this.selectedBgPreset || 'none', sourceVideo);
      this.bgPreviewRaf = requestAnimationFrame(tick);
    };
    this.bgPreviewRaf = requestAnimationFrame(tick);
  },

  stopBgPreviewLoop() {
    if (this.bgPreviewRaf) {
      cancelAnimationFrame(this.bgPreviewRaf);
      this.bgPreviewRaf = null;
    }
  },

  async replaceOutgoingVideoTrack(newVideoTrack) {
    if (!newVideoTrack) return;
    const displayStream = new MediaStream([newVideoTrack]);
    if (this.rawCameraStream) {
      this.rawCameraStream.getAudioTracks().forEach(t => displayStream.addTrack(t));
    }
    this.localStream = displayStream;
    this.syncLocalVideoVisibility();
    if (this.peerConnection) {
      const sender = (this.cameraTransceiver?.sender && this.peerConnection.getSenders().includes(this.cameraTransceiver.sender))
        ? this.cameraTransceiver.sender
        : (this.cameraSender && this.peerConnection.getSenders().includes(this.cameraSender))
          ? this.cameraSender
          : this.peerConnection.getSenders().find(s => s !== this.screenSender && s !== this.audioSender);
      if (sender) {
        try {
          await sender.replaceTrack(newVideoTrack);
          this.cameraSender = sender;
        } catch (e) {
          console.warn('Could not replace outgoing camera track:', e);
        }
      } else {
        try {
          this.cameraSender = this.peerConnection.addTrack(newVideoTrack, this.localStream);
          await this.renegotiateOffer();
        } catch (e) {}
      }
    }
  },

  async applySelectedBgEffect() {
    const preset = this.selectedBgPreset || 'none';
    this.appliedBgPreset = preset;

    if (preset === 'none') {
      await this.removeBackgroundEffect();
      return;
    }

    await this.ensureSelfieSegmentation();
    this.startBgVideoProcessing(preset);
    const label = this.BG_LABELS[preset] || 'Background Effect';
    showToast(`Applied ${label} to your camera feed.`, 'success');
  },

  startBgVideoProcessing(presetId) {
    this.stopBgVideoProcessing();
    const sourceVideo = this.ensureBgSourceVideo();
    if (!sourceVideo) {
      showToast('Camera stream is not active.', 'warning');
      return;
    }

    if (!this.bgOutputCanvas) {
      this.bgOutputCanvas = document.createElement('canvas');
    }
    const vw = sourceVideo.videoWidth || 640;
    const vh = sourceVideo.videoHeight || 360;
    this.bgOutputCanvas.width = vw > 640 ? 640 : vw;
    this.bgOutputCanvas.height = Math.round(this.bgOutputCanvas.width * (vh / vw)) || 360;
    const ctx = this.bgOutputCanvas.getContext('2d');
    const capturedStream = this.bgOutputCanvas.captureStream(24);
    this.bgProcessedStream = capturedStream;
    const processedTrack = capturedStream.getVideoTracks()[0];
    this.replaceOutgoingVideoTrack(processedTrack);
    let lastSegAt = 0;

    const processFrame = async () => {
      if (this.appliedBgPreset === 'none') return;
      const now = performance.now();
      if (sourceVideo.readyState >= 2 && this.selfieSegmentation && now - lastSegAt >= 60) {
        lastSegAt = now;
        try { await this.selfieSegmentation.send({ image: sourceVideo }); } catch (e) {}
      }
      this.compositeBgFrame(ctx, this.bgOutputCanvas.width, this.bgOutputCanvas.height, this.appliedBgPreset, sourceVideo);
      this.bgProcessRaf = requestAnimationFrame(processFrame);
    };
    this.bgProcessRaf = requestAnimationFrame(processFrame);
  },

  stopBgVideoProcessing() {
    if (this.bgProcessRaf) {
      cancelAnimationFrame(this.bgProcessRaf);
      this.bgProcessRaf = null;
    }
    if (this.bgProcessedStream) {
      this.bgProcessedStream.getTracks().forEach(t => t.stop());
      this.bgProcessedStream = null;
    }
  },

  async removeBackgroundEffect() {
    this.stopBgVideoProcessing();
    this.selectedBgPreset = 'none';
    this.appliedBgPreset = 'none';
    this.updateBgOptionSelectionUI();
    if (this.rawCameraStream) {
      const rawVideoTrack = this.rawCameraStream.getVideoTracks()[0];
      if (rawVideoTrack) {
        rawVideoTrack.enabled = !this.isVideoOff;
        await this.replaceOutgoingVideoTrack(rawVideoTrack);
      }
    }
    showToast('Background effect removed. Using Original Background.', 'info');
  }
};

window.VirtualRoom = VirtualRoom;
