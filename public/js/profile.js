/**
 * AVIORA EDUCATION - DEDICATED STUDENT PROFILE & SETTINGS LOGIC
 * Manages User Preferences (Color Mode, Font Size, Language, Timezone, Notifications)
 * with instant UI updates, persistent database storage, and account-level isolation.
 */

window.getTimezoneAbbr = function (tz) {
  if (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getTimezoneAbbr === 'function') {
    const resolvedTz = tz || (typeof AvioraGeo.getViewerTimezone === 'function' ? AvioraGeo.getViewerTimezone() : 'America/New_York');
    return AvioraGeo.getTimezoneAbbr(resolvedTz);
  }
  const abbrs = {
    'America/New_York': 'EST',
    'America/Chicago': 'CST',
    'America/Denver': 'MST',
    'America/Los_Angeles': 'PST',
    'Europe/London': 'GMT',
    'Europe/Paris': 'CET',
    'Asia/Manila': 'PHT',
    'Asia/Tokyo': 'JST',
    'UTC': 'UTC'
  };
  return abbrs[tz || 'America/New_York'] || '';
};

const Profile = {
  currentUser: null,
  studentProfile: null,
  activeSubscription: null,
  userPreferences: null,
  pendingAvatar: null,
  saveStatusTimeout: null,

  init() {
    this.initPreferences();
    this.setupEventListeners();
  },

  getUserKey() {
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    return u && u.id ? `_${u.id}` : '';
  },

  initPreferences() {
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    if (!u || !u.id) {
      // Default theme is ALWAYS light mode for non-logged-in users
      document.documentElement.removeAttribute('data-theme');
      localStorage.removeItem('aviora_theme');
      document.documentElement.removeAttribute('data-font-size');

      return;
    }

    const key = `_${u.id}`;
    this.applyTheme('light', false, false);
    document.documentElement.removeAttribute('data-font-size');

    const savedLang = localStorage.getItem(`aviora_language${key}`) || 'en-US';
    this.applyLanguage(savedLang, false, false);

    const savedTz = localStorage.getItem(`aviora_timezone${key}`) || 'America/New_York';
    this.applyTimezone(savedTz, false, false);

    const savedCountry = localStorage.getItem(`aviora_country${key}`) || u.country || 'United States';
    this.applyCountry(savedCountry, false, false);
  },

  setSaveStatus(status, text) {
    const pills = [document.getElementById('settings-status-pill'), document.getElementById('teacher-settings-status-pill'), document.getElementById('admin-settings-status-pill')].filter(Boolean);
    const textEls = [document.getElementById('settings-status-text'), document.getElementById('teacher-settings-status-text'), document.getElementById('admin-settings-status-text')].filter(Boolean);
    const dotEls = [document.getElementById('settings-status-dot'), document.getElementById('teacher-settings-status-dot'), document.getElementById('admin-settings-status-dot')].filter(Boolean);
    if (!pills.length) return;

    if (this.saveStatusTimeout) clearTimeout(this.saveStatusTimeout);

    pills.forEach(pill => {
      pill.style.display = 'inline-flex';
      pill.classList.remove('status-saving', 'status-saved', 'status-error', 'status-default');
      pill.classList.add(`status-${status}`);
      pill.style.removeProperty('background');
      pill.style.removeProperty('border-color');
      pill.style.removeProperty('color');
    });

    dotEls.forEach(dot => {
      dot.style.removeProperty('background');
    });

    textEls.forEach(textEl => {
      if (status === 'saving') textEl.textContent = text || (typeof I18n !== 'undefined' ? I18n.t('common.saving', 'Saving...') : 'Saving...');
      else if (status === 'saved') textEl.textContent = text || (typeof I18n !== 'undefined' ? I18n.t('common.saved', 'Saved to Account') : 'Saved to Account');
      else if (status === 'error') textEl.textContent = text || 'Sync Failed';
    });

    if (status === 'saved') {
      this.saveStatusTimeout = setTimeout(() => {
        pills.forEach(pill => {
          pill.classList.remove('status-saving', 'status-saved', 'status-error');
          pill.classList.add('status-default');
          pill.style.removeProperty('background');
          pill.style.removeProperty('border-color');
          pill.style.removeProperty('color');
        });
        dotEls.forEach(dot => { dot.style.removeProperty('background'); });
        textEls.forEach(textEl => { textEl.textContent = 'Saved to Account'; });
      }, 4000);
    }
  },

  getSavedLocalThemeForUser() {
    return 'light';
  },

  resolveEffectiveTheme() {
    return 'light';
  },

  applyTheme() {
    document.documentElement.removeAttribute('data-theme');
    try { localStorage.removeItem('aviora_theme'); } catch (e) {}
  },

  applyFontSize(size) {
    document.documentElement.removeAttribute('data-font-size');
  },

  applyLanguage(lang, notify = true, persistToServer = true) {
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    if (!u || !u.id) {
      // Language switching option is disabled for users who are not logged in
      return;
    }

    if (persistToServer && u.role !== 'admin') {
      const lockedLang = this.userPreferences?.language || u.language || localStorage.getItem(`aviora_language_${u.id}`) || 'en-US';
      ['profile-language-select', 'teacher-language-select'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = lockedLang;
      });
      if (notify) {
        showToast('Language preference set during account creation is immutable and cannot be changed.', 'info');
      }
      return;
    }

    const activeLang = lang || 'en-US';
    const langSelect = document.getElementById('profile-language-select');
    if (langSelect) langSelect.value = activeLang;
    const tLangSelect = document.getElementById('teacher-language-select');
    if (tLangSelect) tLangSelect.value = activeLang;
    const aLangSelect = document.getElementById('admin-language-select');
    if (aLangSelect) aLangSelect.value = activeLang;

    localStorage.setItem(`aviora_language_${u.id}`, activeLang);
    localStorage.removeItem('aviora_language');

    if (typeof I18n !== 'undefined') {
      I18n.applyLanguage(activeLang);
    } else {
      document.documentElement.setAttribute('lang', activeLang);
    }

    if (persistToServer && typeof API !== 'undefined') {
      this.setSaveStatus('saving');
      API.updateUserPreferences({ language: activeLang })
        .then(res => {
          if (res && res.preferences) {
            this.userPreferences = res.preferences;
            Storage.setUserPreferences(u.id, res.preferences);
          }
          this.setSaveStatus('saved');
        })
        .catch(e => {
          console.warn('Language preference sync warning:', e);
          this.setSaveStatus('error', 'Saved Locally');
        });
    }

    if (notify) {
      const msg = typeof I18n !== 'undefined' ? I18n.t('toast.lang_saved') : 'Language preference updated across the website';
      showToast(msg, 'success');
    }
  },

  applyCountry(country, notify = true, persistToServer = true) {
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    if (persistToServer && u && u.id && u.role !== 'admin') {
      const lockedCountry = this.userPreferences?.country || u.country || localStorage.getItem(`aviora_country_${u.id}`) || 'United States';
      ['profile-country-select', 'teacher-country-select', 'teacher-profile-country'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = lockedCountry;
      });
      if (notify) {
        showToast('Country / location set during account creation is immutable and cannot be changed.', 'info');
      }
      return;
    }

    const activeCountry = country || 'United States';
    ['profile-country-select', 'teacher-country-select', 'teacher-profile-country', 'admin-country-select', 'app-country'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = activeCountry;
    });

    const flag = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCountryFlag(activeCountry) : '🌐';
    ['teacher-profile-country-flag', 'teacher-dashboard-country-flag'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = flag;
    });
    ['teacher-profile-country-name', 'teacher-dashboard-country-name'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = activeCountry;
    });

    const key = this.getUserKey();
    if (key) localStorage.setItem(`aviora_country${key}`, activeCountry);
    localStorage.removeItem('aviora_country');

    if (typeof Auth !== 'undefined' && Auth.currentUser) {
      Auth.currentUser.country = activeCountry;
      if (typeof Storage !== 'undefined' && Storage.setUser) {
        Storage.setUser(Auth.currentUser);
      }
    }

    // Automatically update website currency to match the selected country/region
    if (typeof AvioraCurrency !== 'undefined' && typeof AvioraCurrency.updateDOM === 'function') {
      AvioraCurrency.updateDOM();
    }

    // Auto-update timezone and language when country is selected
    if (typeof AvioraGeo !== 'undefined') {
      const defTz = AvioraGeo.getDefaultTimezone(activeCountry);
      const currentTz = key ? localStorage.getItem(`aviora_timezone${key}`) : null;
      if (!currentTz || notify) {
        if (typeof this.applyTimezone === 'function') {
          this.applyTimezone(defTz, false, persistToServer);
        }
      }

      if (typeof AvioraGeo.getDefaultLanguage === 'function') {
        const defLang = AvioraGeo.getDefaultLanguage(activeCountry);
        const currentLang = key ? localStorage.getItem(`aviora_language${key}`) : null;
        if (!currentLang || notify) {
          if (typeof this.applyLanguage === 'function') {
            this.applyLanguage(defLang, false, persistToServer);
          }
        }
      }

      if (typeof AvioraGeo.updateLiveClocks === 'function') {
        AvioraGeo.updateLiveClocks();
      }
    }

    if (persistToServer && typeof Auth !== 'undefined' && Auth.currentUser && typeof API !== 'undefined') {
      this.setSaveStatus('saving');
      API.updateUserPreferences({ country: activeCountry })
        .then(res => {
          if (res && res.preferences) {
            this.userPreferences = res.preferences;
            if (typeof Storage !== 'undefined' && Storage.setUserPreferences) {
              Storage.setUserPreferences(Auth.currentUser.id, res.preferences);
            }
          }
          this.setSaveStatus('saved');
        })
        .catch(e => {
          console.warn('Country preference sync warning:', e);
          this.setSaveStatus('error', 'Saved Locally');
        });
    }

    if (notify) {
      const flag = typeof AvioraGeo !== 'undefined' ? AvioraGeo.getCountryFlag(activeCountry) : '🌐';
      const curr = typeof AvioraCurrency !== 'undefined' ? AvioraCurrency.getCurrencyForCountry(activeCountry) : { symbol: '$', code: 'USD', currencyName: 'US Dollar' };
      showToast(`Country set to ${flag} ${activeCountry} • Currency: ${curr.currencyName} (${curr.symbol} ${curr.code})`, 'success');
    }
  },


  updateTimezoneClockDisplays(tz) {
    const geo = (typeof AvioraGeo !== 'undefined' ? AvioraGeo : (typeof window !== 'undefined' ? window.AvioraGeo : null));
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    const activeTz = tz
      || this.userPreferences?.timezone
      || u?.timezone
      || (u?.id && typeof localStorage !== 'undefined' ? localStorage.getItem(`aviora_timezone_${u.id}`) : null)
      || (geo && typeof geo.getViewerTimezone === 'function' ? geo.getViewerTimezone() : null)
      || 'America/New_York';
    let timeStr = '--:-- --';
    let abbr = 'EST';
    if (geo) {
      timeStr = geo.getCurrentTimeInZone(activeTz);
      abbr = geo.getTimezoneAbbr(activeTz);
    } else {
      try {
        timeStr = new Intl.DateTimeFormat('en-US', { timeZone: activeTz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date());
        abbr = activeTz.split('/').pop().replace('_', ' ');
      } catch (e) { }
    }

    ['profile', 'teacher', 'admin'].forEach(prefix => {
      const textEl = document.getElementById(`${prefix}-timezone-time-text`);
      const abbrEl = document.getElementById(`${prefix}-timezone-time-abbr`);
      const boxEl = document.getElementById(`${prefix}-timezone-clock-display`);
      if (textEl) textEl.textContent = timeStr;
      if (abbrEl) abbrEl.textContent = abbr;
      if (boxEl) boxEl.setAttribute('data-tz', activeTz);
    });
  },

  applyTimezone(tz, notify = true, persistToServer = true) {
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    if (persistToServer && u && u.id && u.role !== 'admin') {
      const lockedTz = this.userPreferences?.timezone || u.timezone || localStorage.getItem(`aviora_timezone_${u.id}`) || 'America/New_York';
      ['profile-timezone-select', 'teacher-timezone-select', 'teacher-profile-timezone'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = lockedTz;
      });
      if (notify) {
        showToast('Time zone preference set during account creation is immutable and cannot be changed.', 'info');
      }
      return;
    }

    const activeTz = tz || 'America/New_York';
    const tzAbbrLabel = (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.getTimezoneAbbr === 'function')
      ? AvioraGeo.getTimezoneAbbr(activeTz)
      : activeTz;
    ['profile-timezone-select', 'teacher-timezone-select', 'teacher-profile-timezone', 'admin-timezone-select'].forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      if (!Array.from(sel.options).some(o => o.value === activeTz)) {
        const opt = document.createElement('option');
        opt.value = activeTz;
        opt.textContent = `${activeTz} (${tzAbbrLabel})`;
        sel.appendChild(opt);
      }
      sel.value = activeTz;
    });

    this.updateTimezoneClockDisplays(activeTz);

    ['teacher-profile-live-clock', 'teacher-dashboard-live-clock'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.setAttribute('data-tz', activeTz);
        if (typeof AvioraGeo !== 'undefined') {
          el.textContent = `${AvioraGeo.getCurrentTimeInZone(activeTz)} (${AvioraGeo.getTimezoneAbbr(activeTz)})`;
        }
      }
    });

    const key = this.getUserKey();
    if (key) {
      localStorage.setItem(`aviora_timezone${key}`, activeTz);
      localStorage.removeItem('aviora_timezone');
    } else {
      localStorage.removeItem('aviora_timezone');
    }

    if (typeof AvioraGeo !== 'undefined' && typeof AvioraGeo.updateLiveClocks === 'function') {
      AvioraGeo.updateLiveClocks();
    }
    if (typeof Tutors !== 'undefined') {
      const hash = window.location.hash || '';
      if (hash.startsWith('#tutor-profile') && Tutors.selectedTutor?.id && typeof Tutors.loadFullProfilePage === 'function') {
        Tutors.loadFullProfilePage(Tutors.selectedTutor.id);
      } else if (hash.startsWith('#tutors') && typeof Tutors.renderTutors === 'function' && Array.isArray(Tutors.allTutors) && Tutors.allTutors.length > 0) {
        Tutors.renderTutors(Tutors.filteredTutors?.length ? Tutors.filteredTutors : Tutors.allTutors);
      }
    }

    if (persistToServer && typeof Auth !== 'undefined' && Auth.currentUser && typeof API !== 'undefined') {
      this.setSaveStatus('saving');
      API.updateUserPreferences({ timezone: activeTz })
        .then(res => {
          if (res && res.preferences) {
            this.userPreferences = res.preferences;
            Storage.setUserPreferences(Auth.currentUser.id, res.preferences);
          }
          this.setSaveStatus('saved');
        })
        .catch(e => {
          console.warn('Timezone preference sync warning:', e);
          this.setSaveStatus('error', 'Saved Locally');
        });
    }

    if (notify) {
      const msg = typeof I18n !== 'undefined' ? I18n.t('toast.tz_saved') : `Preferred timezone updated to ${window.getTimezoneAbbr(activeTz)} (${activeTz})`;
      showToast(msg, 'success');
    }
  },

  applyNotification(prefKey, isChecked, notify = true, persistToServer = true) {
    const elementId = prefKey.replace(/_/g, '-');
    const toggle = document.getElementById(elementId);
    if (toggle) toggle.checked = Boolean(isChecked);
    const tToggle = document.getElementById('teacher-' + elementId);
    if (tToggle) tToggle.checked = Boolean(isChecked);
    const aToggle = document.getElementById('admin-' + elementId);
    if (aToggle) aToggle.checked = Boolean(isChecked);

    const key = this.getUserKey();
    if (key) localStorage.setItem(`aviora_${elementId}${key}`, isChecked);
    localStorage.setItem(`aviora_${elementId}`, isChecked);

    if (persistToServer && typeof Auth !== 'undefined' && Auth.currentUser && typeof API !== 'undefined') {
      this.setSaveStatus('saving');
      API.updateUserPreferences({ [prefKey]: Boolean(isChecked) })
        .then(res => {
          if (res && res.preferences) {
            this.userPreferences = res.preferences;
            Storage.setUserPreferences(Auth.currentUser.id, res.preferences);
          }
          if (typeof NotificationsUI !== 'undefined') {
            if (res && res.unreadNotifications !== undefined) {
              NotificationsUI.updateBadge(res.unreadNotifications);
            }
            NotificationsUI.fetchAndRender();
          }
          this.setSaveStatus('saved');
        })
        .catch(e => {
          console.warn('Notification preference sync warning:', e);
          this.setSaveStatus('error', 'Saved Locally');
        });
    }

    // Immediately trigger local notification filtering if open
    if (typeof NotificationsUI !== 'undefined') {
      NotificationsUI.fetchAndRender();
    }

    if (notify) {
      const msg = typeof I18n !== 'undefined' ? I18n.t('toast.notif_saved') : 'Notification preference updated and saved to your account';
      showToast(msg, 'info');
    }
  },

  syncAllPreferences(prefs, notify = false) {
    if (!prefs) return;
    const user = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    const mergedPrefs = { ...prefs, theme: 'light' };
    this.userPreferences = mergedPrefs;

    if (user && user.id && typeof Storage !== 'undefined') {
      Storage.setUserPreferences(user.id, mergedPrefs);
    }

    document.documentElement.removeAttribute('data-theme');
    if (prefs.font_size) {
      this.applyFontSize(prefs.font_size, notify, false);
    }
    if (prefs.country) {
      this.applyCountry(prefs.country, notify, false);
    }
    if (prefs.timezone) {
      this.applyTimezone(prefs.timezone, notify, false);
    }
    if (prefs.language) {
      this.applyLanguage(prefs.language, notify, false);
    }

    const notifMap = {
      'notif_website': 'notif-website',
      'notif_gmail': 'notif-gmail',
      'notif_security_emails': 'notif-security-emails',
      'notif_announcements': 'notif-announcements',
      'notif_transactions': 'notif-transactions',
      'notif_lessons': 'notif-lessons',
      'notif_calendar': 'notif-calendar',
      'notif_messages': 'notif-messages',
      'notif_reports': 'notif-reports'
    };

    Object.keys(notifMap).forEach(key => {
      if (prefs[key] !== undefined && prefs[key] !== null) {
        this.applyNotification(key, prefs[key], false, false);
      }
    });

    this.setSaveStatus('saved');
  },

  resetToDefaults() {
    this.pendingAvatar = null;
    this.hidePendingAvatarBars();
    // Reset DOM styling to clean default state upon logout
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-font-size');
    if (typeof I18n !== 'undefined') {
      I18n.applyLanguage('en-US', true);
    } else {
      document.documentElement.setAttribute('lang', 'en-US');
    }

    ['settings-status-pill', 'teacher-settings-status-pill', 'admin-settings-status-pill'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.className = 'settings-status-pill status-default';
        el.style.removeProperty('background');
        el.style.removeProperty('border-color');
        el.style.removeProperty('color');
      }
    });

    const langSelect = document.getElementById('profile-language-select');
    if (langSelect) langSelect.value = 'en-US';
    ['profile-country-select', 'teacher-country-select', 'admin-country-select'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = 'United States';
    });
  },

  setupEventListeners() {
    // Top Hero Avatar Click & File Upload (stages preview; waits for Save Changes)
    const avatarWrap = document.getElementById('profile-hero-avatar-wrap');
    const fileInput = document.getElementById('profile-hero-file-input');
    if (avatarWrap && fileInput) {
      avatarWrap.addEventListener('click', () => {
        fileInput.click();
      });

      fileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
          this.stageAvatarPreview(file, 'student');
        }
        e.target.value = '';
      });
    }

    // Dashboard avatar shortcut to view profile
    const dashAvatar = document.getElementById('student-display-avatar');
    if (dashAvatar) {
      dashAvatar.style.cursor = 'pointer';
      dashAvatar.title = 'Click to view profile & change picture';
      dashAvatar.addEventListener('click', (e) => {
        e.preventDefault();
        window.location.hash = '#student-profile';
      });
    }

    // Country / Region selector
    const countrySelect = document.getElementById('profile-country-select');
    if (countrySelect) {
      countrySelect.addEventListener('change', (e) => {
        this.applyCountry(e.target.value);
      });
    }

    // Language selector (Settings page)
    const langSelect = document.getElementById('profile-language-select');
    if (langSelect) {
      ['change', 'input'].forEach(evt => {
        langSelect.addEventListener(evt, (e) => {
          this.applyLanguage(e.target.value);
        });
      });
    }


    // Instant live clock updates on timezone select change/input
    ['profile-timezone-select', 'teacher-timezone-select', 'admin-timezone-select'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        ['change', 'input'].forEach(evt => {
          el.addEventListener(evt, (e) => {
            this.updateTimezoneClockDisplays(e.target.value);
            if (evt === 'change') {
              this.applyTimezone(e.target.value);
            }
          });
        });
      }
    });
    this.updateTimezoneClockDisplays();

    // Notification toggles (Student)
    const notifMap = {
      'notif-website': 'notif_website',
      'notif-gmail': 'notif_gmail',
      'notif-security-emails': 'notif_security_emails',
      'notif-announcements': 'notif_announcements',
      'notif-transactions': 'notif_transactions',
      'notif-lessons': 'notif_lessons',
      'notif-calendar': 'notif_calendar',
      'notif-messages': 'notif_messages',
      'notif-reports': 'notif_reports'
    };

    Object.keys(notifMap).forEach(id => {
      const toggle = document.getElementById(id);
      if (toggle) {
        const prefKey = notifMap[id];
        toggle.addEventListener('change', (e) => {
          this.applyNotification(prefKey, e.target.checked);
        });
      }
    });

    // Profile Form - Auto-save on entry & explicit Save Changes submit
    const profileForm = document.getElementById('profile-page-form');
    if (profileForm) {
      profileForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleStudentSaveChanges();
      });
    }

    // Auto-save on entry for all profile fields
    const autoSaveFieldIds = [
      'profile-phone',
      'profile-school',
      'profile-goals',
      'profile-subjects'
    ];

    autoSaveFieldIds.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.tagName === 'SELECT') {
        el.addEventListener('change', () => this.autoSaveProfile(true));
      } else {
        el.addEventListener('input', () => {
          this._hasPendingProfileSave = true;
          const activeEmail = (this.currentUser?.email || (typeof Auth !== 'undefined' && Auth.currentUser?.email) || '').toLowerCase().trim();
          if (id === 'profile-phone') {
            this._userEditedPhone = true;
            const trimmedPhone = el.value.trim();
            if (trimmedPhone && activeEmail && typeof Auth !== 'undefined' && Auth.saveProfileBackup) {
              Auth.saveProfileBackup(activeEmail, { phone: trimmedPhone });
            }
          } else if (activeEmail && typeof Auth !== 'undefined' && Auth.saveProfileBackup) {
            const keyMap = { 'profile-school': 'school', 'profile-goals': 'learning_goals', 'profile-subjects': 'target_subjects' };
            const fieldName = keyMap[id];
            if (fieldName) Auth.saveProfileBackup(activeEmail, { [fieldName]: el.value.trim() });
          }
          this.autoSaveProfile(false);
        });
        el.addEventListener('change', () => {
          if (id === 'profile-phone') this._userEditedPhone = true;
          this.autoSaveProfile(true, id === 'profile-phone');
        });
        el.addEventListener('blur', () => {
          this.autoSaveProfile(true, id === 'profile-phone' && this._userEditedPhone);
        });
      }
    });

    if (!this._profileUnloadBound) {
      this._profileUnloadBound = true;
      window.addEventListener('pagehide', () => this.flushPendingProfileSave());
      window.addEventListener('beforeunload', () => this.flushPendingProfileSave());
    }

    // Account Security: Gmail Account field auto-save
    const gmailAccountEl = document.getElementById('profile-gmail-account');
    if (gmailAccountEl) {
      gmailAccountEl.addEventListener('change', () => this.autoSaveGmail());
      gmailAccountEl.addEventListener('blur', () => this.autoSaveGmail());
    }

    // Password Form (Student)
    const passForm = document.getElementById('profile-password-form');
    if (passForm) {
      passForm.addEventListener('submit', (e) => this.handlePasswordSubmit(e, false));
    }

    // --- Teacher Profile Settings Listeners (stages preview; waits for Save Changes) ---
    const tAvatarWrap = document.getElementById('teacher-profile-hero-avatar-wrap');
    const tFileInput = document.getElementById('teacher-profile-file-input');
    if (tAvatarWrap && tFileInput) {
      tAvatarWrap.addEventListener('click', () => {
        tFileInput.click();
      });

      tFileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
          this.stageAvatarPreview(file, 'teacher');
        }
        e.target.value = '';
      });
    }

    const tLangSelect = document.getElementById('teacher-language-select');
    if (tLangSelect) {
      ['change', 'input'].forEach(evt => {
        tLangSelect.addEventListener(evt, (e) => {
          this.applyLanguage(e.target.value);
        });
      });
    }

    ['teacher-country-select', 'teacher-profile-country'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        ['change', 'input'].forEach(evt => {
          el.addEventListener(evt, (e) => {
            this.applyCountry(e.target.value);
          });
        });
      }
    });

    ['teacher-timezone-select', 'teacher-profile-timezone'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        ['change', 'input'].forEach(evt => {
          el.addEventListener(evt, (e) => {
            this.applyTimezone(e.target.value);
          });
        });
      }
    });

    [
      'teacher-notif-website', 'teacher-notif-gmail', 'teacher-notif-security-emails',
      'teacher-notif-announcements', 'teacher-notif-transactions',
      'teacher-notif-lessons', 'teacher-notif-calendar', 'teacher-notif-messages', 'teacher-notif-reports'
    ].forEach(id => {
      const toggle = document.getElementById(id);
      if (toggle) {
        const prefKey = id.replace('teacher-', '').replace(/-/g, '_');
        toggle.addEventListener('change', (e) => {
          this.applyNotification(prefKey, e.target.checked);
        });
      }
    });

    const tPassForm = document.getElementById('teacher-password-form');
    if (tPassForm) {
      tPassForm.addEventListener('submit', (e) => this.handlePasswordSubmit(e, 'teacher'));
    }

    // --- Admin Profile Settings Listeners (stages preview; waits for Save Changes) ---
    const aAvatarWrap = document.getElementById('admin-profile-hero-avatar-wrap');
    const aFileInput = document.getElementById('admin-profile-file-input');
    if (aAvatarWrap && aFileInput) {
      aAvatarWrap.addEventListener('click', () => {
        aFileInput.click();
      });

      aFileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
          this.stageAvatarPreview(file, 'admin');
        }
        e.target.value = '';
      });
    }

    const aLangSelect = document.getElementById('admin-language-select');
    if (aLangSelect) {
      ['change', 'input'].forEach(evt => {
        aLangSelect.addEventListener(evt, (e) => {
          this.applyLanguage(e.target.value);
        });
      });
    }

    const aTzSelect = document.getElementById('admin-timezone-select');
    if (aTzSelect) {
      aTzSelect.addEventListener('change', (e) => {
        this.applyTimezone(e.target.value);
      });
    }

    [
      'admin-notif-website', 'admin-notif-gmail', 'admin-notif-security-emails',
      'admin-notif-announcements', 'admin-notif-transactions',
      'admin-notif-lessons', 'admin-notif-calendar', 'admin-notif-messages', 'admin-notif-reports'
    ].forEach(id => {
      const toggle = document.getElementById(id);
      if (toggle) {
        const prefKey = id.replace('admin-', '').replace(/-/g, '_');
        toggle.addEventListener('change', (e) => {
          this.applyNotification(prefKey, e.target.checked);
        });
      }
    });

    const aPassForm = document.getElementById('admin-password-form');
    if (aPassForm) {
      aPassForm.addEventListener('submit', (e) => this.handlePasswordSubmit(e, 'admin'));
    }
  },

  compressImage(file, maxDimension = 512, quality = 0.86) {
    const drawToDataUrl = (sourceImg, width, height) => {
      let w = width;
      let h = height;
      if (!w || !h) return null;
      if (w > maxDimension || h > maxDimension) {
        if (w > h) {
          h = Math.max(1, Math.round((h * maxDimension) / w));
          w = maxDimension;
        } else {
          w = Math.max(1, Math.round((w * maxDimension) / h));
          h = maxDimension;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(sourceImg, 0, 0, w, h);
      let out = canvas.toDataURL('image/jpeg', quality);
      if (out && out.length > 260000) {
        out = canvas.toDataURL('image/jpeg', 0.74);
      }
      if (out && out.length > 260000) {
        out = canvas.toDataURL('image/jpeg', 0.6);
      }
      return (out && out.startsWith('data:image/') && out.length > 100) ? out : null;
    };

    return new Promise(async (resolve) => {
      try {
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
          if (bitmap) {
            try {
              const out = drawToDataUrl(bitmap, bitmap.width, bitmap.height);
              if (out) {
                resolve(out);
                return;
              }
            } finally {
              if (typeof bitmap.close === 'function') bitmap.close();
            }
          }
        }
      } catch (e) {}

      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const out = drawToDataUrl(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
          resolve(out || (String(e.target.result || '').startsWith('data:image/') ? e.target.result : null));
        };
        img.onerror = () => resolve(null);
        img.src = e.target.result;
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  },

  verifyImageRenderable(url, timeoutMs = 6000) {
    return new Promise((resolve) => {
      if (!url || typeof url !== 'string') {
        resolve(false);
        return;
      }
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      const attemptLoad = (src, allowRetry) => {
        const probe = new Image();
        const timer = setTimeout(() => {
          if (allowRetry) {
            const sep = url.includes('?') ? '&' : '?';
            attemptLoad(`${url}${sep}_chk=${Date.now()}`, false);
          } else {
            finish(false);
          }
        }, Math.max(1500, Math.floor(timeoutMs / (allowRetry ? 2 : 1))));
        probe.onload = () => {
          clearTimeout(timer);
          if (probe.naturalWidth > 0) {
            finish(true);
          } else if (allowRetry) {
            const sep = url.includes('?') ? '&' : '?';
            attemptLoad(`${url}${sep}_chk=${Date.now()}`, false);
          } else {
            finish(false);
          }
        };
        probe.onerror = () => {
          clearTimeout(timer);
          if (allowRetry && url.startsWith('/api/auth/avatar/')) {
            setTimeout(() => {
              const sep = url.includes('?') ? '&' : '?';
              attemptLoad(`${url}${sep}_chk=${Date.now()}`, false);
            }, 450);
          } else {
            finish(false);
          }
        };
        probe.src = src;
      };
      attemptLoad(url, url.startsWith('/api/auth/avatar/'));
    });
  },

  applyImageWithFallback(imgEl, url, fallbackUrl = '/assets/favicon.png') {
    if (!imgEl) return;
    const targetUrl = String(url || '').trim() || fallbackUrl;
    const resolvedFallback = fallbackUrl || '/assets/favicon.png';
    if (imgEl.dataset.intendedAvatarSrc !== targetUrl) {
      delete imgEl.dataset.avatarRetry;
    }
    imgEl.dataset.intendedAvatarSrc = targetUrl;
    imgEl.onload = () => {
      delete imgEl.dataset.avatarRetry;
    };
    imgEl.onerror = () => {
      if (imgEl.dataset.intendedAvatarSrc !== targetUrl) return;
      const retries = Number(imgEl.dataset.avatarRetry || 0);
      if (targetUrl.startsWith('/api/auth/avatar/') && retries < 2) {
        const nextTry = retries + 1;
        imgEl.dataset.avatarRetry = String(nextTry);
        const sep = targetUrl.includes('?') ? '&' : '?';
        setTimeout(() => {
          if (imgEl.dataset.intendedAvatarSrc === targetUrl) {
            imgEl.src = `${targetUrl}${sep}_r=${nextTry}&_t=${Date.now()}`;
          }
        }, 550 * nextTry);
        return;
      }
      imgEl.onerror = null;
      if (imgEl.src !== resolvedFallback && !imgEl.src.endsWith(resolvedFallback)) {
        imgEl.src = resolvedFallback;
      }
    };
    if (imgEl.getAttribute('src') !== targetUrl && imgEl.src !== targetUrl) {
      imgEl.src = targetUrl;
    }
  },

  async dataUrlToBlob(dataUrl) {
    try {
      const r = await fetch(dataUrl);
      return await r.blob();
    } catch (e) {
      return null;
    }
  },

  getDefaultAvatarForRole(role = null) {
    const r = String(role || this.currentUser?.role || (typeof Auth !== 'undefined' && Auth.currentUser?.role) || '').toLowerCase();
    if (r === 'teacher' || r === 'tutor') {
      return 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80';
    }
    if (r === 'admin') {
      return 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=300&q=80';
    }
    return '/assets/favicon.png';
  },

  getSavedAvatarUrl() {
    const u = (typeof Auth !== 'undefined' && Auth.currentUser) || this.currentUser || {};
    return u.avatar_url || this.getDefaultAvatarForRole(u.role);
  },

  hidePendingAvatarBars() {
    ['profile-avatar-pending-bar', 'teacher-avatar-pending-bar', 'admin-avatar-pending-bar'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  },

  showPendingAvatarBar(roleContext = 'student') {
    this.hidePendingAvatarBars();
    const map = {
      student: 'profile-avatar-pending-bar',
      teacher: 'teacher-avatar-pending-bar',
      admin: 'admin-avatar-pending-bar'
    };
    const barId = map[roleContext] || 'profile-avatar-pending-bar';
    const bar = document.getElementById(barId);
    if (bar) bar.style.display = 'inline-flex';
  },

  hasPendingAvatar(roleContext = null) {
    if (!this.pendingAvatar || !this.pendingAvatar.dataUrl) return false;
    const activeUid = Auth?.currentUser?.id || this.currentUser?.id || null;
    if (this.pendingAvatar.userId && activeUid && Number(this.pendingAvatar.userId) !== Number(activeUid)) {
      this.pendingAvatar = null;
      this.hidePendingAvatarBars();
      return false;
    }
    if (roleContext && this.pendingAvatar.roleContext && this.pendingAvatar.roleContext !== roleContext) {
      return false;
    }
    return true;
  },

  discardPendingAvatar(silent = false) {
    this.pendingAvatar = null;
    this.hidePendingAvatarBars();
    const savedUrl = this.getSavedAvatarUrl();
    if (savedUrl) {
      this.updateAllAvatars(savedUrl);
    }
    if (!silent) {
      showToast('Cancelled pending profile picture change. Your saved picture was kept.', 'info');
    }
  },

  _savingPendingAvatar: false,
  _avatarCommitEpoch: 0,

  async savePendingAvatar(roleContext = null, triggerBtn = null) {
    if (this._savingPendingAvatar) return null;
    const effectiveRole = roleContext || this.pendingAvatar?.roleContext || 'student';
    if (!this.hasPendingAvatar(effectiveRole)) {
      this.hidePendingAvatarBars();
      return null;
    }

    const barMap = {
      student: 'profile-avatar-pending-bar',
      teacher: 'teacher-avatar-pending-bar',
      admin: 'admin-avatar-pending-bar'
    };
    const formSaveBtnMap = {
      student: 'btn-save-student-profile',
      teacher: 'btn-save-teacher-profile',
      admin: 'btn-save-admin-profile'
    };
    const barEl = document.getElementById(barMap[effectiveRole] || 'profile-avatar-pending-bar');
    const saveBtn = triggerBtn || (barEl ? barEl.querySelector('.btn-primary') : null);
    const cancelBtn = barEl ? barEl.querySelector('.btn-secondary') : null;
    const formSaveBtn = document.getElementById(formSaveBtnMap[effectiveRole] || '');
    const origLabel = saveBtn ? saveBtn.textContent : 'Save Changes';

    this._savingPendingAvatar = true;
    try {
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
      }
      if (cancelBtn) cancelBtn.disabled = true;
      if (formSaveBtn) formSaveBtn.disabled = true;
      this.setSaveStatus('saving', 'Saving...');

      const result = await this.commitPendingAvatar(effectiveRole);
      if (result && result.avatar_url) {
        this.updateAllAvatars(result.avatar_url);
      }

      this.setSaveStatus('saved', 'Saved to Account');
      showToast('Profile picture permanently saved to your account!', 'success');
      return result;
    } catch (err) {
      this.setSaveStatus('error', 'Save Failed');
      showToast(err.message || 'Failed to save profile picture. Your previous saved picture was preserved.', 'error');
      return null;
    } finally {
      this._savingPendingAvatar = false;
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = origLabel;
      }
      if (cancelBtn) cancelBtn.disabled = false;
      if (formSaveBtn) formSaveBtn.disabled = false;
    }
  },

  async stageAvatarPreview(file, roleContext = 'student') {
    if (!file) return;
    const okMime = file.type && file.type.startsWith('image/');
    const okExt = /\.(jpe?g|png|webp|gif)$/i.test(file.name || '');
    if (!okMime && !okExt) {
      showToast('Please select a valid image file (PNG, JPG, JPEG, WebP, or GIF).', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('Image size should be less than 10MB.', 'error');
      return;
    }

    try {
      const compressedData = await this.compressImage(file, 512, 0.86);
      if (!compressedData || !String(compressedData).startsWith('data:image/')) {
        throw new Error('Could not decode selected image file. Please choose a valid PNG, JPG, JPEG, WebP, or GIF image.');
      }

      const renderable = await this.verifyImageRenderable(compressedData, 4000);
      if (!renderable) {
        throw new Error('The selected image could not be rendered cleanly. Please try another photo.');
      }

      const blob = await this.dataUrlToBlob(compressedData);
      if (!blob || blob.size === 0) {
        throw new Error('Could not prepare image payload for upload.');
      }
      const activeUser = (typeof Auth !== 'undefined' && Auth.currentUser) || this.currentUser || {};
      this.pendingAvatar = {
        file,
        blob,
        dataUrl: compressedData,
        roleContext,
        userId: activeUser.id || null,
        filename: (file.name || 'avatar').replace(/\.[^.]+$/, '') + '.jpg'
      };

      // Preview ONLY inside the active Edit Profile avatar widget; never overwrite DB/nav/dashboard until Save Changes!
      const heroMap = {
        student: 'profile-hero-avatar',
        teacher: 'teacher-profile-hero-avatar',
        admin: 'admin-profile-hero-avatar'
      };
      const previewEl = document.getElementById(heroMap[roleContext] || 'profile-hero-avatar');
      if (previewEl) {
        delete previewEl.dataset.intendedAvatarSrc;
        delete previewEl.dataset.avatarRetry;
        previewEl.onerror = null;
        previewEl.src = compressedData;
      }

      this.showPendingAvatarBar(roleContext);
      showToast('Photo ready! Click "Save Changes" to confirm and save it permanently.', 'info');
    } catch (err) {
      console.error('Error staging avatar preview:', err);
      showToast(err.message || 'Could not load selected image.', 'error');
    }
  },

  async commitPendingAvatar(roleContext = null) {
    if (!this.hasPendingAvatar(roleContext)) return null;
    if (this.autoSaveDebounceTimer) {
      clearTimeout(this.autoSaveDebounceTimer);
      this.autoSaveDebounceTimer = null;
    }
    this._avatarCommitEpoch = (this._avatarCommitEpoch || 0) + 1;
    const staged = this.pendingAvatar;
    let finalUrl = null;
    let savedUser = null;
    let savedToken = null;
    let uploadSucceeded = false;

    try {
      const formData = new FormData();
      if (staged.blob) {
        formData.append('avatar', staged.blob, staged.filename || 'avatar.jpg');
      } else {
        formData.append('avatar', staged.file);
      }
      formData.append('confirm_avatar_change', '1');
      const res = await API.uploadAvatar(formData);
      if (res && (res.avatar_url || res.user?.avatar_url)) {
        finalUrl = res.avatar_url || res.user.avatar_url;
        if (res.token) savedToken = res.token;
        if (res.user) savedUser = res.user;
        uploadSucceeded = true;
      }
    } catch (uploadErr) {
      console.warn('Multipart uploadAvatar fallback to updateProfile:', uploadErr);
    }

    if (!uploadSucceeded) {
      const res = await API.updateProfile({
        avatar_url: staged.dataUrl,
        confirm_avatar_change: true
      });
      if (res && res.user && res.user.avatar_url && !String(res.user.avatar_url).startsWith('data:')) {
        finalUrl = res.user.avatar_url;
        if (res.token) savedToken = res.token;
        savedUser = res.user;
        uploadSucceeded = true;
      }
    }

    if (!uploadSucceeded || !finalUrl) {
      throw new Error('Could not upload and save profile picture to permanent storage.');
    }

    if (savedToken && typeof Storage !== 'undefined' && Storage.setToken) {
      Storage.setToken(savedToken);
    }

    // Ensure the permanently saved image URL decodes cleanly before replacing the hero preview
    await this.verifyImageRenderable(finalUrl, 6000);

    const activeEmail = (this.currentUser?.email || (typeof Auth !== 'undefined' && Auth.currentUser?.email) || savedUser?.email || '').toLowerCase().trim();
    if (activeEmail) {
      try { localStorage.removeItem(`aviora_avatar_email_${activeEmail}`); } catch (e) {}
    }

    if (this.currentUser) {
      this.currentUser = {
        ...this.currentUser,
        ...(savedUser || {}),
        avatar_url: finalUrl
      };
    }
    if (typeof Auth !== 'undefined' && Auth.currentUser) {
      Auth.currentUser = {
        ...Auth.currentUser,
        ...(savedUser || {}),
        avatar_url: finalUrl
      };
      if (typeof Storage !== 'undefined') Storage.setUser(Auth.currentUser);
    }
    if (typeof Teacher !== 'undefined' && Teacher.tutorProfile) {
      Teacher.tutorProfile.avatar_url = finalUrl;
    }
    if (typeof AvioraBuddy !== 'undefined' && AvioraBuddy.activeSession && Auth?.currentUser) {
      AvioraBuddy.activeSession.student1_avatar = finalUrl;
    }

    this.pendingAvatar = null;
    this.hidePendingAvatarBars();
    this.updateAllAvatars(finalUrl);
    return { avatar_url: finalUrl, user: savedUser || Auth?.currentUser };
  },

  async handleStudentSaveChanges() {
    if (this._savingPendingAvatar) return;
    const submitBtn = document.getElementById('btn-save-student-profile');
    const origText = submitBtn ? submitBtn.textContent : 'Save Changes';
    const hadAvatarChange = this.hasPendingAvatar('student');

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = hadAvatarChange ? 'Uploading & Saving Changes...' : 'Saving Changes...';
      }

      let avatarResult = null;
      if (hadAvatarChange) {
        this._savingPendingAvatar = true;
        try {
          avatarResult = await this.commitPendingAvatar('student');
        } finally {
          this._savingPendingAvatar = false;
        }
      }

      const fieldsResult = await this.performAutoSaveProfile(true, this._userEditedPhone);
      if (!fieldsResult && !hadAvatarChange) {
        this.setSaveStatus('saved', 'Saved to Account');
      }

      const finalUrl = avatarResult?.avatar_url || this.getSavedAvatarUrl();
      if (finalUrl) {
        this.updateAllAvatars(finalUrl);
      }

      showToast(
        hadAvatarChange
          ? 'Profile picture and changes permanently saved to your account!'
          : 'Profile changes saved permanently to your account!',
        'success'
      );
    } catch (err) {
      showToast(err.message || 'Failed to save changes. Your existing saved profile picture was preserved.', 'error');
      this.setSaveStatus('error', 'Save Failed');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
      }
    }
  },

  async handleAvatarUpload(file) {
    return this.stageAvatarPreview(file, 'student');
  },

  updateAllAvatars(url) {
    if (!url) return;
    const activeRole = String(this.currentUser?.role || (typeof Auth !== 'undefined' && Auth.currentUser?.role) || '').toLowerCase();
    const defaultAvatar = this.getDefaultAvatarForRole(activeRole);

    const targetIds = ['nav-user-profile-avatar'];
    if (!activeRole || activeRole === 'student') {
      targetIds.push('profile-hero-avatar', 'student-display-avatar', 'student-sub-avatar');
    }
    if (!activeRole || activeRole === 'teacher' || activeRole === 'tutor') {
      targetIds.push('teacher-profile-hero-avatar', 'teacher-hero-avatar');
    }
    if (!activeRole || activeRole === 'admin' || activeRole === 'employee') {
      targetIds.push('admin-profile-hero-avatar');
    }

    targetIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) this.applyImageWithFallback(el, url, defaultAvatar);
    });

    document.querySelectorAll('.nav-user-avatar').forEach(img => {
      this.applyImageWithFallback(img, url, defaultAvatar);
    });
  },

  async loadProfilePage() {
    const user = Auth.currentUser;
    if (!user) {
      showToast('Please sign in to view your profile and settings.', 'info');
      window.location.hash = '#login';
      return;
    }

    try {
      const data = await API.getMe();
      let resolvedUser = data.user || user;
      let resolvedSp = data.studentProfile || {};
      let needsHeal = false;
      let healPayload = {};
      if (typeof Auth !== 'undefined' && typeof Auth.mergeSavedProfileState === 'function') {
        const merged = Auth.mergeSavedProfileState(resolvedUser, resolvedSp);
        resolvedUser = merged.user;
        resolvedSp = merged.studentProfile || resolvedSp;
        needsHeal = merged.needsServerHeal;
        healPayload = merged.healPayload;
      }
      this.currentUser = resolvedUser;
      this.studentProfile = resolvedSp;
      this.userPreferences = data.preferences || null;
      if (typeof Auth !== 'undefined') {
        Auth.currentUser = resolvedUser;
        if (typeof Storage !== 'undefined') Storage.setUser(resolvedUser);
      }

      // Load subscription
      try {
        const subRes = await API.getStudentSubscription();
        this.activeSubscription = subRes.activeSubscription || null;
      } catch (e) {
        this.activeSubscription = null;
      }

      this.renderProfileData();
      if (needsHeal && typeof Auth !== 'undefined' && Auth.healServerProfileIfNeeded) {
        Auth.healServerProfileIfNeeded(healPayload, resolvedUser);
      }
    } catch (e) {
      console.error('Error loading profile page:', e);
      showToast('Failed to load profile details.', 'error');
    }
  },

  async loadSettingsPage() {
    const user = (typeof Auth !== 'undefined' && Auth.currentUser) || (typeof Storage !== 'undefined' ? Storage.getUser() : null);
    if (!user) {
      showToast('Please sign in to access your settings and preferences.', 'info');
      window.location.hash = '#login';
      return;
    }

    try {
      const data = await API.getMe();
      let resolvedUser = data.user || user;
      let needsHeal = false;
      let healPayload = {};
      if (typeof Auth !== 'undefined' && typeof Auth.mergeSavedProfileState === 'function') {
        const merged = Auth.mergeSavedProfileState(resolvedUser, data.studentProfile || null);
        resolvedUser = merged.user || resolvedUser;
        needsHeal = merged.needsServerHeal;
        healPayload = merged.healPayload;
        Auth.currentUser = resolvedUser;
        if (typeof Storage !== 'undefined') Storage.setUser(resolvedUser);
      }
      this.currentUser = resolvedUser;
      this.userPreferences = data.preferences || this.currentUser.preferences || null;
      if (needsHeal && typeof Auth !== 'undefined' && Auth.healServerProfileIfNeeded) {
        Auth.healServerProfileIfNeeded(healPayload, resolvedUser);
      }
    } catch (e) {
      console.warn('Settings page using cached account preferences:', e);
      this.currentUser = user;
      if (!this.userPreferences && typeof Storage !== 'undefined' && user.id) {
        this.userPreferences = Storage.getUserPreferences(user.id) || user.preferences || null;
      }
    }

    const u = this.currentUser || user || {};
    const prefs = this.userPreferences || u.preferences || {};

    const googleLinked = Array.isArray(u.linked_accounts) ? u.linked_accounts.find(a => a.provider === 'google') : null;
    const gmailAccountInput = document.getElementById('profile-gmail-account');
    if (gmailAccountInput) gmailAccountInput.value = prefs.linked_gmail || u.linked_google_email || googleLinked?.email || u.email || '';

    this.syncAllPreferences(prefs, false);
    this.applyRegistrationLocks(prefs, u, this.studentProfile);
    this.updateTimezoneClockDisplays();
  },

  applyRegistrationLocks(prefs = null, user = null, profileData = null) {
    const u = user || this.currentUser || (typeof Auth !== 'undefined' ? Auth.currentUser : null) || {};
    if (!u || u.role === 'admin') return;

    const p = prefs || this.userPreferences || u.preferences || {};
    let parsedImm = {};
    try {
      parsedImm = typeof p.registration_immutable === 'string'
        ? JSON.parse(p.registration_immutable || '{}')
        : (p.registration_immutable || {});
    } catch (e) {}
    const lockedFields = parsedImm.fields || {};

    const lockElement = (id, msg = 'Set during account creation — cannot be modified') => {
      const el = document.getElementById(id);
      if (!el) return;
      el.disabled = true;
      if ('readOnly' in el) el.readOnly = true;
      el.style.opacity = '0.72';
      el.style.cursor = 'not-allowed';
      el.title = msg;
      el.dataset.registrationLocked = '1';
    };

    // Regional & language preferences chosen during registration are always immutable
    ['profile-country-select', 'profile-language-select', 'profile-timezone-select',
      'teacher-country-select', 'teacher-language-select', 'teacher-timezone-select',
      'teacher-profile-country', 'teacher-profile-timezone'].forEach(id => {
      lockElement(id, 'Configured during account creation — cannot be modified');
    });

    // Core identity fields are always immutable
    ['profile-name', 'profile-email', 'profile-grade',
      'teacher-profile-name', 'teacher-profile-email',
      'teacher-profile-institution', 'teacher-profile-subjects'].forEach(id => {
      lockElement(id, 'Registered account detail — cannot be modified');
    });

    // Profile details provided during account creation remain immutable
    const sp = profileData || this.studentProfile || {};
    if (lockedFields.phone || (sp.phone && u.phone)) {
      if (lockedFields.phone) {
        lockElement('profile-phone');
        lockElement('teacher-profile-phone');
      }
    }
    if (lockedFields.school) lockElement('profile-school');
    if (lockedFields.learning_goals) lockElement('profile-goals');
    if (lockedFields.target_subjects) lockElement('profile-subjects');
    if (lockedFields.headline) lockElement('t-profile-headline');
    if (lockedFields.bio) lockElement('t-profile-bio');
  },

  renderProfileData() {
    let u = this.currentUser || {};
    let sp = this.studentProfile || {};
    if (typeof Auth !== 'undefined' && typeof Auth.mergeSavedProfileState === 'function' && u.email) {
      const merged = Auth.mergeSavedProfileState(u, sp);
      u = merged.user || u;
      sp = merged.studentProfile || sp;
      this.currentUser = u;
      this.studentProfile = sp;
    }
    this._profileRenderedForUserId = u.id || null;
    this._userEditedPhone = false;
    const sub = this.activeSubscription;
    const prefs = this.userPreferences || u.preferences || {};

    // Hero Section
    const heroName = document.getElementById('profile-hero-name');
    const heroEmail = document.getElementById('profile-hero-email');
    const heroAvatar = document.getElementById('profile-hero-avatar');
    const heroSubBadge = document.getElementById('profile-hero-sub-badge');
    const heroGradeBadge = document.getElementById('profile-hero-grade-badge');

    if (heroName) heroName.textContent = u.name || 'Student';
    if (heroEmail) heroEmail.textContent = u.email || '';
    if (heroGradeBadge) heroGradeBadge.textContent = sp.grade_level || 'Grade 11 - High School';

    if (this.hasPendingAvatar('student') && heroAvatar) {
      heroAvatar.src = this.pendingAvatar.dataUrl;
      this.showPendingAvatarBar('student');
    } else if (u.avatar_url) {
      this.updateAllAvatars(u.avatar_url);
    } else if (heroAvatar) {
      heroAvatar.src = '/assets/favicon.png';
    }

    if (heroSubBadge) {
      if (sub && sub.status === 'active') {
        heroSubBadge.innerHTML = `${Icons.gem(14)} Active Plan (${sub.lessons_remaining} credits remaining)`;
        heroSubBadge.className = 'badge-gold';
      } else {
        heroSubBadge.innerHTML = `${Icons.creditCard(14)} Standard Pay-per-session`;
        heroSubBadge.className = 'badge-secondary';
      }
    }

    // Form Fields
    const nameInput = document.getElementById('profile-name');
    const emailInput = document.getElementById('profile-email');
    const phoneInput = document.getElementById('profile-phone');
    const gradeSelect = document.getElementById('profile-grade');
    const schoolInput = document.getElementById('profile-school');
    const goalsInput = document.getElementById('profile-goals');
    const subjectsInput = document.getElementById('profile-subjects');

    if (nameInput) nameInput.value = u.name || '';
    if (emailInput) emailInput.value = u.email || '';
    if (phoneInput) phoneInput.value = u.phone || '';
    if (gradeSelect) gradeSelect.value = sp.grade_level || 'Grade 11 - High School';
    if (schoolInput) schoolInput.value = sp.school || '';
    if (goalsInput) goalsInput.value = sp.learning_goals || '';
    if (subjectsInput) subjectsInput.value = sp.target_subjects || '';

    const googleLinked = Array.isArray(u.linked_accounts) ? u.linked_accounts.find(a => a.provider === 'google') : null;
    const gmailAccountInput = document.getElementById('profile-gmail-account');
    if (gmailAccountInput) gmailAccountInput.value = prefs.linked_gmail || u.linked_google_email || googleLinked?.email || u.email || '';

    // Synchronize All Saved Preferences from DB to UI controls
    this.syncAllPreferences(prefs, false);
    this.applyRegistrationLocks(prefs, u, sp);

    // Refresh Daily Lucky Spin Wheel
    if (typeof SpinWheel !== 'undefined' && SpinWheel.refresh) {
      SpinWheel.refresh();
      if (SpinWheel.drawWheel) SpinWheel.drawWheel();
    }
  },

  autoSaveDebounceTimer: null,
  _hasPendingProfileSave: false,
  _userEditedPhone: false,
  _profileRenderedForUserId: null,

  autoSaveProfile(immediate = false, explicitPhoneAction = false) {
    if (this.autoSaveDebounceTimer) {
      clearTimeout(this.autoSaveDebounceTimer);
      this.autoSaveDebounceTimer = null;
    }

    if (immediate) {
      this.performAutoSaveProfile(explicitPhoneAction);
    } else {
      this.setSaveStatus('saving', typeof I18n !== 'undefined' ? I18n.t('common.saving', 'Saving...') : 'Saving...');
      this.autoSaveDebounceTimer = setTimeout(() => {
        this.performAutoSaveProfile(explicitPhoneAction);
      }, 600);
    }
  },

  buildProfileSavePayload(explicitPhoneAction = false) {
    const activeUser = this.currentUser || (typeof Auth !== 'undefined' && Auth.currentUser) || {};
    if (this._profileRenderedForUserId && activeUser.id && this._profileRenderedForUserId !== activeUser.id) {
      return null;
    }

    const phoneEl = document.getElementById('profile-phone');
    const rawPhone = phoneEl ? phoneEl.value.trim() : '';
    const grade_level = this.studentProfile?.grade_level || document.getElementById('profile-grade')?.value || 'Grade 11 - High School';
    const schoolEl = document.getElementById('profile-school');
    const goalsEl = document.getElementById('profile-goals');
    const subjectsEl = document.getElementById('profile-subjects');

    const studentData = { grade_level };
    if (schoolEl && !schoolEl.disabled) studentData.school = schoolEl.value.trim();
    if (goalsEl && !goalsEl.disabled) studentData.learning_goals = goalsEl.value.trim();
    if (subjectsEl && !subjectsEl.disabled) studentData.target_subjects = subjectsEl.value.trim();

    const payload = { studentData };
    const backup = (activeUser.email && typeof Auth !== 'undefined' && Auth.getSavedProfileBackup)
      ? Auth.getSavedProfileBackup(activeUser.email)
      : {};
    const existingSavedPhone = (activeUser.phone && String(activeUser.phone).trim()) || backup.phone || '';

    if (phoneEl && !phoneEl.disabled) {
      if (rawPhone) {
        payload.phone = rawPhone;
      } else if (explicitPhoneAction && this._userEditedPhone) {
        payload.phone = '';
        payload.allow_empty_phone = true;
      } else if (existingSavedPhone && !this._userEditedPhone) {
        phoneEl.value = existingSavedPhone;
      }
    }

    return { payload, studentData, rawPhone, existingSavedPhone };
  },

  flushPendingProfileSave() {
    if (!this._hasPendingProfileSave && !this.autoSaveDebounceTimer) return;
    if (this.autoSaveDebounceTimer) {
      clearTimeout(this.autoSaveDebounceTimer);
      this.autoSaveDebounceTimer = null;
    }
    const built = this.buildProfileSavePayload(this._userEditedPhone);
    if (!built) return;
    const { payload, studentData } = built;
    const activeUser = this.currentUser || (typeof Auth !== 'undefined' && Auth.currentUser);
    if (activeUser && activeUser.email && typeof Auth !== 'undefined' && Auth.saveProfileBackup) {
      Auth.saveProfileBackup(activeUser.email, {
        ...(payload.phone !== undefined ? { phone: payload.phone, explicitPhoneClear: Boolean(payload.allow_empty_phone) } : {}),
        school: studentData.school,
        learning_goals: studentData.learning_goals,
        target_subjects: studentData.target_subjects
      });
    }
    const token = typeof Storage !== 'undefined' ? Storage.getToken() : null;
    if (!token) return;
    this._hasPendingProfileSave = false;
    try {
      fetch('/api/auth/profile', {
        method: 'PUT',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      }).catch(() => {});
    } catch (e) {}
  },

  async performAutoSaveProfile(explicitPhoneAction = false) {
    const built = this.buildProfileSavePayload(explicitPhoneAction);
    if (!built) return;
    const { payload, studentData, rawPhone } = built;
    const name = this.currentUser?.name || (typeof Auth !== 'undefined' && Auth.currentUser?.name) || document.getElementById('profile-name')?.value?.trim();
    const grade_level = studentData.grade_level;
    const phoneEl = document.getElementById('profile-phone');
    const explicitClear = Boolean(payload.allow_empty_phone);

    // Synchronously back up typed edits so immediate reloads still keep them
    const activeEmail = (this.currentUser?.email || (typeof Auth !== 'undefined' && Auth.currentUser?.email) || '').toLowerCase().trim();
    if (activeEmail && typeof Auth !== 'undefined' && Auth.saveProfileBackup) {
      Auth.saveProfileBackup(activeEmail, {
        ...(payload.phone !== undefined ? { phone: payload.phone, explicitPhoneClear: explicitClear } : {}),
        school: studentData.school,
        learning_goals: studentData.learning_goals,
        target_subjects: studentData.target_subjects
      });
    }

    try {
      this.setSaveStatus('saving', typeof I18n !== 'undefined' ? I18n.t('common.saving', 'Saving...') : 'Saving...');
      const avatarEpochBefore = this._avatarCommitEpoch || 0;
      const res = await API.updateProfile(payload);
      if (res && res.token && typeof Storage !== 'undefined' && Storage.setToken) {
        Storage.setToken(res.token);
      }

      const epochChanged = (this._avatarCommitEpoch || 0) !== avatarEpochBefore;
      const prevAvatar = this.currentUser?.avatar_url || (typeof Auth !== 'undefined' && Auth.currentUser?.avatar_url);
      if (res && res.user) {
        const incomingAvatar = res.user.avatar_url;
        const resolvedAvatar = epochChanged
          ? prevAvatar
          : ((incomingAvatar && (!Auth?.isDefaultAvatarUrl?.(incomingAvatar) || !prevAvatar || Auth?.isDefaultAvatarUrl?.(prevAvatar)))
            ? incomingAvatar
            : prevAvatar);
        this.currentUser = {
          ...(this.currentUser || {}),
          ...res.user,
          avatar_url: resolvedAvatar
        };
      } else if (this.currentUser && phoneEl && !phoneEl.disabled && payload.phone !== undefined) {
        this.currentUser.phone = payload.phone || null;
      }
      if (res && res.studentProfile) {
        this.studentProfile = res.studentProfile;
      } else if (this.studentProfile) {
        if (studentData.school !== undefined) this.studentProfile.school = studentData.school;
        if (studentData.learning_goals !== undefined) this.studentProfile.learning_goals = studentData.learning_goals;
        if (studentData.target_subjects !== undefined) this.studentProfile.target_subjects = studentData.target_subjects;
      }

      if (typeof Auth !== 'undefined' && Auth.currentUser) {
        Auth.currentUser.name = name;
        if (this.currentUser?.phone !== undefined) {
          Auth.currentUser.phone = this.currentUser.phone;
        } else if (phoneEl && !phoneEl.disabled && payload.phone !== undefined) {
          Auth.currentUser.phone = rawPhone || null;
        }
        if (this.currentUser?.avatar_url) {
          Auth.currentUser.avatar_url = this.currentUser.avatar_url;
        }
        Storage.setUser(Auth.currentUser);
        if (typeof Auth.saveCreatedAccount === 'function' && Auth.currentUser.email) {
          Auth.saveCreatedAccount({
            name: Auth.currentUser.name,
            email: Auth.currentUser.email,
            ...(payload.phone !== undefined || Auth.currentUser.phone ? { phone: Auth.currentUser.phone, explicitPhoneClear: explicitClear } : {}),
            avatar_url: Auth.currentUser.avatar_url,
            school: studentData.school,
            learning_goals: studentData.learning_goals,
            target_subjects: studentData.target_subjects
          });
        }
      }

      this._hasPendingProfileSave = false;
      if (explicitPhoneAction) this._userEditedPhone = false;

      const heroName = document.getElementById('profile-hero-name');
      if (heroName && name) heroName.textContent = name;
      const heroGrade = document.getElementById('profile-hero-grade-badge');
      if (heroGrade && grade_level) heroGrade.textContent = grade_level;

      this.setSaveStatus('saved', typeof I18n !== 'undefined' ? I18n.t('common.saved', 'Saved to Account') : 'Saved to Account');
      return true;
    } catch (err) {
      console.warn('Auto-save profile error:', err);
      this.setSaveStatus('error', 'Sync Failed');
      return false;
    }
  },

  async autoSaveGmail() {
    const gmailInput = document.getElementById('profile-gmail-account');
    if (!gmailInput) return;
    const email = gmailInput.value.trim().toLowerCase();
    if (!email || !email.includes('@')) return;

    try {
      this.setSaveStatus('saving', typeof I18n !== 'undefined' ? I18n.t('common.saving', 'Saving...') : 'Saving...');
      await API.updateUserPreferences({ linked_gmail: email, notif_gmail: 1 });
      if (typeof API.linkAccount === 'function') {
        await API.linkAccount({
          provider: 'google',
          profile: { email, name: (typeof Auth !== 'undefined' && Auth.currentUser?.name) || email.split('@')[0] }
        }).catch(() => {});
      }
      if (this.userPreferences) {
        this.userPreferences.linked_gmail = email;
      }
      if (typeof Auth !== 'undefined' && Auth.currentUser) {
        Auth.currentUser.linked_google_email = email;
        Storage.setUser(Auth.currentUser);
        if (Auth.saveLinkedAccount) {
          Auth.saveLinkedAccount('google', { email, name: Auth.currentUser.name || email.split('@')[0] });
        }
      }
      if (typeof NotificationsUI !== 'undefined' && NotificationsUI.updateGmailBanner) {
        NotificationsUI.updateGmailBanner(email);
      }
      this.setSaveStatus('saved', typeof I18n !== 'undefined' ? I18n.t('common.saved', 'Saved to Account') : 'Saved to Account');
    } catch (e) {
      console.warn('Auto-save Gmail error:', e);
      this.setSaveStatus('error', 'Sync Failed');
    }
  },

  async handleProfileSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    await this.performAutoSaveProfile();
  },

  async handlePasswordSubmit(e, role = 'student') {
    e.preventDefault();
    const isTeacher = (role === 'teacher' || role === true);
    const isAdmin = (role === 'admin');
    const currId = isAdmin ? 'admin-curr-password' : (isTeacher ? 'teacher-curr-password' : 'profile-curr-password');
    const newId = isAdmin ? 'admin-new-password' : (isTeacher ? 'teacher-new-password' : 'profile-new-password');
    const confId = isAdmin ? 'admin-confirm-password' : (isTeacher ? 'teacher-confirm-password' : 'profile-confirm-password');
    const btnId = isAdmin ? 'btn-save-admin-password' : (isTeacher ? 'btn-save-teacher-password' : 'btn-save-password');

    const currentPassword = document.getElementById(currId)?.value;
    const newPassword = document.getElementById(newId)?.value;
    const confirmPassword = document.getElementById(confId)?.value;
    const submitBtn = document.getElementById(btnId);

    if (!currentPassword || !newPassword) {
      showToast('Please enter both your current and new password.', 'error');
      return;
    }

    if (newPassword.length < 6) {
      showToast('New password must be at least 6 characters long.', 'error');
      return;
    }

    if (newPassword !== confirmPassword) {
      showToast('New passwords do not match. Please re-enter.', 'error');
      return;
    }

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = typeof I18n !== 'undefined' ? I18n.t('settings.updating_password') : 'Updating Password...';
      }

      const res = await API.changePassword({ currentPassword, newPassword });
      if (res && res.token && typeof Storage !== 'undefined' && Storage.setToken) {
        Storage.setToken(res.token);
      }
      showToast(res.message || 'Password updated successfully!', 'success');

      // Clear password fields
      const currEl = document.getElementById(currId);
      const newEl = document.getElementById(newId);
      const confEl = document.getElementById(confId);
      if (currEl) currEl.value = '';
      if (newEl) newEl.value = '';
      if (confEl) confEl.value = '';
    } catch (err) {
      showToast(err.message || 'Failed to update password.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = typeof I18n !== 'undefined' ? I18n.t('settings.update_password') : 'Update Password';
      }
    }
  }
};

window.Profile = Profile;

// Initialize immediately on script load
Profile.initPreferences();

document.addEventListener('DOMContentLoaded', () => {
  Profile.init();
});
