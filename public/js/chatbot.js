/**
 * AVIORA EDUCATION - PUBLIC AI STUDENT ASSISTANT WIDGET
 * Floating bottom-right chatbot available to guests and logged-in users alike.
 */
const AvioraChatbot = {
  STORAGE_KEY: 'aviora_chatbot_session_v1',
  isOpen: false,
  isLoading: false,
  isBootstrapped: false,
  starterSuggestions: [
    'How do I enroll and book a tutor?',
    'What subscription packages and pricing do you offer?',
    'How do PayPal and GCash payments work?',
    'How do I register or fix login issues?',
    'How do I request a certificate or view study notes?',
    'What is Aviora Buddy and how does it work?'
  ],
  greetingText: "Hi! I'm the **Aviora AI Assistant**. Ask me anything about enrolling, courses, subscriptions, PayPal & GCash payments, login help, certificates, study materials, or Aviora Buddy—no account needed!",
  messages: [],

  init() {
    if (this._initialized) return;
    const root = document.getElementById('aviora-chatbot-root');
    if (!root) return;
    this._initialized = true;

    this.restoreSessionState();
    this.renderShell(root);
    this.bindEvents();
    this.renderMessages();
    this.bootstrap();
  },

  async bootstrap() {
    if (this.isBootstrapped) return;
    try {
      const data = await API.chatbotBootstrap();
      if (data && data.success) {
        this.isBootstrapped = true;
        if (Array.isArray(data.suggestions) && data.suggestions.length) {
          this.starterSuggestions = data.suggestions;
        }
        if (data.greeting) {
          this.greetingText = data.greeting;
          if (this.messages.length === 1 && this.messages[0].id === 'welcome') {
            this.messages[0].content = data.greeting;
            this.messages[0].suggestions = this.starterSuggestions;
            this.saveSessionState();
            this.renderMessages();
          }
        }
      }
    } catch (e) {
      // Safe silent fallback to built-in starter prompts
    }
  },

  createWelcomeMessage() {
    return {
      id: 'welcome',
      role: 'assistant',
      content: this.greetingText,
      timestamp: this.formatTime(new Date()),
      suggestions: this.starterSuggestions,
      links: []
    };
  },

  restoreSessionState() {
    try {
      const raw = sessionStorage.getItem(this.STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.messages) && parsed.messages.length > 0) {
          this.messages = parsed.messages.slice(-40);
          this.isOpen = Boolean(parsed.isOpen);
          return;
        }
      }
    } catch (e) {}
    this.messages = [this.createWelcomeMessage()];
    this.isOpen = false;
  },

  saveSessionState() {
    try {
      sessionStorage.setItem(this.STORAGE_KEY, JSON.stringify({
        isOpen: this.isOpen,
        messages: this.messages.slice(-40)
      }));
    } catch (e) {}
  },

  renderShell(root) {
    root.innerHTML = `
      <div class="aviora-chat-panel ${this.isOpen ? 'is-open' : ''}" id="aviora-chatbot-window" role="dialog" aria-modal="false" aria-label="Aviora AI Student Assistant" aria-hidden="${this.isOpen ? 'false' : 'true'}">
        <div class="aviora-chat-header">
          <div class="aviora-chat-header-info">
            <div class="aviora-chat-avatar" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"></path>
              </svg>
            </div>
            <div class="aviora-chat-title-wrap">
              <div class="aviora-chat-title">Aviora AI Assistant</div>
              <div class="aviora-chat-subtitle">
                <span class="aviora-chat-online-dot"></span>
                <span>Student Guide • Guests &amp; Students</span>
              </div>
            </div>
          </div>
          <div class="aviora-chat-header-actions">
            <button type="button" class="aviora-chat-icon-btn" id="aviora-chatbot-clear" title="Clear chat & start new conversation" aria-label="Clear chat and start new conversation">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 6h18"></path>
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
              </svg>
              <span>Clear</span>
            </button>
            <button type="button" class="aviora-chat-close-btn" id="aviora-chatbot-close" title="Close chat" aria-label="Close chat">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
        </div>

        <div class="aviora-chat-messages" id="aviora-chatbot-messages" aria-live="polite"></div>

        <form class="aviora-chat-input-bar" id="aviora-chatbot-form" autocomplete="off">
          <input
            type="text"
            id="aviora-chatbot-input"
            class="aviora-chat-input"
            placeholder="Ask about enrollment, plans, payments, certificates..."
            maxlength="900"
            aria-label="Ask a question to Aviora AI Assistant"
          />
          <button type="submit" class="aviora-chat-send-btn" id="aviora-chatbot-send" title="Send message" aria-label="Send message">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="22" y1="2" x2="11" y2="13"></line>
              <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
            </svg>
          </button>
        </form>
      </div>

      <button
        type="button"
        class="aviora-chat-launcher ${this.isOpen ? 'is-open' : ''}"
        id="aviora-chatbot-toggle"
        aria-expanded="${this.isOpen ? 'true' : 'false'}"
        aria-controls="aviora-chatbot-window"
        aria-label="Open Aviora AI Student Assistant"
        title="Ask Aviora AI Assistant"
      >
        <span class="aviora-chat-launcher-icon-open" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            <path d="M12 7v4"></path>
            <path d="M10 9h4"></path>
          </svg>
        </span>
        <span class="aviora-chat-launcher-icon-close" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </span>
        <span class="aviora-chat-launcher-label">Ask Aviora AI</span>
      </button>
    `;
  },

  bindEvents() {
    const toggleBtn = document.getElementById('aviora-chatbot-toggle');
    const closeBtn = document.getElementById('aviora-chatbot-close');
    const clearBtn = document.getElementById('aviora-chatbot-clear');
    const form = document.getElementById('aviora-chatbot-form');
    const msgBox = document.getElementById('aviora-chatbot-messages');

    toggleBtn?.addEventListener('click', () => this.toggle());
    closeBtn?.addEventListener('click', () => this.close());
    clearBtn?.addEventListener('click', () => this.clearConversation());

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('aviora-chatbot-input');
      const text = input ? input.value.trim() : '';
      if (text) {
        if (input) input.value = '';
        this.sendMessage(text);
      }
    });

    msgBox?.addEventListener('click', (e) => {
      const chip = e.target.closest('.aviora-chat-suggestion-chip');
      if (chip) {
        const q = chip.getAttribute('data-question');
        if (q) this.sendMessage(q);
        return;
      }
      const navLink = e.target.closest('.aviora-chat-nav-pill');
      if (navLink) {
        const href = navLink.getAttribute('data-href');
        if (href && href.startsWith('#')) {
          e.preventDefault();
          window.location.hash = href;
          if (window.innerWidth <= 640) {
            this.close();
          }
        }
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });
  },

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  },

  open() {
    this.isOpen = true;
    this.syncOpenUi();
    this.saveSessionState();
    this.scrollToBottom();
    const input = document.getElementById('aviora-chatbot-input');
    if (input) {
      setTimeout(() => input.focus(), 120);
    }
  },

  close() {
    this.isOpen = false;
    this.syncOpenUi();
    this.saveSessionState();
  },

  syncOpenUi() {
    const panel = document.getElementById('aviora-chatbot-window');
    const btn = document.getElementById('aviora-chatbot-toggle');
    if (panel) {
      panel.classList.toggle('is-open', this.isOpen);
      panel.setAttribute('aria-hidden', this.isOpen ? 'false' : 'true');
    }
    if (btn) {
      btn.classList.toggle('is-open', this.isOpen);
      btn.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
      btn.setAttribute('aria-label', this.isOpen ? 'Close Aviora AI Student Assistant' : 'Open Aviora AI Student Assistant');
    }
  },

  clearConversation() {
    if (this.isLoading) return;
    this.messages = [this.createWelcomeMessage()];
    this.saveSessionState();
    this.renderMessages();
    const input = document.getElementById('aviora-chatbot-input');
    if (input) input.focus();
  },

  async sendMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text || this.isLoading) return;

    const userMsg = {
      id: 'u_' + Date.now(),
      role: 'user',
      content: text,
      timestamp: this.formatTime(new Date())
    };
    this.messages.push(userMsg);
    this.isLoading = true;
    this.updateSendDisabledState();
    this.saveSessionState();
    this.renderMessages();

    const historyPayload = this.messages
      .filter(m => m.id !== 'welcome' && m.id !== userMsg.id)
      .slice(-8)
      .map(m => ({
        role: m.role,
        content: m.content,
        topicId: m.topicId || null
      }));

    try {
      const res = await API.chatbotMessage({
        message: text,
        history: historyPayload
      });

      this.messages.push({
        id: 'a_' + Date.now(),
        role: 'assistant',
        content: res.reply || 'Please contact our support team via About → Contact for assistance.',
        topicId: res.topicId || null,
        knownAnswer: res.knownAnswer !== false,
        links: Array.isArray(res.links) ? res.links : [],
        suggestions: Array.isArray(res.suggestions) ? res.suggestions : [],
        timestamp: this.formatTime(new Date())
      });
    } catch (err) {
      this.messages.push({
        id: 'err_' + Date.now(),
        role: 'assistant',
        content: "I'm having trouble connecting right now. Please try again in a moment, or reach our administrator directly via **About → Contact (`#contact`)**.",
        knownAnswer: false,
        links: [{ label: 'Go to Contact & Inquiry', href: '#contact' }],
        suggestions: this.starterSuggestions.slice(0, 3),
        timestamp: this.formatTime(new Date())
      });
    } finally {
      this.isLoading = false;
      this.updateSendDisabledState();
      this.saveSessionState();
      this.renderMessages();
    }
  },

  updateSendDisabledState() {
    const sendBtn = document.getElementById('aviora-chatbot-send');
    const clearBtn = document.getElementById('aviora-chatbot-clear');
    if (sendBtn) sendBtn.disabled = this.isLoading;
    if (clearBtn) clearBtn.disabled = this.isLoading;
  },

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  formatAssistantMarkdown(rawText) {
    const escaped = this.escapeHtml(rawText || '');
    const withInline = escaped
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

    const blocks = withInline.split(/\n{2,}/);
    return blocks.map(block => {
      const trimmed = block.trim();
      if (!trimmed || trimmed === '---') {
        return trimmed === '---' ? '<hr class="aviora-chat-divider" />' : '';
      }
      const lines = trimmed.split('\n').map(l => l.trim()).filter(Boolean);
      const isBulletBlock = lines.every(l => /^[•\-*]/.test(l) || /^\d+\.\s/.test(l));
      if (isBulletBlock) {
        const itemsHtml = lines.map(l => {
          const clean = l.replace(/^[•\-*]\s*/, '').replace(/^\d+\.\s*/, '');
          return `<li>${clean}</li>`;
        }).join('');
        const tag = /^\d+\.\s/.test(lines[0]) ? 'ol' : 'ul';
        return `<${tag} class="aviora-chat-list">${itemsHtml}</${tag}>`;
      }
      return `<p>${lines.join('<br />')}</p>`;
    }).join('');
  },

  renderMessages() {
    const container = document.getElementById('aviora-chatbot-messages');
    if (!container) return;

    const lastIdx = this.messages.length - 1;
    const htmlParts = this.messages.map((msg, idx) => {
      const isUser = msg.role === 'user';
      const bodyHtml = isUser
        ? `<p>${this.escapeHtml(msg.content).replace(/\n/g, '<br />')}</p>`
        : this.formatAssistantMarkdown(msg.content);

      const linksHtml = (!isUser && Array.isArray(msg.links) && msg.links.length)
        ? `<div class="aviora-chat-nav-links">
            ${msg.links.map(l => `<a href="${this.escapeHtml(l.href)}" class="aviora-chat-nav-pill" data-href="${this.escapeHtml(l.href)}">${this.escapeHtml(l.label)} →</a>`).join('')}
           </div>`
        : '';

      // Show starter/follow-up suggestions cleanly under the newest assistant message
      const showSuggestions = !isUser && idx === lastIdx && !this.isLoading && Array.isArray(msg.suggestions) && msg.suggestions.length > 0;
      const suggestionsHtml = showSuggestions
        ? `<div class="aviora-chat-suggestions">
            <div class="aviora-chat-suggestions-label">${idx === 0 ? 'Popular Questions' : 'Suggested Follow-ups'}</div>
            <div class="aviora-chat-suggestions-list">
              ${msg.suggestions.map(q => `<button type="button" class="aviora-chat-suggestion-chip" data-question="${this.escapeHtml(q)}">${this.escapeHtml(q)}</button>`).join('')}
            </div>
           </div>`
        : '';

      return `
        <div class="aviora-chat-msg ${isUser ? 'is-user' : 'is-assistant'}">
          <div class="aviora-chat-bubble ${msg.knownAnswer === false ? 'is-fallback' : ''}">
            <div class="aviora-chat-bubble-body">${bodyHtml}</div>
            ${linksHtml}
            <div class="aviora-chat-time">${this.escapeHtml(msg.timestamp || '')}</div>
          </div>
          ${suggestionsHtml}
        </div>
      `;
    });

    if (this.isLoading) {
      htmlParts.push(`
        <div class="aviora-chat-msg is-assistant">
          <div class="aviora-chat-bubble aviora-chat-typing" aria-label="Aviora AI is typing">
            <span class="aviora-typing-dots"><span></span><span></span><span></span></span>
            <span class="aviora-typing-label">Aviora AI is thinking...</span>
          </div>
        </div>
      `);
    }

    container.innerHTML = htmlParts.join('');
    this.scrollToBottom();
  },

  scrollToBottom() {
    const container = document.getElementById('aviora-chatbot-messages');
    if (container) {
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
    }
  },

  formatTime(date) {
    try {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }
};
