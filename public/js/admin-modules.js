/**
 * AVIORA EDUCATION - EXTENDED ADMIN SIDEBAR MODULES (10 MODULES)
 * + STUDENT CERTIFICATIONS ACCESS & WEBSITE SETUP / PLANS SYNC
 * Matches existing Aviora Cream/White/Gold design system and strict RBAC.
 */

const AdminModules = {
  state: {
    msgFilter: 'all',
    msgSearch: '',
    activePeerId: null,
    activePeer: null,
    activeMessages: [],
    msgPollTimer: null,
    _lastThreadSig: '',
    _lastConvSig: '',
    _isSyncingMsgs: false,
    _queuedStreamSync: false,
    pendingAttachment: null,
    setupConfig: null,
    empSearch: '',
    empStatus: 'all',
    empRole: 'all',
    studentSearch: '',
    studentStatus: 'all',
    studentSubStatus: 'all',
    studentDateFrom: '',
    studentDateTo: '',
    certStatus: 'all',
    certSearch: '',
    inqStatus: 'all',
    inqCategory: 'all',
    inqPriority: 'all',
    inqSearch: '',
    finStatus: 'all',
    finSearch: '',
    finDateFrom: '',
    finDateTo: '',
    finTab: 'all',
    achTab: 'list',
    achStatus: 'all',
    achCategory: 'all',
    achSearch: '',
    subTab: 'monitoring',
    subStatus: 'all',
    subSearch: ''
  },

  esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  api(endpoint, opts = {}) {
    return apiRequest(endpoint, opts);
  },

  fmtDate(val, withTime = false) {
    if (!val) return '-';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val);
    return withTime
      ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
      : d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  },

  fmtMoney(val, symbol = '$') {
    return `${symbol}${Number(val || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  },

  async downloadAuthenticatedFile(url, filename) {
    try {
      const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename || 'aviora-download';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
    } catch (err) {
      if (typeof showToast === 'function') showToast(err.message || 'Download failed.', 'error');
    }
  },

  openModal(title, bodyHtml, width = '720px') {
    let root = document.getElementById('admin-modules-modal-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'admin-modules-modal-root';
      document.body.appendChild(root);
    }
    root.innerHTML = `
      <div class="modal-overlay active" id="admin-mod-dynamic-modal" style="z-index: 9999;" onclick="if(event.target===this)AdminModules.closeModal()">
        <div class="modal-card" style="max-width: ${width}; width: 95%; max-height: 90vh; display: flex; flex-direction: column;">
          <div class="modal-header">
            <h3 class="modal-title text-gold" style="margin: 0;">${this.esc(title)}</h3>
            <button type="button" class="modal-close-btn" onclick="AdminModules.closeModal()">✕</button>
          </div>
          <div class="modal-body" style="overflow-y: auto; max-height: 76vh; padding: 1.35rem;">
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;
    document.body.style.overflow = 'hidden';
  },

  closeModal() {
    const root = document.getElementById('admin-modules-modal-root');
    if (root) root.innerHTML = '';
    document.body.style.overflow = '';
  },

  applyEmployeeSidebarRestrictions(user) {
    if (!user) return;
    const navItems = document.querySelectorAll('#view-admin-portal .admin-nav-item[data-section]');
    const badgeEl = document.querySelector('#view-admin-portal .admin-sidebar-header .badge-gold');
    if (user.role === 'admin') {
      if (badgeEl) badgeEl.textContent = 'Administrator';
      navItems.forEach(el => { el.style.display = 'flex'; });
      return;
    }
    if (user.role === 'employee') {
      if (badgeEl) badgeEl.textContent = user.employee_profile?.department || 'Staff';
      const perms = Array.isArray(user.employee_profile?.permissions) ? user.employee_profile.permissions : [];
      navItems.forEach(el => {
        const sec = el.dataset.section;
        if (perms.includes('all') || perms.includes(sec)) {
          el.style.display = 'flex';
        } else {
          el.style.display = 'none';
        }
      });
    }
  },

  // ==========================================================
  // MODULE 1: CENTRALIZED MESSAGING (Students, Tutors, Employees)
  // ==========================================================
  async loadMessagesModule() {
    const panel = document.getElementById('admin-panel-messages');
    if (!panel) return;
    try {
      const data = await API.getAdminMessageConversations(this.state.msgFilter, this.state.msgSearch);
      const counts = data.counts || {};
      const badge = document.getElementById('admin-messages-badge');
      if (badge) {
        badge.textContent = counts.unreadTotal || 0;
        badge.style.display = (counts.unreadTotal > 0) ? 'inline-block' : 'none';
      }

      if (!this.state.activePeerId && data.conversations && data.conversations.length > 0) {
        this.state.activePeerId = data.conversations[0].peer_id;
      }

      const roleFilters = [
        ['all', `All (${counts.all || 0})`],
        ['student', `Students (${counts.student || 0})`],
        ['tutor', `Tutors (${counts.tutor || 0})`],
        ['employee', `Employees (${counts.employee || 0})`],
        ['archived', `Archived (${counts.archived || 0})`]
      ];
      this.state._lastConvSig = this.buildConvSignature(data.conversations || [], counts);

      panel.innerHTML = `
        <div class="admin-filter-row">
          ${roleFilters.map(([k, lbl]) => `
            <button type="button" data-msg-filter="${k}" class="btn btn-sm ${this.state.msgFilter === k ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.setMsgFilter('${k}')">${lbl}</button>
          `).join('')}
          <button type="button" class="btn btn-secondary btn-sm" style="margin-left: auto;" onclick="AdminModules.loadMessagesModule()">↻ Refresh Inbox</button>
        </div>

        <div class="admin-msg-split">
          <div class="admin-msg-list-col">
            <div style="padding: 0.75rem; border-bottom: 1px solid var(--border-light);">
              <input type="text" id="admin-msg-search-input" class="form-control" placeholder="Search name, role, or keyword..." value="${this.esc(this.state.msgSearch)}" oninput="AdminModules.onMsgSearchInput(this.value)" />
            </div>
            <div class="admin-msg-list-scroll" id="admin-msg-conversations-list">
              ${this.renderConversationListHtml(data.conversations || [])}
            </div>
          </div>
          <div class="admin-msg-chat-col" id="admin-msg-thread-pane">
            <div style="padding: 3rem 1.5rem; text-align: center; color: var(--text-secondary);">Select a conversation to view history and reply.</div>
          </div>
        </div>
      `;

      if (this.state.activePeerId) {
        await this.openMessageThread(this.state.activePeerId, false);
      }
      this.startMessagePolling();
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color: var(--danger);">Error loading messages: ${this.esc(err.message)}</p></div>`;
    }
  },

  buildConvSignature(list, counts) {
    const c = counts || {};
    const cntKey = `${c.unreadTotal || 0}|${c.all || 0}|${c.student || 0}|${c.tutor || 0}|${c.employee || 0}|${c.archived || 0}`;
    const rowsKey = (list || []).map(x => `${x.peer_id}:${x.unread_count || 0}:${x.is_online ? 1 : 0}:${x.last_message_status || ''}:${(x.last_message || '').length}`).join(',');
    return `${cntKey}::${this.state.activePeerId || ''}::${rowsKey}`;
  },

  buildThreadSignature(peer, msgs) {
    const p = peer || {};
    const mKey = (msgs || []).map(m => `${m.id}:${m.display_status || ''}:${m.is_read ? 1 : 0}:${(m.content || '').length}`).join(',');
    return `${p.id || ''}|${p.is_online ? 1 : 0}|${p.is_archived ? 1 : 0}|${mKey}`;
  },

  renderMessagesListHtml(msgs, peer) {
    if (!msgs || msgs.length === 0) {
      return `<div style="text-align: center; color: var(--text-secondary); margin: auto; font-size: 0.7766rem;">No messages yet with ${this.esc(peer?.name || 'this user')}. Send a message below to begin.</div>`;
    }
    const deduped = [];
    const seenIds = new Set();
    const seenKeys = new Set();
    for (const item of msgs) {
      const idStr = item?.id !== undefined && item?.id !== null ? String(item.id) : '';
      if (idStr && seenIds.has(idStr)) continue;
      const tKey = item?.created_at ? String(item.created_at).slice(0, 19) : '';
      const cKey = `${item?.is_from_admin ? '1' : '0'}|${String(item?.content || '').trim()}|${String(item?.attachment_url || '')}|${tKey}`;
      if (tKey && seenKeys.has(cKey)) continue;
      if (idStr) seenIds.add(idStr);
      if (tKey) seenKeys.add(cKey);
      deduped.push(item);
    }
    return deduped.map(m => {
      const attHtml = m.attachment_url ? (
        /\.(png|jpg|jpeg|gif|webp)$/i.test(m.attachment_url)
          ? `<div style="margin-top:0.45rem;"><img src="${this.esc(m.attachment_url)}" alt="${this.esc(m.attachment_name || 'Attachment')}" style="max-width:220px; border-radius:8px; display:block;" /></div>`
          : `<div style="margin-top:0.4rem;"><a href="${this.esc(m.attachment_url)}" target="_blank" style="color:inherit;text-decoration:underline;font-weight:700;">📎 ${this.esc(m.attachment_name || 'Download Attachment')}</a></div>`
      ) : '';
      return `
        <div class="admin-msg-bubble-row ${m.is_from_admin ? 'from-admin' : 'from-peer'}">
          <div class="admin-msg-bubble">
            ${m.subject && m.subject !== 'Direct Message from Aviora Administration' ? `<div style="font-size:0.6366rem;font-weight:700;opacity:0.85;margin-bottom:0.2rem;">${this.esc(m.subject)}</div>` : ''}
            <div>${this.esc(m.content || '')}</div>
            ${attHtml}
          </div>
          <div style="font-size: 0.6233rem; color: var(--text-secondary); margin-top: 0.2rem; display: flex; gap: 0.45rem;">
            <span>${this.esc(m.sender_display_name || '')}</span>
            <span>•</span>
            <span>${this.fmtDate(m.created_at, true)}</span>
            ${m.is_from_admin ? `<span>• <strong>${this.esc(m.display_status || 'Sent')}</strong></span>` : ''}
          </div>
        </div>
      `;
    }).join('');
  },

  startMessagePolling() {
    this.stopMessagePolling();
    this.state.msgPollTimer = setInterval(() => {
      const portal = document.getElementById('view-admin-portal');
      const panel = document.getElementById('admin-panel-messages');
      if (!portal || (!portal.classList.contains('active') && getComputedStyle(portal).display === 'none')) return;
      if (!panel || panel.style.display === 'none') return;
      if (document.visibilityState === 'hidden') return;
      const sseActive = typeof Auth !== 'undefined' && Auth.realtimeMsgSource && Auth.realtimeMsgSource.readyState === EventSource.OPEN && !Auth._sseDisabledServerless;
      if (sseActive) return;
      this.syncMessagesRealtime(false);
    }, 3000);
  },

  stopMessagePolling() {
    if (this.state.msgPollTimer) {
      clearInterval(this.state.msgPollTimer);
      this.state.msgPollTimer = null;
    }
  },

  async syncMessagesRealtime(fromStream = false) {
    const panel = document.getElementById('admin-panel-messages');
    if (!panel || panel.style.display === 'none') return;
    if (this.state._isSyncingMsgs) {
      if (fromStream) this.state._queuedStreamSync = true;
      return;
    }
    this.state._isSyncingMsgs = true;
    const syncStartThreadSeq = this.state._threadSeq || 0;
    try {
      const peerId = this.state.activePeerId;
      const [convData, threadData] = await Promise.all([
        API.getAdminMessageConversations(this.state.msgFilter, this.state.msgSearch),
        peerId ? API.getAdminMessageThread(peerId, true) : Promise.resolve(null)
      ]);

      if (convData) {
        const counts = convData.counts || {};
        const badge = document.getElementById('admin-messages-badge');
        if (badge) {
          badge.textContent = counts.unreadTotal || 0;
          badge.style.display = (counts.unreadTotal > 0) ? 'inline-block' : 'none';
        }
        const labelMap = {
          all: `All (${counts.all || 0})`,
          student: `Students (${counts.student || 0})`,
          tutor: `Tutors (${counts.tutor || 0})`,
          employee: `Employees (${counts.employee || 0})`,
          archived: `Archived (${counts.archived || 0})`
        };
        Object.entries(labelMap).forEach(([k, txt]) => {
          const btn = panel.querySelector(`[data-msg-filter="${k}"]`);
          if (btn && btn.textContent !== txt) btn.textContent = txt;
        });

        const nextConvSig = this.buildConvSignature(convData.conversations || [], counts);
        if (nextConvSig !== this.state._lastConvSig) {
          this.state._lastConvSig = nextConvSig;
          const listBox = document.getElementById('admin-msg-conversations-list');
          if (listBox) {
            const prevTop = listBox.scrollTop;
            listBox.innerHTML = this.renderConversationListHtml(convData.conversations || []);
            listBox.scrollTop = prevTop;
          }
        }

        if (!this.state.activePeerId && convData.conversations && convData.conversations.length > 0) {
          this.state.activePeerId = convData.conversations[0].peer_id;
          await this.openMessageThread(this.state.activePeerId, true);
        }
      }

      if (threadData && Number(threadData.peer?.id) === Number(this.state.activePeerId) && (this.state._threadSeq || 0) === syncStartThreadSeq) {
        const peer = threadData.peer || {};
        const serverMsgs = threadData.messages || [];
        const preservedMsgs = (this.state.activeMessages || []).filter(m => {
          const isTemp = Number(m.id) < 0;
          const isRecentConfirmed = Number(m.id) > 0 && m._confirmedAt && (Date.now() - m._confirmedAt < 15000);
          if (!isTemp && !isRecentConfirmed) return false;
          return !serverMsgs.some(sm =>
            (Number(m.id) > 0 && Number(sm.id) === Number(m.id)) ||
            (sm.is_from_admin && (sm.content || '') === (m.content || '') && (sm.attachment_url || null) === (m.attachment_url || null))
          );
        });
        const merged = [...serverMsgs, ...preservedMsgs];

        const presEl = document.getElementById('admin-msg-peer-presence');
        if (presEl) {
          presEl.innerHTML = peer.is_online ? '• <span style="color:#10B981;font-weight:700;">Online</span>' : '';
        }

        const prevLen = (this.state.activeMessages || []).length;
        const nextThreadSig = this.buildThreadSignature(peer, merged);
        if (nextThreadSig !== this.state._lastThreadSig) {
          const scroller = document.getElementById('admin-msg-chat-scroll');
          const wasNearBottom = !scroller || (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 110);
          this.state.activePeer = peer;
          this.state.activeMessages = merged;
          this.state._lastThreadSig = nextThreadSig;
          if (scroller) {
            scroller.innerHTML = this.renderMessagesListHtml(merged, peer);
            if (wasNearBottom || merged.length > prevLen) {
              scroller.scrollTop = scroller.scrollHeight;
            }
          }
        }
      }
    } catch (e) {
    } finally {
      this.state._isSyncingMsgs = false;
      if (this.state._queuedStreamSync) {
        this.state._queuedStreamSync = false;
        this.syncMessagesRealtime(true);
      }
    }
  },

  async handleRealtimeMessageEvent(ev) {
    if (!ev || typeof Auth === 'undefined' || !Auth.currentUser) return;
    if (!['message_new', 'messages_delivered', 'messages_read', 'presence_update'].includes(ev.type)) return;
    const role = Auth.currentUser.role;
    if (role !== 'admin' && role !== 'employee') return;

    const panel = document.getElementById('admin-panel-messages');
    const isMsgsVisible = !!(panel && panel.style.display !== 'none');
    if (isMsgsVisible) {
      if (ev.type === 'message_new' && ev.message && this.state.activePeerId) {
        const peerId = Number(this.state.activePeerId);
        if (Number(ev.sender_id) === peerId || Number(ev.receiver_id) === peerId) {
          const msgs = Array.isArray(this.state.activeMessages) ? [...this.state.activeMessages] : [];
          if (!msgs.some(m => String(m.id) === String(ev.message.id))) {
            const incomingObj = {
              ...ev.message,
              _confirmedAt: Date.now(),
              is_from_admin: Number(ev.message.sender_id) !== peerId,
              display_status: Number(ev.message.is_read) === 1 ? 'Read' : (ev.message.status === 'delivered' ? 'Delivered' : 'Sent')
            };
            const tempIdx = msgs.findIndex(m => Number(m.id) < 0 && (m.content || '') === (incomingObj.content || ''));
            if (tempIdx >= 0) {
              msgs[tempIdx] = incomingObj;
            } else {
              msgs.push(incomingObj);
            }
            this.state._threadSeq = (this.state._threadSeq || 0) + 1;
            this.state.activeMessages = msgs;
            const peer = this.state.activePeer || { id: peerId, name: 'Recipient' };
            this.state._lastThreadSig = this.buildThreadSignature(peer, msgs);
            const scroller = document.getElementById('admin-msg-chat-scroll');
            if (scroller) {
              scroller.innerHTML = this.renderMessagesListHtml(msgs, peer);
              scroller.scrollTop = scroller.scrollHeight;
            }
          }
          return;
        }
      }
      this.syncMessagesRealtime(true);
    } else {
      try {
        const convData = await API.getAdminMessageConversations('all', '');
        const badge = document.getElementById('admin-messages-badge');
        if (badge && convData?.counts) {
          badge.textContent = convData.counts.unreadTotal || 0;
          badge.style.display = (convData.counts.unreadTotal > 0) ? 'inline-block' : 'none';
        }
      } catch (_) {}
    }

    if (ev.type === 'message_new' && Number(ev.sender_id) !== Number(Auth.currentUser.id)) {
      const viewingSamePeer = isMsgsVisible && Number(this.state.activePeerId) === Number(ev.sender_id);
      if (!viewingSamePeer && typeof showToast === 'function') {
        const senderLabel = ev.message?.senderName || ev.message?.sender_name || 'a user';
        showToast(`New message from ${senderLabel}`, 'info');
      }
    }
  },

  renderConversationListHtml(list) {
    if (!list || list.length === 0) {
      return `<div style="padding: 2rem 1rem; text-align: center; font-size: 0.7666rem; color: var(--text-secondary);">No matching conversations found.</div>`;
    }
    return list.map(c => {
      const isActive = Number(this.state.activePeerId) === Number(c.peer_id);
      const roleColor = c.role === 'student' ? '#2563EB' : (c.role === 'tutor' ? '#7A4F05' : '#059669');
      const roleBg = c.role === 'student' ? 'rgba(37,99,235,0.12)' : (c.role === 'tutor' ? 'rgba(198,138,40,0.16)' : 'rgba(5,150,105,0.12)');
      return `
        <div class="admin-msg-thread-item ${isActive ? 'active' : ''}" onclick="AdminModules.openMessageThread(${c.peer_id}, true)">
          <img src="${this.esc(c.avatar_url || '/assets/favicon.png')}" style="width: 38px; height: 38px; border-radius: 50%; object-fit: cover; flex-shrink: 0;" />
          <div style="min-width: 0; flex: 1;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.35rem;">
              <strong style="font-size: 0.7766rem; color: var(--charcoal-950); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${this.esc(c.name)}</strong>
              ${c.unread_count > 0 ? `<span class="badge-gold" style="font-size: 0.6233rem; padding: 0.1rem 0.45rem; background: var(--gold-600); color: #fff;">${c.unread_count}</span>` : ''}
            </div>
            <div style="display: flex; align-items: center; gap: 0.4rem; margin: 0.15rem 0;">
              <span style="font-size: 0.6233rem; font-weight: 700; text-transform: uppercase; padding: 0.08rem 0.4rem; border-radius: 4px; background: ${roleBg}; color: ${roleColor};">${this.esc(c.role)}</span>
              ${c.is_online ? `<span style="font-size: 0.6233rem; color: #10B981; font-weight: 700;">● Online</span>` : ''}
              ${c.last_message_status ? `<span style="font-size: 0.6233rem; color: var(--text-secondary);">• ${this.esc(c.last_message_status)}</span>` : ''}
            </div>
            <div style="font-size: 0.6766rem; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${c.last_message ? this.esc(c.last_message) : '<em>Start a new message thread</em>'}
            </div>
          </div>
        </div>
      `;
    }).join('');
  },

  setMsgFilter(filter) {
    this.state.msgFilter = filter;
    this.state.activePeerId = null;
    this.loadMessagesModule();
  },

  onMsgSearchInput(val) {
    this.state.msgSearch = val;
    clearTimeout(this._msgSearchTimer);
    this._msgSearchTimer = setTimeout(() => this.loadMessagesModule(), 250);
  },

  async openMessageThread(peerId, refreshList = false) {
    this.state.activePeerId = peerId;
    const openSeq = (this.state._threadOpenSeq = (this.state._threadOpenSeq || 0) + 1);
    const pane = document.getElementById('admin-msg-thread-pane');
    if (!pane) return;
    try {
      const data = await API.getAdminMessageThread(peerId, true);
      if (openSeq !== this.state._threadOpenSeq || Number(this.state.activePeerId) !== Number(peerId)) return;
      const peer = data.peer || {};
      const msgs = data.messages || [];
      this.state.activePeer = peer;
      this.state.activeMessages = msgs;
      this.state._lastThreadSig = this.buildThreadSignature(peer, msgs);

      if (refreshList) {
        document.querySelectorAll('.admin-msg-thread-item').forEach(el => {
          el.classList.toggle('active', el.getAttribute('onclick')?.includes(`(${peerId},`));
        });
      }

      pane.innerHTML = `
        <div style="padding: 0.8rem 1.05rem; border-bottom: 1px solid var(--border-light); display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; flex-wrap: wrap; flex-shrink: 0;">
          <div style="display: flex; align-items: center; gap: 0.75rem;">
            <img src="${this.esc(peer.avatar_url || '/assets/favicon.png')}" style="width: 38px; height: 38px; border-radius: 50%; object-fit: cover;" />
            <div>
              <strong style="font-size: 0.8366rem; color: var(--charcoal-950);">${this.esc(peer.name)}</strong>
              <div style="font-size: 0.6566rem; color: var(--text-secondary);">
                ${this.esc((peer.role || '').toUpperCase())} • ${this.esc(peer.email)} <span id="admin-msg-peer-presence">${peer.is_online ? '• <span style="color:#10B981;font-weight:700;">Online</span>' : ''}</span>
              </div>
            </div>
          </div>
          <div style="display: flex; gap: 0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.toggleArchiveConversation(${peer.id}, ${!peer.is_archived})">
              ${peer.is_archived ? 'Restore Conversation' : 'Archive Conversation'}
            </button>
          </div>
        </div>

        <div class="admin-msg-chat-body" id="admin-msg-chat-scroll">
          ${this.renderMessagesListHtml(msgs, peer)}
        </div>

        <form id="admin-msg-form" class="admin-msg-composer-form" onsubmit="AdminModules.sendDirectMessage(event, ${peer.id})" style="padding: 0.75rem 1rem; border-top: 1px solid var(--border-light); background: var(--bg-surface); flex-shrink: 0;">
          <div id="admin-msg-att-preview" style="margin-bottom: 0.35rem;"></div>
          <div style="display: flex; gap: 0.5rem; align-items: flex-end;">
            <label class="btn btn-secondary btn-sm" style="cursor: pointer; white-space: nowrap; height: 40px; display: inline-flex; align-items: center;" title="Attach File">
              📎 Attach
              <input type="file" style="display: none;" onchange="AdminModules.handleMessageAttachment(this)" />
            </label>
            <textarea id="admin-msg-composer" class="form-control" rows="2" placeholder="Write a message or reply to ${this.esc(peer.name)}..." onkeydown="if(event.key==='Enter' && !event.shiftKey){ event.preventDefault(); AdminModules.sendDirectMessage(event, ${peer.id}); }" style="flex: 1; resize: none; min-height: 44px;"></textarea>
            <button type="submit" class="btn btn-primary btn-sm" style="height: 44px; padding: 0 1.25rem; white-space: nowrap;">Send →</button>
          </div>
        </form>
      `;

      const scroller = document.getElementById('admin-msg-chat-scroll');
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
      this.renderPendingAttachmentChip();
      if (refreshList) {
        const composer = document.getElementById('admin-msg-composer');
        if (composer) composer.focus();
      }
      this.syncMessagesRealtime(false);
    } catch (err) {
      pane.innerHTML = `<div style="padding: 2rem; color: var(--danger);">Failed to open conversation: ${this.esc(err.message)}</div>`;
    }
  },

  async handleMessageAttachment(input) {
    const file = input?.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
      const res = await fetch('/api/messages/upload', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      this.state.pendingAttachment = data;
      this.renderPendingAttachmentChip();
    } catch (err) {
      showToast(err.message || 'Attachment upload failed.', 'error');
    }
  },

  renderPendingAttachmentChip() {
    const box = document.getElementById('admin-msg-att-preview');
    if (!box) return;
    const att = this.state.pendingAttachment;
    if (!att) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `<span class="admin-tag-chip">📎 ${this.esc(att.fileName)} <button type="button" onclick="AdminModules.state.pendingAttachment=null;AdminModules.renderPendingAttachmentChip()">✕</button></span>`;
  },

  async sendDirectMessage(e, peerId) {
    if (e) e.preventDefault();
    if (this.state._sendingDirectMsg) return;
    const input = document.getElementById('admin-msg-composer');
    const text = input ? input.value.trim() : '';
    const att = this.state.pendingAttachment;
    if (!text && !att) {
      showToast('Please enter a message or attach a file.', 'warning');
      return;
    }
    this.state._sendingDirectMsg = true;

    // Clear composer immediately for instant responsiveness
    if (input) {
      input.value = '';
      input.focus();
    }
    this.state.pendingAttachment = null;
    this.renderPendingAttachmentChip();

    const tempId = -Date.now();
    const peer = this.state.activePeer || { id: peerId, name: 'Recipient', is_online: false };
    const senderName = (typeof Auth !== 'undefined' && Auth.currentUser?.name) ? Auth.currentUser.name : 'Aviora Administrator';
    const optimisticMsg = {
      id: tempId,
      sender_id: (typeof Auth !== 'undefined' && Auth.currentUser?.id) ? Auth.currentUser.id : null,
      receiver_id: peerId,
      subject: 'Direct Message from Aviora Administration',
      content: text || (att?.fileName ? `Attachment: ${att.fileName}` : ''),
      attachment_url: att?.fileUrl || null,
      attachment_name: att?.fileName || null,
      attachment_type: att?.fileType || null,
      attachment_size: att?.fileSize || null,
      created_at: new Date().toISOString(),
      is_from_admin: true,
      display_status: peer.is_online ? 'Delivered' : 'Sent',
      sender_display_name: senderName
    };

    const currentMsgs = Array.isArray(this.state.activeMessages) ? [...this.state.activeMessages] : [];
    currentMsgs.push(optimisticMsg);
    this.state._threadSeq = (this.state._threadSeq || 0) + 1;
    this.state.activeMessages = currentMsgs;
    this.state._lastThreadSig = this.buildThreadSignature(peer, currentMsgs);
    const scroller = document.getElementById('admin-msg-chat-scroll');
    if (scroller) {
      scroller.innerHTML = this.renderMessagesListHtml(currentMsgs, peer);
      scroller.scrollTop = scroller.scrollHeight;
    }

    try {
      const res = await API.sendAdminDirectMessage({
        receiver_id: peerId,
        content: text,
        attachment_url: att?.fileUrl || null,
        attachment_name: att?.fileName || null,
        attachment_type: att?.fileType || null,
        attachment_size: att?.fileSize || null
      });
      if (res && res.message) {
        this.state._threadSeq = (this.state._threadSeq || 0) + 1;
        this.state.activeMessages = (this.state.activeMessages || []).map(m =>
          m.id === tempId ? { ...res.message, _confirmedAt: Date.now(), sender_display_name: senderName } : m
        );
      }
      await this.syncMessagesRealtime(true);
    } catch (err) {
      this.state.activeMessages = (this.state.activeMessages || []).filter(m => m.id !== tempId);
      if (input && !input.value) input.value = text;
      const errScroller = document.getElementById('admin-msg-chat-scroll');
      if (errScroller) {
        errScroller.innerHTML = this.renderMessagesListHtml(this.state.activeMessages, peer);
      }
      showToast(err.message || 'Failed to send message.', 'error');
    } finally {
      this.state._sendingDirectMsg = false;
    }
  },

  async toggleArchiveConversation(peerId, archived) {
    try {
      const res = await API.archiveAdminConversation(peerId, archived);
      showToast(res.message, 'success');
      this.state.activePeerId = null;
      await this.loadMessagesModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  // ==========================================================
  // MODULE 2: AVIORA SET-UP
  // ==========================================================
  async loadSetupModule() {
    const panel = document.getElementById('admin-panel-setup');
    if (!panel) return;
    try {
      const data = await API.getAdminSetup();
      const s = JSON.parse(JSON.stringify(data.setup || {}));
      this.state.setupConfig = s;
      this.state.setupHistory = data.history || [];
      try {
        const tierData = await apiRequest('/admin/academic-tiers');
        this.state.academicTiers = Array.isArray(tierData?.tiers) ? tierData.tiers : [];
      } catch (e) {
        this.state.academicTiers = [];
      }
      this.renderSetupPanel();
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color: var(--danger);">Error loading Aviora Set-up: ${this.esc(err.message)}</p></div>`;
    }
  },

  renderSetupPanel() {
    const panel = document.getElementById('admin-panel-setup');
    const s = this.state.setupConfig || {};
    if (!panel) return;

    const categoriesHtml = (s.learningCategories || []).map((cat, idx) => `
      <span class="admin-tag-chip">${this.esc(cat)} <button type="button" onclick="AdminModules.removeSetupListItem('learningCategories', ${idx})">✕</button></span>
    `).join('');

    const subjectsHtml = (s.subjects || []).map((sub, idx) => `
      <span class="admin-tag-chip">${this.esc(sub)} <button type="button" onclick="AdminModules.removeSetupListItem('subjects', ${idx})">✕</button></span>
    `).join('');

    panel.innerHTML = `
      <div class="admin-top-actions">
        <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.loadSetupModule()">Cancel</button>
        <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.previewSetupModal()">Preview Changes</button>
        <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.saveSetupConfig()">Save Configuration</button>
      </div>

      <div class="admin-module-grid-2" style="margin-bottom: 1.25rem;">
        <div class="admin-module-card">
          <h3>Website Identity &amp; Branding</h3>
          <div class="form-group" style="margin-bottom: 0.75rem;">
            <label class="form-label">Website Name</label>
            <input type="text" id="setup-siteName" class="form-control" value="${this.esc(s.siteName)}" />
          </div>
          <div class="form-group" style="margin-bottom: 0.75rem;">
            <label class="form-label">Platform Tagline</label>
            <input type="text" id="setup-tagline" class="form-control" value="${this.esc(s.tagline)}" />
          </div>
          <div class="form-group" style="margin-bottom: 0.75rem;">
            <label class="form-label">Platform Description (Footer / Overview)</label>
            <textarea id="setup-description" class="form-control" rows="3">${this.esc(s.description)}</textarea>
          </div>
          <div class="form-group" style="margin-bottom: 0.75rem;">
            <label class="form-label">Logo URL / Upload</label>
            <div style="display: flex; gap: 0.5rem; align-items: center;">
              <input type="text" id="setup-logoUrl" class="form-control" value="${this.esc(s.logoUrl)}" />
              <label class="btn btn-secondary btn-sm" style="cursor: pointer; white-space: nowrap;">Upload
                <input type="file" accept="image/*" style="display:none;" onchange="AdminModules.uploadSetupLogo(this)" />
              </label>
            </div>
          </div>
        </div>

        <div class="admin-module-card">
          <h3>Public Contact &amp; Announcements</h3>
          <div class="form-group" style="margin-bottom: 0.75rem;">
            <label class="form-label">Official Support Email</label>
            <input type="email" id="setup-contactEmail" class="form-control" value="${this.esc(s.contactEmail)}" />
          </div>
          <div class="form-group" style="margin-bottom: 0.75rem;">
            <label class="form-label">Public Support Phone &amp; Address</label>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem;">
              <input type="text" id="setup-supportPhone" class="form-control" value="${this.esc(s.supportPhone)}" placeholder="Phone" />
              <input type="text" id="setup-officeAddress" class="form-control" value="${this.esc(s.officeAddress)}" placeholder="Campus / Address" />
            </div>
          </div>
          <div class="form-group" style="margin-bottom: 0.75rem;">
            <label style="display: flex; align-items: center; gap: 0.5rem; font-weight: 700; cursor: pointer;">
              <input type="checkbox" id="setup-announcementEnabled" ${s.announcementEnabled ? 'checked' : ''} />
              Show Global Top Website Announcement Banner
            </label>
            <textarea id="setup-announcementText" class="form-control" rows="2" style="margin-top: 0.45rem;" placeholder="Enter public website announcement...">${this.esc(s.announcementText)}</textarea>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem;">
            <div>
              <label class="form-label">Default Currency</label>
              <select id="setup-defaultCurrency" class="form-control">
                ${['USD', 'PHP', 'CAD', 'EUR', 'GBP'].map(c => `<option value="${c}" ${s.defaultCurrency === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="form-label">Default Timezone</label>
              <input type="text" id="setup-defaultTimezone" class="form-control" value="${this.esc(s.defaultTimezone)}" />
            </div>
          </div>
        </div>
      </div>

      <div class="admin-module-grid-2" style="margin-bottom: 1.25rem;">
        <div class="admin-module-card">
          <h3>Available Subjects &amp; Learning Categories</h3>
          <div style="margin-bottom: 1rem;">
            <label class="form-label">Learning Categories</label>
            <div style="display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.5rem;">${categoriesHtml}</div>
            <div style="display: flex; gap: 0.45rem;">
              <input type="text" id="setup-new-category" class="form-control" placeholder="Add learning category..." />
              <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.addSetupListItem('learningCategories', 'setup-new-category')">+ Add</button>
            </div>
          </div>
          <div>
            <label class="form-label">Available Subjects (Shown in Footer Top Subjects)</label>
            <div style="display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.5rem;">${subjectsHtml}</div>
            <div style="display: flex; gap: 0.45rem;">
              <input type="text" id="setup-new-subject" class="form-control" placeholder="Add subject..." />
              <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.addSetupListItem('subjects', 'setup-new-subject')">+ Add</button>
            </div>
          </div>
        </div>

        <div class="admin-module-card">
          <h3>Platform Preferences &amp; Access Controls</h3>
          <div style="display: flex; flex-direction: column; gap: 0.65rem; font-size: 0.7966rem;">
            <label style="display: flex; align-items: center; gap: 0.55rem; cursor: pointer;">
              <input type="checkbox" id="setup-allowStudentSignup" ${s.allowStudentSignup !== false ? 'checked' : ''} />
              Allow Student / Parent Registrations
            </label>
            <label style="display: flex; align-items: center; gap: 0.55rem; cursor: pointer;">
              <input type="checkbox" id="setup-allowTutorSignup" ${s.allowTutorSignup !== false ? 'checked' : ''} />
              Allow Prospective Tutor Applications
            </label>
            <label style="display: flex; align-items: center; gap: 0.55rem; cursor: pointer;">
              <input type="checkbox" id="setup-trialEnabled" ${s.trialEnabled !== false ? 'checked' : ''} />
              Enable One-Time Trial Lessons Across Platform
            </label>
            <label style="display: flex; align-items: center; gap: 0.55rem; cursor: pointer; color: #B45309; font-weight: 700;">
              <input type="checkbox" id="setup-maintenanceMode" ${s.maintenanceMode ? 'checked' : ''} />
              Maintenance Mode Notice Active
            </label>
          </div>
          <div style="margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid var(--border-light); font-size: 0.7166rem; color: var(--text-secondary);">
            Last updated: <strong>${s.updated_at ? this.fmtDate(s.updated_at, true) : 'Default seeded configuration'}</strong>
          </div>
        </div>
      </div>

      <div class="admin-module-grid-2">
        <div class="admin-module-card">
          <h3>Terms &amp; Conditions Content</h3>
          <div class="form-group" style="margin-bottom: 0.55rem;">
            <label class="form-label">Terms Heading</label>
            <input type="text" id="setup-termsTitle" class="form-control" value="${this.esc(s.termsTitle)}" />
          </div>
          <textarea id="setup-termsContent" class="form-control" rows="7">${this.esc(s.termsContent)}</textarea>
        </div>
        <div class="admin-module-card">
          <h3>Privacy Policy Content</h3>
          <div class="form-group" style="margin-bottom: 0.55rem;">
            <label class="form-label">Privacy Heading</label>
            <input type="text" id="setup-privacyTitle" class="form-control" value="${this.esc(s.privacyTitle)}" />
          </div>
          <textarea id="setup-privacyContent" class="form-control" rows="7">${this.esc(s.privacyContent)}</textarea>
        </div>
      </div>

      <div class="admin-module-card" style="margin-top: 1.25rem;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.75rem;">
          <div>
            <h3 style="margin: 0;">Official Academic Rates &amp; Tier Standards</h3>
            <p style="font-size: 0.74rem; color: var(--text-secondary); margin: 0.2rem 0 0;">
              ${(this.state.academicTiers || []).length > 0
                ? 'Official tiers active on the public About page (demo content has been replaced).'
                : 'No official tiers configured yet — the public About page is currently showing labeled DEMO CONTENT.'}
            </p>
          </div>
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.75rem; margin-bottom: 1rem;">
          ${(this.state.academicTiers || []).map(t => `
            <div style="padding: 0.75rem; border: 1px solid rgba(198,138,40,0.28); border-radius: 8px; background: #FAF7F2;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem;">
                <span class="badge-gold" style="font-size: 0.62rem;">${this.esc(t.badge)}</span>
                <button type="button" class="btn btn-sm" style="background: #FEF2F2; color: #B91C1C; border: 1px solid #FECACA; padding: 0.15rem 0.45rem; font-size: 0.65rem;" onclick="AdminModules.deleteAcademicTier(${t.id})">Delete</button>
              </div>
              <div style="font-weight: 800; font-size: 0.9rem; margin-top: 0.35rem;">${this.esc(t.title)}</div>
              <div style="font-weight: 700; color: #9A6B16; font-size: 0.85rem;">$${Number(t.min_rate || 0)}${t.max_rate ? ' - $' + Number(t.max_rate) : '+'} / hr</div>
              <div style="font-size: 0.72rem; color: var(--text-secondary); margin-top: 0.25rem;">${this.esc(t.description || '')}</div>
            </div>
          `).join('')}
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.55rem; align-items: end; padding-top: 0.75rem; border-top: 1px solid var(--border-light);">
          <div>
            <label class="form-label">Tier Badge</label>
            <input type="text" id="tier-add-badge" class="form-control" placeholder="e.g. Foundational" />
          </div>
          <div>
            <label class="form-label">Tier Title *</label>
            <input type="text" id="tier-add-title" class="form-control" placeholder="e.g. Certified Mentors" />
          </div>
          <div>
            <label class="form-label">Min Rate (USD)</label>
            <input type="number" id="tier-add-min" class="form-control" min="0" step="0.5" placeholder="4" />
          </div>
          <div>
            <label class="form-label">Max Rate (USD)</label>
            <input type="number" id="tier-add-max" class="form-control" min="0" step="0.5" placeholder="25" />
          </div>
          <div>
            <label class="form-label">Description</label>
            <input type="text" id="tier-add-desc" class="form-control" placeholder="Short tier description..." />
          </div>
          <div>
            <label class="form-label">Features (comma-separated)</label>
            <input type="text" id="tier-add-features" class="form-control" placeholder="1-on-1 lessons, Progress reports" />
          </div>
          <div>
            <button type="button" class="btn btn-primary btn-sm" style="width: 100%;" onclick="AdminModules.addAcademicTier()">+ Add Official Tier</button>
          </div>
        </div>
      </div>
    `;
  },

  async addAcademicTier() {
    const title = document.getElementById('tier-add-title')?.value.trim();
    if (!title) {
      showToast('Tier Title is required.', 'warning');
      return;
    }
    try {
      await apiRequest('/admin/academic-tiers', {
        method: 'POST',
        body: {
          badge: document.getElementById('tier-add-badge')?.value.trim() || 'Official Tier',
          title,
          min_rate: document.getElementById('tier-add-min')?.value || 0,
          max_rate: document.getElementById('tier-add-max')?.value || null,
          description: document.getElementById('tier-add-desc')?.value.trim() || '',
          features: document.getElementById('tier-add-features')?.value.trim() || ''
        }
      });
      showToast('Official academic tier added! Demo content replaced.', 'success');
      await this.loadSetupModule();
      if (typeof window.refreshAcademicRateTiers === 'function') window.refreshAcademicRateTiers();
    } catch (err) {
      showToast(err.message || 'Failed to add academic tier.', 'error');
    }
  },

  async deleteAcademicTier(id) {
    try {
      await apiRequest(`/admin/academic-tiers/${id}`, { method: 'DELETE' });
      showToast('Academic tier removed.', 'info');
      await this.loadSetupModule();
      if (typeof window.refreshAcademicRateTiers === 'function') window.refreshAcademicRateTiers();
    } catch (err) {
      showToast(err.message || 'Failed to delete academic tier.', 'error');
    }
  },

  collectSetupFormPayload() {
    const s = this.state.setupConfig || {};
    return {
      siteName: document.getElementById('setup-siteName')?.value.trim() || s.siteName,
      tagline: document.getElementById('setup-tagline')?.value.trim() || '',
      description: document.getElementById('setup-description')?.value.trim() || '',
      logoUrl: document.getElementById('setup-logoUrl')?.value.trim() || s.logoUrl,
      contactEmail: document.getElementById('setup-contactEmail')?.value.trim() || '',
      supportPhone: document.getElementById('setup-supportPhone')?.value.trim() || '',
      officeAddress: document.getElementById('setup-officeAddress')?.value.trim() || '',
      announcementEnabled: Boolean(document.getElementById('setup-announcementEnabled')?.checked),
      announcementText: document.getElementById('setup-announcementText')?.value.trim() || '',
      defaultCurrency: document.getElementById('setup-defaultCurrency')?.value || 'USD',
      defaultTimezone: document.getElementById('setup-defaultTimezone')?.value.trim() || 'America/New_York',
      allowStudentSignup: Boolean(document.getElementById('setup-allowStudentSignup')?.checked),
      allowTutorSignup: Boolean(document.getElementById('setup-allowTutorSignup')?.checked),
      trialEnabled: Boolean(document.getElementById('setup-trialEnabled')?.checked),
      maintenanceMode: Boolean(document.getElementById('setup-maintenanceMode')?.checked),
      learningCategories: s.learningCategories || [],
      subjects: s.subjects || [],
      termsTitle: document.getElementById('setup-termsTitle')?.value.trim() || 'Aviora Education Terms of Service',
      termsContent: document.getElementById('setup-termsContent')?.value || '',
      privacyTitle: document.getElementById('setup-privacyTitle')?.value.trim() || 'Aviora Education Privacy Policy',
      privacyContent: document.getElementById('setup-privacyContent')?.value || ''
    };
  },

  addSetupListItem(field, inputId) {
    const input = document.getElementById(inputId);
    const val = input ? input.value.trim() : '';
    if (!val) return;
    this.state.setupConfig = { ...this.state.setupConfig, ...this.collectSetupFormPayload() };
    const arr = Array.isArray(this.state.setupConfig[field]) ? this.state.setupConfig[field] : [];
    if (!arr.includes(val)) arr.push(val);
    this.state.setupConfig[field] = arr;
    this.renderSetupPanel();
  },

  removeSetupListItem(field, idx) {
    this.state.setupConfig = { ...this.state.setupConfig, ...this.collectSetupFormPayload() };
    const arr = Array.isArray(this.state.setupConfig[field]) ? this.state.setupConfig[field] : [];
    arr.splice(idx, 1);
    this.state.setupConfig[field] = arr;
    this.renderSetupPanel();
  },

  async uploadSetupLogo(input) {
    const file = input?.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const res = await API.uploadAdminSetupLogo(fd);
      this.state.setupConfig.logoUrl = res.logoUrl;
      const el = document.getElementById('setup-logoUrl');
      if (el) el.value = res.logoUrl;
      if (typeof AvioraSiteSetup !== 'undefined') AvioraSiteSetup.applySetupToDom(res.setup);
      showToast('Platform logo updated.', 'success');
    } catch (err) {
      showToast(err.message || 'Logo upload failed.', 'error');
    }
  },

  previewSetupModal() {
    const draft = this.collectSetupFormPayload();
    this.openModal('Preview Platform Setup Changes', `
      <div style="display: flex; flex-direction: column; gap: 1rem;">
        ${draft.announcementEnabled && draft.announcementText ? `
          <div style="padding: 0.7rem 1rem; border-radius: 8px; background: rgba(198,138,40,0.16); border: 1px solid var(--gold-500); font-weight: 700; text-align: center;">
            📢 Banner Preview: ${this.esc(draft.announcementText)}
          </div>` : `<div style="font-size: 0.7366rem; color: var(--text-secondary);">Global top announcement banner is disabled.</div>`}
        <div class="admin-module-card">
          <div style="display: flex; align-items: center; gap: 0.85rem; margin-bottom: 0.65rem;">
            <img src="${this.esc(draft.logoUrl)}" style="height: 44px; object-fit: contain;" />
            <div>
              <strong style="font-size: 0.9666rem;">${this.esc(draft.siteName)}</strong>
              <div style="font-size: 0.7166rem; color: var(--text-secondary);">${this.esc(draft.tagline)}</div>
            </div>
          </div>
          <p style="font-size: 0.7766rem; color: var(--text-secondary); margin: 0 0 0.6rem;">${this.esc(draft.description)}</p>
          <div style="font-size: 0.7366rem;"><strong>Contact:</strong> ${this.esc(draft.contactEmail)} • ${this.esc(draft.supportPhone)} • ${this.esc(draft.officeAddress)}</div>
        </div>
        <div class="admin-module-card">
          <h4>Top Subjects (${(draft.subjects || []).length}) &amp; Categories (${(draft.learningCategories || []).length})</h4>
          <div style="display: flex; flex-wrap: wrap; gap: 0.35rem;">
            ${(draft.subjects || []).map(x => `<span class="admin-tag-chip">${this.esc(x)}</span>`).join('')}
          </div>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 0.65rem;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Back to Editor</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.closeModal();AdminModules.saveSetupConfig()">Confirm &amp; Save</button>
        </div>
      </div>
    `, '760px');
  },

  async saveSetupConfig() {
    try {
      const payload = this.collectSetupFormPayload();
      const res = await API.saveAdminSetup(payload);
      this.state.setupConfig = res.setup;
      if (typeof AvioraSiteSetup !== 'undefined') {
        AvioraSiteSetup.applySetupToDom(res.setup);
      }
      showToast(res.message || 'Aviora Set-up saved successfully!', 'success');
      this.renderSetupPanel();
    } catch (err) {
      showToast(err.message || 'Failed to save Aviora Set-up.', 'error');
    }
  },

  // ==========================================================
  // MODULE 3: EMPLOYEES MANAGEMENT
  // ==========================================================
  async loadEmployeesModule() {
    const panel = document.getElementById('admin-panel-employees');
    if (!panel) return;
    try {
      const data = await API.getAdminEmployees({
        search: this.state.empSearch,
        status: this.state.empStatus,
        employee_role: this.state.empRole
      });
      this.state.employeesList = data.employees || [];
      const counts = data.counts || {};
      const recentLogs = data.recentLogs || [];

      panel.innerHTML = `
        <div class="admin-kpi-strip">
          <div class="admin-kpi-box"><div class="admin-kpi-label">Total Staff</div><div class="admin-kpi-value">${counts.all || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Active Accounts</div><div class="admin-kpi-value" style="color: #10B981;">${counts.active || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Inactive Accounts</div><div class="admin-kpi-value" style="color: #F59E0B;">${counts.inactive || 0}</div></div>
        </div>

        <div class="admin-filter-row">
          <input type="text" class="form-control" style="max-width: 240px;" placeholder="Search name, email, code, dept..." value="${this.esc(this.state.empSearch)}" oninput="AdminModules.onEmpSearch(this.value)" />
          <select class="form-control" style="max-width: 155px;" onchange="AdminModules.state.empStatus=this.value;AdminModules.loadEmployeesModule()">
            <option value="all" ${this.state.empStatus === 'all' ? 'selected' : ''}>All Statuses</option>
            <option value="active" ${this.state.empStatus === 'active' ? 'selected' : ''}>Active</option>
            <option value="inactive" ${this.state.empStatus === 'inactive' ? 'selected' : ''}>Inactive</option>
          </select>
          <select class="form-control" style="max-width: 175px;" onchange="AdminModules.state.empRole=this.value;AdminModules.loadEmployeesModule()">
            <option value="all" ${this.state.empRole === 'all' ? 'selected' : ''}>All Roles</option>
            <option value="super_admin" ${this.state.empRole === 'super_admin' ? 'selected' : ''}>Super Admin</option>
            <option value="operations_manager" ${this.state.empRole === 'operations_manager' ? 'selected' : ''}>Operations Manager</option>
            <option value="support_specialist" ${this.state.empRole === 'support_specialist' ? 'selected' : ''}>Support Specialist</option>
            <option value="finance_officer" ${this.state.empRole === 'finance_officer' ? 'selected' : ''}>Finance Officer</option>
            <option value="academic_coordinator" ${this.state.empRole === 'academic_coordinator' ? 'selected' : ''}>Academic Coordinator</option>
            <option value="staff" ${this.state.empRole === 'staff' ? 'selected' : ''}>Staff</option>
          </select>
          <button type="button" class="btn btn-primary btn-sm" style="margin-left: auto;" onclick="AdminModules.openEmployeeFormModal()">+ Add Employee</button>
        </div>

        <div class="data-table-container" style="margin-bottom: 1rem;">
          <div style="overflow-x: auto;">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Department &amp; Role</th>
                <th>Permissions</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${(this.state.employeesList.length === 0) ? `<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);">No employee accounts match the selected filter.</td></tr>` : this.state.employeesList.map(e => `
                <tr>
                  <td>
                    <div class="user-cell">
                      <img src="${this.esc(e.avatar_url || '/assets/favicon.png')}" class="user-cell-avatar" />
                      <div>
                        <div class="user-cell-name">${this.esc(e.name)} <span style="font-size:0.6366rem;color:var(--gold-800);font-family:monospace;">(${this.esc(e.employee_code)})</span></div>
                        <div class="user-cell-email">${this.esc(e.email)}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div style="font-weight:700;font-size:0.7666rem;color:var(--charcoal-900);">${this.esc(e.position_title)}</div>
                    <div style="font-size:0.6766rem;color:var(--text-secondary);">${this.esc(e.department)} • ${this.esc(e.employee_role)}</div>
                  </td>
                  <td>
                    <div style="display:flex;flex-wrap:wrap;gap:0.25rem;max-width:240px;">
                      ${(e.permissions || []).slice(0, 4).map(p => `<span class="badge-gold" style="font-size:0.6233rem;">${this.esc(p)}</span>`).join('')}
                      ${(e.permissions || []).length > 4 ? `<span class="badge-gold" style="font-size:0.6233rem;">+${e.permissions.length - 4}</span>` : ''}
                    </div>
                  </td>
                  <td>
                    <span class="status-pill ${e.account_status === 'active' ? 'active' : 'suspended'}">${this.esc(e.account_status)}</span>
                    <div style="font-size:0.6366rem;color:var(--text-secondary);margin-top:0.2rem;">${e.activity_count || 0} log(s)</div>
                  </td>
                  <td>
                    <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                      <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.openEmployeeDetailModal(${e.id})">View</button>
                      <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.openEmployeeFormModal(${e.id})">Edit</button>
                      <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.openResetEmployeePasswordModal(${e.id}, '${this.esc(e.name)}')">Reset Pw</button>
                      ${!e.is_primary_admin ? `
                        <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.toggleEmployeeStatus(${e.id}, '${e.account_status === 'active' ? 'inactive' : 'active'}')">${e.account_status === 'active' ? 'Deactivate' : 'Activate'}</button>
                        <button type="button" class="btn btn-secondary btn-sm" style="color:#EF4444;" onclick="AdminModules.confirmDeleteEmployee(${e.id}, '${this.esc(e.name)}')">Delete</button>
                      ` : ''}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          </div>
        </div>

        <div class="admin-module-card">
          <h3>Recent Admin &amp; Employee Activity Logs</h3>
          ${recentLogs.length === 0 ? `<p style="font-size:0.7666rem;color:var(--text-secondary);margin:0;">No recent logged administrative activity yet.</p>` : `
            <div style="overflow-x:auto;">
              <table class="admin-table">
                <thead><tr><th>Actor</th><th>Module</th><th>Action</th><th>Details</th><th>Timestamp</th></tr></thead>
                <tbody>
                  ${recentLogs.slice(0, 12).map(l => `
                    <tr>
                      <td><strong>${this.esc(l.actor_name || 'Admin')}</strong><div style="font-size:0.6366rem;color:var(--text-secondary);">${this.esc(l.actor_role || '')}</div></td>
                      <td><span class="badge-gold" style="font-size:0.6366rem;">${this.esc(l.module)}</span></td>
                      <td style="font-size:0.7166rem;font-weight:700;">${this.esc(l.action)}</td>
                      <td style="font-size:0.7166rem;color:var(--text-secondary);">${this.esc(l.details)}</td>
                      <td style="font-size:0.6766rem;color:var(--text-secondary);white-space:nowrap;">${this.fmtDate(l.created_at, true)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color: var(--danger);">Error loading employees: ${this.esc(err.message)}</p></div>`;
    }
  },

  onEmpSearch(val) {
    this.state.empSearch = val;
    clearTimeout(this._empSearchTimer);
    this._empSearchTimer = setTimeout(() => this.loadEmployeesModule(), 250);
  },

  openEmployeeFormModal(empId = null) {
    const existing = empId ? (this.state.employeesList || []).find(x => Number(x.id) === Number(empId)) : null;
    const allPerms = [
      ['overview', 'Dashboard Overview'],
      ['users', 'All User Accounts'],
      ['applications', 'Teacher Applications'],
      ['tutors', 'Approved Tutors'],
      ['students', 'Students'],
      ['vouchers', 'Voucher Codes'],
      ['employees', 'Employees'],
      ['messages', 'Message Center'],
      ['requests', 'Platform Requests Audit'],
      ['buddy', 'Aviora Buddy Sessions'],
      ['inquiries', 'Inquiry'],
      ['notifications', 'Notifications'],
      ['finance', 'Finance'],
      ['subscriptions', 'Subscriptions'],
      ['paypal-payments', 'Payment Verification'],
      ['payment-settings', 'Payment Settings'],
      ['achievements', 'Students Achievements'],
      ['setup', 'Aviora Set-up'],
      ['certifications', 'Certifications'],
      ['all', 'Full Access (All Modules)']
    ];
    const currentPerms = existing ? (existing.permissions || []) : ['messages', 'inquiries', 'students'];

    this.openModal(existing ? `Edit Employee: ${existing.name}` : 'Add New Employee Account', `
      <form onsubmit="AdminModules.submitEmployeeForm(event, ${existing ? existing.id : 'null'})" style="display:flex;flex-direction:column;gap:0.85rem;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
          <div>
            <label class="form-label">Full Name *</label>
            <input type="text" id="emp-form-name" class="form-control" required value="${this.esc(existing?.name || '')}" />
          </div>
          <div>
            <label class="form-label">Email Address *</label>
            <input type="email" id="emp-form-email" class="form-control" required value="${this.esc(existing?.email || '')}" />
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
          <div>
            <label class="form-label">Department</label>
            <input type="text" id="emp-form-dept" class="form-control" value="${this.esc(existing?.department || 'Operations')}" />
          </div>
          <div>
            <label class="form-label">Position / Title</label>
            <input type="text" id="emp-form-title" class="form-control" value="${this.esc(existing?.position_title || 'Academic Support Specialist')}" />
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
          <div>
            <label class="form-label">Employee Role</label>
            <select id="emp-form-role" class="form-control">
              ${['staff', 'operations_manager', 'support_specialist', 'finance_officer', 'academic_coordinator', 'super_admin'].map(r => `<option value="${r}" ${(existing?.employee_role || 'staff') === r ? 'selected' : ''}>${r}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="form-label">Phone</label>
            <input type="text" id="emp-form-phone" class="form-control" value="${this.esc(existing?.phone || '')}" />
          </div>
        </div>
        ${!existing ? `
          <div>
            <label class="form-label">Initial Password (min 6 chars) *</label>
            <input type="password" id="emp-form-password" class="form-control" required minlength="6" placeholder="Create strong staff password" />
          </div>` : ''}
        <div>
          <label class="form-label">Module Permissions</label>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:0.45rem;padding:0.75rem;border:1px solid var(--border-light);border-radius:8px;">
            ${allPerms.map(([k, lbl]) => `
              <label style="display:flex;align-items:center;gap:0.45rem;font-size:0.7466rem;cursor:pointer;">
                <input type="checkbox" class="emp-perm-checkbox" value="${k}" ${currentPerms.includes(k) ? 'checked' : ''} />
                ${this.esc(lbl)}
              </label>
            `).join('')}
          </div>
        </div>
        <div>
          <label class="form-label">Internal Staff Notes</label>
          <textarea id="emp-form-notes" class="form-control" rows="2">${this.esc(existing?.notes || '')}</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${existing ? 'Save Changes' : 'Create Employee Account'}</button>
        </div>
      </form>
    `, '680px');
  },

  async submitEmployeeForm(e, empId) {
    e.preventDefault();
    const permissions = Array.from(document.querySelectorAll('.emp-perm-checkbox:checked')).map(c => c.value);
    const body = {
      name: document.getElementById('emp-form-name').value.trim(),
      email: document.getElementById('emp-form-email').value.trim(),
      department: document.getElementById('emp-form-dept').value.trim(),
      position_title: document.getElementById('emp-form-title').value.trim(),
      employee_role: document.getElementById('emp-form-role').value,
      phone: document.getElementById('emp-form-phone').value.trim(),
      notes: document.getElementById('emp-form-notes').value.trim(),
      permissions
    };
    if (!empId) {
      body.password = document.getElementById('emp-form-password').value;
    }
    try {
      const res = empId ? await API.updateAdminEmployee(empId, body) : await API.createAdminEmployee(body);
      showToast(res.message, 'success');
      this.closeModal();
      await this.loadEmployeesModule();
    } catch (err) {
      showToast(err.message || 'Failed to save employee.', 'error');
    }
  },

  async openEmployeeDetailModal(empId) {
    try {
      const data = await API.getAdminEmployeeDetail(empId);
      const e = data.employee || {};
      const logs = data.activityLogs || [];
      this.openModal(`Employee Profile: ${e.name}`, `
        <div style="display:flex;flex-direction:column;gap:1rem;">
          <div style="display:flex;gap:1rem;align-items:center;padding-bottom:0.85rem;border-bottom:1px solid var(--border-light);">
            <img src="${this.esc(e.avatar_url || '/assets/favicon.png')}" style="width:64px;height:64px;border-radius:50%;object-fit:cover;border:2px solid var(--gold-500);" />
            <div>
              <h4 style="margin:0;">${this.esc(e.name)} <span class="badge-gold">${this.esc(e.employee_code)}</span></h4>
              <div style="font-size:0.7666rem;color:var(--text-secondary);">${this.esc(e.position_title)} • ${this.esc(e.department)}</div>
              <div style="font-size:0.7366rem;color:var(--text-secondary);">${this.esc(e.email)} ${e.phone ? '• ' + this.esc(e.phone) : ''}</div>
            </div>
          </div>
          <div>
            <strong>Assigned Permissions:</strong>
            <div style="display:flex;flex-wrap:wrap;gap:0.35rem;margin-top:0.4rem;">
              ${(e.permissions || []).map(p => `<span class="badge-gold">${this.esc(p)}</span>`).join('')}
            </div>
          </div>
          <div>
            <strong>Activity Logs (${logs.length}):</strong>
            ${logs.length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);">No activity recorded for this staff member yet.</p>` : `
              <div style="max-height:240px;overflow-y:auto;margin-top:0.45rem;">
                <table class="admin-table">
                  <thead><tr><th>Module</th><th>Action</th><th>Details</th><th>Date</th></tr></thead>
                  <tbody>
                    ${logs.map(l => `<tr><td>${this.esc(l.module)}</td><td>${this.esc(l.action)}</td><td>${this.esc(l.details)}</td><td>${this.fmtDate(l.created_at, true)}</td></tr>`).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>
        </div>
      `, '740px');
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  openResetEmployeePasswordModal(empId, empName) {
    this.openModal(`Reset Password: ${empName}`, `
      <form onsubmit="AdminModules.submitResetEmployeePassword(event, ${empId})" style="display:flex;flex-direction:column;gap:0.85rem;">
        <p style="font-size:0.7766rem;color:var(--text-secondary);margin:0;">Enter a new strong password (8+ characters) or leave blank to automatically generate a secure temporary password.</p>
        <div>
          <label class="form-label">New Password (Optional)</label>
          <input type="text" id="emp-reset-pw-input" class="form-control" minlength="8" placeholder="Leave empty to auto-generate secure password" />
        </div>
        <div id="emp-reset-pw-result"></div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Close</button>
          <button type="submit" class="btn btn-primary btn-sm">Confirm Secure Reset</button>
        </div>
      </form>
    `, '520px');
  },

  async submitResetEmployeePassword(e, empId) {
    e.preventDefault();
    const val = document.getElementById('emp-reset-pw-input')?.value.trim() || '';
    try {
      const res = await API.resetAdminEmployeePassword(empId, val);
      showToast(res.message, 'success');
      const box = document.getElementById('emp-reset-pw-result');
      if (box && res.temporaryPassword) {
        box.innerHTML = `<div style="padding:0.75rem;border-radius:8px;background:rgba(16,185,129,0.12);border:1px solid #10B981;font-size:0.7766rem;">Temporary Password (copy now): <strong style="font-family:monospace;">${this.esc(res.temporaryPassword)}</strong></div>`;
      } else {
        this.closeModal();
      }
      await this.loadEmployeesModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  toggleEmployeeStatus(empId, nextStatus) {
    showConfirm('Confirm Employee Status Change', `Change this employee account status to ${nextStatus}?`, async () => {
      try {
        const res = await API.updateAdminEmployeeStatus(empId, nextStatus);
        showToast(res.message, 'success');
        await this.loadEmployeesModule();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  },

  confirmDeleteEmployee(empId, empName) {
    showConfirm('Permanently Delete Employee Account', `Are you sure you want to permanently delete "${empName}"? This cannot be undone.`, async () => {
      try {
        const res = await API.deleteAdminEmployee(empId);
        showToast(res.message, 'success');
        await this.loadEmployeesModule();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  },

  // ==========================================================
  // MODULE 4: ENHANCED STUDENTS MANAGEMENT
  // ==========================================================
  async loadStudentsModule() {
    const panel = document.getElementById('admin-panel-students');
    if (!panel) return;
    try {
      const data = await API.getAdminModuleStudents({
        search: this.state.studentSearch,
        status: this.state.studentStatus,
        subscription_status: this.state.studentSubStatus,
        date_from: this.state.studentDateFrom,
        date_to: this.state.studentDateTo
      });
      const students = data.students || [];
      const counts = data.counts || {};

      panel.innerHTML = `
        <div class="admin-kpi-strip">
          <div class="admin-kpi-box"><div class="admin-kpi-label">Total Students</div><div class="admin-kpi-value">${counts.all || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Active</div><div class="admin-kpi-value" style="color:#10B981;">${counts.active || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Active Subscribers</div><div class="admin-kpi-value" style="color:var(--gold-700);">${counts.subscribed || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Restricted / Suspended</div><div class="admin-kpi-value" style="color:#EF4444;">${counts.restricted || 0}</div></div>
        </div>

        <div class="admin-filter-row">
          <input type="text" class="form-control" style="max-width: 220px;" placeholder="Search name, email, STU-ID..." value="${this.esc(this.state.studentSearch)}" oninput="AdminModules.onStudentSearch(this.value)" />
          <select class="form-control" style="max-width: 150px;" onchange="AdminModules.state.studentStatus=this.value;AdminModules.loadStudentsModule()">
            <option value="all" ${this.state.studentStatus === 'all' ? 'selected' : ''}>All Account Status</option>
            <option value="active" ${this.state.studentStatus === 'active' ? 'selected' : ''}>Active</option>
            <option value="restricted" ${this.state.studentStatus === 'restricted' ? 'selected' : ''}>Restricted</option>
            <option value="suspended" ${this.state.studentStatus === 'suspended' ? 'selected' : ''}>Suspended</option>
            <option value="inactive" ${this.state.studentStatus === 'inactive' ? 'selected' : ''}>Inactive</option>
          </select>
          <select class="form-control" style="max-width: 155px;" onchange="AdminModules.state.studentSubStatus=this.value;AdminModules.loadStudentsModule()">
            <option value="all" ${this.state.studentSubStatus === 'all' ? 'selected' : ''}>All Subscriptions</option>
            <option value="active" ${this.state.studentSubStatus === 'active' ? 'selected' : ''}>Active Plan</option>
            <option value="expired" ${this.state.studentSubStatus === 'expired' ? 'selected' : ''}>Expired</option>
            <option value="cancelled" ${this.state.studentSubStatus === 'cancelled' ? 'selected' : ''}>Cancelled</option>
            <option value="none" ${this.state.studentSubStatus === 'none' ? 'selected' : ''}>No Subscription</option>
          </select>
          <input type="date" class="form-control" style="max-width: 135px;" title="Registered From" value="${this.esc(this.state.studentDateFrom)}" onchange="AdminModules.state.studentDateFrom=this.value;AdminModules.loadStudentsModule()" />
          <input type="date" class="form-control" style="max-width: 135px;" title="Registered To" value="${this.esc(this.state.studentDateTo)}" onchange="AdminModules.state.studentDateTo=this.value;AdminModules.loadStudentsModule()" />
          <button type="button" class="btn btn-outline-gold btn-sm" style="margin-left: auto;" onclick="AdminModules.downloadAuthenticatedFile('/api/admin/modules/students/export/csv', 'aviora-students.csv')">⬇ Export CSV</button>
        </div>

        <div class="data-table-container">
          <div style="overflow-x: auto;">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Academic Progress</th>
                <th>Subscription</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="admin-students-table-body">
              ${students.length === 0 ? `<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);">No students match your current search or filter criteria.</td></tr>` : students.map(s => `
                <tr>
                  <td>
                    <div class="user-cell">
                      <img src="${this.esc(s.avatar_url || '/assets/favicon.png')}" class="user-cell-avatar" />
                      <div>
                        <div class="user-cell-name">${this.esc(s.name)} <span style="font-size:0.6366rem;font-family:monospace;color:var(--gold-800);">(${this.esc(s.account_code)})</span></div>
                        <div class="user-cell-email">${this.esc(s.email)} • Reg: ${this.fmtDate(s.created_at)}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div style="font-size:0.7566rem;font-weight:700;color:var(--charcoal-900);">${s.completed_count || 0} / ${s.request_count || 0} Lessons (${Number(s.completed_hours || 0).toFixed(1)}h)</div>
                    <div style="font-size:0.6666rem;color:var(--text-secondary);">Tasks: ${s.graded_tasks_count || 0}/${s.total_tasks_count || 0} • Certs: ${s.certs_count || 0} • Awards: ${s.achievements_count || 0}</div>
                  </td>
                  <td>
                    ${s.subscription ? `
                      <div style="font-size:0.7466rem;font-weight:700;">${this.esc(s.subscription.plan_name)}</div>
                      <span class="status-pill ${s.subscription_status === 'active' ? 'active' : 'suspended'}">${this.esc(s.subscription_status)}</span>
                    ` : `<span style="font-size:0.7166rem;color:var(--text-secondary);">Pay-per-lesson / None</span>`}
                  </td>
                  <td><span class="status-pill ${s.status === 'active' ? 'active' : 'suspended'}">${this.esc(s.status)}</span></td>
                  <td>
                    <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                      <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.openStudentFullProfile(${s.id})">View Profile</button>
                      <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.openEditStudentModal(${s.id})">Edit</button>
                      <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.changeStudentStatus(${s.id}, '${s.status === 'active' ? 'restricted' : 'active'}')">${s.status === 'active' ? 'Restrict' : 'Activate'}</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          </div>
        </div>
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color:var(--danger);">Error loading students: ${this.esc(err.message)}</p></div>`;
    }
  },

  onStudentSearch(val) {
    this.state.studentSearch = val;
    clearTimeout(this._stuTimer);
    this._stuTimer = setTimeout(() => this.loadStudentsModule(), 250);
  },

  async openStudentFullProfile(studentId) {
    try {
      const data = await API.getAdminStudentProfile(studentId);
      const s = data.student || {};
      const p = data.progress || {};
      const lessons = data.tutoringHistory || [];
      const tasks = data.tasks || [];
      const subs = data.subscriptions || [];
      const certs = data.certifications || [];
      const achs = data.achievements || [];

      this.openModal(`Student Record: ${s.name} (${s.account_code})`, `
        <div style="display:flex;flex-direction:column;gap:1.15rem;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;padding-bottom:0.85rem;border-bottom:1px solid var(--border-light);">
            <div style="display:flex;gap:0.85rem;align-items:center;">
              <img src="${this.esc(s.avatar_url || '/assets/favicon.png')}" style="width:62px;height:62px;border-radius:50%;object-fit:cover;border:2px solid var(--gold-500);" />
              <div>
                <h4 style="margin:0;">${this.esc(s.name)} <span class="status-pill ${s.status === 'active' ? 'active' : 'suspended'}">${this.esc(s.status)}</span></h4>
                <div style="font-size:0.7566rem;color:var(--text-secondary);">${this.esc(s.email)} • ${this.esc(s.phone || 'No phone')} • ${this.esc(s.country || 'US')}</div>
                <div style="font-size:0.7166rem;color:var(--gold-800);font-weight:700;">${this.esc(s.grade_level || 'Student')} • ${this.esc(s.school || 'Aviora Learner')} • Wallet: ${this.fmtMoney(s.wallet_balance)}</div>
              </div>
            </div>
            <div style="display:flex;gap:0.4rem;">
              <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.openEditStudentModal(${s.id})">Edit Info</button>
              <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.changeStudentStatus(${s.id}, '${s.status === 'active' ? 'suspended' : 'active'}')">${s.status === 'active' ? 'Suspend' : 'Reactivate'}</button>
            </div>
          </div>

          <div class="admin-kpi-strip" style="margin-bottom:0;">
            <div class="admin-kpi-box"><div class="admin-kpi-label">Completed Lessons</div><div class="admin-kpi-value">${p.completed_sessions || 0}</div><div class="admin-kpi-sub">${p.total_hours || 0} total hrs</div></div>
            <div class="admin-kpi-box"><div class="admin-kpi-label">Tasks Completed</div><div class="admin-kpi-value">${p.completed_tasks || 0} / ${p.total_tasks || 0}</div></div>
            <div class="admin-kpi-box"><div class="admin-kpi-label">Certificates</div><div class="admin-kpi-value">${p.earned_certificates || 0}</div></div>
            <div class="admin-kpi-box"><div class="admin-kpi-label">Achievements</div><div class="admin-kpi-value">${p.approved_achievements || 0}</div></div>
          </div>

          <div class="admin-module-card">
            <h4>Personal Info &amp; Learning Goals</h4>
            <p style="font-size:0.7666rem;margin:0 0 0.4rem;"><strong>Target Subjects:</strong> ${this.esc(s.target_subjects || 'General Studies')}</p>
            <p style="font-size:0.7666rem;margin:0;"><strong>Learning Goals:</strong> ${this.esc(s.learning_goals || 'No learning goals recorded.')}</p>
          </div>

          <div class="admin-module-card">
            <h4>Subscription Information (${subs.length})</h4>
            ${subs.length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);margin:0;">No subscription plans purchased yet.</p>` : `
              <table class="admin-table">
                <thead><tr><th>Plan</th><th>Lessons Left</th><th>Paid</th><th>Expires</th><th>Status</th></tr></thead>
                <tbody>
                  ${subs.map(sb => `<tr><td>${this.esc(sb.plan_name)}</td><td>${sb.lessons_remaining}/${sb.lessons_total}</td><td>${this.fmtMoney(sb.price_paid)}</td><td>${this.fmtDate(sb.expires_at)}</td><td><span class="status-pill ${sb.status === 'active' ? 'active' : 'suspended'}">${this.esc(sb.status)}</span></td></tr>`).join('')}
                </tbody>
              </table>
            `}
          </div>

          <div class="admin-module-card">
            <h4>Enrollment &amp; Tutoring History (${lessons.length})</h4>
            ${lessons.length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);margin:0;">No tutoring lessons booked yet.</p>` : `
              <div style="max-height:200px;overflow-y:auto;">
                <table class="admin-table">
                  <thead><tr><th>Date</th><th>Subject</th><th>Tutor</th><th>Status</th></tr></thead>
                  <tbody>
                    ${lessons.map(l => `<tr><td>${this.esc(l.requested_date)} ${this.esc(l.requested_time || '')}</td><td>${this.esc(l.subject)}</td><td>${this.esc(l.tutor_name)}</td><td><span class="status-pill ${l.status === 'completed' || l.status === 'accepted' ? 'active' : 'suspended'}">${this.esc(l.status)}</span></td></tr>`).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>

          <div class="admin-module-grid-2">
            <div class="admin-module-card">
              <h4>Earned Certifications (${certs.length})</h4>
              ${certs.length === 0 ? `<p style="font-size:0.7466rem;color:var(--text-secondary);margin:0;">None yet.</p>` : certs.map(c => `
                <div style="padding:0.5rem 0;border-bottom:1px solid var(--border-light);display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
                  <div>
                    <strong style="font-size:0.7566rem;">${this.esc(c.course_title)}</strong>
                    <div style="font-size:0.6566rem;font-family:monospace;color:var(--gold-800);">${this.esc(c.certificate_code)} (${this.esc(c.status)})</div>
                  </div>
                  ${c.status === 'issued' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.downloadAuthenticatedFile('/api/certifications/${c.id}/pdf', 'Aviora-Certificate-${this.esc(c.certificate_code)}.pdf')">PDF</button>` : ''}
                </div>
              `).join('')}
            </div>

            <div class="admin-module-card">
              <h4>Student Achievements &amp; Activities (${achs.length} / ${tasks.length} tasks)</h4>
              ${achs.length === 0 ? `<p style="font-size:0.7466rem;color:var(--text-secondary);margin:0;">No achievements awarded yet.</p>` : achs.map(a => `
                <div style="padding:0.45rem 0;border-bottom:1px solid var(--border-light);">
                  <strong style="font-size:0.7566rem;">${this.esc(a.title)}</strong>
                  <div style="font-size:0.6666rem;color:var(--gold-800);">${this.esc(a.award)} • ${this.esc(a.status)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      `, '860px');
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async openEditStudentModal(studentId) {
    try {
      const data = await API.getAdminStudentProfile(studentId);
      const s = data.student || {};
      this.openModal(`Edit Student: ${s.name}`, `
        <form onsubmit="AdminModules.submitEditStudent(event, ${s.id})" style="display:flex;flex-direction:column;gap:0.8rem;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
            <div><label class="form-label">Full Name *</label><input type="text" id="stu-edit-name" class="form-control" required value="${this.esc(s.name)}" /></div>
            <div><label class="form-label">Email Address *</label><input type="email" id="stu-edit-email" class="form-control" required value="${this.esc(s.email)}" /></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
            <div><label class="form-label">Phone</label><input type="text" id="stu-edit-phone" class="form-control" value="${this.esc(s.phone || '')}" /></div>
            <div><label class="form-label">Grade Level</label><input type="text" id="stu-edit-grade" class="form-control" value="${this.esc(s.grade_level || '')}" /></div>
          </div>
          <div><label class="form-label">School / Institution</label><input type="text" id="stu-edit-school" class="form-control" value="${this.esc(s.school || '')}" /></div>
          <div><label class="form-label">Target Subjects</label><input type="text" id="stu-edit-subjects" class="form-control" value="${this.esc(s.target_subjects || '')}" /></div>
          <div><label class="form-label">Learning Goals</label><textarea id="stu-edit-goals" class="form-control" rows="2">${this.esc(s.learning_goals || '')}</textarea></div>
          <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary btn-sm">Save Student Details</button>
          </div>
        </form>
      `, '640px');
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async submitEditStudent(e, studentId) {
    e.preventDefault();
    try {
      const res = await API.updateAdminStudentProfile(studentId, {
        name: document.getElementById('stu-edit-name').value.trim(),
        email: document.getElementById('stu-edit-email').value.trim(),
        phone: document.getElementById('stu-edit-phone').value.trim(),
        grade_level: document.getElementById('stu-edit-grade').value.trim(),
        school: document.getElementById('stu-edit-school').value.trim(),
        target_subjects: document.getElementById('stu-edit-subjects').value.trim(),
        learning_goals: document.getElementById('stu-edit-goals').value.trim()
      });
      showToast(res.message, 'success');
      this.closeModal();
      await this.loadStudentsModule();
      if (typeof Admin !== 'undefined') {
        if (typeof Admin.loadUsers === 'function') Admin.loadUsers(Admin.currentRoleFilter || 'all');
        if (typeof Admin.loadDashboardMetrics === 'function') Admin.loadDashboardMetrics();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  changeStudentStatus(studentId, nextStatus) {
    showConfirm('Update Student Account Access', `Are you sure you want to change this student account status to "${nextStatus}"?`, async () => {
      try {
        const res = await API.updateAdminStudentStatus(studentId, nextStatus, `Status updated to ${nextStatus} by Administrator.`);
        showToast(res.message, 'success');
        this.closeModal();
        await this.loadStudentsModule();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  },

  // ==========================================================
  // MODULE 5: CERTIFICATIONS MANAGEMENT
  // ==========================================================
  async loadCertificationsModule() {
    const panel = document.getElementById('admin-panel-certifications');
    if (!panel) return;
    try {
      const data = await API.getAdminCertifications({ status: this.state.certStatus, search: this.state.certSearch });
      this.state.certStudents = data.students || [];
      this.state.certList = data.certifications || [];
      const counts = data.counts || {};

      const badge = document.getElementById('admin-certs-badge');
      if (badge) {
        badge.textContent = counts.pending || 0;
        badge.style.display = counts.pending > 0 ? 'inline-block' : 'none';
      }

      panel.innerHTML = `
        <div class="admin-top-actions">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="StudentCerts.openVerifyModal()">Verify Certificate ID</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.openIssueCertificateModal()">+ Generate &amp; Issue Certificate</button>
        </div>

        <div class="admin-kpi-strip">
          <div class="admin-kpi-box"><div class="admin-kpi-label">All Records</div><div class="admin-kpi-value">${counts.all || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Pending Review</div><div class="admin-kpi-value" style="color:#F59E0B;">${counts.pending || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Issued</div><div class="admin-kpi-value" style="color:#10B981;">${counts.issued || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Rejected / Revoked</div><div class="admin-kpi-value" style="color:#EF4444;">${(counts.rejected || 0) + (counts.revoked || 0)}</div></div>
        </div>

        <div class="admin-filter-row">
          ${[['all', 'All'], ['pending', 'Pending'], ['issued', 'Issued'], ['rejected', 'Rejected'], ['revoked', 'Revoked']].map(([k, lbl]) => `
            <button type="button" class="btn btn-sm ${this.state.certStatus === k ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.certStatus='${k}';AdminModules.loadCertificationsModule()">${lbl}</button>
          `).join('')}
          <input type="text" class="form-control" style="max-width: 240px; margin-left: auto;" placeholder="Search student, course, or AVI-CERT ID..." value="${this.esc(this.state.certSearch)}" oninput="AdminModules.onCertSearch(this.value)" />
        </div>

        <div class="data-table-container">
          <div style="overflow-x: auto;">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Certificate ID</th>
                <th>Student</th>
                <th>Course / Program</th>
                <th>Issued / Completion Date</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${this.state.certList.length === 0 ? `<tr><td colspan="6" style="text-align:center;color:var(--text-secondary);">No certificates found for the selected filter.</td></tr>` : this.state.certList.map(c => `
                <tr>
                  <td><span class="aviora-cert-code-pill">${this.esc(c.certificate_code)}</span></td>
                  <td>
                    <strong style="color:var(--charcoal-900);">${this.esc(c.student_name)}</strong>
                    <div style="font-size:0.6666rem;color:var(--text-secondary);">${this.esc(c.student_email)}</div>
                  </td>
                  <td>
                    <strong style="color:var(--charcoal-900);">${this.esc(c.course_title)}</strong>
                    <div style="font-size:0.6666rem;color:var(--text-secondary);">${this.esc(c.program_type)}</div>
                  </td>
                  <td style="font-size:0.7166rem;">${c.issued_at ? this.fmtDate(c.issued_at) : this.fmtDate(c.completion_date)}</td>
                  <td><span class="status-pill ${c.status === 'issued' ? 'active' : 'suspended'}">${this.esc(c.status)}</span></td>
                  <td>
                    <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                      <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.previewCertificateById(${c.id})">Preview</button>
                      <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.downloadAuthenticatedFile('/api/certifications/${c.id}/pdf', 'Aviora-Certificate-${this.esc(c.certificate_code)}.pdf')">PDF</button>
                      ${c.status === 'pending' ? `
                        <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.approveCert(${c.id})">Approve</button>
                        <button type="button" class="btn btn-secondary btn-sm" style="color:#EF4444;" onclick="AdminModules.rejectCert(${c.id})">Reject</button>
                      ` : ''}
                      ${c.status === 'issued' ? `
                        <button type="button" class="btn btn-secondary btn-sm" style="color:#EF4444;" onclick="AdminModules.revokeCert(${c.id})">Revoke</button>
                      ` : ''}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          </div>
        </div>
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color:var(--danger);">Error loading certifications: ${this.esc(err.message)}</p></div>`;
    }
  },

  onCertSearch(val) {
    this.state.certSearch = val;
    clearTimeout(this._certTimer);
    this._certTimer = setTimeout(() => this.loadCertificationsModule(), 250);
  },

  openIssueCertificateModal() {
    const students = this.state.certStudents || [];
    this.openModal('Generate & Preview Aviora Certificate', `
      <form onsubmit="AdminModules.submitCreateCertificate(event)" style="display:flex;flex-direction:column;gap:0.85rem;">
        <div>
          <label class="form-label">Select Student *</label>
          <select id="cert-form-student" class="form-control" required onchange="AdminModules.onCertStudentSelected(this.value)">
            <option value="">-- Choose Student --</option>
            ${students.map(s => `<option value="${s.id}" data-subjects="${this.esc(s.studied_subjects || '')}">${this.esc(s.name)} (${this.esc(s.email)})</option>`).join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
          <div>
            <label class="form-label">Course / Subject Completed *</label>
            <input type="text" id="cert-form-course" class="form-control" required placeholder="e.g., AP Calculus BC Mastery" />
          </div>
          <div>
            <label class="form-label">Certificate Type</label>
            <input type="text" id="cert-form-type" class="form-control" value="Certificate of Completion" />
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
          <div><label class="form-label">Completion / Issue Date</label><input type="date" id="cert-form-date" class="form-control" value="${new Date().toISOString().slice(0, 10)}" /></div>
          <div><label class="form-label">Authorized Signatory</label><input type="text" id="cert-form-issuer" class="form-control" value="Aviora Education Academic Board" /></div>
        </div>
        <div id="cert-live-preview-box"></div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.previewDraftCertificate()">Preview Design</button>
          <button type="submit" class="btn btn-primary btn-sm">Issue Certificate &amp; Notify Student</button>
        </div>
      </form>
    `, '740px');
  },

  onCertStudentSelected(sid) {
    const sel = document.getElementById('cert-form-student');
    const opt = sel?.selectedOptions?.[0];
    const studied = opt?.dataset?.subjects || '';
    const courseInput = document.getElementById('cert-form-course');
    if (studied && courseInput && !courseInput.value) {
      courseInput.value = studied.split(',')[0].trim();
    }
  },

  previewDraftCertificate() {
    const sel = document.getElementById('cert-form-student');
    const studentName = sel?.selectedOptions?.[0]?.text?.split(' (')[0] || 'Student Scholar';
    const courseTitle = document.getElementById('cert-form-course')?.value || 'Course Completion';
    const programType = document.getElementById('cert-form-type')?.value || 'Certificate of Completion';
    const dateVal = document.getElementById('cert-form-date')?.value || new Date().toISOString().slice(0, 10);
    const issuerName = document.getElementById('cert-form-issuer')?.value || 'Aviora Education Academic Board';
    const box = document.getElementById('cert-live-preview-box');
    if (box) {
      box.innerHTML = this.renderBrandedCertHtml({
        certificate_code: 'AVI-CERT-PREVIEW',
        student_name: studentName,
        course_title: courseTitle,
        program_type: programType,
        completion_date: dateVal,
        issuer_name: issuerName
      });
    }
  },

  renderBrandedCertHtml(c) {
    return `
      <div class="aviora-cert-sheet">
        <div style="font-size:0.6966rem;letter-spacing:0.18em;color:#7A4F05;font-weight:800;text-transform:uppercase;">Aviora Education Official Credential</div>
        <h2 style="font-family:var(--font-heading);font-size:1.6666rem;margin:0.45rem 0 0.25rem;color:#1C2029;">${this.esc((c.program_type || 'Certificate of Completion').toUpperCase())}</h2>
        <div style="width:120px;height:2px;background:#C68A28;margin:0.5rem auto 1rem;"></div>
        <div style="font-size:0.7366rem;color:#4B5563;text-transform:uppercase;letter-spacing:0.08em;">This official certificate is proudly presented to</div>
        <div style="font-family:var(--font-heading);font-size:1.8666rem;font-weight:800;color:#7A4F05;margin:0.6rem 0;">${this.esc(c.student_name)}</div>
        <div style="font-size:0.8166rem;color:#374151;">for successfully fulfilling all academic requirements in</div>
        <div style="font-size:1.1166rem;font-weight:800;color:#1C2029;margin:0.45rem 0 1.25rem;">${this.esc(c.course_title)}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid rgba(198,138,40,0.35);padding-top:0.85rem;font-size:0.6966rem;flex-wrap:wrap;gap:0.5rem;">
          <div><strong>Issued:</strong> ${this.fmtDate(c.issued_at || c.completion_date)}</div>
          <div><span class="aviora-cert-code-pill">${this.esc(c.certificate_code)}</span></div>
          <div><strong>Signatory:</strong> ${this.esc(c.issuer_name || 'Aviora Academic Board')}</div>
        </div>
      </div>
    `;
  },

  previewCertificateById(certId) {
    const c = (this.state.certList || []).find(x => Number(x.id) === Number(certId));
    if (!c) return;
    this.openModal(`Certificate Preview: ${c.certificate_code}`, `
      ${this.renderBrandedCertHtml(c)}
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:1rem;">
        <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.downloadAuthenticatedFile('/api/certifications/${c.id}/pdf', 'Aviora-Certificate-${this.esc(c.certificate_code)}.pdf')">Download Official PDF</button>
      </div>
    `, '780px');
  },

  async submitCreateCertificate(e) {
    e.preventDefault();
    try {
      const res = await API.createAdminCertification({
        student_id: document.getElementById('cert-form-student').value,
        course_title: document.getElementById('cert-form-course').value.trim(),
        program_type: document.getElementById('cert-form-type').value.trim(),
        completion_date: document.getElementById('cert-form-date').value,
        issuer_name: document.getElementById('cert-form-issuer').value.trim(),
        issue_immediately: true
      });
      showToast(res.message, 'success');
      this.closeModal();
      await this.loadCertificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async approveCert(certId) {
    try {
      const res = await API.approveAdminCertification(certId, {});
      showToast(res.message, 'success');
      await this.loadCertificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async rejectCert(certId) {
    const reason = window.prompt('Optional rejection note for student:', 'Coursework requirements not yet verified.');
    if (reason === null) return;
    try {
      const res = await API.rejectAdminCertification(certId, { admin_notes: reason });
      showToast(res.message, 'info');
      await this.loadCertificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async revokeCert(certId) {
    const reason = window.prompt('Enter reason for revoking this certificate:');
    if (!reason || !reason.trim()) return;
    try {
      const res = await API.revokeAdminCertification(certId, { reason: reason.trim() });
      showToast(res.message, 'warning');
      await this.loadCertificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  // ==========================================================
  // MODULE 6: NOTIFICATIONS CENTER
  // ==========================================================
  async loadNotificationsModule() {
    const panel = document.getElementById('admin-panel-notifications');
    if (!panel) return;
    try {
      const data = await API.getAdminNotificationsCenter();
      const campaigns = data.campaigns || [];
      const recent = data.recentNotifications || [];
      this.state.campaigns = campaigns;

      panel.innerHTML = `
        <div class="admin-module-grid-2" style="margin-bottom: 1rem;">
          <div class="admin-module-card">
            <h3>Create or Schedule Notification</h3>
            <form onsubmit="AdminModules.submitNotificationCampaign(event)" style="display:flex;flex-direction:column;gap:0.75rem;">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.65rem;">
                <div>
                  <label class="form-label">Target Audience</label>
                  <select id="notif-camp-target" class="form-control">
                    <option value="all">All Active Users</option>
                    <option value="student">Students Only</option>
                    <option value="tutor">Tutors Only</option>
                    <option value="employee">Employees Only</option>
                  </select>
                </div>
                <div>
                  <label class="form-label">Category</label>
                  <select id="notif-camp-category" class="form-control">
                    <option value="announcement">Announcement</option>
                    <option value="info">System Update</option>
                    <option value="warning">Important Alert</option>
                    <option value="subscription">Subscription Notice</option>
                    <option value="certification">Certification Notice</option>
                  </select>
                </div>
              </div>
              <div>
                <label class="form-label">Title *</label>
                <input type="text" id="notif-camp-title" class="form-control" required placeholder="e.g., Spring Term Schedule Update" />
              </div>
              <div>
                <label class="form-label">Message Description *</label>
                <textarea id="notif-camp-message" class="form-control" rows="3" required placeholder="Write clear details for recipients..."></textarea>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.65rem;">
                <div>
                  <label class="form-label">Schedule Send Time (Optional)</label>
                  <input type="datetime-local" id="notif-camp-schedule" class="form-control" />
                </div>
                <div>
                  <label class="form-label">Action Link</label>
                  <input type="text" id="notif-camp-link" class="form-control" value="#home" />
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-sm">Send / Schedule Notification →</button>
            </form>
          </div>

          <div class="admin-module-card">
            <h3>Recent Delivered Alerts (${recent.length})</h3>
            <div style="max-height: 315px; overflow-y: auto;">
              ${recent.length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);">No delivered notifications logged yet.</p>` : recent.slice(0, 15).map(n => `
                <div style="padding:0.55rem 0;border-bottom:1px solid var(--border-light);font-size:0.7366rem;">
                  <div style="display:flex;justify-content:space-between;">
                    <strong>${this.esc(n.title)}</strong>
                    <span class="status-pill ${n.is_read ? 'active' : 'suspended'}">${n.is_read ? 'Read' : 'Unread'}</span>
                  </div>
                  <div style="color:var(--text-secondary);">To: ${this.esc(n.recipient_name)} (${this.esc(n.recipient_role)}) • ${this.fmtDate(n.created_at, true)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="data-table-container">
          <div class="table-toolbar">
            <h3 style="margin:0;">Notification Campaigns &amp; Delivery History (${campaigns.length})</h3>
            <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.loadNotificationsModule()">↻ Refresh Status</button>
          </div>
          <div style="overflow-x: auto;">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Title &amp; Message</th>
                <th>Audience &amp; Category</th>
                <th>Status / Schedule</th>
                <th>Delivery &amp; Read Rate</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${campaigns.length === 0 ? `<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);">No announcement campaigns created yet.</td></tr>` : campaigns.map(c => `
                <tr>
                  <td>
                    <strong>${this.esc(c.title)}</strong>
                    <div style="font-size:0.6966rem;color:var(--text-secondary);max-width:320px;">${this.esc(c.message)}</div>
                  </td>
                  <td>
                    <span class="badge-gold" style="text-transform:uppercase;">${this.esc(c.target_role)}</span>
                    <div style="font-size:0.6666rem;color:var(--text-secondary);margin-top:0.2rem;">${this.esc(c.category)}</div>
                  </td>
                  <td>
                    <span class="status-pill ${c.status === 'sent' ? 'active' : 'suspended'}">${this.esc(c.status)}</span>
                    <div style="font-size:0.6666rem;color:var(--text-secondary);margin-top:0.2rem;">${c.status === 'scheduled' ? 'Sched: ' + this.fmtDate(c.scheduled_for, true) : 'Sent: ' + this.fmtDate(c.sent_at || c.created_at, true)}</div>
                  </td>
                  <td style="font-size:0.7366rem;">
                    <div><strong>${c.delivered_count || 0}</strong> / ${c.target_count || 0} delivered</div>
                    <div style="color:var(--gold-800);font-weight:700;">${c.read_count || 0} read</div>
                  </td>
                  <td>
                    <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                      ${c.status === 'scheduled' ? `
                        <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.sendScheduledNow(${c.id})">Send Now</button>
                        <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.editScheduledCampaign(${c.id})">Edit</button>
                      ` : ''}
                      <button type="button" class="btn btn-secondary btn-sm" style="color:#EF4444;" onclick="AdminModules.deleteNotificationCampaign(${c.id})">Delete</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          </div>
        </div>
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color:var(--danger);">Error loading notifications: ${this.esc(err.message)}</p></div>`;
    }
  },

  async submitNotificationCampaign(e) {
    e.preventDefault();
    try {
      const schedVal = document.getElementById('notif-camp-schedule')?.value || '';
      const res = await API.createAdminNotificationCampaign({
        target_role: document.getElementById('notif-camp-target').value,
        category: document.getElementById('notif-camp-category').value,
        title: document.getElementById('notif-camp-title').value.trim(),
        message: document.getElementById('notif-camp-message').value.trim(),
        scheduled_for: schedVal ? new Date(schedVal).toISOString() : null,
        link: document.getElementById('notif-camp-link').value.trim() || '#home'
      });
      showToast(res.message, 'success');
      await this.loadNotificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async sendScheduledNow(id) {
    try {
      const res = await API.sendAdminNotificationNow(id);
      showToast(res.message, 'success');
      await this.loadNotificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  editScheduledCampaign(id) {
    const c = (this.state.campaigns || []).find(x => Number(x.id) === Number(id));
    if (!c) return;
    const localDt = c.scheduled_for ? new Date(c.scheduled_for).toISOString().slice(0, 16) : '';
    this.openModal('Edit Scheduled Notification', `
      <form onsubmit="AdminModules.submitEditNotificationCampaign(event, ${c.id})" style="display:flex;flex-direction:column;gap:0.75rem;">
        <div><label class="form-label">Title</label><input type="text" id="edit-camp-title" class="form-control" required value="${this.esc(c.title)}" /></div>
        <div><label class="form-label">Message</label><textarea id="edit-camp-msg" class="form-control" rows="3" required>${this.esc(c.message)}</textarea></div>
        <div><label class="form-label">Scheduled For</label><input type="datetime-local" id="edit-camp-sched" class="form-control" value="${this.esc(localDt)}" /></div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Update Schedule</button>
        </div>
      </form>
    `, '540px');
  },

  async submitEditNotificationCampaign(e, id) {
    e.preventDefault();
    try {
      const sched = document.getElementById('edit-camp-sched').value;
      const res = await API.updateAdminNotificationCampaign(id, {
        title: document.getElementById('edit-camp-title').value.trim(),
        message: document.getElementById('edit-camp-msg').value.trim(),
        scheduled_for: sched ? new Date(sched).toISOString() : undefined
      });
      showToast(res.message, 'success');
      this.closeModal();
      await this.loadNotificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async deleteNotificationCampaign(id) {
    try {
      const res = await API.deleteAdminNotificationCampaign(id);
      showToast(res.message, 'info');
      await this.loadNotificationsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  // ==========================================================
  // MODULE 7: ENHANCED INQUIRY MANAGEMENT
  // ==========================================================
  async loadInquiriesModule() {
    const panel = document.getElementById('admin-panel-inquiries');
    if (!panel) return;
    try {
      const data = await API.getAdminModuleInquiries({
        status: this.state.inqStatus,
        category: this.state.inqCategory,
        priority: this.state.inqPriority,
        search: this.state.inqSearch
      });
      const list = data.inquiries || [];
      this.state.inquiriesList = list;
      const c = data.counts || {};

      const badge = document.getElementById('admin-inquiries-badge');
      if (badge) {
        const pendingTotal = (c.new || 0) + (c.in_progress || 0);
        badge.textContent = pendingTotal;
        badge.style.display = pendingTotal > 0 ? 'inline-block' : 'none';
      }

      panel.innerHTML = `
        <div class="admin-kpi-strip">
          <div class="admin-kpi-box"><div class="admin-kpi-label">New Inquiries</div><div class="admin-kpi-value" style="color:#F59E0B;">${c.new || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">In Progress</div><div class="admin-kpi-value" style="color:#2563EB;">${c.in_progress || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Resolved / Closed</div><div class="admin-kpi-value" style="color:#10B981;">${(c.resolved || 0) + (c.closed || 0)}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Urgent / Overdue</div><div class="admin-kpi-value" style="color:#EF4444;">${c.urgent || 0}</div></div>
        </div>

        <div class="admin-filter-row">
          <input type="text" class="form-control" style="max-width: 210px;" placeholder="Search sender, subject, message..." value="${this.esc(this.state.inqSearch)}" oninput="AdminModules.onInqSearch(this.value)" />
          <select class="form-control" style="max-width: 155px;" onchange="AdminModules.state.inqCategory=this.value;AdminModules.loadInquiriesModule()">
            <option value="all" ${this.state.inqCategory === 'all' ? 'selected' : ''}>All Categories</option>
            ${['General', 'Technical Support', 'Billing', 'Account Concerns', 'Others'].map(cat => `<option value="${cat.toLowerCase()}" ${this.state.inqCategory === cat.toLowerCase() ? 'selected' : ''}>${cat}</option>`).join('')}
          </select>
          <select class="form-control" style="max-width: 145px;" onchange="AdminModules.state.inqStatus=this.value;AdminModules.loadInquiriesModule()">
            <option value="all" ${this.state.inqStatus === 'all' ? 'selected' : ''}>All Statuses</option>
            <option value="new" ${this.state.inqStatus === 'new' ? 'selected' : ''}>New</option>
            <option value="in_progress" ${this.state.inqStatus === 'in_progress' ? 'selected' : ''}>In Progress</option>
            <option value="resolved" ${this.state.inqStatus === 'resolved' ? 'selected' : ''}>Resolved</option>
            <option value="closed" ${this.state.inqStatus === 'closed' ? 'selected' : ''}>Closed</option>
          </select>
          <select class="form-control" style="max-width: 155px;" onchange="AdminModules.state.inqPriority=this.value;AdminModules.loadInquiriesModule()">
            <option value="all" ${this.state.inqPriority === 'all' ? 'selected' : ''}>All Priorities</option>
            <option value="urgent" ${this.state.inqPriority === 'urgent' ? 'selected' : ''}>Urgent / Highlighted</option>
            <option value="normal" ${this.state.inqPriority === 'normal' ? 'selected' : ''}>Normal</option>
          </select>
          <button type="button" class="btn btn-secondary btn-sm" style="margin-left: auto;" onclick="AdminModules.loadInquiriesModule()">↻ Refresh Queue</button>
        </div>

        <div id="admin-inquiries-list" style="display:flex;flex-direction:column;gap:1rem;">
          ${list.length === 0 ? `<div class="admin-module-card" style="text-align:center;color:var(--text-secondary);">No inquiries match the selected filters.</div>` : list.map(inq => `
            <div class="admin-module-card" style="border-left: 4px solid ${inq.is_urgent && !['resolved', 'closed'].includes(inq.normalized_status) ? '#EF4444' : (inq.normalized_status === 'new' ? '#F59E0B' : '#10B981')};">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;flex-wrap:wrap;margin-bottom:0.65rem;">
                <div>
                  <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                    <strong style="font-size:0.9166rem;">${this.esc(inq.subject || 'General Inquiry')}</strong>
                    <span class="badge-gold">${this.esc(inq.category || 'General')}</span>
                    <span class="status-pill ${['resolved', 'closed'].includes(inq.normalized_status) ? 'active' : 'suspended'}">${this.esc(inq.normalized_status.replace('_', ' '))}</span>
                    ${inq.is_urgent ? `<span style="font-size:0.6366rem;font-weight:800;color:#DC2626;background:rgba(239,68,68,0.12);padding:0.15rem 0.5rem;border-radius:999px;">⚡ URGENT</span>` : ''}
                  </div>
                  <div style="font-size:0.7366rem;color:var(--text-secondary);margin-top:0.2rem;">
                    From: <strong>${this.esc(inq.name)}</strong> (${this.esc(inq.email)} • ${this.esc(inq.role)}) • Received: ${this.fmtDate(inq.created_at, true)}
                  </div>
                </div>
                <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.openInquiryDrawerModal(${inq.id})">Manage &amp; Respond →</button>
              </div>
              <p style="font-size:0.7966rem;margin:0 0 0.5rem;color:var(--charcoal-900);">${this.esc(inq.message)}</p>
              ${inq.admin_response ? `<div style="font-size:0.7366rem;background:rgba(16,185,129,0.09);border-radius:6px;padding:0.5rem 0.75rem;"><strong>Latest Admin Response:</strong> ${this.esc(inq.admin_response)}</div>` : ''}
              ${inq.internal_notes ? `<div style="font-size:0.6966rem;color:#7A4F05;margin-top:0.35rem;"><strong>Internal Note:</strong> ${this.esc(inq.internal_notes)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color:var(--danger);">Error loading inquiries: ${this.esc(err.message)}</p></div>`;
    }
  },

  onInqSearch(val) {
    this.state.inqSearch = val;
    clearTimeout(this._inqTimer);
    this._inqTimer = setTimeout(() => this.loadInquiriesModule(), 250);
  },

  openInquiryDrawerModal(inqId) {
    const inq = (this.state.inquiriesList || []).find(i => Number(i.id) === Number(inqId));
    if (!inq) return;
    const msgs = inq.thread_messages || [];
    this.openModal(`Inquiry #${inq.id}: ${inq.subject || 'Inquiry'}`, `
      <div style="display:flex;flex-direction:column;gap:1rem;">
        <div class="admin-module-card" style="background:var(--bg-main);">
          <div><strong>${this.esc(inq.name)}</strong> (${this.esc(inq.email)}) • ${this.fmtDate(inq.created_at, true)}</div>
          <p style="margin:0.5rem 0 0;font-size:0.8166rem;">${this.esc(inq.message)}</p>
        </div>

        <div>
          <strong>Response &amp; Note History (${msgs.length})</strong>
          <div style="max-height:200px;overflow-y:auto;margin-top:0.4rem;display:flex;flex-direction:column;gap:0.5rem;">
            ${msgs.length === 0 && !inq.admin_response ? `<div style="font-size:0.7466rem;color:var(--text-secondary);">No responses sent yet.</div>` : ''}
            ${msgs.map(m => `
              <div style="padding:0.6rem 0.85rem;border-radius:8px;background:${m.is_internal ? 'rgba(245,158,11,0.12)' : 'rgba(16,185,129,0.1)'};border:1px solid ${m.is_internal ? 'rgba(245,158,11,0.35)' : 'rgba(16,185,129,0.28)'};">
                <div style="font-size:0.6566rem;font-weight:700;">${this.esc(m.sender_name)} ${m.is_internal ? '(Internal Admin Note)' : '(Public Reply)'} • ${this.fmtDate(m.created_at, true)}</div>
                <div style="font-size:0.7766rem;margin-top:0.2rem;">${this.esc(m.message)}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <form onsubmit="AdminModules.submitInquiryReply(event, ${inq.id})" style="display:flex;flex-direction:column;gap:0.75rem;">
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:0.6rem;">
            <div>
              <label class="form-label">Category</label>
              <select id="inq-modal-category" class="form-control">
                ${['General', 'Technical Support', 'Billing', 'Account Concerns', 'Others'].map(cat => `<option value="${cat}" ${(inq.category || 'General') === cat ? 'selected' : ''}>${cat}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="form-label">Status</label>
              <select id="inq-modal-status" class="form-control">
                <option value="new" ${inq.normalized_status === 'new' ? 'selected' : ''}>New</option>
                <option value="in_progress" ${inq.normalized_status === 'in_progress' ? 'selected' : ''}>In Progress</option>
                <option value="resolved" ${inq.normalized_status === 'resolved' ? 'selected' : ''}>Resolved</option>
                <option value="closed" ${inq.normalized_status === 'closed' ? 'selected' : ''}>Closed</option>
              </select>
            </div>
            <div>
              <label class="form-label">Priority</label>
              <select id="inq-modal-priority" class="form-control">
                <option value="normal" ${inq.priority !== 'urgent' ? 'selected' : ''}>Normal</option>
                <option value="urgent" ${inq.priority === 'urgent' ? 'selected' : ''}>Urgent</option>
              </select>
            </div>
          </div>
          <div>
            <label class="form-label">Response or Internal Note *</label>
            <textarea id="inq-modal-reply" class="form-control" rows="3" required placeholder="Type your response to ${this.esc(inq.name)} or an internal team note..."></textarea>
          </div>
          <label style="display:flex;align-items:center;gap:0.45rem;font-size:0.7566rem;cursor:pointer;">
            <input type="checkbox" id="inq-modal-internal" /> Save as Internal Admin Note only (do not email/notify inquirer)
          </label>
          <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary btn-sm">Submit Response</button>
          </div>
        </form>
      </div>
    `, '740px');
  },

  async submitInquiryReply(e, inqId) {
    e.preventDefault();
    try {
      const res = await API.replyAdminModuleInquiry(inqId, {
        category: document.getElementById('inq-modal-category').value,
        status: document.getElementById('inq-modal-status').value,
        priority: document.getElementById('inq-modal-priority').value,
        response: document.getElementById('inq-modal-reply').value.trim(),
        is_internal: Boolean(document.getElementById('inq-modal-internal')?.checked)
      });
      showToast(res.message, 'success');
      this.closeModal();
      await this.loadInquiriesModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  // ==========================================================
  // MODULE 8: FINANCE & REVENUE ANALYTICS (STRICT REAL DB LEDGER)
  // ==========================================================
  async loadFinanceModule() {
    const panel = document.getElementById('admin-panel-finance');
    if (!panel) return;
    try {
      const data = await API.getAdminFinance({
        search: this.state.finSearch,
        status: this.state.finStatus,
        date_from: this.state.finDateFrom,
        date_to: this.state.finDateTo
      });
      const sum = data.summary || {};
      const charts = data.charts || {};
      const list = this.state.finTab === 'subscriptions' ? (data.subscriptionPayments || []) : (data.transactions || []);
      this.state.financeTransactions = data.transactions || [];

      const maxRev = Math.max(1, ...(charts.monthly || []).map(m => Number(m.revenue_usd || 0)));

      panel.innerHTML = `
        <div class="admin-top-actions">
          <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.downloadAuthenticatedFile('/api/admin/modules/finance/export/csv', 'aviora-finance-report.csv')">⬇ Export Financial CSV</button>
        </div>

        <div class="admin-kpi-strip">
          <div class="admin-kpi-box"><div class="admin-kpi-label">Verified Revenue</div><div class="admin-kpi-value" style="color:#10B981;">${this.fmtMoney(sum.total_verified_revenue_usd)}</div><div class="admin-kpi-sub">${sum.successful_count || 0} successful payments</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Pending Verification</div><div class="admin-kpi-value" style="color:#F59E0B;">${sum.pending_count || 0}</div><div class="admin-kpi-sub">${this.fmtMoney(sum.pending_amount_usd)} awaiting audit</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Failed / Refunded</div><div class="admin-kpi-value" style="color:#EF4444;">${sum.failed_refunded_count || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Subscription Revenue</div><div class="admin-kpi-value" style="color:var(--gold-700);">${this.fmtMoney(sum.subscription_revenue_usd)}</div></div>
        </div>

        <div class="admin-module-grid-2" style="margin-bottom: 1rem;">
          <div class="admin-module-card">
            <h3>Monthly Verified Revenue Trend</h3>
            ${(charts.monthly || []).length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);">No verified revenue transactions recorded in the selected range.</p>` : `
              <div class="admin-chart-bars">
                ${charts.monthly.map(m => `
                  <div class="admin-chart-bar-col" title="${m.month}: ${this.fmtMoney(m.revenue_usd)} (${m.count} tx)">
                    <div style="font-size:0.6233rem;font-weight:700;color:var(--charcoal-900);">${this.fmtMoney(m.revenue_usd)}</div>
                    <div class="admin-chart-bar-fill" style="height:${Math.max(8, Math.round((Number(m.revenue_usd) / maxRev) * 115))}px;"></div>
                    <div style="font-size:0.6233rem;color:var(--text-secondary);">${this.esc(m.month)}</div>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
          <div class="admin-module-card">
            <h3>Channel Breakdown</h3>
            ${(charts.methods || []).length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);">No payment channel records yet.</p>` : (charts.methods || []).map(ch => `
              <div style="display:flex;justify-content:space-between;padding:0.5rem 0;border-bottom:1px solid var(--border-light);font-size:0.7666rem;">
                <strong>${this.esc(ch.method)}</strong>
                <span>${ch.count} record(s) • <strong>${this.fmtMoney(ch.revenue_usd)}</strong></span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="admin-filter-row">
          <button type="button" class="btn btn-sm ${this.state.finTab === 'all' ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.finTab='all';AdminModules.loadFinanceModule()">All Transactions (${(data.transactions || []).length})</button>
          <button type="button" class="btn btn-sm ${this.state.finTab === 'subscriptions' ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.finTab='subscriptions';AdminModules.loadFinanceModule()">Subscription Payments (${(data.subscriptionPayments || []).length})</button>
          <input type="text" class="form-control" style="max-width:175px;" placeholder="Search student, TX ID, date..." value="${this.esc(this.state.finSearch)}" oninput="AdminModules.onFinSearch(this.value)" />
          <select class="form-control" style="max-width:125px;" onchange="AdminModules.state.finStatus=this.value;AdminModules.loadFinanceModule()">
            <option value="all" ${this.state.finStatus === 'all' ? 'selected' : ''}>All Statuses</option>
            <option value="successful" ${this.state.finStatus === 'successful' ? 'selected' : ''}>Successful</option>
            <option value="pending" ${this.state.finStatus === 'pending' ? 'selected' : ''}>Pending</option>
            <option value="failed" ${this.state.finStatus === 'failed' ? 'selected' : ''}>Failed</option>
            <option value="refunded" ${this.state.finStatus === 'refunded' ? 'selected' : ''}>Refunded</option>
          </select>
          <input type="date" class="form-control" style="max-width:128px;" value="${this.esc(this.state.finDateFrom)}" onchange="AdminModules.state.finDateFrom=this.value;AdminModules.loadFinanceModule()" />
          <input type="date" class="form-control" style="max-width:128px;" value="${this.esc(this.state.finDateTo)}" onchange="AdminModules.state.finDateTo=this.value;AdminModules.loadFinanceModule()" />
        </div>

        <div class="data-table-container">
          <div style="overflow-x: auto;">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Transaction ID</th>
                <th>Student</th>
                <th>Description &amp; Channel</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Date</th>
                <th>Receipt</th>
              </tr>
            </thead>
            <tbody>
              ${list.length === 0 ? `<tr><td colspan="7" style="text-align:center;color:var(--text-secondary);">No transactions match your search criteria.</td></tr>` : list.map(t => `
                <tr>
                  <td><strong style="font-family:monospace;font-size:0.7166rem;">${this.esc(t.transaction_id)}</strong></td>
                  <td><strong>${this.esc(t.student_name)}</strong><div style="font-size:0.6566rem;color:var(--text-secondary);">${this.esc(t.student_email)}</div></td>
                  <td><div>${this.esc(t.description)}</div><div style="font-size:0.6566rem;color:var(--gold-800);">${this.esc(t.payment_method)}</div></td>
                  <td><strong>${this.fmtMoney(t.amount, t.currency_symbol || '$')}</strong></td>
                  <td><span class="status-pill ${t.status === 'successful' ? 'active' : 'suspended'}">${this.esc(t.status)}</span></td>
                  <td style="font-size:0.6966rem;">${this.fmtDate(t.transaction_date, true)}</td>
                  <td><button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.openFinanceReceiptModal('${this.esc(t.ledger_id)}')">Receipt</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          </div>
        </div>
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color:var(--danger);">Error loading finance ledger: ${this.esc(err.message)}</p></div>`;
    }
  },

  onFinSearch(val) {
    this.state.finSearch = val;
    clearTimeout(this._finTimer);
    this._finTimer = setTimeout(() => this.loadFinanceModule(), 250);
  },

  openFinanceReceiptModal(ledgerId) {
    const t = (this.state.financeTransactions || []).find(x => x.ledger_id === ledgerId);
    if (!t) return;
    this.openModal(`Transaction Receipt: ${t.transaction_id}`, `
      <div class="admin-module-card" style="background:var(--bg-main);">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border-light);padding-bottom:0.75rem;margin-bottom:0.85rem;">
          <div>
            <div style="font-size:0.6566rem;color:var(--gold-800);font-weight:800;text-transform:uppercase;">Aviora Education Financial Record</div>
            <h3 style="margin:0.15rem 0 0;font-family:monospace;">${this.esc(t.transaction_id)}</h3>
          </div>
          <span class="status-pill ${t.status === 'successful' ? 'active' : 'suspended'}">${this.esc(t.status.toUpperCase())}</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;font-size:0.7766rem;">
          <div><strong>Student:</strong> ${this.esc(t.student_name)}</div>
          <div><strong>Email:</strong> ${this.esc(t.student_email)}</div>
          <div><strong>Service / Description:</strong> ${this.esc(t.description)}</div>
          <div><strong>Payment Method:</strong> ${this.esc(t.payment_method)}</div>
          <div><strong>Recorded Amount:</strong> ${this.fmtMoney(t.amount, t.currency_symbol)} (${this.esc(t.currency_code)})</div>
          <div><strong>Timestamp:</strong> ${this.fmtDate(t.transaction_date, true)}</div>
          <div><strong>Reference:</strong> ${this.esc(t.reference_number || '-')}</div>
          <div><strong>Verified By:</strong> ${this.esc(t.verified_by_name || (t.status === 'pending' ? 'Pending Verification' : 'System'))}</div>
        </div>
        ${t.notes ? `<div style="margin-top:0.85rem;font-size:0.7466rem;color:var(--text-secondary);"><strong>Notes:</strong> ${this.esc(t.notes)}</div>` : ''}
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:1rem;">
        <button type="button" class="btn btn-outline-gold btn-sm" onclick="window.print()">Print Receipt</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Close</button>
      </div>
    `, '660px');
  },

  // ==========================================================
  // MODULE 9: ENHANCED STUDENTS ACHIEVEMENTS
  // ==========================================================
  async loadAchievementsModule() {
    const panel = document.getElementById('admin-panel-achievements');
    if (!panel) return;
    try {
      const data = await API.getAdminModuleAchievements({
        status: this.state.achStatus,
        category: this.state.achCategory,
        search: this.state.achSearch
      });
      const list = data.achievements || [];
      const categories = data.categories || [];
      const milestones = data.studentMilestones || [];
      const counts = data.counts || {};
      this.state.achCategories = categories;
      this.state.achMilestones = milestones;
      this.state.achList = list;

      const badge = document.getElementById('admin-achievements-badge');
      if (badge) {
        badge.textContent = counts.pending || 0;
        badge.style.display = counts.pending > 0 ? 'inline-block' : 'none';
      }

      panel.innerHTML = `
        <div class="admin-filter-row">
          <button type="button" class="btn btn-sm ${this.state.achTab === 'list' ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.achTab='list';AdminModules.loadAchievementsModule()">Achievements &amp; Showcase (${counts.all || 0})</button>
          <button type="button" class="btn btn-sm ${this.state.achTab === 'milestones' ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.achTab='milestones';AdminModules.loadAchievementsModule()">Student Progress &amp; Milestones (${milestones.length})</button>
          <button type="button" class="btn btn-sm ${this.state.achTab === 'categories' ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.achTab='categories';AdminModules.loadAchievementsModule()">Categories &amp; Criteria (${categories.length})</button>
          <button type="button" class="btn btn-primary btn-sm" style="margin-left: auto;" onclick="AdminModules.openAwardAchievementModal()">+ Award Achievement</button>
        </div>

        ${this.state.achTab === 'list' ? `
          <div class="admin-filter-row">
            ${[['all', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Declined']].map(([k, lbl]) => `
              <button type="button" class="btn btn-sm ${this.state.achStatus === k ? 'btn-outline-gold' : 'btn-secondary'}" onclick="AdminModules.state.achStatus='${k}';AdminModules.loadAchievementsModule()">${lbl}</button>
            `).join('')}
            <select class="form-control" style="max-width:200px;" onchange="AdminModules.state.achCategory=this.value;AdminModules.loadAchievementsModule()">
              <option value="all" ${this.state.achCategory === 'all' ? 'selected' : ''}>All Categories</option>
              ${categories.map(cat => `<option value="${this.esc(cat.slug)}" ${this.state.achCategory === cat.slug ? 'selected' : ''}>${this.esc(cat.name)}</option>`).join('')}
            </select>
            <input type="text" class="form-control" style="max-width:230px;" placeholder="Search student or title..." value="${this.esc(this.state.achSearch)}" oninput="AdminModules.onAchSearch(this.value)" />
          </div>
          <div id="admin-achievements-list" style="display:flex;flex-direction:column;gap:1rem;">
            ${list.length === 0 ? `<div class="admin-module-card" style="text-align:center;color:var(--text-secondary);">No achievements match your filter.</div>` : list.map(a => `
              <div class="admin-module-card" style="display:flex;gap:1rem;flex-wrap:wrap;align-items:flex-start;">
                ${a.image_data ? `<img src="${this.esc(a.image_data)}" alt="${this.esc(a.title)}" title="Click to enlarge photo" onclick="if(typeof AvioraPayments!=='undefined'&&AvioraPayments.openImageModal){AvioraPayments.openImageModal(this.src, '${this.esc(a.title)} — ${this.esc(a.student_name)}');}" style="width:120px;height:95px;object-fit:cover;border-radius:8px;border:1px solid var(--border-light);cursor:zoom-in;" />` : ''}
                <div style="flex:1;min-width:240px;">
                  <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                    <strong style="font-size:0.9166rem;">${this.esc(a.title)}</strong>
                    <span class="badge-gold">${this.esc(a.category_label)}</span>
                    <span class="status-pill ${a.status === 'approved' ? 'active' : 'suspended'}">${this.esc(a.status)}</span>
                    ${a.source_type === 'admin_award' ? `<span class="badge-gold">Admin Award</span>` : ''}
                  </div>
                  <div style="font-size:0.7466rem;color:var(--text-secondary);margin:0.25rem 0;">
                    Student: <strong>${this.esc(a.student_name)}</strong> (${this.esc(a.student_grade)}) • Award: <strong>${this.esc(a.award)}</strong> • Mentor: ${this.esc(a.mentor_name)}
                  </div>
                  <p style="font-size:0.7766rem;margin:0.35rem 0;">${this.esc(a.summary)}</p>
                  ${a.reflection ? `<div style="font-size:0.7166rem;color:var(--text-secondary);margin:0.2rem 0;"><strong>Reflection:</strong> ${this.esc(a.reflection)}</div>` : ''}
                  ${a.materials ? `<div style="font-size:0.7166rem;color:var(--text-secondary);margin:0.2rem 0;"><strong>Materials / Medium:</strong> ${this.esc(a.materials)}</div>` : ''}
                  ${a.admin_notes ? `<div style="font-size:0.7166rem;color:var(--gold-800);margin:0.2rem 0;"><strong>Admin Note:</strong> ${this.esc(a.admin_notes)}</div>` : ''}
                  ${a.supporting_doc_url ? `<div style="font-size:0.7166rem;"><a href="${this.esc(a.supporting_doc_url)}" target="_blank" style="color:var(--gold-800);text-decoration:underline;">📎 ${this.esc(a.supporting_doc_name || 'Supporting Document')}</a></div>` : ''}
                </div>
                <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                  ${a.status !== 'approved' ? `<button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.reviewAchievement(${a.id}, 'approve')">Approve</button>` : ''}
                  ${a.status === 'pending' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.reviewAchievement(${a.id}, 'reject')">Decline</button>` : ''}
                  <button type="button" class="btn btn-secondary btn-sm" style="color:#EF4444;" onclick="AdminModules.deleteAchievement(${a.id})">Delete</button>
                </div>
              </div>
            `).join('')}
          </div>
        ` : (this.state.achTab === 'milestones' ? `
          <div class="data-table-container">
            <div style="overflow-x: auto;">
            <table class="admin-table">
              <thead><tr><th>Student</th><th>Completed Lessons</th><th>Graded Tasks</th><th>Approved Achievements</th><th>Earned Certificates</th><th>Recognize</th></tr></thead>
              <tbody>
                ${milestones.map(m => `
                  <tr>
                    <td><strong>${this.esc(m.name)}</strong><div style="font-size:0.6666rem;color:var(--text-secondary);">${this.esc(m.email)}</div></td>
                    <td><strong>${m.completed_lessons}</strong></td>
                    <td><strong>${m.completed_tasks}</strong></td>
                    <td><span class="badge-gold">${m.earned_achievements}</span></td>
                    <td><span class="badge-gold">${m.earned_certificates}</span></td>
                    <td><button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.openAwardAchievementModal(${m.id})">+ Award</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
            </div>
          </div>
        ` : `
          <div class="admin-module-grid-2">
            <div class="admin-module-card">
              <h3>Add / Edit Achievement Category</h3>
              <form onsubmit="AdminModules.submitAchievementCategory(event)" style="display:flex;flex-direction:column;gap:0.7rem;">
                <input type="hidden" id="ach-cat-id" />
                <div><label class="form-label">Category Name *</label><input type="text" id="ach-cat-name" class="form-control" required placeholder="e.g., Honor Roll STEM" /></div>
                <div><label class="form-label">Badge Icon</label><input type="text" id="ach-cat-icon" class="form-control" value="🏆" /></div>
                <div><label class="form-label">Description</label><textarea id="ach-cat-desc" class="form-control" rows="2"></textarea></div>
                <div><label class="form-label">Qualification Criteria</label><textarea id="ach-cat-criteria" class="form-control" rows="2" placeholder="Describe requirement criteria..."></textarea></div>
                <button type="submit" class="btn btn-primary btn-sm">Save Category &amp; Criteria</button>
              </form>
            </div>
            <div class="admin-module-card">
              <h3>Configured Categories</h3>
              ${categories.map(cat => `
                <div style="padding:0.65rem 0;border-bottom:1px solid var(--border-light);">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong>${this.esc(cat.badge_icon || '🏆')} ${this.esc(cat.name)}</strong>
                    <span class="badge-gold" style="font-size:0.6233rem;">${this.esc(cat.slug)}</span>
                  </div>
                  <div style="font-size:0.7166rem;color:var(--text-secondary);margin-top:0.2rem;">${this.esc(cat.description || '')}</div>
                  ${cat.criteria ? `<div style="font-size:0.6766rem;color:var(--gold-800);margin-top:0.2rem;">Criteria: ${this.esc(cat.criteria)}</div>` : ''}
                </div>
              `).join('')}
            </div>
          </div>
        `)}
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color:var(--danger);">Error loading achievements: ${this.esc(err.message)}</p></div>`;
    }
  },

  onAchSearch(val) {
    this.state.achSearch = val;
    clearTimeout(this._achTimer);
    this._achTimer = setTimeout(() => this.loadAchievementsModule(), 250);
  },

  openAwardAchievementModal(preselectStudentId = null) {
    const students = this.state.achMilestones || [];
    const categories = this.state.achCategories || [];
    this.state.pendingAchDoc = null;
    this.openModal('Recognize & Award Student Achievement', `
      <form onsubmit="AdminModules.submitAwardAchievement(event)" style="display:flex;flex-direction:column;gap:0.8rem;">
        <div>
          <label class="form-label">Student *</label>
          <select id="ach-award-student" class="form-control" required>
            <option value="">-- Select Student --</option>
            ${students.map(s => `<option value="${s.id}" ${Number(preselectStudentId) === Number(s.id) ? 'selected' : ''}>${this.esc(s.name)} (${s.completed_lessons} lessons completed)</option>`).join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.7rem;">
          <div>
            <label class="form-label">Achievement Title *</label>
            <input type="text" id="ach-award-title" class="form-control" required placeholder="e.g., Honor Scholar Recognition" />
          </div>
          <div>
            <label class="form-label">Category *</label>
            <select id="ach-award-category" class="form-control">
              ${categories.map(c => `<option value="${this.esc(c.slug)}">${this.esc(c.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div><label class="form-label">Award / Honor Label</label><input type="text" id="ach-award-label" class="form-control" value="Aviora Academic Excellence Award" /></div>
        <div><label class="form-label">Achievement Summary &amp; Criteria Met</label><textarea id="ach-award-summary" class="form-control" rows="2" placeholder="Describe the student milestone or performance achievement..."></textarea></div>
        <div>
          <label class="form-label">Supporting Document or Image (Optional)</label>
          <input type="file" class="form-control" onchange="AdminModules.handleAchievementDocUpload(this)" />
          <div id="ach-award-doc-status" style="font-size:0.6966rem;color:var(--gold-800);margin-top:0.25rem;"></div>
        </div>
        <label style="display:flex;align-items:center;gap:0.45rem;font-size:0.7566rem;cursor:pointer;">
          <input type="checkbox" id="ach-award-featured" /> Feature on Homepage Student Showcase (requires image)
        </label>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Award &amp; Publish to Profile</button>
        </div>
      </form>
    `, '660px');
  },

  async handleAchievementDocUpload(input) {
    const file = input?.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      const token = (typeof Storage !== 'undefined' && Storage.getToken) ? Storage.getToken() : localStorage.getItem('aviora_token');
      const res = await fetch('/api/messages/upload', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      this.state.pendingAchDoc = data;
      const st = document.getElementById('ach-award-doc-status');
      if (st) st.textContent = `Uploaded: ${data.fileName}`;
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async submitAwardAchievement(e) {
    e.preventDefault();
    const doc = this.state.pendingAchDoc;
    const isImage = doc && doc.fileType && doc.fileType.startsWith('image/');
    try {
      const res = await API.awardAdminAchievement({
        student_id: document.getElementById('ach-award-student').value,
        title: document.getElementById('ach-award-title').value.trim(),
        category: document.getElementById('ach-award-category').value,
        award: document.getElementById('ach-award-label').value.trim(),
        summary: document.getElementById('ach-award-summary').value.trim(),
        image_data: isImage ? doc.fileUrl : '',
        supporting_doc_url: doc?.fileUrl || '',
        supporting_doc_name: doc?.fileName || '',
        is_featured: Boolean(document.getElementById('ach-award-featured')?.checked)
      });
      showToast(res.message, 'success');
      this.closeModal();
      await this.loadAchievementsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async submitAchievementCategory(e) {
    e.preventDefault();
    try {
      const res = await API.saveAdminAchievementCategory({
        name: document.getElementById('ach-cat-name').value.trim(),
        badge_icon: document.getElementById('ach-cat-icon').value.trim(),
        description: document.getElementById('ach-cat-desc').value.trim(),
        criteria: document.getElementById('ach-cat-criteria').value.trim()
      });
      showToast(res.message, 'success');
      await this.loadAchievementsModule();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async reviewAchievement(id, action) {
    try {
      const res = await API.reviewAdminAchievement(id, { action });
      showToast(res.message, action === 'approve' ? 'success' : 'info');
      await this.loadAchievementsModule();
      if (typeof refreshStudentWorkShowcase === 'function') refreshStudentWorkShowcase();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async deleteAchievement(id) {
    showConfirm('Remove Achievement Entry', 'Remove this student achievement record?', async () => {
      try {
        const res = await API.deleteAdminAchievement(id);
        showToast(res.message, 'info');
        await this.loadAchievementsModule();
        if (typeof refreshStudentWorkShowcase === 'function') refreshStudentWorkShowcase();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  },

  // ==========================================================
  // MODULE 10: SUBSCRIPTIONS MANAGEMENT (PLANS CRUD + SUBSCRIBERS)
  // ==========================================================
  async loadSubscriptionsModule() {
    const panel = document.getElementById('admin-panel-subscriptions');
    if (!panel) return;
    try {
      const data = await API.getAdminModuleSubscriptions({
        status: this.state.subStatus,
        search: this.state.subSearch
      });
      const plans = data.plans || [];
      const subs = data.subscriptions || [];
      const c = data.counts || {};
      this.state.subPlans = plans;
      this.state.studentSubs = subs;

      panel.innerHTML = `
        <div class="admin-kpi-strip">
          <div class="admin-kpi-box"><div class="admin-kpi-label">Pending Approval</div><div class="admin-kpi-value" style="color:#F59E0B;">${c.pending_approval || c.pending || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Active Plans</div><div class="admin-kpi-value" style="color:#10B981;">${c.active || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Rejected</div><div class="admin-kpi-value" style="color:#EF4444;">${c.rejected || 0}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Expired / Completed</div><div class="admin-kpi-value">${(c.expired || 0) + (c.exhausted || 0)}</div></div>
          <div class="admin-kpi-box"><div class="admin-kpi-label">Cancelled / Overdue</div><div class="admin-kpi-value" style="color:#94A3B8;">${(c.cancelled || 0) + (c.overdue || 0)}</div></div>
        </div>

        <div class="admin-filter-row">
          <button type="button" class="btn btn-sm ${this.state.subTab === 'monitoring' ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.subTab='monitoring';AdminModules.loadSubscriptionsModule()">Student Subscriptions (${subs.length})</button>
          <button type="button" class="btn btn-sm ${this.state.subTab === 'plans' ? 'btn-primary' : 'btn-secondary'}" onclick="AdminModules.state.subTab='plans';AdminModules.loadSubscriptionsModule()">Manage Subscription Plans (${plans.length})</button>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-left:auto;">
            <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.downloadAuthenticatedFile('/api/admin/modules/subscriptions/export/csv', 'aviora-subscriptions.csv')">⬇ Export CSV</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.openPlanFormModal()">+ Create Subscription Plan</button>
          </div>
        </div>

        ${this.state.subTab === 'plans' ? `
          <div class="admin-module-grid-2">
            ${plans.map(p => `
              <div class="admin-module-card" style="opacity:${p.is_active ? '1' : '0.68'};">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;">
                  <div>
                    <span class="badge-gold">${this.esc(p.tier_label || 'Plan')}</span>
                    <h3 style="margin:0.35rem 0 0.2rem;">${this.esc(p.name)}</h3>
                    <div style="font-size:0.7366rem;color:var(--gold-800);font-weight:700;">${p.lessons_count} Lesson(s) • ${p.duration_days} Days Validity • ${this.fmtMoney(p.price_usd)}</div>
                  </div>
                  <span class="status-pill ${p.is_active ? 'active' : 'suspended'}">${p.is_active ? 'Active' : 'Disabled'}</span>
                </div>
                <p style="font-size:0.7466rem;color:var(--text-secondary);margin:0.55rem 0;">${this.esc(p.description)}</p>
                <div style="display:flex;gap:0.4rem;margin-top:0.75rem;">
                  <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.openPlanFormModal(${p.id})">Edit Plan</button>
                  <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.togglePlanActive(${p.id}, ${!p.is_active})">${p.is_active ? 'Deactivate' : 'Activate'}</button>
                </div>
              </div>
            `).join('')}
          </div>
        ` : `
          <div class="admin-filter-row">
            <input type="text" class="form-control" style="max-width:250px;" placeholder="Search student, plan, invoice..." value="${this.esc(this.state.subSearch)}" oninput="AdminModules.onSubSearch(this.value)" />
            <select class="form-control" style="max-width:190px;" onchange="AdminModules.state.subStatus=this.value;AdminModules.loadSubscriptionsModule()">
              <option value="all" ${this.state.subStatus === 'all' ? 'selected' : ''}>All Statuses</option>
              <option value="pending_approval" ${['pending_approval', 'pending'].includes(this.state.subStatus) ? 'selected' : ''}>Pending Approval (${c.pending_approval || 0})</option>
              <option value="active" ${this.state.subStatus === 'active' ? 'selected' : ''}>Active (${c.active || 0})</option>
              <option value="rejected" ${this.state.subStatus === 'rejected' ? 'selected' : ''}>Rejected (${c.rejected || 0})</option>
              <option value="expired" ${this.state.subStatus === 'expired' ? 'selected' : ''}>Expired (${c.expired || 0})</option>
              <option value="exhausted" ${this.state.subStatus === 'exhausted' ? 'selected' : ''}>Exhausted (${c.exhausted || 0})</option>
              <option value="overdue" ${this.state.subStatus === 'overdue' ? 'selected' : ''}>Overdue (${c.overdue || 0})</option>
              <option value="cancelled" ${this.state.subStatus === 'cancelled' ? 'selected' : ''}>Cancelled (${c.cancelled || 0})</option>
            </select>
          </div>
          <div class="data-table-container">
            <div style="overflow-x: auto;">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Plan &amp; Credits</th>
                  <th>Amount &amp; Invoice</th>
                  <th>Approval &amp; Validity</th>
                  <th>Status</th>
                  <th>Policy Actions</th>
                </tr>
              </thead>
              <tbody>
                ${subs.length === 0 ? `<tr><td colspan="6" style="text-align:center;color:var(--text-secondary);">No student subscriptions found matching your filter.</td></tr>` : subs.map(s => {
                  const st = String(s.effective_status || s.status || '').toLowerCase();
                  const isPending = st === 'pending_approval' || st === 'pending';
                  const isRejected = st === 'rejected';
                  const isActive = st === 'active';
                  const statusLabel = isPending ? 'Pending Approval' : (isRejected ? 'Rejected' : this.esc(s.effective_status));
                  const statusPillCls = isActive ? 'active' : (isPending ? 'pending' : 'suspended');
                  const amtDisplay = s.invoice_amount != null
                    ? `${this.esc(s.invoice_currency_symbol || '$')}${Number(s.invoice_amount).toFixed(2)}`
                    : this.fmtMoney(s.price_paid);
                  return `
                  <tr>
                    <td><strong>${this.esc(s.student_name)}</strong><div style="font-size:0.6666rem;color:var(--text-secondary);">${this.esc(s.student_email)}</div></td>
                    <td><strong>${this.esc(s.plan_name)}</strong><div style="font-size:0.6766rem;color:var(--gold-800);">${s.lessons_total} lesson(s) • ${s.duration_days || 30}d window</div></td>
                    <td><strong>${amtDisplay}</strong><div style="font-size:0.6566rem;color:var(--text-secondary);">${this.esc(s.invoice_number || s.transaction_code || 'Direct Record')}</div></td>
                    <td style="font-size:0.6966rem;">
                      ${isPending
                        ? `<div style="color:#D97706;font-weight:700;">Awaiting Admin Verification</div><div>Submitted: ${this.fmtDate(s.payment_submitted_at || s.created_at)}</div>`
                        : (isRejected
                          ? `<div style="color:#EF4444;font-weight:700;">Not Activated</div><div style="color:var(--text-secondary);">${this.esc(s.admin_notes || 'Payment rejected')}</div>`
                          : `<div>Approved/Start: ${this.fmtDate(s.start_date || s.approved_at || s.purchase_date)}</div><div>Exp: ${this.fmtDate(s.expires_at)} (${s.days_remaining}d left)</div>`)}
                    </td>
                    <td><span class="status-pill ${statusPillCls}">${statusLabel}</span></td>
                    <td>
                      <div style="display:flex;gap:0.3rem;flex-wrap:wrap;">
                        ${s.payment_id ? `<button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraPayments.viewProofScreenshot(${s.payment_id})">View Proof</button>` : ''}
                        ${isPending ? `
                          <button type="button" class="btn btn-sm" style="background:#16A34A;color:#FFFFFF;border:none;font-weight:700;" onclick="AdminModules.manageStudentSub(${s.id}, 'approve')">Approve</button>
                          <button type="button" class="btn btn-secondary btn-sm" style="color:#EF4444;border-color:rgba(239,68,68,0.45);" onclick="AdminModules.manageStudentSub(${s.id}, 'reject')">Reject</button>
                        ` : `
                          ${isActive ? `<button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.manageStudentSub(${s.id}, 'mark_overdue')">Overdue</button>` : ''}
                          ${st !== 'cancelled' && !isRejected ? `<button type="button" class="btn btn-secondary btn-sm" style="color:#EF4444;" onclick="AdminModules.manageStudentSub(${s.id}, 'cancel')">Cancel</button>` : ''}
                        `}
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
            </div>
          </div>
        `}
      `;
    } catch (err) {
      panel.innerHTML = `<div class="admin-module-card"><p style="color:var(--danger);">Error loading subscriptions: ${this.esc(err.message)}</p></div>`;
    }
  },

  onSubSearch(val) {
    this.state.subSearch = val;
    clearTimeout(this._subTimer);
    this._subTimer = setTimeout(() => this.loadSubscriptionsModule(), 250);
  },

  openPlanFormModal(planId = null) {
    const existing = planId ? (this.state.subPlans || []).find(p => Number(p.id) === Number(planId)) : null;
    this.openModal(existing ? `Edit Plan: ${existing.name}` : 'Create New Subscription Plan', `
      <form onsubmit="AdminModules.submitPlanForm(event, ${existing ? existing.id : 'null'})" style="display:flex;flex-direction:column;gap:0.75rem;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.7rem;">
          <div><label class="form-label">Plan Name *</label><input type="text" id="plan-form-name" class="form-control" required value="${this.esc(existing?.name || '')}" placeholder="e.g., 10 Lessons Bundle" /></div>
          <div><label class="form-label">Tier Label</label><input type="text" id="plan-form-tier" class="form-control" value="${this.esc(existing?.tier_label || 'Custom Plan')}" /></div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:0.7rem;">
          <div><label class="form-label">Lessons Count *</label><input type="number" id="plan-form-lessons" class="form-control" required min="1" value="${existing?.lessons_count || 4}" /></div>
          <div><label class="form-label">Validity (Days) *</label><input type="number" id="plan-form-days" class="form-control" required min="1" value="${existing?.duration_days || 30}" /></div>
          <div><label class="form-label">Base Price (USD)</label><input type="number" step="0.01" id="plan-form-price" class="form-control" min="0" value="${existing?.price_usd ?? 200}" /></div>
        </div>
        <div><label class="form-label">Description</label><textarea id="plan-form-desc" class="form-control" rows="2">${this.esc(existing?.description || '')}</textarea></div>
        <div><label class="form-label">Features (One per line)</label><textarea id="plan-form-features" class="form-control" rows="4">${this.esc((existing?.features || []).join('\n'))}</textarea></div>
        <div style="display:flex;gap:1.25rem;flex-wrap:wrap;font-size:0.7566rem;">
          <label><input type="checkbox" id="plan-form-active" ${existing ? (existing.is_active ? 'checked' : '') : 'checked'} /> Plan Active</label>
          <label><input type="checkbox" id="plan-form-popular" ${existing?.is_popular ? 'checked' : ''} /> Highlight Popular</label>
          <label><input type="checkbox" id="plan-form-suggested" ${existing?.is_suggested ? 'checked' : ''} /> Highlight Suggested</label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${existing ? 'Save Plan Changes' : 'Create Plan'}</button>
        </div>
      </form>
    `, '660px');
  },

  async submitPlanForm(e, planId) {
    e.preventDefault();
    const payload = {
      name: document.getElementById('plan-form-name').value.trim(),
      tier_label: document.getElementById('plan-form-tier').value.trim(),
      lessons_count: Number(document.getElementById('plan-form-lessons').value),
      duration_days: Number(document.getElementById('plan-form-days').value),
      price_usd: Number(document.getElementById('plan-form-price').value),
      description: document.getElementById('plan-form-desc').value.trim(),
      features: document.getElementById('plan-form-features').value.split('\n').map(s => s.trim()).filter(Boolean),
      is_active: Boolean(document.getElementById('plan-form-active').checked),
      is_popular: Boolean(document.getElementById('plan-form-popular').checked),
      is_suggested: Boolean(document.getElementById('plan-form-suggested').checked)
    };
    try {
      const res = planId ? await API.updateAdminSubscriptionPlan(planId, payload) : await API.createAdminSubscriptionPlan(payload);
      showToast(res.message, 'success');
      this.closeModal();
      await this.loadSubscriptionsModule();
      if (typeof AvioraSiteSetup !== 'undefined') AvioraSiteSetup.loadPublicPlans();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async togglePlanActive(planId, nextActive) {
    try {
      const res = await API.updateAdminSubscriptionPlan(planId, { is_active: nextActive });
      showToast(res.message, 'success');
      await this.loadSubscriptionsModule();
      if (typeof AvioraSiteSetup !== 'undefined') AvioraSiteSetup.loadPublicPlans();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async manageStudentSub(subId, action, overrideReason = null) {
    let reason = overrideReason != null ? String(overrideReason).trim() : '';
    if (action === 'approve') {
      const ok = window.confirm('Confirm that payment funds have been verified and approve this subscription? Start date and expiration date will be set from today.');
      if (!ok) return;
      reason = 'Payment verified and approved by administrator.';
    } else if (action === 'reject') {
      reason = window.prompt('Enter rejection reason (visible to student):', 'Payment funds not received / screenshot verification insufficient.');
      if (reason === null) return;
    } else if (action === 'mark_overdue') {
      const ok = window.confirm('Mark this student subscription as Overdue and notify the student?');
      if (!ok) return;
      reason = reason || 'Marked overdue by administrator.';
    } else if (action === 'cancel' && overrideReason === null) {
      const sub = (this.state.studentSubs || []).find(item => Number(item.id) === Number(subId));
      const studentLabel = sub ? `${sub.student_name || 'Student'} (${sub.plan_name || 'Subscription'})` : `Subscription #${subId}`;
      this.openModal('Confirm Subscription Cancellation', `
        <div style="display:flex;flex-direction:column;gap:0.85rem;">
          <div style="padding:0.75rem 0.9rem;border-radius:8px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.28);color:#991B1B;font-size:0.82rem;line-height:1.45;">
            <strong>Are you sure you want to cancel ${this.esc(studentLabel)}?</strong><br/>
            This will immediately set the subscription status to <strong>Cancelled</strong>, revoke access to subscription-exclusive features, and notify the student via in-app notification and email.
          </div>
          <div>
            <label class="form-label" for="cancel-sub-reason-input">Cancellation Reason / Note</label>
            <input type="text" id="cancel-sub-reason-input" class="form-control" value="Cancelled by administrator" placeholder="Enter reason for cancellation..." />
          </div>
          <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Keep Subscription</button>
            <button type="button" class="btn btn-sm" style="background:#DC2626;color:#FFFFFF;border:none;font-weight:700;" onclick="AdminModules.confirmCancelStudentSub(${subId})">Confirm Cancel Subscription</button>
          </div>
        </div>
      `, '500px');
      return;
    }
    try {
      const res = await API.updateAdminStudentSubscriptionStatus(subId, {
        action,
        extend_days: 30,
        reason,
        admin_notes: reason
      });
      showToast(res.message, (action === 'reject' || action === 'cancel') ? 'warning' : 'success');
      await this.loadSubscriptionsModule();
      if (document.getElementById('admin-panel-students')?.style.display !== 'none') {
        this.loadStudentsModule?.();
      }
      if (typeof Admin !== 'undefined' && Admin.loadDashboardMetrics) Admin.loadDashboardMetrics();
      if (typeof AvioraPayments !== 'undefined' && AvioraPayments.loadAdminPayments) {
        AvioraPayments.loadAdminPayments(AvioraPayments.adminFilter || 'all');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  async confirmCancelStudentSub(subId) {
    const input = document.getElementById('cancel-sub-reason-input');
    const reason = (input ? input.value : '').trim() || 'Cancelled by administrator';
    this.closeModal();
    await this.manageStudentSub(subId, 'cancel', reason);
  },

  // ==========================================
  // VOUCHER CODES MANAGEMENT & MONITORING
  // ==========================================
  voucherState: {
    search: '',
    status: 'all',
    sort: 'newest',
    vouchers: [],
    students: [],
    summary: {}
  },

  fmtVoucherAmount(v) {
    if (!v) return '₱0';
    if (v.discount_type === 'percent' || (Number(v.discount_amount || 0) <= 0 && Number(v.discount_percent || 0) > 0)) {
      return `${Number(v.discount_percent || 0)}% OFF`;
    }
    const sym = (v.currency_code || 'PHP') === 'USD' ? '$' : '₱';
    const amt = Number(v.discount_amount || 0);
    return `${sym}${amt.toLocaleString('en-US', { minimumFractionDigits: amt % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
  },

  generateRandomVoucherCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 6; i++) suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    const input = document.getElementById('voucher-create-code');
    if (input) input.value = `AVIORA-${suffix}`;
  },

  async loadVouchersModule() {
    const panel = document.getElementById('admin-panel-vouchers');
    if (!panel) return;
    panel.innerHTML = `<div class="data-table-container" style="padding:2rem;text-align:center;color:var(--text-secondary);">Loading Voucher Codes...</div>`;
    try {
      const qs = new URLSearchParams({
        search: this.voucherState.search || '',
        status: this.voucherState.status || 'all',
        sort: this.voucherState.sort || 'newest'
      });
      const res = await this.api(`/admin/vouchers?${qs.toString()}`);
      this.voucherState.vouchers = res.vouchers || [];
      this.voucherState.students = res.students || [];
      this.voucherState.summary = res.summary || {};
      this.renderVouchersPanel();
    } catch (err) {
      panel.innerHTML = `<div class="data-table-container" style="padding:2rem;text-align:center;color:#DC2626;">${this.esc(err.message || 'Failed to load vouchers.')}</div>`;
    }
  },

  renderVouchersPanel() {
    const panel = document.getElementById('admin-panel-vouchers');
    if (!panel) return;
    const s = this.voucherState.summary || {};
    const vouchers = this.voucherState.vouchers || [];
    const students = this.voucherState.students || [];

    const studentOptions = students.map(st =>
      `<option value="${st.id}">${this.esc(st.name)} (${this.esc(st.student_code)} • ${this.esc(st.email)})</option>`
    ).join('');

    const statusBadge = (status) => {
      if (status === 'active') {
        return `<span style="display:inline-flex;align-items:center;padding:0.2rem 0.55rem;border-radius:999px;font-size:0.64rem;font-weight:700;background:rgba(16,185,129,0.12);color:#059669;border:1px solid rgba(16,185,129,0.28);">ACTIVE</span>`;
      }
      if (status === 'expired') {
        return `<span style="display:inline-flex;align-items:center;padding:0.2rem 0.55rem;border-radius:999px;font-size:0.64rem;font-weight:700;background:rgba(245,158,11,0.12);color:#D97706;border:1px solid rgba(245,158,11,0.28);">EXPIRED</span>`;
      }
      return `<span style="display:inline-flex;align-items:center;padding:0.2rem 0.55rem;border-radius:999px;font-size:0.64rem;font-weight:700;background:rgba(220,38,38,0.10);color:#DC2626;border:1px solid rgba(220,38,38,0.25);">DISABLED</span>`;
    };

    const rowsHtml = vouchers.length === 0
      ? `<tr><td colspan="8" style="text-align:center;padding:2rem;color:var(--text-secondary);">No voucher codes match the selected filter.</td></tr>`
      : vouchers.map(v => {
          const effStatus = v.effective_status || 'active';
          const assignedText = v.assigned_student_name
            ? `<div style="font-weight:600;color:var(--charcoal-900);">${this.esc(v.assigned_student_name)}</div><div style="font-size:0.63rem;color:var(--text-secondary);">${this.esc(v.assigned_student_code || '')} • ${this.esc(v.assigned_student_email || '')}</div>`
            : `<span style="color:var(--gold-800);font-weight:600;">All Eligible Students</span>`;
          const usageText = v.max_uses
            ? `${Number(v.used_count || 0)} / ${Number(v.max_uses)}`
            : `${Number(v.used_count || 0)} / Unlimited`;
          const expText = v.expires_at ? this.esc(String(v.expires_at).slice(0, 10)) : 'No Expiration';
          const toggleLabel = effStatus === 'active' ? 'Disable' : 'Activate';
          const nextStatus = effStatus === 'active' ? 'disabled' : 'active';

          return `
            <tr>
              <td>
                <div style="font-weight:800;color:var(--gold-800);letter-spacing:0.04em;">${this.esc(v.code)}</div>
                ${v.description ? `<div style="font-size:0.63rem;color:var(--text-secondary);max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${this.esc(v.description)}">${this.esc(v.description)}</div>` : ''}
              </td>
              <td><strong style="color:#059669;">${this.esc(this.fmtVoucherAmount(v))}</strong></td>
              <td>${assignedText}</td>
              <td>${this.fmtDate(v.created_at)}</td>
              <td>${expText}</td>
              <td><strong>${usageText}</strong></td>
              <td>${statusBadge(effStatus)}</td>
              <td>
                <div style="display:flex;gap:0.3rem;flex-wrap:wrap;">
                  <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.24rem 0.55rem;font-size:0.64rem;" onclick="AdminModules.viewVoucherDetails(${v.id})">View</button>
                  <button type="button" class="btn btn-secondary btn-sm" style="padding:0.24rem 0.55rem;font-size:0.64rem;" onclick="AdminModules.openEditVoucherModal(${v.id})">Edit</button>
                  <button type="button" class="btn btn-primary btn-sm" style="padding:0.24rem 0.55rem;font-size:0.64rem;" onclick="AdminModules.openSendVoucherModal(${v.id})" ${effStatus !== 'active' ? 'disabled title="Only active vouchers can be sent"' : ''}>Send Voucher</button>
                  <button type="button" class="btn btn-secondary btn-sm" style="padding:0.24rem 0.55rem;font-size:0.64rem;" onclick="AdminModules.toggleVoucherStatus(${v.id}, '${nextStatus}')">${toggleLabel}</button>
                  <button type="button" class="btn btn-secondary btn-sm" style="padding:0.24rem 0.55rem;font-size:0.64rem;color:#DC2626;" onclick="AdminModules.deleteVoucher(${v.id}, '${this.esc(v.code)}')">Delete</button>
                </div>
              </td>
            </tr>
          `;
        }).join('');

    panel.innerHTML = `
      <div class="admin-section-header">
        <div>
          <h2 class="admin-title" style="margin:0;">Voucher Codes &amp; Student Discounts</h2>
          <p style="margin:0.2rem 0 0;color:var(--text-secondary);font-size:0.74rem;">Create discount vouchers, notify students directly, and monitor billing redemptions.</p>
        </div>
        <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.loadVouchersModule()">↻ Refresh</button>
      </div>

      <!-- Monitoring Summary Cards -->
      <div class="admin-metrics-grid" style="grid-template-columns: repeat(5, minmax(0, 1fr));">
        <div class="admin-stat-card">
          <div class="admin-stat-val">${Number(s.total_vouchers || 0)}</div>
          <div class="admin-stat-label">Total Vouchers Created</div>
        </div>
        <div class="admin-stat-card">
          <div class="admin-stat-val" style="color:#059669;">${Number(s.active_vouchers || 0)}</div>
          <div class="admin-stat-label">Active Vouchers</div>
        </div>
        <div class="admin-stat-card">
          <div class="admin-stat-val" style="color:#D97706;">${Number(s.expired_vouchers || 0)}</div>
          <div class="admin-stat-label">Expired Vouchers</div>
        </div>
        <div class="admin-stat-card">
          <div class="admin-stat-val" style="color:var(--gold-700);">${Number(s.total_redemptions || 0)}</div>
          <div class="admin-stat-label">Successful Redemptions</div>
        </div>
        <div class="admin-stat-card">
          <div class="admin-stat-val" style="color:var(--charcoal-900);">₱${Number(s.total_discount_given || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</div>
          <div class="admin-stat-label">Total Discount Given</div>
        </div>
      </div>

      <!-- Create Voucher Form -->
      <div class="data-table-container" style="padding:1.15rem 1.25rem;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.85rem;padding-bottom:0.6rem;border-bottom:1px solid rgba(198,138,40,0.16);">
          <div>
            <h3 style="margin:0;font-size:0.94rem;color:var(--charcoal-900);">Create Discount Voucher Code</h3>
            <p style="margin:0.15rem 0 0;font-size:0.7rem;color:var(--text-secondary);">Configure a custom or auto-generated code to deduct a fixed or percentage discount during student billing.</p>
          </div>
          <span class="badge-gold">New Voucher</span>
        </div>
        <form id="admin-create-voucher-form" onsubmit="AdminModules.createVoucher(event)">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0.8rem;">
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Voucher Code *</label>
              <div style="display:flex;gap:0.35rem;">
                <input type="text" id="voucher-create-code" class="form-control" placeholder="e.g. AVIORA500" style="text-transform:uppercase;font-weight:700;" required />
                <button type="button" class="btn btn-outline-gold btn-sm" onclick="AdminModules.generateRandomVoucherCode()" title="Generate unique code" style="white-space:nowrap;">Generate</button>
              </div>
            </div>
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Discount Type</label>
              <select id="voucher-create-type" class="form-control" onchange="const c=document.getElementById('voucher-create-currency-wrap'); if(c) c.style.display=this.value==='fixed'?'block':'none';">
                <option value="fixed" selected>Fixed Amount (₱ / $)</option>
                <option value="percent">Percentage (%)</option>
              </select>
            </div>
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Discount Amount *</label>
              <input type="number" id="voucher-create-amount" class="form-control" min="1" step="0.01" placeholder="500" required />
            </div>
            <div id="voucher-create-currency-wrap">
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Currency</label>
              <select id="voucher-create-currency" class="form-control">
                <option value="PHP" selected>PHP (₱)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Assigned Student</label>
              <select id="voucher-create-student" class="form-control">
                <option value="">All Eligible Students</option>
                ${studentOptions}
              </select>
            </div>
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Expiration Date</label>
              <input type="date" id="voucher-create-expires" class="form-control" />
            </div>
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Usage Limit</label>
              <input type="number" id="voucher-create-max-uses" class="form-control" min="1" placeholder="Unlimited if blank" />
            </div>
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Status</label>
              <select id="voucher-create-status" class="form-control">
                <option value="active" selected>Active</option>
                <option value="disabled">Disabled</option>
                <option value="expired">Expired</option>
              </select>
            </div>
          </div>
          <div style="margin-top:0.8rem;display:grid;grid-template-columns:1fr auto;gap:0.8rem;align-items:end;">
            <div>
              <label class="form-label" style="font-size:0.72rem;font-weight:700;">Description (Optional)</label>
              <input type="text" id="voucher-create-description" class="form-control" placeholder="e.g. Welcome scholarship discount for Q4 enrollment" />
            </div>
            <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;">
              <label style="display:inline-flex;align-items:center;gap:0.4rem;font-size:0.72rem;font-weight:600;color:var(--charcoal-800);cursor:pointer;">
                <input type="checkbox" id="voucher-create-notify" checked />
                Send Notification to Assigned Student
              </label>
              <button type="submit" class="btn btn-primary" id="btn-create-voucher" style="padding:0.55rem 1.25rem;font-weight:700;">Create Voucher</button>
            </div>
          </div>
        </form>
      </div>

      <!-- Voucher Code List -->
      <div class="data-table-container">
        <div class="table-toolbar" style="border:none;border-bottom:1px solid rgba(198,138,40,0.16);border-radius:0;">
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;">
            <input type="text" id="voucher-search-input" class="form-control" style="min-width:210px;" placeholder="Search code, student, description..." value="${this.esc(this.voucherState.search)}" oninput="AdminModules.onVoucherFilterChanged()" />
            <select id="voucher-status-filter" class="form-control" style="max-width:150px;" onchange="AdminModules.onVoucherFilterChanged()">
              <option value="all" ${this.voucherState.status === 'all' ? 'selected' : ''}>All Status</option>
              <option value="active" ${this.voucherState.status === 'active' ? 'selected' : ''}>Active</option>
              <option value="expired" ${this.voucherState.status === 'expired' ? 'selected' : ''}>Expired</option>
              <option value="disabled" ${this.voucherState.status === 'disabled' ? 'selected' : ''}>Disabled</option>
            </select>
            <select id="voucher-sort-select" class="form-control" style="max-width:170px;" onchange="AdminModules.onVoucherFilterChanged()">
              <option value="newest" ${this.voucherState.sort === 'newest' ? 'selected' : ''}>Sort: Newest</option>
              <option value="oldest" ${this.voucherState.sort === 'oldest' ? 'selected' : ''}>Sort: Oldest</option>
              <option value="highest_discount" ${this.voucherState.sort === 'highest_discount' ? 'selected' : ''}>Sort: Highest Discount</option>
              <option value="most_used" ${this.voucherState.sort === 'most_used' ? 'selected' : ''}>Sort: Most Used</option>
              <option value="expiring_soon" ${this.voucherState.sort === 'expiring_soon' ? 'selected' : ''}>Sort: Expiring Soon</option>
            </select>
          </div>
        </div>
        <div style="overflow-x:auto;">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Voucher Code</th>
                <th>Discount Amount</th>
                <th>Assigned Student</th>
                <th>Date Created</th>
                <th>Expiration Date</th>
                <th>Usage / Redemptions</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  onVoucherFilterChanged() {
    this.voucherState.search = document.getElementById('voucher-search-input')?.value || '';
    this.voucherState.status = document.getElementById('voucher-status-filter')?.value || 'all';
    this.voucherState.sort = document.getElementById('voucher-sort-select')?.value || 'newest';
    clearTimeout(this._voucherTimer);
    this._voucherTimer = setTimeout(() => this.loadVouchersModule(), 220);
  },

  async createVoucher(e) {
    if (e) e.preventDefault();
    const btn = document.getElementById('btn-create-voucher');
    const code = document.getElementById('voucher-create-code')?.value?.trim() || '';
    const discount_type = document.getElementById('voucher-create-type')?.value || 'fixed';
    const discount_amount = document.getElementById('voucher-create-amount')?.value;
    const currency_code = document.getElementById('voucher-create-currency')?.value || 'PHP';
    const assigned_student_id = document.getElementById('voucher-create-student')?.value || null;
    const expires_at = document.getElementById('voucher-create-expires')?.value || null;
    const max_uses = document.getElementById('voucher-create-max-uses')?.value || null;
    const status = document.getElementById('voucher-create-status')?.value || 'active';
    const description = document.getElementById('voucher-create-description')?.value?.trim() || '';
    const send_notification = Boolean(document.getElementById('voucher-create-notify')?.checked);

    try {
      if (btn) { btn.disabled = true; btn.textContent = 'Creating...'; }
      const res = await this.api('/admin/vouchers', {
        method: 'POST',
        body: {
          code,
          discount_type,
          discount_amount,
          currency_code,
          assigned_student_id: assigned_student_id ? parseInt(assigned_student_id, 10) : null,
          expires_at: expires_at || null,
          max_uses: max_uses ? parseInt(max_uses, 10) : null,
          status,
          description,
          send_notification
        }
      });
      showToast(res.message || 'Voucher created!', 'success');
      await this.loadVouchersModule();
    } catch (err) {
      showToast(err.message || 'Failed to create voucher.', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Create Voucher'; }
    }
  },

  async viewVoucherDetails(id) {
    try {
      const res = await this.api(`/admin/vouchers/${id}`);
      const v = res.voucher || {};
      const redemptions = res.redemptions || [];
      const redHtml = redemptions.length === 0
        ? `<p style="color:var(--text-secondary);font-size:0.78rem;">No students have redeemed this voucher yet.</p>`
        : `
          <div style="overflow-x:auto;">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Invoice</th>
                  <th>Discount</th>
                  <th>Final Paid</th>
                  <th>Redeemed At</th>
                </tr>
              </thead>
              <tbody>
                ${redemptions.map(r => `
                  <tr>
                    <td><strong>${this.esc(r.student_name || 'Student')}</strong><br><span style="font-size:0.65rem;color:var(--text-secondary);">${this.esc(r.student_email || '')}</span></td>
                    <td>${this.esc(r.invoice_number || '—')}<br><span style="font-size:0.65rem;color:var(--text-secondary);">${this.esc(r.invoice_title || '')}</span></td>
                    <td><strong style="color:#059669;">-${this.esc(r.currency_code || 'PHP')} ${Number(r.discount_amount || 0).toLocaleString()}</strong></td>
                    <td>${this.esc(r.currency_code || 'PHP')} ${Number(r.final_amount || 0).toLocaleString()}</td>
                    <td>${this.fmtDate(r.redeemed_at, true)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      this.openModal(`Voucher Details: ${v.code || ''}`, `
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0.75rem;margin-bottom:1rem;padding:0.9rem;background:#FAF8F4;border:1px solid rgba(198,138,40,0.22);border-radius:10px;font-size:0.78rem;">
          <div><strong>Code:</strong> ${this.esc(v.code || '')}</div>
          <div><strong>Discount:</strong> ${this.esc(this.fmtVoucherAmount(v))}</div>
          <div><strong>Assigned Student:</strong> ${this.esc(v.assigned_student_name || 'All Eligible Students')}</div>
          <div><strong>Status:</strong> ${this.esc((v.effective_status || 'active').toUpperCase())}</div>
          <div><strong>Expiration:</strong> ${v.expires_at ? this.esc(String(v.expires_at).slice(0, 10)) : 'No Expiration'}</div>
          <div><strong>Usage:</strong> ${Number(v.used_count || 0)} / ${v.max_uses ? Number(v.max_uses) : 'Unlimited'}</div>
          <div style="grid-column:1/-1;"><strong>Description:</strong> ${this.esc(v.description || '—')}</div>
        </div>
        <h4 style="margin:0 0 0.5rem;font-size:0.86rem;">Redemption History (${redemptions.length})</h4>
        ${redHtml}
      `, '740px');
    } catch (err) {
      showToast(err.message || 'Failed to load voucher details.', 'error');
    }
  },

  openEditVoucherModal(id) {
    const v = (this.voucherState.vouchers || []).find(item => Number(item.id) === Number(id));
    if (!v) return;
    const studentOptions = (this.voucherState.students || []).map(st =>
      `<option value="${st.id}" ${Number(v.assigned_student_id) === Number(st.id) ? 'selected' : ''}>${this.esc(st.name)} (${this.esc(st.student_code)})</option>`
    ).join('');
    const currentAmt = v.discount_type === 'percent' ? Number(v.discount_percent || 0) : Number(v.discount_amount || 0);
    const expVal = v.expires_at ? String(v.expires_at).slice(0, 10) : '';

    this.openModal(`Edit Voucher: ${v.code}`, `
      <form onsubmit="AdminModules.saveVoucherEdit(event, ${v.id})">
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0.8rem;">
          <div>
            <label class="form-label">Voucher Code</label>
            <input type="text" id="edit-v-code" class="form-control" value="${this.esc(v.code)}" style="text-transform:uppercase;font-weight:700;" required />
          </div>
          <div>
            <label class="form-label">Discount Type</label>
            <select id="edit-v-type" class="form-control">
              <option value="fixed" ${v.discount_type !== 'percent' ? 'selected' : ''}>Fixed Amount</option>
              <option value="percent" ${v.discount_type === 'percent' ? 'selected' : ''}>Percentage (%)</option>
            </select>
          </div>
          <div>
            <label class="form-label">Discount Amount</label>
            <input type="number" id="edit-v-amount" class="form-control" min="1" step="0.01" value="${currentAmt}" required />
          </div>
          <div>
            <label class="form-label">Currency</label>
            <select id="edit-v-currency" class="form-control">
              <option value="PHP" ${(v.currency_code || 'PHP') === 'PHP' ? 'selected' : ''}>PHP (₱)</option>
              <option value="USD" ${v.currency_code === 'USD' ? 'selected' : ''}>USD ($)</option>
            </select>
          </div>
          <div>
            <label class="form-label">Assigned Student</label>
            <select id="edit-v-student" class="form-control">
              <option value="">All Eligible Students</option>
              ${studentOptions}
            </select>
          </div>
          <div>
            <label class="form-label">Expiration Date</label>
            <input type="date" id="edit-v-expires" class="form-control" value="${this.esc(expVal)}" />
          </div>
          <div>
            <label class="form-label">Usage Limit</label>
            <input type="number" id="edit-v-max-uses" class="form-control" min="1" value="${v.max_uses ? Number(v.max_uses) : ''}" placeholder="Unlimited" />
          </div>
          <div>
            <label class="form-label">Status</label>
            <select id="edit-v-status" class="form-control">
              <option value="active" ${v.effective_status === 'active' ? 'selected' : ''}>Active</option>
              <option value="disabled" ${v.effective_status === 'disabled' ? 'selected' : ''}>Disabled</option>
              <option value="expired" ${v.effective_status === 'expired' ? 'selected' : ''}>Expired</option>
            </select>
          </div>
          <div style="grid-column:1/-1;">
            <label class="form-label">Description</label>
            <input type="text" id="edit-v-description" class="form-control" value="${this.esc(v.description || '')}" />
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:1rem;">
          <button type="button" class="btn btn-secondary" onclick="AdminModules.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    `, '640px');
  },

  async saveVoucherEdit(e, id) {
    if (e) e.preventDefault();
    try {
      const res = await this.api(`/admin/vouchers/${id}`, {
        method: 'PUT',
        body: {
          code: document.getElementById('edit-v-code')?.value?.trim(),
          discount_type: document.getElementById('edit-v-type')?.value,
          discount_amount: Number(document.getElementById('edit-v-amount')?.value),
          currency_code: document.getElementById('edit-v-currency')?.value,
          assigned_student_id: document.getElementById('edit-v-student')?.value ? parseInt(document.getElementById('edit-v-student').value, 10) : null,
          expires_at: document.getElementById('edit-v-expires')?.value || null,
          max_uses: document.getElementById('edit-v-max-uses')?.value ? parseInt(document.getElementById('edit-v-max-uses').value, 10) : null,
          status: document.getElementById('edit-v-status')?.value,
          description: document.getElementById('edit-v-description')?.value?.trim() || ''
        }
      });
      this.closeModal();
      showToast(res.message || 'Voucher updated.', 'success');
      await this.loadVouchersModule();
    } catch (err) {
      showToast(err.message || 'Failed to update voucher.', 'error');
    }
  },

  async toggleVoucherStatus(id, nextStatus) {
    try {
      const res = await this.api(`/admin/vouchers/${id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus }
      });
      showToast(res.message || 'Voucher status updated.', 'success');
      await this.loadVouchersModule();
    } catch (err) {
      showToast(err.message || 'Failed to update voucher status.', 'error');
    }
  },

  async deleteVoucher(id, code) {
    if (!window.confirm(`Delete voucher "${code}"? This cannot be undone.`)) return;
    try {
      const res = await this.api(`/admin/vouchers/${id}`, { method: 'DELETE' });
      showToast(res.message || 'Voucher deleted.', 'success');
      await this.loadVouchersModule();
    } catch (err) {
      showToast(err.message || 'Failed to delete voucher.', 'error');
    }
  },

  openSendVoucherModal(id) {
    const v = (this.voucherState.vouchers || []).find(item => Number(item.id) === Number(id));
    if (!v) return;
    const studentOptions = (this.voucherState.students || []).map(st =>
      `<option value="${st.id}" ${Number(v.assigned_student_id) === Number(st.id) ? 'selected' : ''}>${this.esc(st.name)} (${this.esc(st.student_code)} • ${this.esc(st.email)})</option>`
    ).join('');

    this.openModal(`Send Voucher "${v.code}" to Student`, `
      <form onsubmit="AdminModules.sendVoucherNotification(event, ${v.id})">
        <p style="font-size:0.78rem;color:var(--text-secondary);margin-top:0;">
          Select the student who will receive an in-app notification with code <strong>${this.esc(v.code)}</strong> (${this.esc(this.fmtVoucherAmount(v))}).
        </p>
        <div style="margin-bottom:1rem;">
          <label class="form-label">Select Student *</label>
          <select id="send-voucher-student-select" class="form-control" required>
            <option value="">-- Choose Student --</option>
            ${studentOptions}
          </select>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-secondary" onclick="AdminModules.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Send Notification</button>
        </div>
      </form>
    `, '500px');
  },

  async sendVoucherNotification(e, id) {
    if (e) e.preventDefault();
    const studentId = document.getElementById('send-voucher-student-select')?.value;
    if (!studentId) {
      showToast('Please select a student.', 'error');
      return;
    }
    try {
      const res = await this.api(`/admin/vouchers/${id}/send-notification`, {
        method: 'POST',
        body: { student_id: parseInt(studentId, 10) }
      });
      this.closeModal();
      showToast(res.message || 'Voucher notification sent!', 'success');
      await this.loadVouchersModule();
    } catch (err) {
      showToast(err.message || 'Failed to send voucher notification.', 'error');
    }
  }
};

// ==========================================================
// STUDENT PORTAL: CERTIFICATIONS & REFLECTED ACHIEVEMENTS + PUBLIC VERIFICATION
// ==========================================================
const StudentCerts = {
  async load() {
    const box = document.getElementById('student-certifications-container');
    if (!box) return;
    if (!Auth?.currentUser || Auth.currentUser.role !== 'student') return;
    try {
      const data = await API.getStudentCertifications();
      const allCerts = data.certifications || [];
      const certs = allCerts.filter(c => String(c.status || '').toLowerCase() !== 'revoked');
      const completedCourses = data.completedCourses || [];
      const achs = data.achievements || [];
      this.completedCourses = completedCourses;
      this.certs = certs;

      box.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:1rem;">
          <div style="border:1px solid var(--border-light);border-radius:12px;padding:1rem;background:var(--bg-main);">
            <h4 style="margin:0 0 0.65rem;">My Official Certificates (${certs.length})</h4>
            ${certs.length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);margin:0;">You do not have any certifications yet. Certificates awarded by Administration will appear here.</p>` : certs.map(c => {
              const issueRaw = c.issued_at || c.completion_date || c.created_at;
              const issueLabel = issueRaw ? `Issued: ${String(issueRaw).slice(0, 10)}` : '';
              return `
              <div style="padding:0.65rem;background:var(--bg-surface);border-radius:8px;border:1px solid var(--border-light);margin-bottom:0.55rem;display:flex;justify-content:space-between;align-items:center;gap:0.6rem;flex-wrap:wrap;">
                <div>
                  <strong style="font-size:0.7966rem;">${AdminModules.esc(c.course_title)}</strong>
                  <div style="font-size:0.6566rem;font-family:monospace;color:var(--gold-800);">${AdminModules.esc(c.certificate_code)}${issueLabel ? ' • ' + AdminModules.esc(issueLabel) : ''} • ${AdminModules.esc(c.status)}</div>
                </div>
                ${c.status === 'issued' ? `<button type="button" class="btn btn-primary btn-sm" onclick="AdminModules.downloadAuthenticatedFile('/api/certifications/${c.id}/pdf', 'Aviora-Certificate-${AdminModules.esc(c.certificate_code)}.pdf')">Download PDF</button>` : `<span class="status-pill suspended">${AdminModules.esc(c.status)}</span>`}
              </div>
            `;
            }).join('')}
          </div>

          <div style="border:1px solid var(--border-light);border-radius:12px;padding:1rem;background:var(--bg-main);">
            <h4 style="margin:0 0 0.65rem;">Earned Student Achievements (${achs.length})</h4>
            ${achs.length === 0 ? `<p style="font-size:0.7566rem;color:var(--text-secondary);margin:0;">Your approved achievements and showcase honors will appear here.</p>` : achs.map(a => `
              <div style="padding:0.65rem;background:var(--bg-surface);border-radius:8px;border:1px solid var(--border-light);margin-bottom:0.55rem;">
                <strong style="font-size:0.7966rem;">🏅 ${AdminModules.esc(a.title)}</strong>
                <div style="font-size:0.6766rem;color:var(--gold-800);font-weight:700;">${AdminModules.esc(a.award)} • ${AdminModules.esc(a.category_label)}</div>
                <div style="font-size:0.7166rem;color:var(--text-secondary);margin-top:0.2rem;">${AdminModules.esc(a.summary)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } catch (err) {
      box.innerHTML = `<p style="font-size:0.7566rem;color:var(--text-secondary);">Could not load certifications right now.</p>`;
    }
  },

  openRequestModal() {
    const subjects = (this.completedCourses || []).map(c => c.subject);
    AdminModules.openModal('Request Official Aviora Certificate', `
      <form onsubmit="StudentCerts.submitRequest(event)" style="display:flex;flex-direction:column;gap:0.8rem;">
        <div>
          <label class="form-label">Course / Subject Completed *</label>
          <input type="text" id="stu-cert-course" class="form-control" required list="stu-completed-courses-list" value="${AdminModules.esc(subjects[0] || '')}" placeholder="Enter subject or program name" />
          <datalist id="stu-completed-courses-list">
            ${subjects.map(s => `<option value="${AdminModules.esc(s)}"></option>`).join('')}
          </datalist>
        </div>
        <div>
          <label class="form-label">Completion Date</label>
          <input type="date" id="stu-cert-date" class="form-control" value="${new Date().toISOString().slice(0, 10)}" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="AdminModules.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Submit Request</button>
        </div>
      </form>
    `, '520px');
  },

  async submitRequest(e) {
    e.preventDefault();
    try {
      const res = await API.requestStudentCertification({
        course_title: document.getElementById('stu-cert-course').value.trim(),
        completion_date: document.getElementById('stu-cert-date').value
      });
      showToast(res.message, 'success');
      AdminModules.closeModal();
      await this.load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  },

  openVerifyModal() {
    AdminModules.openModal('Verify Aviora Certificate Authenticity', `
      <form onsubmit="StudentCerts.runVerify(event)" style="display:flex;gap:0.5rem;margin-bottom:1rem;">
        <input type="text" id="verify-cert-code-input" class="form-control" required placeholder="Enter Certificate ID (e.g., AVI-CERT-20261130-XXXXXX)" />
        <button type="submit" class="btn btn-primary btn-sm">Verify</button>
      </form>
      <div id="verify-cert-result-box" style="font-size:0.7766rem;color:var(--text-secondary);">Enter a unique Certificate Identification Number above to verify issuance status.</div>
    `, '580px');
  },

  async runVerify(e) {
    e.preventDefault();
    const code = document.getElementById('verify-cert-code-input')?.value.trim();
    const box = document.getElementById('verify-cert-result-box');
    if (!code || !box) return;
    try {
      const data = await API.verifyCertificateCode(code);
      const c = data.certificate || {};
      box.innerHTML = `
        <div class="admin-module-card" style="border-left:4px solid ${data.valid ? '#10B981' : '#EF4444'};">
          <strong>${data.valid ? '✓ VALID & ISSUED CERTIFICATE' : `⚠ STATUS: ${AdminModules.esc((c.status || 'UNKNOWN').toUpperCase())}`}</strong>
          <div style="margin-top:0.5rem;">
            <div><strong>Certificate ID:</strong> <span style="font-family:monospace;">${AdminModules.esc(c.certificate_code)}</span></div>
            <div><strong>Recipient:</strong> ${AdminModules.esc(c.student_name)}</div>
            <div><strong>Course / Program:</strong> ${AdminModules.esc(c.course_title)}</div>
            <div><strong>Issued:</strong> ${AdminModules.fmtDate(c.issued_at || c.completion_date)}</div>
            <div><strong>Issuer:</strong> ${AdminModules.esc(c.issuer_name)}</div>
            ${c.revocation_reason ? `<div style="color:#EF4444;"><strong>Revocation Reason:</strong> ${AdminModules.esc(c.revocation_reason)}</div>` : ''}
          </div>
        </div>
      `;
    } catch (err) {
      box.innerHTML = `<div style="color:#EF4444;font-weight:700;">✕ ${AdminModules.esc(err.message || 'Certificate ID not found.')}</div>`;
    }
  }
};

// ==========================================================
// WEBSITE SYNC: REFLECT AVIORA SET-UP & SUBSCRIPTION PLANS DYNAMICALLY
// ==========================================================
const AvioraSiteSetup = {
  currentSetup: null,
  currentPlans: [],

  async init() {
    await Promise.all([this.loadPublicSetup(), this.loadPublicPlans()]);
  },

  async loadPublicSetup() {
    try {
      const res = await API.getPublicSetup();
      if (res?.setup) {
        this.currentSetup = res.setup;
        this.applySetupToDom(res.setup);
      }
    } catch (e) {}
  },

  applySetupToDom(setup) {
    if (!setup) return;
    this.currentSetup = setup;
    const banner = document.getElementById('aviora-global-announcement-banner');
    if (banner) {
      if (setup.announcementEnabled && setup.announcementText) {
        banner.textContent = setup.announcementText;
        banner.style.display = 'block';
      } else {
        banner.style.display = 'none';
      }
    }

    if (setup.logoUrl) {
      document.querySelectorAll('.brand-logo').forEach(img => {
        if (img.getAttribute('src') !== setup.logoUrl) {
          img.setAttribute('src', setup.logoUrl);
        }
      });
    }

    if (setup.contactEmail) {
      document.querySelectorAll('.footer-social-link').forEach(a => {
        if (a.href && a.href.includes('view=cm') && a.href.includes('to=')) {
          a.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(setup.contactEmail)}`;
          const span = a.querySelector('span');
          if (span) span.textContent = setup.contactEmail;
        }
      });
    }

    if (Array.isArray(setup.subjects) && setup.subjects.length > 0) {
      document.querySelectorAll('.footer-heading').forEach(h => {
        if (h.textContent.trim() === 'Top Subjects' && h.nextElementSibling) {
          h.nextElementSibling.innerHTML = setup.subjects.slice(0, 6).map(sub => `<li><a href="#tutors">${AdminModules.esc(sub)}</a></li>`).join('');
        }
      });
    }
  },

  async loadPublicPlans() {
    try {
      const res = await API.getPublicSubscriptionPlans();
      if (res?.plans) {
        this.currentPlans = res.plans;
        this.applyPlansToDom(res.plans);
      }
    } catch (e) {}
  },

  applyPlansToDom(plans) {
    if (!Array.isArray(plans) || plans.length === 0) return;
    plans.forEach(p => {
      document.querySelectorAll(`[data-package-key="${p.plan_key}"]`).forEach(card => {
        const titleEl = card.querySelector('.pkg-title, h3');
        if (titleEl && p.name) titleEl.textContent = p.name;
        const descEl = card.querySelector('.pkg-desc');
        if (descEl && p.description) descEl.textContent = p.description;
      });
    });

    // Render any additional admin-created custom plans cleanly into visitor/student grids if absent
    const extraPlans = plans.filter(p => !['trial', '4_lessons', '8_lessons', '12_lessons', '16_lessons', '20_lessons'].includes(p.plan_key));
    ['visitor-pricing-grid', 'student-sub-packages-grid'].forEach(gridId => {
      const grid = document.getElementById(gridId);
      if (!grid) return;
      grid.querySelectorAll('.aviora-custom-plan-card').forEach(n => n.remove());
      extraPlans.forEach(p => {
        const isVisitor = gridId === 'visitor-pricing-grid';
        const card = document.createElement('div');
        card.className = `${isVisitor ? 'pricing-card' : 'sub-package-card'} aviora-custom-plan-card`;
        card.setAttribute('data-package-key', p.plan_key);
        card.innerHTML = `
          <div class="${isVisitor ? 'pricing-card-header' : ''}">
            <div class="pkg-tier-row">
              <span class="badge-gold" style="font-size:0.6366rem;">${AdminModules.esc(p.tier_label || 'Custom')}</span>
              <span class="badge-gold" style="font-size:0.6233rem;">${p.duration_days} Days</span>
            </div>
            <h3 class="pricing-plan-name pkg-title">${AdminModules.esc(p.name)}</h3>
            <div class="pricing-price-wrap pkg-price-box">
              <span class="pkg-calc-title">${AdminModules.fmtMoney(p.price_usd)}</span>
              <span class="pricing-period pkg-calc-sub">${p.lessons_count} Lesson(s) • ${p.duration_days}-Day Validity</span>
            </div>
            <p class="pricing-desc pkg-desc">${AdminModules.esc(p.description || '')}</p>
          </div>
          <ul class="pricing-features pkg-features">
            ${(p.features || []).map(f => `<li class="pricing-feature-item"><span class="pricing-feature-icon">✓</span><span>${AdminModules.esc(f)}</span></li>`).join('')}
          </ul>
          <button type="button" class="btn btn-outline-gold pricing-card-btn" onclick="StudentSub.purchasePlan('${AdminModules.esc(p.plan_key)}')">Enroll in ${AdminModules.esc(p.name)}</button>
        `;
        grid.appendChild(card);
      });
    });
    if (typeof StudentSub !== 'undefined' && StudentSub.syncTrialVisibility) {
      StudentSub.syncTrialVisibility();
    }
  }
};
