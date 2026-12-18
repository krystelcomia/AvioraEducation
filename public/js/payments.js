/**
 * AVIORA EDUCATION - PAYPAL & GCASH PAYMENT, INVOICING & VERIFICATION SYSTEM
 */
const AvioraPayments = {
  studentInvoices: [],
  studentPayments: [],
  paymentSettings: null,
  activeInvoiceId: null,
  activeMountContainerId: null,
  inlineOnSubmitted: null,
  selectedApp: null,
  selectedMode: null,
  selectedChannel: 'paypal_details',
  confirmedSentInvoices: {},
  pendingOrderIds: {},
  pendingProofFile: null,
  pendingProofPreviewUrl: null,
  adminPayments: [],
  adminCounts: { all: 0, pending: 0, accepted: 0, not_received: 0 },
  adminFilter: 'all',
  adminSearch: '',
  pendingAdminQrFile: null,
  pendingAdminQrFiles: { paypal: null, gcash: null, bank: null },

  escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  renderPayPalIcon(size = 26) {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M7.8 20.5H5.2c-.5 0-.8-.4-.7-.9L6.8 5.2c.1-.6.6-1 1.2-1h5.6c2.7 0 4.4 1.3 4 3.9-.5 3.1-2.6 4.7-5.6 4.7h-1.8c-.5 0-.9.4-1 .9l-.8 5.9c-.1.5-.3.9-.6.9z" fill="#003087"/>
        <path d="M10.4 18.8l.7-4.5c.1-.5.5-.8 1-.8h1.5c2.5 0 4.3-1.2 4.8-3.8.4-2.1-.3-3.5-1.8-4.1-.4 2.8-2.4 4.4-5.4 4.4H9.5c-.5 0-.9.4-1 .9L7.4 18.8c0 .4.2.7.6.7h1.8c.3 0 .5-.3.6-.7z" fill="#0079C1"/>
      </svg>
    `;
  },

  renderGCashIcon(size = 26) {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12.2 15.8c-2.6 0-4.6-1.9-4.6-4.4 0-2.6 2-4.5 4.7-4.5 1.3 0 2.4.5 3.2 1.3l-1.5 1.5c-.4-.4-1-.7-1.7-.7-1.5 0-2.5 1-2.5 2.4s1 2.4 2.5 2.4c1.1 0 1.9-.5 2.2-1.4h-2.3v-1.9h4.6c.1.4.1.8.1 1.2 0 2.6-1.9 4.1-4.7 4.1z" fill="#FFFFFF"/>
        <path d="M16.9 6.6c1.2.9 1.9 2.2 2 3.7" stroke="#BAE6FD" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M18.4 4.6c1.7 1.3 2.7 3.2 2.9 5.4" stroke="#E0F2FE" stroke-width="1.4" stroke-linecap="round"/>
      </svg>
    `;
  },

  renderBankIcon(size = 24) {
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 10h18"></path>
        <path d="M5 10v8"></path>
        <path d="M9 10v8"></path>
        <path d="M15 10v8"></path>
        <path d="M19 10v8"></path>
        <path d="M2 18h20"></path>
        <path d="M12 2L2 7v3h20V7L12 2z"></path>
      </svg>
    `;
  },

  getRawAmountValue(inv) {
    const code = String(inv?.currency_code || 'USD').toUpperCase();
    const zeroDec = ['JPY', 'KRW', 'VND', 'IDR'].includes(code);
    return zeroDec
      ? String(Math.round(Number(inv?.amount) || 0))
      : (Number(inv?.amount) || 0).toFixed(2);
  },

  formatMoney(amount, currencyCode = 'USD', symbol = '$') {
    const num = Number(amount) || 0;
    const sym = symbol || '$';
    const zeroDec = ['JPY', 'KRW', 'VND', 'IDR'].includes(String(currencyCode || '').toUpperCase());
    const formatted = zeroDec
      ? Math.round(num).toLocaleString('en-US')
      : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${sym}${formatted}`;
  },

  formatDateTime(val) {
    if (!val) return '—';
    const raw = String(val).trim();
    const d = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw) ? new Date(raw.replace(' ', 'T') + 'Z') : new Date(raw);
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  },

  statusMeta(status) {
    const s = String(status || 'unpaid').toLowerCase();
    if (s === 'accepted' || s === 'active') return { label: 'Approved', cls: 'paypal-status-accepted' };
    if (s === 'pending' || s === 'pending_verification') return { label: 'Pending Verification', cls: 'paypal-status-pending' };
    if (s === 'pending_approval') return { label: 'Pending Approval', cls: 'paypal-status-pending' };
    if (s === 'not_received' || s === 'rejected') return { label: 'Rejected / Not Received', cls: 'paypal-status-rejected' };
    if (s === 'expired') return { label: 'Expired', cls: 'paypal-status-unpaid' };
    return { label: 'Awaiting Payment', cls: 'paypal-status-unpaid' };
  },

  channelLabel(channel, recipientContact = '') {
    const c = String(channel || 'paypal_qr').toLowerCase();
    const s = this.paymentSettings || {};
    if (c.startsWith('bank')) {
      const bankDesc = recipientContact || [s.bank_name, s.bank_account_number].filter(Boolean).join(' • ');
      const suffix = c === 'bank_qr' ? 'QR Code' : 'Account Transfer';
      return bankDesc ? `Bank Transfer — ${bankDesc}` : `Bank Transfer (${suffix})`;
    }
    if (c === 'gcash_qr') return 'GCash — Official QR Code';
    if (c === 'gcash_details' || c === 'gcash_direct') {
      return `GCash — ${s.gcash_number || recipientContact || '09945586658'}`;
    }
    if (c === 'paypal_direct' || c === 'paypal_details' || c === 'paypal_checkout' || c === 'paypal_manual') {
      return `PayPal — ${s.paypal_email || recipientContact || 'snmanalo26@gmail.com'}`;
    }
    return 'PayPal — Official QR Code';
  },

  resolveDefaultChannelSelection(settings = null) {
    const s = settings || this.paymentSettings || {};
    if (s.has_bank_payment) {
      this.selectedApp = 'bank';
      this.selectedMode = s.has_bank_qr_image ? 'qr' : 'details';
      this.selectedChannel = s.has_bank_qr_image ? 'bank_qr' : 'bank_transfer';
    } else {
      this.selectedApp = 'gcash';
      this.selectedMode = 'qr';
      this.selectedChannel = 'gcash_qr';
    }
  },

  async startInlinePaymentFlow({ containerId, invoicePayload, onSubmitted = null }) {
    const containerEl = document.getElementById(containerId);
    if (containerEl) {
      containerEl.innerHTML = `
        <div class="pay-details-card" style="text-align: center; padding: 2rem 1.25rem;">
          <div style="font-weight: 700; color: var(--charcoal-900); font-size: 0.8666rem;">Preparing your invoice &amp; registered payment details...</div>
          <div style="font-size: 0.7166rem; color: var(--text-secondary); margin-top: 0.35rem;">Fetching live Administrator Bank, GCash &amp; PayPal settings.</div>
        </div>
      `;
    }

    try {
      const res = await API.createStudentInvoice(invoicePayload);
      if (!res || !res.invoice) {
        throw new Error('Could not generate payment invoice.');
      }
      const createdInv = res.invoice;
      if (res.settings) {
        this.paymentSettings = res.settings;
      } else {
        try {
          const ps = await API.getPaymentSettings();
          this.paymentSettings = ps.settings || this.paymentSettings || {};
        } catch (e) {}
      }
      const existingIdx = this.studentInvoices.findIndex(i => Number(i.id) === Number(createdInv.id));
      if (existingIdx >= 0) {
        this.studentInvoices[existingIdx] = createdInv;
      } else {
        this.studentInvoices.unshift(createdInv);
      }
      this.activeInvoiceId = Number(createdInv.id);
      this.activeMountContainerId = containerId;
      this.inlineOnSubmitted = typeof onSubmitted === 'function' ? onSubmitted : null;
      this.confirmedSentInvoices[this.activeInvoiceId] = false;
      this.resolveDefaultChannelSelection(this.paymentSettings);
      this.clearProofSelection();
      this.renderStudentCheckout(containerId);
      showToast(`Invoice ${createdInv.invoice_number} generated — send the exact amount & upload proof.`, 'info');
      return createdInv;
    } catch (err) {
      if (containerEl) {
        containerEl.innerHTML = `
          <div class="paypal-rejection-banner" style="margin-top: 0.5rem;">
            <strong>Unable to Load Checkout Invoice</strong>
            <div style="margin-top: 0.25rem;">${this.escapeHtml(err.message || 'Could not generate invoice. Please review your selections and try again.')}</div>
          </div>
        `;
      }
      throw err;
    }
  },

  async createInvoiceAndGoToPayments(invoicePayload) {
    // Fallback compatibility wrapper if called without inline container
    const modal = document.getElementById('student-invoice-payment-modal');
    if (modal) {
      modal.classList.add('active');
      document.body.style.overflow = 'hidden';
      return this.startInlinePaymentFlow({
        containerId: 'student-modal-paypal-inline-container',
        invoicePayload
      });
    }
    const res = await API.createStudentInvoice(invoicePayload);
    return res.invoice;
  },

  async openInvoicePaymentModal(invoiceId) {
    const modal = document.getElementById('student-invoice-payment-modal');
    if (!modal) return;
    try {
      const data = await API.getStudentPayments();
      this.studentInvoices = data.invoices || [];
      this.studentPayments = data.payments || [];
      this.paymentSettings = data.settings || {};
    } catch (e) {}
    this.activeInvoiceId = Number(invoiceId);
    this.activeMountContainerId = 'student-modal-paypal-inline-container';
    this.inlineOnSubmitted = null;
    this.confirmedSentInvoices[this.activeInvoiceId] = false;
    this.resolveDefaultChannelSelection(this.paymentSettings);
    this.clearProofSelection();
    const inv = this.studentInvoices.find(i => Number(i.id) === Number(this.activeInvoiceId));
    const titleEl = document.getElementById('student-invoice-modal-title');
    if (titleEl && inv) {
      titleEl.textContent = `Pay Invoice ${inv.invoice_number} (${this.formatMoney(inv.amount, inv.currency_code, inv.currency_symbol)})`;
    }
    this.renderStudentCheckout('student-modal-paypal-inline-container');
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  },

  async openInvoicePaymentModalByNumber(invoiceNumber) {
    try {
      const data = await API.getStudentPayments();
      this.studentInvoices = data.invoices || [];
      this.studentPayments = data.payments || [];
      this.paymentSettings = data.settings || {};
      const matched = this.studentInvoices.find(i => i.invoice_number === invoiceNumber || String(i.id) === String(invoiceNumber));
      if (matched) {
        await this.openInvoicePaymentModal(matched.id);
      }
    } catch (e) {}
  },

  closeInvoicePaymentModal() {
    const modal = document.getElementById('student-invoice-payment-modal');
    if (modal) {
      modal.classList.remove('active');
      document.body.style.overflow = '';
    }
  },

  selectInvoiceForPayment(invoiceId) {
    return this.openInvoicePaymentModal(invoiceId);
  },

  selectApp(app) {
    if (!['paypal', 'gcash', 'bank'].includes(app)) return;
    const s = this.paymentSettings || {};
    if (app === 'bank' && !s.has_bank_payment) {
      showToast('Bank transfer is not currently configured by the Administrator.', 'warning');
      return;
    }
    this.selectedApp = app;
    if (app === 'bank') {
      this.selectedMode = s.has_bank_qr_image ? 'qr' : 'details';
      this.selectedChannel = s.has_bank_qr_image ? 'bank_qr' : 'bank_transfer';
    } else if (app === 'gcash') {
      this.selectedMode = 'qr';
      this.selectedChannel = 'gcash_qr';
    } else {
      this.selectedMode = 'qr';
      this.selectedChannel = 'paypal_qr';
    }
    this.renderStudentCheckout(this.activeMountContainerId);
  },

  selectPaymentMode(mode) {
    if (mode !== 'details' && mode !== 'qr') return;
    if (!this.selectedApp) this.resolveDefaultChannelSelection();
    this.selectedMode = mode;
    if (this.selectedApp === 'bank') {
      this.selectedChannel = mode === 'qr' ? 'bank_qr' : 'bank_transfer';
    } else {
      this.selectedChannel = `${this.selectedApp}_${mode}`;
    }
    this.renderStudentCheckout(this.activeMountContainerId);
  },

  selectChannel(channel) {
    const c = String(channel || '').toLowerCase();
    if (c.startsWith('bank')) {
      this.selectedApp = 'bank';
      this.selectedMode = c.includes('qr') ? 'qr' : 'details';
      this.selectedChannel = this.selectedMode === 'qr' ? 'bank_qr' : 'bank_transfer';
    } else if (c.startsWith('gcash')) {
      this.selectedApp = 'gcash';
      this.selectedMode = c.includes('qr') ? 'qr' : 'details';
      this.selectedChannel = `${this.selectedApp}_${this.selectedMode}`;
    } else {
      this.selectedApp = 'paypal';
      this.selectedMode = c.includes('qr') ? 'qr' : 'details';
      this.selectedChannel = `${this.selectedApp}_${this.selectedMode}`;
    }
    this.renderStudentCheckout(this.activeMountContainerId);
  },

  confirmPaymentSent(invoiceId) {
    this.confirmedSentInvoices[Number(invoiceId)] = true;
    this.renderStudentCheckout(this.activeMountContainerId);
    const proofBox = document.getElementById('paypal-proof-upload-section');
    if (proofBox) proofBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  resetPaymentSentStep(invoiceId) {
    this.confirmedSentInvoices[Number(invoiceId)] = false;
    this.clearProofSelection();
    this.renderStudentCheckout(this.activeMountContainerId);
  },

  async proceedToPayPalAccount(invoiceId) {
    const inv = this.studentInvoices.find(i => i.id === Number(invoiceId));
    if (!inv) {
      showToast('Invoice not found.', 'error');
      return;
    }

    let payWin = null;
    try {
      payWin = window.open('about:blank', '_blank');
      if (payWin && payWin.document) {
        payWin.document.write('<p style="font-family:sans-serif;padding:2rem;">Redirecting securely to PayPal with your exact invoice amount...</p>');
      }
    } catch (e) {}

    let redirectUrl = inv.paypal_redirect_url || '';
    try {
      const res = await API.getPayPalRedirectUrl(inv.id);
      if (res && res.redirectUrl) {
        redirectUrl = res.redirectUrl;
        inv.paypal_redirect_url = redirectUrl;
        inv.paypal_redirect_mode = res.mode;
        if (res.orderId) {
          this.pendingOrderIds[inv.id] = res.orderId;
        }
      }
    } catch (err) {
      if (!redirectUrl) {
        if (payWin) try { payWin.close(); } catch (e) {}
        showToast(err.message || 'Could not open PayPal checkout.', 'error');
        return;
      }
    }

    if (payWin && !payWin.closed && redirectUrl) {
      payWin.location.href = redirectUrl;
    } else if (redirectUrl) {
      window.open(redirectUrl, '_blank', 'noopener,noreferrer');
    }

    this.selectedApp = 'paypal';
    this.selectedMode = 'details';
    this.selectedChannel = 'paypal_details';
    this.confirmedSentInvoices[inv.id] = true;
    this.renderStudentCheckout(this.activeMountContainerId);
    const refInput = document.getElementById('paypal-ref-input');
    if (refInput && this.pendingOrderIds[inv.id]) {
      refInput.value = this.pendingOrderIds[inv.id];
    }
    const proofBox = document.getElementById('paypal-proof-upload-section');
    if (proofBox) proofBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  renderStudentCheckout(targetContainerId = null) {
    const resolvedId = targetContainerId || this.activeMountContainerId || 'student-paypal-checkout-box';
    const box = document.getElementById(resolvedId);
    if (!box) return;
    this.activeMountContainerId = resolvedId;

    const isCompact = ['page-booking-paypal-inline-container', 'buddy-paypal-inline-container'].includes(resolvedId);
    const inv = this.studentInvoices.find(i => Number(i.id) === Number(this.activeInvoiceId)) || null;
    const s = this.paymentSettings || {};
    const paypalHolderName = s.paypal_holder_name || 'Stephanie Nicole Debo Manalo';
    const paypalEmail = s.paypal_email || s.paypal_business_email || 'snmanalo26@gmail.com';
    const paypalContact = s.paypal_contact || '09945586658';
    const paypalQrUrl = s.paypal_qr_url || s.qr_image_data || '/assets/paypal-qr.jpg';
    const gcashHolderName = s.gcash_holder_name || 'ST******E N****E M.';
    const gcashNumber = s.gcash_number || '09945586658';
    const gcashQrUrl = s.gcash_qr_url || '/assets/gcash-qr.jpg';
    const hasBank = Boolean(s.has_bank_payment);
    const hasBankDetails = Boolean(s.has_bank_details);
    const hasBankQr = Boolean(s.has_bank_qr_image && s.bank_qr_url);
    const bankName = s.bank_name || '';
    const bankAccountName = s.bank_account_name || '';
    const bankAccountNumber = s.bank_account_number || '';
    const bankRoutingInfo = s.bank_routing_info || '';
    const bankInstructions = s.bank_instructions || '';
    const bankQrUrl = s.bank_qr_url || '';

    if (!inv) {
      box.innerHTML = `
        <div class="pay-details-card" style="text-align: center; padding: 1.5rem;">
          <div style="font-weight: 700; color: var(--charcoal-900);">No active payment invoice selected.</div>
          <p style="font-size: 0.7366rem; color: var(--text-secondary); margin: 0.35rem 0 0;">Please go back one step and submit your booking or subscription details to generate an invoice.</p>
        </div>
      `;
      return;
    }

    const stMeta = this.statusMeta(inv.status);
    const exactAmountStr = this.formatMoney(inv.amount, inv.currency_code, inv.currency_symbol);
    const rawExactAmt = this.getRawAmountValue(inv);
    const hasPendingPayment = Array.isArray(inv.payments) && inv.payments.some(p => p.status === 'pending');
    const isAccepted = inv.status === 'accepted';
    const canSubmitProof = !hasPendingPayment && !isAccepted && ['unpaid', 'not_received'].includes(inv.status);
    const latestRejection = Array.isArray(inv.payments) ? inv.payments.find(p => p.status === 'not_received') : null;
    const todayIso = new Date().toISOString().slice(0, 10);

    if (!this.selectedApp || (this.selectedApp === 'bank' && !hasBank) || !['paypal', 'gcash', 'bank'].includes(this.selectedApp)) {
      this.resolveDefaultChannelSelection(s);
    }
    const isBank = this.selectedApp === 'bank' && hasBank;
    const isGcash = this.selectedApp === 'gcash';
    const isPayPal = this.selectedApp === 'paypal' || (!isBank && !isGcash);
    const chosenAppLabel = isBank ? (bankName ? `Bank Transfer (${bankName})` : 'Bank Transfer') : (isGcash ? 'GCash' : 'PayPal');
    const chosenChannelText = this.channelLabel(this.selectedChannel);

    const activeQrUrl = isBank ? (hasBankQr ? bankQrUrl : '') : (isGcash ? gcashQrUrl : paypalQrUrl);
    const activeQrTitle = isBank
      ? `Official ${bankName || 'Bank'} QR Code${bankAccountName ? ' — ' + bankAccountName : ''}`
      : (isGcash
        ? `Official GCash QR Code — ${gcashHolderName} (${gcashNumber})`
        : `Official PayPal QR Code — ${paypalEmail}`);
    const activeQrFilename = isBank ? 'Aviora-Bank-QR.jpg' : (isGcash ? 'Aviora-GCash-QR.jpg' : 'Aviora-PayPal-QR.jpg');

    const defaultRefInstruction = `Include Invoice Reference "${inv.invoice_number}" in the transfer remarks/message and send the exact amount (${exactAmountStr}) so the Administrator can verify payment quickly.`;
    const refInstructionText = isBank && bankInstructions
      ? `${bankInstructions} (Reference: ${inv.invoice_number})`
      : defaultRefInstruction;

    box.innerHTML = `
      <div class="paypal-process-bar">
        <div class="paypal-process-step active">
          <span class="paypal-step-num">1</span>
          <span>Review Amount &amp; Method</span>
        </div>
        <div class="paypal-process-step active">
          <span class="paypal-step-num">2</span>
          <span>Scan QR or Send Exact Amount</span>
        </div>
        <div class="paypal-process-step ${hasPendingPayment || isAccepted || this.pendingProofFile ? 'active' : ''}">
          <span class="paypal-step-num">3</span>
          <span>Upload Proof (Pending Verification)</span>
        </div>
      </div>

      <div class="paypal-checkout-shell ${isCompact ? 'is-compact' : ''}">
        <div class="paypal-panel-card">
          <div class="paypal-panel-header">
            <div>
              <div class="paypal-eyebrow">Official Invoice • Exact Amount Locked</div>
              <h2 class="paypal-inv-num">${this.escapeHtml(inv.invoice_number)}</h2>
              <div class="paypal-inv-title">${this.escapeHtml(inv.title)}</div>
              <div class="paypal-inv-sub">${this.escapeHtml(inv.description || '')}</div>
            </div>
            <div style="text-align: right;">
              <span class="paypal-status-badge ${stMeta.cls}">${stMeta.label}</span>
              <div class="paypal-amount-label" style="margin-top: 0.45rem;">Exact Amount to Pay</div>
              <div class="paypal-exact-amount" id="paypal-locked-invoice-amount">${this.escapeHtml(exactAmountStr)}</div>
              <div class="paypal-amount-lock-note">Locked to invoice • Required exact total</div>
            </div>
          </div>

          ${inv.discount_amount > 0 ? `
            <div class="paypal-voucher-strip">
              Voucher <strong>${this.escapeHtml(inv.voucher_code)}</strong> applied (${inv.discount_percent}% off • Saved ${this.escapeHtml(this.formatMoney(inv.discount_amount, inv.currency_code, inv.currency_symbol))})
            </div>
          ` : ''}

          ${latestRejection && canSubmitProof ? `
            <div class="paypal-rejection-banner">
              <strong>Previous Payment Rejected / Marked Not Received:</strong>
              <div>${this.escapeHtml(latestRejection.admin_notes || 'Please verify your transfer and submit a new proof screenshot.')}</div>
            </div>
          ` : ''}

          <div class="pay-exact-note-banner">
            <div style="display: flex; align-items: flex-start; gap: 0.55rem; flex: 1; min-width: 210px;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0; margin-top: 1px;">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
              </svg>
              <div>
                <strong>Important:</strong> Send the <strong>exact amount (${this.escapeHtml(exactAmountStr)})</strong> to the Administrator's registered account below and upload your receipt screenshot. Payments remain <strong>Pending Verification</strong> until approved by Admin.
              </div>
            </div>
            <button type="button" class="btn btn-outline-gold btn-sm" style="padding: 0.28rem 0.7rem; font-size: 0.6566rem; font-weight: 700; white-space: nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(rawExactAmt)}', 'Exact amount (${this.escapeHtml(exactAmountStr)}) copied')">
              Copy Exact Amount (${this.escapeHtml(rawExactAmt)})
            </button>
          </div>

          ${isAccepted ? `
            <div class="paypal-accepted-banner" style="margin-top: 1rem;">
              <strong>Payment Approved &amp; Verified</strong>
              <p>The Administrator verified funds receipt for ${this.escapeHtml(exactAmountStr)} and activated your lesson or subscription.</p>
            </div>
          ` : hasPendingPayment ? `
            <div class="paypal-pending-banner" style="margin-top: 1rem;">
              <strong>Status: Pending Verification</strong>
              <p>Your receipt proof for <strong>${this.escapeHtml(inv.invoice_number)}</strong> (${this.escapeHtml(exactAmountStr)}) has been saved securely in the database and is marked <strong>Pending Verification</strong>. Your subscription or lesson activates only after Administrator approval (with exact approval date recorded).</p>
              <a href="#student-portal" class="btn btn-primary btn-sm" style="margin-top: 0.6rem;" onclick="AvioraPayments.finishInlineFlowToDashboard()">View Live Status in Student Dashboard →</a>
            </div>
          ` : `
            <!-- STEP 1: CHOOSE REGISTERED PAYMENT METHOD -->
            <div class="pay-section-block" id="pay-step-app-section">
              <div class="pay-section-heading">
                <span class="paypal-step-num" style="width:20px;height:20px;font-size:0.6233rem;">1</span>
                <span>Choose Registered Payment Method</span>
              </div>
              <div class="pay-app-grid ${hasBank ? 'cols-3' : ''}">
                ${hasBank ? `
                  <button type="button" id="pay-app-card-bank" class="pay-app-card ${isBank ? 'active' : ''}" onclick="AvioraPayments.selectApp('bank')">
                    <div class="pay-app-card-left">
                      <span class="pay-app-icon-wrap is-bank" aria-hidden="true">${this.renderBankIcon(22)}</span>
                      <div style="min-width:0;">
                        <div class="pay-app-title">${this.escapeHtml(bankName || 'Bank Transfer')}</div>
                        <div class="pay-app-sub">${hasBankQr ? 'Scan Bank QR or transfer via registered details' : 'Direct bank transfer to Admin account'}</div>
                      </div>
                    </div>
                    <span class="pay-card-radio">✓</span>
                  </button>
                ` : ''}

                <button type="button" id="pay-app-card-gcash" class="pay-app-card ${isGcash ? 'active' : ''}" onclick="AvioraPayments.selectApp('gcash')">
                  <div class="pay-app-card-left">
                    <span class="pay-app-icon-wrap is-gcash" aria-hidden="true">${this.renderGCashIcon(24)}</span>
                    <div style="min-width:0;">
                      <div class="pay-app-title">GCash / InstaPay</div>
                      <div class="pay-app-sub">Scan InstaPay QR or Express Send (${this.escapeHtml(gcashNumber)})</div>
                    </div>
                  </div>
                  <span class="pay-card-radio">✓</span>
                </button>

                <button type="button" id="pay-app-card-paypal" class="pay-app-card ${isPayPal ? 'active' : ''}" onclick="AvioraPayments.selectApp('paypal')">
                  <div class="pay-app-card-left">
                    <span class="pay-app-icon-wrap" aria-hidden="true">${this.renderPayPalIcon(24)}</span>
                    <div style="min-width:0;">
                      <div class="pay-app-title">PayPal</div>
                      <div class="pay-app-sub">Scan PayPal QR or send to ${this.escapeHtml(paypalEmail)}</div>
                    </div>
                  </div>
                  <span class="pay-card-radio">✓</span>
                </button>
              </div>
            </div>

            <!-- STEP 2: UNIFIED REGISTERED QR CODE & ACCOUNT DETAILS -->
            <div class="pay-details-card" id="${isBank ? 'bank-payment-panel' : (isGcash ? 'gcash-payment-panel' : 'paypal-payment-panel')}">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;padding-bottom:0.65rem;border-bottom:1px dashed rgba(198,138,40,0.28);">
                <div class="paypal-recipient-badge" style="margin-bottom:0;display:inline-flex;align-items:center;gap:0.35rem;">
                  ${isBank ? this.renderBankIcon(14) : (isGcash ? `<span class="pay-app-icon-wrap is-gcash" style="width:18px;height:18px;border-radius:4px;">${this.renderGCashIcon(12)}</span>` : this.renderPayPalIcon(15))}
                  <span>Official Registered ${this.escapeHtml(chosenAppLabel)} Details</span>
                </div>
                <span style="font-size:0.6566rem;color:var(--text-secondary);font-weight:700;">Scan QR or tap Copy to send exact amount</span>
              </div>

              <div class="pay-unified-split ${activeQrUrl ? '' : 'no-qr'}">
                ${activeQrUrl ? `
                  <div class="pay-qr-column">
                    <div class="paypal-qr-frame">
                      <img id="student-official-${this.escapeHtml(this.selectedApp)}-qr" src="${this.escapeHtml(activeQrUrl)}" alt="${this.escapeHtml(activeQrTitle)}" class="paypal-qr-img" onclick="AvioraPayments.openImageModal('${this.escapeHtml(activeQrUrl)}', '${this.escapeHtml(activeQrTitle)}')" />
                    </div>
                    <div style="display:flex;gap:0.45rem;margin-top:0.5rem;">
                      <button type="button" class="btn btn-outline-gold btn-sm" style="flex:1;justify-content:center;font-size:0.6566rem;" onclick="AvioraPayments.openImageModal('${this.escapeHtml(activeQrUrl)}', '${this.escapeHtml(activeQrTitle)}')">Enlarge QR</button>
                      <a href="${this.escapeHtml(activeQrUrl)}" download="${this.escapeHtml(activeQrFilename)}" class="btn btn-secondary btn-sm" style="flex:1;justify-content:center;font-size:0.6566rem;text-decoration:none;">Save QR</a>
                    </div>
                    <div style="font-size:0.6366rem;color:var(--text-secondary);margin-top:0.45rem;text-align:center;line-height:1.4;">
                      Open your banking / e-wallet app, scan or upload this QR, &amp; send <strong>${this.escapeHtml(exactAmountStr)}</strong>.
                    </div>
                  </div>
                ` : ''}

                <div class="pay-details-column">
                  <div class="pay-copy-grid" style="margin-top: 0;">
                    <div class="pay-copy-item">
                      <div style="min-width:0;">
                        <div class="paypal-field-label">Exact Amount Due</div>
                        <div class="pay-copy-value text-gold">${this.escapeHtml(exactAmountStr)}</div>
                      </div>
                      <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(rawExactAmt)}', 'Exact amount copied: ${this.escapeHtml(exactAmountStr)}')">Copy</button>
                    </div>

                    <div class="pay-copy-item">
                      <div style="min-width:0;">
                        <div class="paypal-field-label">${isBank ? 'Bank / Channel Name' : 'E-Wallet / App Name'}</div>
                        <div class="pay-copy-value">${this.escapeHtml(isBank ? (bankName || 'Registered Bank QR') : (isGcash ? 'GCash (InstaPay)' : 'PayPal'))}</div>
                      </div>
                      ${isBank && bankName ? `<button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(bankName)}', 'Bank name copied')">Copy</button>` : ''}
                    </div>

                    <div class="pay-copy-item">
                      <div style="min-width:0;">
                        <div class="paypal-field-label">Account Name</div>
                        <div class="pay-copy-value">${this.escapeHtml(isBank ? (bankAccountName || paypalHolderName) : (isGcash ? gcashHolderName : paypalHolderName))}</div>
                      </div>
                      <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(isBank ? (bankAccountName || paypalHolderName) : (isGcash ? gcashHolderName : paypalHolderName))}', 'Account name copied')">Copy</button>
                    </div>

                    ${isBank ? (hasBankDetails ? `
                      <div class="pay-copy-item">
                        <div style="min-width:0;">
                          <div class="paypal-field-label">Bank Account Number</div>
                          <div class="pay-copy-value">${this.escapeHtml(bankAccountNumber)}</div>
                        </div>
                        <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(bankAccountNumber)}', 'Account number copied')">Copy</button>
                      </div>
                    ` : '') : (isGcash ? `
                      <div class="pay-copy-item">
                        <div style="min-width:0;">
                          <div class="paypal-field-label">GCash Mobile Number</div>
                          <div class="pay-copy-value">${this.escapeHtml(gcashNumber)}</div>
                        </div>
                        <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(gcashNumber)}', 'GCash number copied')">Copy</button>
                      </div>
                    ` : `
                      <div class="pay-copy-item">
                        <div style="min-width:0;">
                          <div class="paypal-field-label">PayPal Email</div>
                          <div class="pay-copy-value">${this.escapeHtml(paypalEmail)}</div>
                        </div>
                        <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(paypalEmail)}', 'PayPal email copied')">Copy</button>
                      </div>
                    `)}

                    ${isBank && bankRoutingInfo ? `
                      <div class="pay-copy-item">
                        <div style="min-width:0;">
                          <div class="paypal-field-label">Branch / Channel / SWIFT</div>
                          <div class="pay-copy-value">${this.escapeHtml(bankRoutingInfo)}</div>
                        </div>
                        <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(bankRoutingInfo)}', 'Routing info copied')">Copy</button>
                      </div>
                    ` : ''}

                    <div class="pay-copy-item">
                      <div style="min-width:0;">
                        <div class="paypal-field-label">Invoice Reference</div>
                        <div class="pay-copy-value">${this.escapeHtml(inv.invoice_number)}</div>
                      </div>
                      <button type="button" class="btn btn-outline-gold btn-sm" style="padding:0.25rem 0.65rem;font-size:0.6466rem;white-space:nowrap;" onclick="AvioraPayments.copyText('${this.escapeHtml(inv.invoice_number)}', 'Invoice reference copied')">Copy</button>
                    </div>
                  </div>

                  <div class="pay-reference-instructions">
                    <strong>Reference Instructions:</strong> ${this.escapeHtml(refInstructionText)}
                  </div>

                  ${isPayPal ? `
                    <button type="button" id="btn-proceed-paypal-redirect" class="btn btn-outline-gold btn-sm" style="width:100%;justify-content:center;font-weight:700;margin-top:0.75rem;" onclick="AvioraPayments.proceedToPayPalAccount(${inv.id})">
                      Open PayPal Website with Prefilled Amount (${this.escapeHtml(exactAmountStr)}) ↗
                    </button>
                  ` : ''}
                </div>
              </div>
            </div>

            <!-- STEP 3: REQUIRED PROOF OF PAYMENT RECEIPT UPLOAD -->
            <div class="pay-proof-footer-card" id="paypal-proof-upload-section">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.45rem;">
                <div>
                  <div class="paypal-eyebrow" style="margin-bottom: 0.2rem;">Step 3 • Upload Proof of Payment Receipt</div>
                  <h3 style="margin: 0; font-size: 0.9666rem;">Upload Payment Confirmation Screenshot *</h3>
                </div>
                <span class="badge-gold" style="font-size: 0.6233rem;">${this.escapeHtml(chosenChannelText)}</span>
              </div>

              <p style="font-size: 0.7166rem; color: var(--text-secondary); margin: 0 0 0.85rem 0; line-height: 1.45;">
                After completing your <strong>${this.escapeHtml(chosenAppLabel)}</strong> transfer for <strong>${this.escapeHtml(exactAmountStr)}</strong>, upload your receipt screenshot below. Submitted payments are saved as <strong>Pending Verification</strong> and require explicit Administrator approval before activation.
              </p>

              <form id="paypal-proof-submit-form" onsubmit="event.preventDefault(); AvioraPayments.submitProofForm(${inv.id});">
                <div class="paypal-readonly-amount-pill">
                  <span>Locked Exact Amount:</span>
                  <strong>${this.escapeHtml(exactAmountStr)} (${this.escapeHtml(inv.invoice_number)})</strong>
                </div>

                <div class="form-group" style="margin-bottom: 0.85rem;">
                  <label class="form-label" for="proof-screenshot-input">Proof of Payment Screenshot / Receipt (JPG, JPEG, PNG — Max 5MB) *</label>
                  <input type="file" id="proof-screenshot-input" accept=".jpg,.jpeg,.png,image/jpeg,image/png" style="display: none;" onchange="AvioraPayments.onProofFileSelected(this)" />
                  <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                    <button type="button" class="btn btn-outline-gold btn-sm" id="btn-trigger-proof-upload" onclick="document.getElementById('proof-screenshot-input').click()">
                      Choose Screenshot / Receipt *
                    </button>
                    <span id="proof-selected-filename" style="font-size: 0.6966rem; color: var(--text-secondary);">${this.pendingProofFile ? this.escapeHtml(this.pendingProofFile.name) : 'No receipt selected yet (required)'}</span>
                  </div>
                  <div id="proof-preview-wrap" class="paypal-proof-preview-wrap" style="display: ${this.pendingProofPreviewUrl ? 'block' : 'none'};">
                    <img id="proof-preview-img" src="${this.pendingProofPreviewUrl || ''}" alt="Proof of Payment Preview" class="paypal-proof-preview-img" />
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 0.45rem;">
                      <span id="proof-preview-meta" style="font-size: 0.6566rem; color: var(--text-secondary);">${this.pendingProofFile ? `${this.escapeHtml(this.pendingProofFile.name)} • ${(this.pendingProofFile.size / 1024).toFixed(1)} KB` : ''}</span>
                      <button type="button" class="btn btn-secondary btn-sm" style="padding: 0.18rem 0.55rem; font-size: 0.6366rem;" onclick="AvioraPayments.clearProofSelection()">Remove</button>
                    </div>
                  </div>
                </div>

                <div class="pay-proof-meta-grid">
                  <div class="form-group" style="margin-bottom: 0;">
                    <label class="form-label" for="paypal-ref-input">${isBank ? 'Bank Reference / Trace No.' : (isGcash ? 'GCash Reference No.' : 'PayPal Transaction ID')} (Optional)</label>
                    <input type="text" id="paypal-ref-input" class="form-control" maxlength="100" placeholder="${isBank ? 'e.g. INSTAPAY123456' : (isGcash ? 'e.g. 0012345678901' : 'e.g. 8AB12345XYZ')}" value="${this.escapeHtml(this.pendingOrderIds[inv.id] || '')}" />
                  </div>
                  <div class="form-group" style="margin-bottom: 0;">
                    <label class="form-label" for="paypal-date-input">Payment Date</label>
                    <input type="date" id="paypal-date-input" class="form-control" value="${todayIso}" />
                  </div>
                </div>

                <button type="submit" id="btn-submit-paypal-proof" class="btn btn-primary" style="width: 100%; justify-content: center; padding: 0.88rem; font-weight: 700;">
                  ${inv.status === 'not_received' ? 'Submit New Proof (Pending Verification) →' : 'Submit Payment Proof (Pending Verification) →'}
                </button>
              </form>
            </div>
          `}
        </div>
      </div>
    `;
  },

  finishInlineFlowToDashboard() {
    if (typeof StudentSub !== 'undefined' && StudentSub.closeEnrollmentModal) StudentSub.closeEnrollmentModal();
    if (typeof Tutors !== 'undefined' && Tutors.closeBookingModal) Tutors.closeBookingModal();
    if (typeof AvioraBuddy !== 'undefined' && AvioraBuddy.closeModal) AvioraBuddy.closeModal('modal-create-buddy-peer');
    this.closeInvoicePaymentModal();
    window.location.hash = '#student-portal';
    if (typeof Router !== 'undefined' && Router.handleRoute) Router.handleRoute();
  },

  onProofFileSelected(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return;
    const ext = (file.name || '').toLowerCase();
    const okType = ['image/jpeg', 'image/jpg', 'image/png'].includes((file.type || '').toLowerCase()) || /\.(jpe?g|png)$/i.test(ext);
    if (!okType) {
      showToast('Unsupported file format. Only JPG, JPEG, and PNG screenshots are allowed.', 'error');
      inputEl.value = '';
      this.clearProofSelection();
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast('Screenshot file exceeds the 5MB maximum size.', 'error');
      inputEl.value = '';
      this.clearProofSelection();
      return;
    }
    this.pendingProofFile = file;
    const reader = new FileReader();
    reader.onload = (e) => {
      this.pendingProofPreviewUrl = e.target.result;
      const wrap = document.getElementById('proof-preview-wrap');
      const img = document.getElementById('proof-preview-img');
      const nameSpan = document.getElementById('proof-selected-filename');
      const metaSpan = document.getElementById('proof-preview-meta');
      if (nameSpan) nameSpan.textContent = file.name;
      if (metaSpan) metaSpan.textContent = `${file.name} • ${(file.size / 1024).toFixed(1)} KB`;
      if (img) img.src = this.pendingProofPreviewUrl;
      if (wrap) wrap.style.display = 'block';
    };
    reader.readAsDataURL(file);
  },

  clearProofSelection() {
    this.pendingProofFile = null;
    this.pendingProofPreviewUrl = null;
    const inp = document.getElementById('proof-screenshot-input');
    if (inp) inp.value = '';
    const wrap = document.getElementById('proof-preview-wrap');
    if (wrap) wrap.style.display = 'none';
    const nameSpan = document.getElementById('proof-selected-filename');
    if (nameSpan) nameSpan.textContent = 'No screenshot selected yet (required)';
  },

  async startDynamicPayPalOrder(invoiceId) {
    try {
      const res = await API.createPayPalOrder(invoiceId);
      if (res && res.approveUrl) {
        window.open(res.approveUrl, '_blank', 'noopener,noreferrer');
        showToast(`PayPal Order ${res.orderId} opened for exact invoice amount. Enter order ID ${res.orderId} below and upload your confirmation screenshot.`, 'info');
        const refEl = document.getElementById('paypal-ref-input');
        if (refEl && !refEl.value) refEl.value = res.orderId;
      }
    } catch (err) {
      showToast(err.message || 'Could not initiate PayPal order.', 'warning');
    }
  },

  async submitProofForm(invoiceId) {
    if (!this.pendingProofFile) {
      showToast('Proof of Payment is required. Please upload your JPG, JPEG, or PNG screenshot before submitting.', 'error');
      return;
    }
    const inv = this.studentInvoices.find(i => i.id === invoiceId);
    if (!inv) {
      showToast('Invoice not found.', 'error');
      return;
    }

    const submitBtn = document.getElementById('btn-submit-paypal-proof');
    const origText = submitBtn ? submitBtn.innerHTML : '';
    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span>Uploading &amp; Submitting Proof...</span>';
      }
      const formData = new FormData();
      formData.append('proof', this.pendingProofFile);
      formData.append('payment_channel', this.selectedChannel || 'paypal_qr');
      formData.append('submitted_amount', String(inv.amount));
      const refVal = document.getElementById('paypal-ref-input')?.value.trim() || '';
      const dateVal = document.getElementById('paypal-date-input')?.value || '';
      if (refVal) formData.append('paypal_reference_number', refVal);
      if (dateVal) formData.append('payment_date', dateVal);

      const res = await API.submitInvoiceProof(invoiceId, formData);
      this.clearProofSelection();
      if (typeof res?.trial_used === 'boolean') {
        if (typeof Auth !== 'undefined' && Auth.currentUser) {
          Auth.currentUser.trial_used = res.trial_used;
          try {
            Storage.setUser(Auth.currentUser);
            if (Auth.currentUser.email) {
              const cleanEmail = String(Auth.currentUser.email).toLowerCase().trim();
              if (res.trial_used) localStorage.setItem('aviora_trial_used_' + cleanEmail, '1');
              else localStorage.removeItem('aviora_trial_used_' + cleanEmail);
            }
          } catch (e) {}
        }
        if (typeof StudentSub !== 'undefined') {
          if (res.trial_used && StudentSub.markLocalTrialUsed) StudentSub.markLocalTrialUsed(Auth?.currentUser?.email);
          else if (!res.trial_used && StudentSub.clearLocalTrialUsed) StudentSub.clearLocalTrialUsed(Auth?.currentUser?.email);
          if (StudentSub.syncTrialVisibility) StudentSub.syncTrialVisibility(res.trial_used);
        }
      }
      showToast(res.message || 'Proof of payment submitted! Status is Pending Verification until approved by Admin.', 'success');

      try {
        const data = await API.getStudentPayments();
        this.studentInvoices = data.invoices || [];
        this.studentPayments = data.payments || [];
        this.paymentSettings = data.settings || this.paymentSettings;
      } catch (e) {}

      this.renderStudentCheckout(this.activeMountContainerId);
      if (this.inlineOnSubmitted) {
        try { await this.inlineOnSubmitted(res); } catch (e) {}
      }
      if (typeof Auth !== 'undefined' && Auth.loadNotifications) Auth.loadNotifications();
      if (typeof StudentSub !== 'undefined' && StudentSub.loadSubscriptionHub) StudentSub.loadSubscriptionHub();
      if (typeof Student !== 'undefined' && Student.loadDashboard) Student.loadDashboard();
    } catch (err) {
      showToast(err.message || 'Failed to submit proof of payment.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = origText;
      }
    }
  },

  renderStudentHistory() {
    const container = document.getElementById('student-paypal-history-list');
    if (!container) return;

    if (!this.studentInvoices || this.studentInvoices.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="padding: 2rem;">
          <h3 class="empty-title">No PayPal Invoices or Payments Yet</h3>
          <p class="empty-desc">Your generated invoices, uploaded PayPal screenshots, and verification statuses will appear here.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = this.studentInvoices.map(inv => {
      const st = this.statusMeta(inv.status);
      const amtStr = this.formatMoney(inv.amount, inv.currency_code, inv.currency_symbol);
      const latest = inv.latest_payment;
      const canAct = !latest || (inv.status === 'not_received' && latest.status !== 'pending');
      return `
        <div class="paypal-history-card">
          <div class="paypal-history-top">
            <div>
              <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                <strong style="font-size: 0.8766rem;">${this.escapeHtml(inv.invoice_number)}</strong>
                <span class="paypal-status-badge ${st.cls}">${st.label}</span>
              </div>
              <div style="font-weight: 700; margin-top: 0.25rem;">${this.escapeHtml(inv.title)}</div>
              <div style="font-size: 0.6966rem; color: var(--text-secondary); margin-top: 0.15rem;">
                ${this.escapeHtml(inv.description || '')} • Created ${this.formatDateTime(inv.created_at)}
              </div>
            </div>
            <div style="text-align: right;">
              <div style="font-size: 1.1166rem; font-weight: 800; color: var(--gold-700); font-family: var(--font-heading);">${this.escapeHtml(amtStr)}</div>
              ${latest ? `<div style="font-size: 0.6366rem; color: var(--text-secondary);">Ref: ${this.escapeHtml(latest.transaction_code)}</div>` : ''}
            </div>
          </div>

          ${Array.isArray(inv.payments) && inv.payments.length > 0 ? `
            <div class="paypal-attempts-list">
              ${inv.payments.map(p => {
                const pm = this.statusMeta(p.status);
                return `
                  <div class="paypal-attempt-row">
                    <div>
                      <div style="font-size: 0.7166rem; font-weight: 700;">
                        ${this.escapeHtml(p.transaction_code)} • <span class="paypal-status-badge ${pm.cls}" style="font-size: 0.6233rem;">${pm.label}</span>
                      </div>
                      <div style="font-size: 0.6666rem; color: var(--text-secondary); margin-top: 0.15rem;">
                        ${this.escapeHtml(this.channelLabel(p.payment_channel))} • Submitted: ${this.formatDateTime(p.submitted_at)} • Pay Date: ${this.escapeHtml(p.payment_date || '—')}
                        ${p.paypal_reference_number ? ` • Ref ID: <code>${this.escapeHtml(p.paypal_reference_number)}</code>` : ''}
                      </div>
                      ${p.admin_notes ? `<div style="font-size: 0.6766rem; color: var(--gold-800); margin-top: 0.2rem;"><strong>Admin Note:</strong> ${this.escapeHtml(p.admin_notes)}</div>` : ''}
                    </div>
                    <button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraPayments.viewProofScreenshot(${p.id})">
                      View Proof Screenshot
                    </button>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}

          <div class="paypal-history-actions">
            ${inv.status === 'unpaid' ? `
              <button type="button" class="btn btn-primary btn-sm" onclick="AvioraPayments.selectInvoiceForPayment(${inv.id})">
                Proceed to Payment (PayPal / GCash) →
              </button>
            ` : inv.status === 'not_received' && canAct ? `
              <button type="button" class="btn btn-primary btn-sm" onclick="AvioraPayments.selectInvoiceForPayment(${inv.id})">
                Retry Payment &amp; Upload New Proof →
              </button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
  },

  async renderStudentDashboardBillingSummary() {
    const container = document.getElementById('student-paypal-dash-summary');
    if (!container) return;
    try {
      const data = await API.getStudentPayments();
      const invoices = data.invoices || [];
      this.studentInvoices = invoices;
      this.paymentSettings = data.settings || {};

      const pendingCount = invoices.filter(i => i.status === 'pending_verification').length;
      const unpaidOrRejected = invoices.filter(i => ['unpaid', 'not_received'].includes(i.status));
      const s = this.paymentSettings || {};
      const activeMethodsSummary = [
        s.has_bank_payment ? `${s.bank_name || 'Bank'}: ${s.bank_account_number || 'QR Ready'}` : null,
        `PayPal: ${s.paypal_email || 'snmanalo26@gmail.com'}`,
        `GCash: ${s.gcash_number || '09945586658'}`
      ].filter(Boolean).join(' • ');

      container.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.85rem;">
          <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <span class="badge-gold">Invoices: ${invoices.length}</span>
            ${pendingCount > 0 ? `<span class="paypal-status-badge paypal-status-pending">${pendingCount} Pending Verification</span>` : ''}
            ${unpaidOrRejected.length > 0 ? `<span class="paypal-status-badge paypal-status-rejected">${unpaidOrRejected.length} Action Needed</span>` : ''}
          </div>
          <span style="font-size: 0.6966rem; color: var(--text-secondary);">${this.escapeHtml(activeMethodsSummary)}</span>
        </div>
        ${invoices.length === 0 ? `
          <p style="font-size: 0.7566rem; color: var(--text-secondary); margin: 0;">No PayPal invoices yet. When booking a paid lesson or lesson plan, payment continues seamlessly right inside the booking flow.</p>
        ` : invoices.map(inv => {
          const st = this.statusMeta(inv.status);
          const latest = inv.latest_payment;
          const canPayOrRetry = ['unpaid', 'not_received'].includes(inv.status) && (!latest || latest.status !== 'pending');
          return `
            <div class="paypal-attempt-row">
              <div>
                <strong>${this.escapeHtml(inv.invoice_number)}</strong> — ${this.escapeHtml(inv.title)}
                <div style="font-size: 0.6666rem; color: var(--text-secondary);">
                  ${this.escapeHtml(this.formatMoney(inv.amount, inv.currency_code, inv.currency_symbol))} • <span class="paypal-status-badge ${st.cls}" style="font-size: 0.6233rem;">${st.label}</span>
                  ${latest ? ` • Ref: <code>${this.escapeHtml(latest.paypal_reference_number || latest.transaction_code)}</code>` : ''}
                </div>
                ${latest && latest.admin_notes ? `<div style="font-size: 0.6566rem; color: var(--gold-800); margin-top: 0.2rem;"><strong>Note:</strong> ${this.escapeHtml(latest.admin_notes)}</div>` : ''}
              </div>
              <div style="display: flex; gap: 0.45rem; flex-wrap: wrap;">
                ${latest ? `<button type="button" class="btn btn-outline-gold btn-sm" onclick="AvioraPayments.viewProofScreenshot(${latest.id})">View Proof</button>` : ''}
                ${canPayOrRetry ? `<button type="button" class="btn btn-primary btn-sm" onclick="AvioraPayments.openInvoicePaymentModal(${inv.id})">${inv.status === 'not_received' ? 'Retry Payment →' : 'Proceed to Payment →'}</button>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      `;
    } catch (e) {
      container.innerHTML = `<p style="font-size: 0.7566rem; color: var(--text-secondary); margin: 0;">PayPal billing records will appear here after generating an invoice during checkout.</p>`;
    }
  },

  normalizeProofImageSrc(rawData, mimeType = 'image/png') {
    const val = String(rawData || '').trim();
    if (!val) return '';
    if (/^(data:image\/|https?:\/\/|\/|blob:)/i.test(val)) return val;
    return `data:${mimeType || 'image/png'};base64,${val}`;
  },

  async viewProofScreenshot(paymentId) {
    try {
      showToast('Loading protected payment proof...', 'info');
      const res = await API.getPaymentProofImage(paymentId);
      const src = this.normalizeProofImageSrc(res?.proof_image_data, res?.proof_mime_type);
      if (src) {
        this.openImageModal(
          src,
          `Proof of Payment — Invoice ${res.invoice_number || ''} (${res.transaction_code || ''}) • ${res.proof_filename || 'proof'}`
        );
      } else {
        showToast('No payment proof image was uploaded or the file is missing for this transaction.', 'warning');
      }
    } catch (err) {
      showToast(err.message || 'Unable to load proof screenshot.', 'error');
    }
  },

  setImageModalFit() {
    const img = document.getElementById('paypal-lightbox-img');
    if (!img) return;
    this._lightboxScale = 1;
    this._lightboxMode = 'fit';
    img.dataset.zoomed = '0';
    img.style.cursor = 'zoom-in';
    img.style.maxWidth = '100%';
    img.style.maxHeight = '72vh';
    img.style.width = 'auto';
    img.style.height = 'auto';
  },

  setImageModalOriginalSize() {
    const img = document.getElementById('paypal-lightbox-img');
    if (!img) return;
    this._lightboxScale = 1;
    this._lightboxMode = 'original';
    img.dataset.zoomed = '1';
    img.style.cursor = 'zoom-out';
    img.style.maxWidth = 'none';
    img.style.maxHeight = 'none';
    img.style.width = img.naturalWidth ? `${img.naturalWidth}px` : 'auto';
    img.style.height = 'auto';
  },

  adjustImageModalZoom(delta) {
    const img = document.getElementById('paypal-lightbox-img');
    if (!img) return;
    const baseW = img.naturalWidth || img.clientWidth || 720;
    const current = this._lightboxScale || 1;
    const next = Math.min(3, Math.max(0.5, Math.round((current + delta) * 100) / 100));
    this._lightboxScale = next;
    if (next <= 1 && this._lightboxMode !== 'original' && delta < 0) {
      this.setImageModalFit();
      return;
    }
    this._lightboxMode = 'zoom';
    img.dataset.zoomed = next > 1 ? '1' : '0';
    img.style.cursor = next > 1 ? 'zoom-out' : 'zoom-in';
    img.style.maxWidth = 'none';
    img.style.maxHeight = 'none';
    img.style.width = `${Math.round(baseW * next)}px`;
    img.style.height = 'auto';
  },

  setImageModalZoom(zoomed) {
    if (zoomed) {
      this._lightboxScale = 1.35;
      this.adjustImageModalZoom(0);
    } else {
      this.setImageModalFit();
    }
  },

  toggleImageModalZoom() {
    const img = document.getElementById('paypal-lightbox-img');
    if (!img) return;
    if (img.dataset.zoomed === '1') {
      this.setImageModalFit();
    } else {
      this.setImageModalOriginalSize();
    }
  },

  openImageModal(src, caption = '') {
    const modal = document.getElementById('paypal-image-lightbox-modal');
    const img = document.getElementById('paypal-lightbox-img');
    const cap = document.getElementById('paypal-lightbox-caption');
    const errBox = document.getElementById('paypal-lightbox-error');
    const dimsEl = document.getElementById('paypal-lightbox-dims');
    if (!modal || !img) {
      if (typeof AdminModules !== 'undefined' && typeof AdminModules.openModal === 'function') {
        AdminModules.openModal(caption || 'Proof of Payment', `<div style="text-align:center;"><img src="${src}" alt="Proof of Payment" style="max-width:100%;max-height:75vh;border-radius:8px;" /></div>`, '880px');
      }
      return;
    }
    if (modal.parentNode !== document.body) {
      document.body.appendChild(modal);
    }
    if (errBox) {
      errBox.style.display = 'none';
      errBox.textContent = '';
    }
    img.style.display = 'block';
    img.onload = () => {
      if (dimsEl && img.naturalWidth && img.naturalHeight) {
        dimsEl.textContent = `Original dimensions: ${img.naturalWidth} × ${img.naturalHeight} px • Click image or use zoom controls`;
      }
    };
    img.onerror = () => {
      img.style.display = 'none';
      if (errBox) {
        errBox.style.display = 'block';
        errBox.textContent = 'Unable to render this payment proof image. The file may be missing, corrupted, or in an unsupported format.';
      }
      showToast('Failed to load payment proof image.', 'error');
    };
    img.src = src;
    img.style.transform = 'none';
    this.setImageModalFit();
    img.onclick = () => this.toggleImageModalZoom();
    if (cap) cap.textContent = caption;
    modal.style.display = 'flex';
    modal.style.zIndex = '10080';
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';

    if (this._lightboxEscHandler) {
      document.removeEventListener('keydown', this._lightboxEscHandler);
    }
    this._lightboxEscHandler = (ev) => {
      if (ev.key === 'Escape') this.closeImageModal();
    };
    document.addEventListener('keydown', this._lightboxEscHandler);
  },

  closeImageModal() {
    const modal = document.getElementById('paypal-image-lightbox-modal');
    if (modal) {
      modal.classList.remove('active');
      modal.style.display = '';
      document.body.style.overflow = '';
    }
    if (this._lightboxEscHandler) {
      document.removeEventListener('keydown', this._lightboxEscHandler);
      this._lightboxEscHandler = null;
    }
  },

  copyText(val, successMsg = 'Copied!') {
    if (!val) return;
    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = String(val);
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(successMsg, 'success');
      } catch (e) {
        showToast(val, 'info');
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(String(val)).then(() => showToast(successMsg, 'success')).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  },

  // ==========================================
  // ADMIN PAYPAL VERIFICATION & PAYMENT SETTINGS
  // ==========================================
  async loadAdminPayments(status = this.adminFilter || 'all') {
    this.adminFilter = status;
    const container = document.getElementById('admin-paypal-payments-list');
    try {
      const searchVal = document.getElementById('admin-paypal-search')?.value.trim() || this.adminSearch || '';
      const data = await API.getAdminPayPalPayments(status, searchVal);
      this.adminPayments = data.payments || [];
      this.adminCounts = data.counts || { all: 0, pending: 0, accepted: 0, not_received: 0 };
      this.paymentSettings = data.settings || {};

      const badge = document.getElementById('admin-paypal-pending-badge');
      if (badge) {
        if (this.adminCounts.pending > 0) {
          badge.textContent = this.adminCounts.pending;
          badge.style.display = 'inline-block';
        } else {
          badge.style.display = 'none';
        }
      }
      const countAll = document.getElementById('count-paypal-all');
      const countPending = document.getElementById('count-paypal-pending');
      const countAccepted = document.getElementById('count-paypal-accepted');
      const countRejected = document.getElementById('count-paypal-not-received');
      if (countAll) countAll.textContent = this.adminCounts.all || 0;
      if (countPending) countPending.textContent = this.adminCounts.pending || 0;
      if (countAccepted) countAccepted.textContent = this.adminCounts.accepted || 0;
      if (countRejected) countRejected.textContent = this.adminCounts.not_received || 0;

      if (container) this.renderAdminPaymentsList(container);
    } catch (err) {
      console.error('Admin PayPal load error:', err);
      if (container) container.innerHTML = `<div style="padding: 1.5rem; color: #EF4444;">${this.escapeHtml(err.message || 'Failed to load PayPal payments.')}</div>`;
    }
  },

  renderAdminPaymentsList(container) {
    if (!this.adminPayments || this.adminPayments.length === 0) {
      container.innerHTML = `
        <div class="admin-card" style="padding: 2rem; text-align: center; color: #6B7280; background: #FFFFFF; border: 1px solid rgba(198,138,40,0.22);">
          No payment submissions match the selected filter.
        </div>
      `;
      return;
    }

    container.innerHTML = this.adminPayments.map(p => {
      const st = this.statusMeta(p.status);
      const amtStr = p.formatted_amount || this.formatMoney(p.amount, p.currency_code, p.currency_symbol);
      const logs = Array.isArray(p.audit_logs) ? p.audit_logs.slice(0, 3) : [];
      const chanText = this.channelLabel(p.payment_channel, p.recipient_contact);
      const chLower = String(p.payment_channel || '').toLowerCase();
      const chLabelShort = chLower.startsWith('bank') ? (p.recipient_contact || 'Bank Transfer') : (chLower.startsWith('gcash') ? 'GCash' : 'PayPal');
      const verifySummary = p.status === 'accepted'
        ? `Approved & Activated by ${this.escapeHtml(p.verified_by_name || 'Admin')}`
        : (p.status === 'not_received'
          ? 'Rejected / Payment Not Received'
          : 'Pending Verification');
      return `
        <div class="paypal-admin-verify-card" id="admin-paypal-card-${p.id}">
          <div class="paypal-admin-verify-top" style="padding-bottom: 0.5rem; border-bottom: 1px solid rgba(198, 138, 40, 0.16);">
            <div style="display: flex; align-items: baseline; gap: 0.75rem; flex-wrap: wrap;">
              <span style="font-size: 1.22rem; font-weight: 900; color: #9A6B16; font-family: var(--font-heading); line-height: 1.1;">${this.escapeHtml(amtStr)}</span>
              <div>
                <div style="font-size: 0.76rem; font-weight: 700; color: #1F2937;">${this.escapeHtml(p.invoice_title)}</div>
                ${p.invoice_description ? `<div style="font-size: 0.67rem; color: #6B7280;">${this.escapeHtml(p.invoice_description)}</div>` : ''}
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
              <span style="font-size: 0.64rem; color: #6B7280; font-weight: 600;">Tx: ${this.escapeHtml(p.transaction_code)}</span>
              <span class="paypal-status-badge ${st.cls}" style="font-size: 0.64rem;">${st.label}</span>
            </div>
          </div>

          <div class="paypal-admin-kv-grid">
            <div class="paypal-admin-kv-item">
              <span class="paypal-admin-kv-key">Student</span>
              <span class="paypal-admin-kv-val">${this.escapeHtml(p.student_name)} <span style="font-weight: 400; color: #6B7280;">(${this.escapeHtml(p.student_email)} • #${p.student_id})</span></span>
            </div>
            <div class="paypal-admin-kv-item">
              <span class="paypal-admin-kv-key">Method &amp; Recipient</span>
              <span class="paypal-admin-kv-val">${this.escapeHtml(chanText)} → ${this.escapeHtml(p.recipient_name)} (${this.escapeHtml(p.recipient_contact)})</span>
            </div>
            <div class="paypal-admin-kv-item">
              <span class="paypal-admin-kv-key">Invoice &amp; Reference ID</span>
              <span class="paypal-admin-kv-val">${this.escapeHtml(p.invoice_number)} • Ref: ${this.escapeHtml(p.paypal_reference_number || p.paypal_order_id || 'Screenshot Proof')}</span>
            </div>
            <div class="paypal-admin-kv-item">
              <span class="paypal-admin-kv-key">Submitted &amp; Status</span>
              <span class="paypal-admin-kv-val">${this.escapeHtml(p.payment_date || '—')} (${this.formatDateTime(p.submitted_at)}) • ${verifySummary}</span>
            </div>
          </div>

          <div style="margin-top: 0.55rem; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 0.55rem; flex-wrap: wrap; min-width: 0;">
              <div class="paypal-proof-thumb-box" role="button" tabindex="0" style="cursor: pointer;" onclick="AvioraPayments.viewProofScreenshot(${p.id})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();AvioraPayments.viewProofScreenshot(${p.id});}" title="Click to open and enlarge proof screenshot">
                <img id="admin-proof-thumb-${p.id}" class="paypal-proof-thumb-img" alt="Proof" style="display: none;" />
                <div style="min-width: 0;">
                  <div style="font-size: 0.70rem; font-weight: 700; color: #9A6B16;">View &amp; Enlarge Proof Screenshot</div>
                  <div style="font-size: 0.62rem; color: #6B7280; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${this.escapeHtml(p.proof_filename || 'receipt-proof')} • Click to enlarge</div>
                </div>
              </div>
              ${p.admin_notes ? `<span style="font-size: 0.68rem; color: #92400E; background: #FEF3C7; padding: 0.25rem 0.55rem; border-radius: 6px;">Note: ${this.escapeHtml(p.admin_notes)}</span>` : ''}
            </div>

            ${p.status === 'pending' ? `
              <div class="paypal-admin-actions-row">
                <button type="button" class="btn btn-sm" style="background: #16A34A; color: #FFFFFF; border: none; font-weight: 700; padding: 0.45rem 0.9rem;" onclick="AvioraPayments.acceptAdminPaymentFlow(${p.id}, '${this.escapeHtml(amtStr)}', '${this.escapeHtml(p.invoice_number)}', '${this.escapeHtml(p.payment_channel)}', '${this.escapeHtml(p.recipient_contact)}')">
                  Approve Payment &amp; Activate
                </button>
                <button type="button" class="btn btn-sm" style="background: #FEF2F2; color: #B91C1C; border: 1px solid #FECACA; font-weight: 600; padding: 0.45rem 0.8rem;" onclick="AvioraPayments.rejectAdminPaymentFlow(${p.id}, '${this.escapeHtml(p.invoice_number)}', '${this.escapeHtml(p.payment_channel)}', '${this.escapeHtml(p.recipient_contact)}')">
                  Reject / Not Received
                </button>
                <button type="button" class="btn btn-sm" style="background: #FAF7F2; color: #374151; border: 1px solid rgba(198, 138, 40, 0.35); font-weight: 600; padding: 0.45rem 0.8rem;" onclick="AvioraPayments.requestMoreInfoFlow(${p.id}, '${this.escapeHtml(p.invoice_number)}')">
                  Request Info
                </button>
              </div>
            ` : ''}
          </div>

          ${p.status === 'pending' ? `
            <div style="margin-top: 0.4rem; font-size: 0.64rem; color: #6B7280;">
              Verify exact <strong>${this.escapeHtml(chLabelShort)}</strong> funds of <strong>${this.escapeHtml(amtStr)}</strong> arrived in <strong>${this.escapeHtml(p.recipient_name)} (${this.escapeHtml(p.recipient_contact)})</strong> before approving.
            </div>
          ` : ''}

          ${logs.length > 0 ? `
            <div class="paypal-audit-strip">
              <strong>Audit:</strong>
              ${logs.map(l => `<span>${this.escapeHtml(l.action)} (${this.escapeHtml(l.actor_name || 'System')} • ${this.formatDateTime(l.created_at)})</span>`).join(' • ')}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    this.hydrateAdminProofThumbs(this.adminPayments);
  },

  async hydrateAdminProofThumbs(payments) {
    if (!Array.isArray(payments)) return;
    for (const p of payments) {
      const img = document.getElementById(`admin-proof-thumb-${p.id}`);
      if (!img) continue;
      try {
        const res = await API.getPaymentProofImage(p.id);
        const src = this.normalizeProofImageSrc(res?.proof_image_data, res?.proof_mime_type);
        if (src) {
          img.src = src;
          img.style.display = 'block';
        }
      } catch (e) {}
    }
  },

  acceptAdminPaymentFlow(paymentId, amtStr, invoiceNum, channel = 'paypal', recipientContact = '') {
    const ch = String(channel || '').toLowerCase();
    const isBank = ch.startsWith('bank');
    const isGcash = ch.startsWith('gcash');
    const appName = isBank ? 'Bank Transfer' : (isGcash ? 'GCash' : 'PayPal');
    const s = this.paymentSettings || {};
    const dest = recipientContact || (isBank ? `${s.bank_name || 'Bank'} • ${s.bank_account_number || ''}` : (isGcash ? `${s.gcash_number || '09945586658'} (${s.gcash_holder_name || 'Admin'})` : (s.paypal_email || 'snmanalo26@gmail.com')));
    showConfirm(
      `Approve ${appName} Payment`,
      `Confirm that actual ${appName} funds of ${amtStr} for ${invoiceNum} have been received in ${dest}? Approving will activate the student's subscription or lesson starting today (exact Admin approval date).`,
      async () => {
        try {
          const res = await API.acceptAdminPayment(paymentId, {
            admin_notes: `Funds (${amtStr}) verified received via ${appName} (${dest}).`
          });
          showToast(res.message || 'Payment approved & activated!', 'success');
          if (Array.isArray(this.adminPayments)) {
            const target = this.adminPayments.find(item => Number(item.id) === Number(paymentId));
            if (target) {
              target.status = 'accepted';
              target.verified_at = new Date().toISOString();
              target.verified_by_name = (typeof Auth !== 'undefined' && Auth.currentUser?.name) || 'Admin';
            }
          }
          await this.loadAdminPayments(this.adminFilter || 'all');
          if (typeof Admin !== 'undefined' && Admin.loadDashboardMetrics) Admin.loadDashboardMetrics();
          if (typeof AdminModules !== 'undefined' && AdminModules.loadSubscriptionsModule) AdminModules.loadSubscriptionsModule();
        } catch (err) {
          showToast(err.message || 'Failed to approve payment.', 'error');
        }
      },
      { confirmText: 'Approve & Activate', cancelText: 'Cancel' }
    );
  },

  openAdminCommentModal({ mode = 'reject', paymentId, invoiceNum, appName = 'PayPal', dest = '', defaultComment = '' }) {
    let overlay = document.getElementById('admin-payment-comment-modal');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'admin-payment-comment-modal';
      overlay.className = 'modal-overlay active';
      overlay.style.zIndex = '10060';
      document.body.appendChild(overlay);
    } else {
      overlay.classList.add('active');
      overlay.style.display = 'flex';
    }

    const isReject = mode === 'reject';
    const titleText = isReject ? 'Reject Payment / Request Correction' : 'Request Additional Payment Verification';
    const subtitleText = isReject
      ? `Leave a clear comment explaining why payment for Invoice ${this.escapeHtml(invoiceNum)} is insufficient or incorrect. The student will receive your comment via in-app notification and registered email.`
      : `Leave a comment requesting additional verification details for Invoice ${this.escapeHtml(invoiceNum)}. The student will be notified in-app and via registered email.`;
    const btnLabel = isReject ? 'Reject & Notify Student' : 'Send Comment to Student';

    overlay.innerHTML = `
      <div class="modal-card" style="max-width: 520px; width: 92%;">
        <div class="modal-header" style="background: linear-gradient(135deg, #FAF7F2 0%, #F5EFE6 100%); border-bottom: 1px solid rgba(198, 138, 40, 0.2); padding: 1.15rem 1.5rem;">
          <div>
            <span class="badge-gold" style="font-size: 0.6366rem; font-weight: 800;">Payment Verification Review</span>
            <h3 class="modal-title text-gold" style="font-size: 1.08rem; margin-top: 0.25rem;">${titleText}</h3>
          </div>
          <button type="button" class="modal-close-btn" onclick="document.getElementById('admin-payment-comment-modal').style.display='none'; document.getElementById('admin-payment-comment-modal').classList.remove('active');">✕</button>
        </div>
        <div class="modal-body" style="padding: 1.35rem 1.5rem;">
          <p style="font-size: 0.7766rem; color: var(--text-secondary); margin: 0 0 0.85rem 0; line-height: 1.5;">${subtitleText}</p>
          <div class="form-group" style="margin-bottom: 1rem;">
            <label class="form-label" style="font-weight: 700;">Admin Comment / Explanation *</label>
            <textarea id="admin-payment-comment-input" class="form-control" rows="4" required style="font-size: 0.8166rem;">${this.escapeHtml(defaultComment)}</textarea>
          </div>
          <div style="display: flex; justify-content: flex-end; gap: 0.6rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="document.getElementById('admin-payment-comment-modal').style.display='none'; document.getElementById('admin-payment-comment-modal').classList.remove('active');">Cancel</button>
            <button type="button" id="btn-submit-admin-payment-comment" class="btn btn-primary btn-sm" style="font-weight: 700; ${isReject ? 'background: #DC2626; border-color: #DC2626;' : ''}">${btnLabel}</button>
          </div>
        </div>
      </div>
    `;

    const submitBtn = document.getElementById('btn-submit-admin-payment-comment');
    const inputEl = document.getElementById('admin-payment-comment-input');
    if (inputEl) setTimeout(() => inputEl.focus(), 50);

    if (submitBtn) {
      submitBtn.onclick = async () => {
        const comment = (inputEl?.value || '').trim();
        if (!comment) {
          showToast('Please enter a comment explaining the issue for the student.', 'warning');
          if (inputEl) inputEl.focus();
          return;
        }
        try {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Sending...';
          if (isReject) {
            const res = await API.rejectAdminPayment(paymentId, { admin_notes: comment });
            showToast(res.message || 'Payment rejected and student notified.', 'warning');
          } else {
            const res = await API.requestAdminPaymentVerification(paymentId, { message: comment });
            showToast(res.message || 'Verification comment sent to student.', 'info');
          }
          overlay.style.display = 'none';
          overlay.classList.remove('active');
          await this.loadAdminPayments(this.adminFilter || 'all');
          if (typeof Admin !== 'undefined' && Admin.loadDashboardMetrics) Admin.loadDashboardMetrics();
          if (typeof AdminModules !== 'undefined' && AdminModules.loadSubscriptionsModule) AdminModules.loadSubscriptionsModule();
        } catch (err) {
          showToast(err.message || 'Failed to submit payment review.', 'error');
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = btnLabel;
        }
      };
    }
  },

  async rejectAdminPaymentFlow(paymentId, invoiceNum, channel = 'paypal', recipientContact = '') {
    const ch = String(channel || '').toLowerCase();
    const isBank = ch.startsWith('bank');
    const isGcash = ch.startsWith('gcash');
    const appName = isBank ? 'Bank Transfer' : (isGcash ? 'GCash' : 'PayPal');
    const s = this.paymentSettings || {};
    const dest = recipientContact || (isBank ? `${s.bank_name || 'Bank'} ${s.bank_account_number || ''}` : (isGcash ? (s.gcash_number || '09945586658') : (s.paypal_email || 'snmanalo26@gmail.com')));
    this.openAdminCommentModal({
      mode: 'reject',
      paymentId,
      invoiceNum,
      appName,
      dest,
      defaultComment: `Payment amount insufficient or funds not yet reflected in ${appName} (${dest}). Please verify the exact invoice amount and upload a corrected proof screenshot.`
    });
  },

  async requestMoreInfoFlow(paymentId, invoiceNum) {
    this.openAdminCommentModal({
      mode: 'request_info',
      paymentId,
      invoiceNum,
      defaultComment: 'Please verify your Transfer Reference ID or upload a clearer confirmation receipt showing the date and exact amount.'
    });
  },

  syncAdminQrPreview(channel, imageUrl, hasCustomFlag) {
    const ch = ['paypal', 'gcash', 'bank'].includes(channel) ? channel : 'paypal';
    const preview = document.getElementById(`admin-${ch}-qr-preview`);
    const empty = document.getElementById(`admin-${ch}-qr-empty`);
    const delBtn = document.getElementById(`btn-admin-delete-${ch}-qr`);
    if (imageUrl) {
      if (preview) {
        preview.src = imageUrl;
        preview.style.display = 'block';
      }
      if (empty) empty.style.display = 'none';
      if (delBtn) delBtn.style.display = hasCustomFlag ? 'inline-flex' : 'none';
    } else {
      if (preview) {
        preview.removeAttribute('src');
        preview.style.display = 'none';
      }
      if (empty) empty.style.display = 'block';
      if (delBtn) delBtn.style.display = 'none';
    }
  },

  async handleRealtimeSettingsUpdate(ev) {
    try {
      if (ev && ev.settings) {
        this.paymentSettings = ev.settings;
      } else {
        const ps = await API.getPaymentSettings();
        if (ps && ps.settings) this.paymentSettings = ps.settings;
      }
      if (this.activeMountContainerId && this.activeInvoiceId) {
        const container = document.getElementById(this.activeMountContainerId);
        if (container && container.offsetParent !== null) {
          this.renderStudentCheckout(this.activeMountContainerId);
        }
      }
      const payView = document.getElementById('view-student-payments');
      if (payView && payView.style.display !== 'none' && typeof this.loadStudentPayments === 'function') {
        this.loadStudentPayments().catch(() => {});
      }
    } catch (e) {}
  },

  async loadAdminPaymentSettings() {
    try {
      const data = await API.getPaymentSettings();
      const s = data.settings || {};
      this.paymentSettings = s;

      const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = v || '';
      };

      setVal('admin-bank-name', s.bank_name);
      setVal('admin-bank-account-name', s.bank_account_name);
      setVal('admin-bank-account-number', s.bank_account_number);
      setVal('admin-bank-routing-info', s.bank_routing_info);
      setVal('admin-bank-instructions', s.bank_instructions);

      setVal('admin-paypal-holder-name', s.paypal_holder_name || 'Stephanie Nicole Debo Manalo');
      setVal('admin-paypal-email', s.paypal_email || 'snmanalo26@gmail.com');
      setVal('admin-paypal-contact', s.paypal_contact || '09945586658');

      setVal('admin-gcash-holder-name', s.gcash_holder_name || 'ST******E N****E M.');
      setVal('admin-gcash-number', s.gcash_number || '09945586658');

      this.syncAdminQrPreview('bank', s.has_bank_qr_image ? s.bank_qr_url : null, s.has_bank_qr_image);
      this.syncAdminQrPreview('gcash', s.gcash_qr_url || '/assets/gcash-qr.jpg', Boolean(s.has_custom_gcash_qr));
      this.syncAdminQrPreview('paypal', s.paypal_qr_url || s.qr_image_data || '/assets/paypal-qr.jpg', Boolean(s.has_custom_paypal_qr));
    } catch (err) {
      console.error('Load admin payment settings error:', err);
    }
  },

  async saveAdminPaymentSettings(e) {
    if (e && e.preventDefault) e.preventDefault();
    const val = (id) => document.getElementById(id)?.value.trim() || '';
    try {
      const res = await API.updateAdminPaymentSettings({
        paypal_holder_name: val('admin-paypal-holder-name'),
        paypal_email: val('admin-paypal-email'),
        paypal_contact: val('admin-paypal-contact'),
        gcash_holder_name: val('admin-gcash-holder-name'),
        gcash_number: val('admin-gcash-number'),
        bank_name: val('admin-bank-name'),
        bank_account_name: val('admin-bank-account-name'),
        bank_account_number: val('admin-bank-account-number'),
        bank_routing_info: val('admin-bank-routing-info'),
        bank_instructions: val('admin-bank-instructions')
      });
      this.paymentSettings = res.settings;
      showToast(res.message || 'Payment & bank settings saved successfully.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update payment settings.', 'error');
    }
  },

  onAdminQrFileSelected(inputEl, channel = 'paypal') {
    const ch = ['paypal', 'gcash', 'bank'].includes(channel) ? channel : 'paypal';
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return;
    const ext = (file.name || '').toLowerCase();
    const okType = ['image/jpeg', 'image/jpg', 'image/png'].includes((file.type || '').toLowerCase()) || /\.(jpe?g|png)$/i.test(ext);
    if (!okType) {
      showToast('Please select a genuine JPG, JPEG, or PNG QR image.', 'error');
      inputEl.value = '';
      return;
    }
    this.pendingAdminQrFiles[ch] = file;
    if (ch === 'paypal') this.pendingAdminQrFile = file;
    const reader = new FileReader();
    reader.onload = (ev) => {
      this.syncAdminQrPreview(ch, ev.target.result, ch === 'bank');
    };
    reader.readAsDataURL(file);
  },

  async uploadAdminQrImage(channel = 'paypal') {
    const ch = ['paypal', 'gcash', 'bank'].includes(channel) ? channel : 'paypal';
    const file = this.pendingAdminQrFiles[ch] || (ch === 'paypal' ? this.pendingAdminQrFile : null);
    if (!file) {
      showToast(`Please choose a JPG or PNG ${ch.toUpperCase()} QR code image first.`, 'warning');
      return;
    }
    try {
      const formData = new FormData();
      formData.append('channel', ch);
      formData.append('qr_image', file);
      const res = await API.uploadAdminPayPalQR(formData);
      this.paymentSettings = res.settings;
      this.pendingAdminQrFiles[ch] = null;
      if (ch === 'paypal') this.pendingAdminQrFile = null;
      const inp = document.getElementById(`admin-${ch}-qr-file-input`);
      if (inp) inp.value = '';
      showToast(res.message || `Official ${ch.toUpperCase()} QR code saved!`, 'success');
      await this.loadAdminPaymentSettings();
    } catch (err) {
      showToast(err.message || `Failed to upload ${ch} QR image.`, 'error');
    }
  },

  async deleteAdminQrImage(channel = 'bank') {
    const ch = ['paypal', 'gcash', 'bank'].includes(channel) ? channel : 'bank';
    try {
      const res = await API.deleteAdminPaymentQR(ch);
      this.paymentSettings = res.settings;
      showToast(res.message || 'QR code updated.', 'info');
      await this.loadAdminPaymentSettings();
    } catch (err) {
      showToast(err.message || 'Failed to remove QR image.', 'error');
    }
  }
};

window.AvioraPayments = AvioraPayments;
