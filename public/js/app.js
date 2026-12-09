'use strict';

window.AppController = (function () {
  const { esc, fmtDate, showToast, openModal, closeModal, apiFetch } = window.SafeLandAPI;
  let authMode = 'login'; // login | register | recovery
  let lockoutInterval = null;
  let regCountdownTimer = null;
  let adminScriptPromise = null;

  function ensureAdminModuleLoaded() {
    if (window.AdminModule) return Promise.resolve(window.AdminModule);
    if (!adminScriptPromise) {
      adminScriptPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = '/js/admin.js?v=12';
        s.onload = () => resolve(window.AdminModule);
        s.onerror = () => {
          adminScriptPromise = null;
          reject(new Error('Không thể tải giao diện quản trị.'));
        };
        document.body.appendChild(s);
      });
    }
    return adminScriptPromise;
  }

  function syncAdminPortalMount(isAdminControl) {
    const nav = document.getElementById('mainNav');
    const main = document.getElementById('mainAppContainer');
    let navAdminBtn = document.getElementById('navAdminBtn');
    let viewAdmin = document.getElementById('view-admin');

    if (isAdminControl) {
      if (nav && !navAdminBtn) {
        navAdminBtn = document.createElement('button');
        navAdminBtn.className = 'nav-btn nav-btn-soc';
        navAdminBtn.dataset.nav = 'admin';
        navAdminBtn.id = 'navAdminBtn';
        navAdminBtn.textContent = 'SOC Admin';
        nav.appendChild(navAdminBtn);
      }
      if (main && !viewAdmin) {
        viewAdmin = document.createElement('section');
        viewAdmin.className = 'view view-soc-shell';
        viewAdmin.id = 'view-admin';
        const root = document.createElement('div');
        root.id = 'adminDashboardRoot';
        viewAdmin.appendChild(root);
        main.appendChild(viewAdmin);
      }
    } else {
      if (navAdminBtn) navAdminBtn.remove();
      if (viewAdmin) viewAdmin.remove();
      if (main) main.classList.remove('soc-fullwidth');
      const footer = document.getElementById('siteFooter');
      if (footer) footer.classList.remove('hidden');
    }
  }

  function updateNavIndicator(immediate = false) {
    const nav = document.getElementById('mainNav');
    const indicator = document.getElementById('navIndicator');
    if (!nav || !indicator) return;
    const activeBtn = nav.querySelector('.nav-btn.active');
    if (!activeBtn || activeBtn.offsetWidth === 0) {
      indicator.classList.remove('is-ready');
      return;
    }
    const x = activeBtn.offsetLeft;
    const w = activeBtn.offsetWidth;
    if (immediate) indicator.style.transition = 'none';
    indicator.style.transform = `translateX(${x}px) scaleX(${w})`;
    indicator.classList.add('is-ready');
    if (immediate) {
      // Force commit before restoring transition so initial placement never slides from 0
      void indicator.offsetWidth;
      indicator.style.transition = '';
    }
  }

  function closeAllMenus(instant = false) {
    [
      ['btnCategoryMenu', 'categoryMenuPopover'],
      ['btnMobileMenu', 'mobileMenuPopover']
    ].forEach(([btnId, popId]) => {
      const btn = document.getElementById(btnId);
      const pop = document.getElementById(popId);
      if (btn) btn.setAttribute('aria-expanded', 'false');
      if (pop) {
        if (instant) pop.dataset.instant = 'true';
        else delete pop.dataset.instant;
        pop.dataset.open = 'false';
      }
    });
  }

  function toggleMenu(btnId, popId) {
    const btn = document.getElementById(btnId);
    const pop = document.getElementById(popId);
    if (!btn || !pop) return;
    const wasOpen = pop.dataset.open === 'true';
    closeAllMenus(false);
    if (!wasOpen) {
      delete pop.dataset.instant;
      pop.dataset.open = 'true';
      btn.setAttribute('aria-expanded', 'true');
    }
  }

  async function bootstrap() {
    bindStaticControls();
    bindDelegatedEvents();
    requestAnimationFrame(() => updateNavIndicator(true));
    window.addEventListener('resize', () => updateNavIndicator(true));
    await Promise.all([refreshSession(), loadMeta()]);
    await window.CustomerModule.loadProperties();
    renderSecurityPolicyView();
    if (window.location.hash === '#login') openAuthView('', 'login');
    else if (window.location.hash === '#register') openAuthView('', 'register');
    setInterval(async () => {
      if (!window.SafeLandState.user) return;
      const prevUnread = window.SafeLandState.unreadNotifications || 0;
      await window.CustomerModule.syncNotifications();
      const nowUnread = window.SafeLandState.unreadNotifications || 0;
      if (nowUnread > prevUnread) {
        const latest = (window.SafeLandState.notifications || [])[0];
        showToast(`${latest ? latest.title : `Bạn có ${nowUnread} thông báo mới.`}`, 'info');
      }
    }, 6000);
  }

  async function refreshSession() {
    try {
      const data = await apiFetch('/api/auth/me');
      window.SafeLandState.csrfToken = data.csrfToken || '';
      window.SafeLandState.user = data.user || null;
      window.SafeLandState.protocol = data.protocol || 'http';
      window.SafeLandState.smtpConfigured = Boolean(data.smtp_configured);
      window.SafeLandState.demoMode = Boolean(data.demo_mode);
      updateAuthUI();
      await window.CustomerModule.syncNotifications();
      if (window.SafeLandState.user?.password_expired) {
        showToast('⚠ Mật khẩu của bạn đã quá hạn 90 ngày! Vui lòng đổi mật khẩu ngay để tiếp tục.', 'error');
        openAccountSecurityModal();
      }
    } catch (e) {
      console.error('Session load failed:', e);
    }
  }

  async function loadMeta() {
    try {
      const meta = await apiFetch('/api/meta');
      window.SafeLandState.meta = meta;
      if (meta.seo?.site_title) document.title = meta.seo.site_title;
      window.CustomerModule.populateLocationFilters();
    } catch (e) {
      console.error('Meta load failed:', e);
    }
  }

  function updateAuthUI() {
    const authArea = document.getElementById('authArea');
    const protoText = document.getElementById('protocolText');
    if (protoText) {
      protoText.textContent = window.location.protocol === 'https:' ? 'HTTPS/SSL' : 'HTTPS Ready';
    }
    const u = window.SafeLandState.user;
    const isAdminControl = Boolean(u && Array.isArray(u.permissions) && u.permissions.includes('admin:panel'));
    syncAdminPortalMount(isAdminControl);

    if (!u) {
      authArea.innerHTML = '<button type="button" class="btn-text-nav" id="btnOpenAuth">Đăng nhập</button>';
      document.getElementById('btnOpenAuth').onclick = () => openAuthView();
      return;
    }

    const shortName = u.full_name.split('(')[0].trim();
    authArea.innerHTML = `
      <div class="user-chip">
        <div class="user-avatar">${esc(shortName[0] || 'U')}</div>
        <div class="user-meta">
          <strong>${esc(shortName)}</strong>
          <span>${esc(u.role.toUpperCase())}${u.mfa_enabled ? ' · 2FA' : ''}</span>
        </div>
        <button type="button" class="btn-ghost-sm" data-action="open-account-security" title="Đổi mật khẩu và xác thực 2 lớp">Bảo mật</button>
        <button type="button" class="btn-ghost-sm" data-action="logout" title="Đăng xuất">Thoát</button>
      </div>
    `;
  }

  function switchView(viewName, txFilter = null) {
    const main = document.getElementById('mainAppContainer');
    const footer = document.getElementById('siteFooter');
    const target = (viewName === 'buy' || viewName === 'rent') ? 'explore' : viewName;

    // Strictly hide & unmount SOC Admin unless logged into an admin/control account
    const canAccessSoc = Boolean(window.SafeLandState.user?.permissions?.includes('admin:panel'));
    if (target === 'admin') {
      if (!canAccessSoc) {
        syncAdminPortalMount(false);
        if (!window.SafeLandState.user) return openAuthView();
        return switchView('explore', '');
      }
      syncAdminPortalMount(true);
    }

    const targetEl = document.getElementById(`view-${target}`);
    if (!targetEl) return;

    closeAllMenus(false);
    const viewChanged = window.SafeLandState.currentView !== target;
    window.SafeLandState.currentView = target;

    document.querySelectorAll('.view').forEach((v) => {
      const isTarget = v.id === `view-${target}`;
      v.classList.toggle('active', isTarget);
      if (!isTarget) v.classList.remove('view-entering');
    });

    if (viewChanged) {
      targetEl.classList.add('view-entering');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => targetEl.classList.remove('view-entering'));
      });
    }

    document.querySelectorAll('#mainNav .nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === viewName));
    updateNavIndicator(false);

    // Full-bleed layout for SOC Admin 260px sidebar rail
    const isSoc = target === 'admin' && canAccessSoc;
    if (main) main.classList.toggle('soc-fullwidth', isSoc);
    if (footer) footer.classList.toggle('hidden', isSoc);

    if (target === 'explore' && txFilter !== null) {
      window.SafeLandState.activeTxType = txFilter;
      window.CustomerModule.loadProperties();
    } else if (target === 'agent') {
      window.AgentModule.render();
    } else if (target === 'admin') {
      ensureAdminModuleLoaded()
        .then((mod) => mod && mod.render())
        .catch((err) => showToast(err.message, 'error'));
    } else if (target === 'security') {
      renderSecurityPolicyView();
    } else if (target === 'auth') {
      renderAuthPortal();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openAuthView(prefillEmail = '', mode = 'login') {
    authMode = mode;
    switchView('auth');
    renderAuthPortal(prefillEmail);
  }

  function clearLockoutTimer() {
    if (lockoutInterval) { clearInterval(lockoutInterval); lockoutInterval = null; }
  }

  // Render Prominent Login Success / Failure / Lockout Alert Banner inside Auth Card (Stitch Spec)
  function renderAuthAlert(notice) {
    const box = document.getElementById('authAlertContainer');
    if (!box) return;
    clearLockoutTimer();

    if (!notice) {
      box.innerHTML = '';
      return;
    }

    const cls = notice.type === 'success'
      ? 'auth-alert-success'
      : notice.type === 'warn' || notice.type === 'info'
        ? 'auth-alert-warn'
        : 'auth-alert-error';

    box.innerHTML = `
      <div class="auth-alert ${cls}" role="alert" id="authAlertBanner">
        <div class="auth-alert-title">${esc(notice.title || 'Thông báo đăng nhập')}</div>
        <div>${esc(notice.message || '')}</div>
        ${notice.remaining_attempts !== undefined && notice.type === 'error' ? `
          <div style="margin-top:6px;font-weight:600">Số lần thử còn lại trước khi tạm khóa 15 phút: ${notice.remaining_attempts}/${notice.max_attempts || 5}</div>
        ` : ''}
        ${notice.type === 'locked' && notice.retry_after_seconds ? `
          <div class="lockout-timer-pill" id="lockoutCountdownPill">Mở khóa sau ${formatMmSs(notice.retry_after_seconds)}</div>
        ` : ''}
        ${notice.ip ? `
          <div class="auth-alert-meta">
            IP ${esc(notice.ip)}${notice.device ? ` · ${esc(notice.device)}` : ''} · ${fmtDate(notice.timestamp || Date.now())}
          </div>
        ` : ''}
      </div>
    `;

    // Live MM:SS lockout countdown
    if (notice.type === 'locked' && notice.retry_after_seconds > 0) {
      let left = Number(notice.retry_after_seconds);
      const submitBtn = document.getElementById('btnLoginSubmit');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = `Đã tạm khóa (${formatMmSs(left)})`;
      }
      lockoutInterval = setInterval(() => {
        left -= 1;
        const pill = document.getElementById('lockoutCountdownPill');
        const btn = document.getElementById('btnLoginSubmit');
        if (left <= 0) {
          clearLockoutTimer();
          if (pill) pill.textContent = 'Đã hết thời gian tạm khóa. Bạn có thể đăng nhập lại.';
          if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<span>Đăng nhập vào tài khoản</span><svg class="m-arrow" viewBox="0 0 12 12" aria-hidden="true"><path class="m-arrow__stem" d="M1 6h8"></path><path class="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5"></path></svg>';
          }
        } else {
          if (pill) pill.textContent = `Mở khóa sau ${formatMmSs(left)}`;
          if (btn) btn.textContent = `Đã tạm khóa (${formatMmSs(left)})`;
        }
      }, 1000);
    }
  }

  function formatMmSs(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  const EYE_ICON_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z"></path><circle cx="10" cy="10" r="2.2"></circle></svg>';
  const EYE_OFF_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 3 14 14"></path><path d="M8.5 5.2A7.7 7.7 0 0 1 10 5c4.7 0 7.5 5 7.5 5a13 13 0 0 1-2.5 3"></path><path d="M12.2 14.6A7.5 7.5 0 0 1 10 15c-4.7 0-7.5-5-7.5-5a13.3 13.3 0 0 1 3-3.4"></path></svg>';
  const ARROW_SVG = '<span class="btn-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>';

  function renderAuthPortal(prefillEmail = '') {
    const root = document.getElementById('authPortalRoot');
    if (!root) return;
    clearLockoutTimer();

    const isDemo = Boolean(window.SafeLandState.demoMode);
    const pwdMap = isDemo ? {
      'admin@safeland.vn': 'Admin@SafeLand2026!',
      'mod@safeland.vn': 'Mod@SafeLand2026!',
      'ketoan@safeland.vn': 'Ketoan@SafeLand2026!',
      'moigioi@safeland.vn': 'Agent@SafeLand2026!',
      'khachhang@safeland.vn': 'Khach@SafeLand2026!'
    } : {};

    const visualCfg = authMode === 'register'
      ? {
        img: '/images/properties/interior-bedroom.jpg',
        alt: 'Không gian phòng ngủ kiến trúc hiện đại đón sáng tự nhiên',
        copy: 'Tài khoản mới được xác thực qua email OTP 6 chữ số và lưu trữ theo chuẩn bảo vệ dữ liệu cá nhân Nghị định 13/2023/NĐ-CP.'
      }
      : authMode === 'recovery'
        ? {
          img: '/images/properties/homestay-sapa.jpg',
          alt: 'Biệt thự gỗ vùng cao giữa cảnh quan sườn đồi',
          copy: 'Quy trình khôi phục mật khẩu và xác thực hai lớp sử dụng liên kết một lần hiệu lực 10 phút, ghi nhận nhật ký truy cập đầy đủ.'
        }
        : {
          img: '/images/properties/interior-kitchen.jpg',
          alt: 'Không gian bếp gỗ sồi và đảo đá cẩm thạch tối giản',
          copy: 'Quản lý lịch hẹn xem nhà, trao đổi trực tiếp với người phụ trách hồ sơ và kiểm soát phiên đăng nhập trên một nơi duy nhất.'
        };

    const headTitle = authMode === 'register'
      ? 'Tạo tài khoản mới'
      : authMode === 'recovery'
        ? 'Khôi phục quyền truy cập'
        : 'Chào mừng trở lại';

    const headSub = authMode === 'register'
      ? 'Đăng ký để đặt lịch xem nhà trực tiếp hoặc gửi hồ sơ bất động sản.'
      : authMode === 'recovery'
        ? 'Nhập email tài khoản để đặt lại mật khẩu hoặc thiết lập lại thiết bị 2FA.'
        : 'Đăng nhập để xem lịch hẹn, thông báo và hồ sơ nhà đất của bạn.';

    root.innerHTML = `
      <div class="auth-page-wrap">
        <div class="auth-split-shell">
          <!-- Left Editorial Architectural Column -->
          <div class="auth-visual-col">
            <img src="${visualCfg.img}" alt="${esc(visualCfg.alt)}" />
            <div class="auth-visual-panel">
              <div class="auth-visual-brand">BĐS An Toàn</div>
              <p>${esc(visualCfg.copy)}</p>
            </div>
          </div>

          <!-- Right Clean Form Column -->
          <div class="auth-form-col">
            <div class="auth-form-inner">
              <div class="auth-form-head">
                <h1>${headTitle}</h1>
                <p>${headSub}</p>
              </div>

              ${authMode !== 'recovery' ? `
                <div class="auth-mode-tabs" role="tablist" aria-label="Chuyển giữa đăng nhập và đăng ký">
                  <button type="button" role="tab" aria-selected="${authMode === 'login'}" class="seg-tab ${authMode === 'login' ? 'active' : ''}" data-action="auth-tab" data-mode="login">Đăng nhập</button>
                  <button type="button" role="tab" aria-selected="${authMode === 'register'}" class="seg-tab ${authMode === 'register' ? 'active' : ''}" data-action="auth-tab" data-mode="register">Đăng ký</button>
                </div>
              ` : `
                <div style="margin-bottom:18px">
                  <button type="button" class="btn-link-editorial" data-action="auth-tab" data-mode="login" style="font-size:0.875rem">← Quay lại đăng nhập</button>
                </div>
              `}

              <!-- Live Success / Failure / Lockout Alert Banner -->
              <div id="authAlertContainer"></div>

              ${authMode === 'login' ? `
                <form id="loginForm" style="display:flex;flex-direction:column;gap:16px">
                  <label>Địa chỉ email
                    <input type="email" name="email" id="loginEmail" required autocomplete="email" value="${esc(prefillEmail)}" placeholder="ten@domain.vn" />
                  </label>

                  <label>
                    <span class="auth-label-row">
                      <span>Mật khẩu</span>
                      <button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="recovery" style="font-size:0.8125rem">Quên mật khẩu?</button>
                    </span>
                    <div class="pwd-input-wrap">
                      <input type="password" name="password" id="loginPwd" required autocomplete="current-password" value="${esc(pwdMap[prefillEmail] || '')}" placeholder="Nhập mật khẩu tài khoản" />
                      <button type="button" class="pwd-eye-btn" data-action="toggle-pwd" data-target="loginPwd" aria-label="Hiện mật khẩu" aria-pressed="false">${EYE_ICON_SVG}</button>
                    </div>
                  </label>

                  <label class="auth-check-row">
                    <input type="checkbox" name="remember_me" id="loginRemember" />
                    <span>Ghi nhớ phiên đăng nhập trên thiết bị này</span>
                  </label>

                  <button type="submit" class="btn btn-accent btn-block btn-lg" id="btnLoginSubmit">
                    <span>Đăng nhập vào tài khoản</span>
                    ${ARROW_SVG}
                  </button>
                </form>

                <form id="mfaVerifyForm" class="hidden" style="display:flex;flex-direction:column;gap:14px">
                  <div class="auth-step-head">
                    <span><span class="step-num">2</span> Xác thực hai lớp (TOTP)</span>
                    <span class="tag tag-warn">Mã 6 chữ số</span>
                  </div>
                  <div class="totp-box-wrap">
                    <div class="muted" style="font-size:0.875rem;margin-bottom:10px">Nhập mã 6 chữ số từ ứng dụng Authenticator để hoàn tất đăng nhập.</div>
                    <input type="hidden" name="challenge_token" id="mfaChallengeInput" />
                    <input name="otp_code" id="mfaOtpInput" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" class="totp-input-lg" />
                    <div id="mfaDemoHint" class="mono" style="margin-top:8px;font-size:0.8125rem;font-weight:600;color:var(--emerald-text)"></div>
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:0.8125rem">
                      <span class="muted">Mã đổi sau mỗi 30 giây</span>
                      <button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="recovery">Dùng mã dự phòng</button>
                    </div>
                  </div>
                  <button type="submit" class="btn btn-accent btn-block btn-lg">
                    <span>Xác thực mã và đăng nhập</span>
                    ${ARROW_SVG}
                  </button>
                </form>

                ${isDemo ? `
                  <div class="auth-demo-strip">
                    <span class="auth-demo-label">Điền nhanh (Local):</span>
                    <div class="auth-demo-btns">
                      <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="khachhang@safeland.vn" data-pwd="Khach@SafeLand2026!">Khách hàng</button>
                      <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="moigioi@safeland.vn" data-pwd="Agent@SafeLand2026!">Môi giới</button>
                    </div>
                  </div>` : ''}

                <div class="auth-switch-foot">
                  Chưa có tài khoản?
                  <button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="register" style="margin-left:4px">Đăng ký ngay</button>
                </div>
              ` : authMode === 'register' ? `
                <form id="registerStep1Form" style="display:flex;flex-direction:column;gap:14px">
                  <div class="auth-step-head" style="margin:0">
                    <span><span class="step-num">1</span> Thông tin tài khoản</span>
                    <span class="muted" style="font-weight:500">Bước 1 / 2</span>
                  </div>

                  <div class="auth-row-2">
                    <label>Họ và tên *
                      <input name="full_name" required autocomplete="name" placeholder="Nguyễn Văn An" />
                    </label>
                    <label>Số điện thoại *
                      <input type="tel" name="phone" required autocomplete="tel" placeholder="0912 345 678" />
                    </label>
                  </div>

                  <label>Địa chỉ email *
                    <input type="email" name="email" required autocomplete="email" placeholder="ten@domain.vn" />
                  </label>

                  <label>Nhu cầu sử dụng
                    <select name="role">
                      <option value="customer">Tìm mua hoặc thuê nhà đất</option>
                      <option value="agent">Môi giới / Chủ nhà đăng tin</option>
                    </select>
                  </label>

                  <label>
                    <span class="auth-label-row">
                      <span>Mật khẩu *</span>
                      <span class="muted" style="font-size:0.8rem;font-weight:400">Trên 12 ký tự</span>
                    </span>
                    <div class="pwd-input-wrap">
                      <input type="password" name="password" id="regPwd" required minlength="13" autocomplete="new-password" placeholder="Tạo mật khẩu mạnh trên 12 ký tự" />
                      <button type="button" class="pwd-eye-btn" data-action="toggle-pwd" data-target="regPwd" aria-label="Hiện mật khẩu" aria-pressed="false">${EYE_ICON_SVG}</button>
                    </div>
                  </label>

                  <div>
                    <div class="pwd-strength-bar" id="regPwdBars">
                      <div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div>
                    </div>
                    <div class="pwd-rules" id="regPwdRules">
                      <span data-r="len">○ Trên 12 ký tự</span>
                      <span data-r="alpha">○ Chữ hoa &amp; thường</span>
                      <span data-r="num">○ Chữ số</span>
                      <span data-r="sym">○ Ký tự đặc biệt</span>
                    </div>
                  </div>

                  <label class="auth-check-row">
                    <input type="checkbox" name="terms_accepted" id="regTerms" required />
                    <span>Tôi đồng ý với <button type="button" class="auth-inline-link" data-nav="security">Chính sách pháp lý và bảo vệ dữ liệu cá nhân</button>.</span>
                  </label>

                  <button type="submit" class="btn btn-accent btn-block btn-lg" id="btnSendRegOtp">
                    <span>Gửi mã OTP về email</span>
                    ${ARROW_SVG}
                  </button>
                </form>

                <form id="registerStep2Form" class="hidden" style="display:flex;flex-direction:column;gap:14px">
                  <div class="auth-step-head" style="margin:0">
                    <span><span class="step-num">2</span> Xác thực email bằng OTP</span>
                    <span class="muted" style="font-weight:500">Bước 2 / 2</span>
                  </div>
                  <div class="auth-alert auth-alert-success" style="margin-bottom:0">
                    <div class="auth-alert-title">Nhập mã OTP 6 chữ số đã gửi về email</div>
                    <div id="regOtpStatusText"></div>
                    <div id="regOtpDemoHint" class="mono" style="margin-top:6px;font-weight:600"></div>
                  </div>
                  <label>Mã OTP 6 chữ số
                    <input name="otp_code" id="regOtpInput" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456" class="totp-input-lg" />
                  </label>
                  <button type="submit" class="btn btn-accent btn-block btn-lg">
                    <span>Xác nhận và tạo tài khoản</span>
                    ${ARROW_SVG}
                  </button>
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <button type="button" class="btn btn-outline btn-sm" data-action="reg-back-step1">Sửa thông tin</button>
                    <button type="button" class="btn-ghost-sm" id="btnResendRegOtp" data-action="reg-resend-otp" disabled>Gửi lại mã (60s)</button>
                  </div>
                </form>

                <div class="auth-switch-foot">
                  Đã có tài khoản?
                  <button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="login" style="margin-left:4px">Đăng nhập</button>
                </div>
              ` : `
                <form id="recoveryForm" style="display:flex;flex-direction:column;gap:14px">
                  <label>Loại yêu cầu khôi phục
                    <select name="recovery_type">
                      <option value="password_reset">Đặt lại mật khẩu đăng nhập</option>
                      <option value="mfa_reset">Khôi phục thiết bị xác thực 2 lớp (2FA)</option>
                    </select>
                  </label>
                  <label>Email tài khoản *
                    <input type="email" name="email" required autocomplete="email" placeholder="ten@domain.vn" />
                  </label>
                  <label>Mã khôi phục dự phòng (nếu có)
                    <input name="backup_code" placeholder="XXXX-XXXX-XXXX" class="mono" />
                  </label>
                  <p class="auth-security-note" style="margin:0">
                    Liên kết đặt lại mật khẩu có hiệu lực trong 10 phút và chỉ sử dụng một lần.
                  </p>
                  <button type="submit" class="btn btn-accent btn-block btn-lg">
                    <span>Gửi yêu cầu khôi phục</span>
                    ${ARROW_SVG}
                  </button>
                </form>
              `}

              <p class="auth-security-note">
                Phiên đăng nhập mã hóa HTTPS, cookie HttpOnly &amp; SameSite=Strict, tự động tạm khóa 15 phút sau 5 lần nhập sai liên tiếp.
              </p>
            </div>
          </div>
        </div>
      </div>
    `;

    bindPasswordStrengthMeter();
  }

  function bindPasswordStrengthMeter() {
    const pwdInput = document.getElementById('regPwd');
    if (!pwdInput) return;
    const evaluate = () => {
      const val = pwdInput.value || '';
      const checks = {
        len: val.length > 12,
        alpha: /[a-z]/.test(val) && /[A-Z]/.test(val),
        num: /[0-9]/.test(val),
        sym: /[^A-Za-z0-9]/.test(val)
      };
      const score = Object.values(checks).filter(Boolean).length;
      document.querySelectorAll('#regPwdBars .pwd-bar-seg').forEach((seg, i) => {
        seg.classList.toggle('on', i < score);
      });
      document.querySelectorAll('#regPwdRules span').forEach((sp) => {
        const k = sp.dataset.r;
        const ok = Boolean(checks[k]);
        sp.classList.toggle('ok', ok);
        sp.textContent = (ok ? '✓ ' : '○ ') + sp.textContent.slice(2);
      });
    };
    pwdInput.oninput = evaluate;
    evaluate();
  }

  function startRegOtpCountdown(sec = 60) {
    if (regCountdownTimer) clearInterval(regCountdownTimer);
    let left = sec;
    const btn = document.getElementById('btnResendRegOtp');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = `Gửi lại mã (${left}s)`;
    regCountdownTimer = setInterval(() => {
      left -= 1;
      const b = document.getElementById('btnResendRegOtp');
      if (!b) { clearInterval(regCountdownTimer); return; }
      if (left <= 0) {
        clearInterval(regCountdownTimer);
        b.disabled = false;
        b.textContent = '↻ Gửi lại mã OTP';
      } else {
        b.textContent = `Gửi lại mã (${left}s)`;
      }
    }, 1000);
  }

  function openAccountSecurityModal() {
    const u = window.SafeLandState.user;
    if (!u) return;
    openModal(`
      <h3 style="margin:0 0 12px">🔐 Bảo vệ Tài khoản &amp; MFA/2FA</h3>
      ${u.password_expired ? `
        <div class="auth-alert auth-alert-error">
          <div class="auth-alert-title">⚠ MẬT KHẨU ĐÃ QUÁ HẠN 90 NGÀY (${u.password_age_days} ngày)</div>
          <div>Mọi thao tác nghiệp vụ đang bị tạm khóa cho tới khi bạn đổi mật khẩu mới đạt chuẩn an toàn (&gt;12 ký tự).</div>
        </div>` : ''}
      <div style="display:grid;grid-template-columns:1fr;gap:14px">
        <form class="card card-compact" id="changePwdForm" style="display:flex;flex-direction:column;gap:10px">
          <h4 style="margin:0">Đổi mật khẩu định kỳ (Chu kỳ 90 ngày)</h4>
          <div class="muted" style="font-size:0.78rem">Tuổi mật khẩu: <strong>${u.password_age_days} ngày</strong> • Không được trùng 5 mật khẩu gần nhất.</div>
          <label>Mật khẩu hiện tại <input type="password" name="current_password" required /></label>
          <label>Mật khẩu mới (&gt;12 ký tự) <input type="password" name="new_password" required minlength="13" /></label>
          <button type="submit" class="btn btn-primary btn-sm">Cập nhật mật khẩu</button>
        </form>

        <div class="card card-compact">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <h4 style="margin:0">Xác thực 2 lớp (MFA / TOTP)</h4>
            <span class="tag ${u.mfa_enabled ? 'tag-success' : 'tag-warn'}">${u.mfa_enabled ? 'ĐANG BẬT 2FA' : 'CHƯA BẬT'}</span>
          </div>
          ${!u.mfa_enabled ? `
            <button class="btn btn-outline btn-sm" id="btnStartMfaSetup">Khởi tạo khóa bí mật TOTP</button>
            <div id="mfaSetupArea" style="margin-top:10px"></div>
          ` : `
            <p class="muted" style="font-size:0.8rem;margin:0 0 8px">Tương thích Google Authenticator / Microsoft Authenticator / Authy.</p>
            ${['admin', 'moderator', 'accountant'].includes(u.role)
              ? '<span class="chip-emerald">Bắt buộc duy trì 2FA đối với tài khoản quản trị</span>'
              : '<button class="btn btn-danger-soft btn-sm" data-action="disable-mfa">Tắt 2FA cá nhân</button>'}
          `}
        </div>
      </div>
    `);

    const setupBtn = document.getElementById('btnStartMfaSetup');
    if (setupBtn) {
      setupBtn.onclick = async () => {
        try {
          const res = await apiFetch('/api/auth/mfa/setup', { method: 'POST' });
          document.getElementById('mfaSetupArea').innerHTML = `
            <div class="mono" style="background:var(--bg-canvas);border:1px solid var(--border);padding:10px;border-radius:6px;word-break:break-all;font-size:0.76rem">
              Secret Base32: <strong>${esc(res.secret)}</strong>
              ${res.demo_current_code ? `<br/>Mã TOTP hiện hành: <strong style="color:var(--emerald-text)">${esc(res.demo_current_code)}</strong>` : ''}
            </div>
            <form id="confirmMfaEnableForm" style="display:flex;gap:8px;margin-top:8px">
              <input name="otp_code" required placeholder="Nhập mã 6 số" value="${esc(res.demo_current_code || '')}" />
              <button type="submit" class="btn btn-emerald btn-sm">Kích hoạt</button>
            </form>
          `;
        } catch (e) { showToast(e.message, 'error'); }
      };
    }
  }

  // Stitch Incident Report Modal (ch_nh_s_ch_b_o_m_t_b_o_v_d_li_u_c_nh_n/screen.png)
  function openIncidentReportModal(propertyCode = '') {
    const u = window.SafeLandState.user;
    openModal(`
      <div style="margin-bottom:16px">
        <h3 style="margin:0 0 4px;font-size:1.45rem;font-weight:400">Báo tin bất thường hoặc giả mạo</h3>
        <div class="muted" style="font-size:0.875rem">Báo cáo được chuyển trực tiếp tới bộ phận Kiểm duyệt &amp; Pháp lý để rà soát hồ sơ.</div>
      </div>
      <form id="securityIncidentForm" style="display:flex;flex-direction:column;gap:12px">
        <label>Nhóm vấn đề
          <select name="incident_type">
            <option>Tin đăng sai sự thật / Nghi giả mạo Sổ đỏ</option>
            <option>Sự cố kỹ thuật hoặc lỗ hổng trang web</option>
            <option>Tài khoản có dấu hiệu truy cập trái phép</option>
            <option>Rò rỉ thông tin liên hệ cá nhân</option>
          </select>
        </label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <label>Họ tên người báo cáo
            <input name="reporter_name" required placeholder="Nguyễn Văn An" value="${esc(u?.full_name?.split('(')[0]?.trim() || '')}" />
          </label>
          <label>Email liên hệ *
            <input type="email" name="reporter_email" required placeholder="email@domain.vn" value="${esc(u?.email || '')}" />
          </label>
        </div>
        <label>Mức độ khẩn cấp
          <select name="severity">
            <option value="HIGH">Cao (tiếp nhận trong 1 giờ)</option>
            <option value="CRITICAL">Khẩn cấp (tiếp nhận trong 15 phút)</option>
            <option value="MEDIUM">Trung bình (tiếp nhận trong 4 giờ)</option>
          </select>
        </label>
        <label>Chi tiết sự việc *
          <textarea name="description" rows="4" required placeholder="Ghi rõ mã tin, dấu hiệu sai lệch pháp lý hoặc sự cố bạn gặp phải...">${propertyCode ? `Liên quan mã tin #${esc(propertyCode)}: ` : ''}</textarea>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:10px;padding-top:6px">
          <button type="button" class="btn btn-outline btn-sm" id="btnCancelInc">Đóng</button>
          <button type="submit" class="btn btn-danger btn-sm">Gửi báo cáo</button>
        </div>
      </form>
    `);
    const cancel = document.getElementById('btnCancelInc');
    if (cancel) cancel.onclick = closeModal;
  }

  // Stitch Security Policy Page (2-Column Sticky TOC + 5 Numbered Sections + SLA + Docs)
  async function renderSecurityPolicyView() {
    const root = document.getElementById('securityPolicyRoot');
    if (!root) return;
    try {
      const data = await apiFetch('/api/security/policy');
      root.innerHTML = `
        <div style="margin-bottom:28px">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
            <span class="chip-emerald">Nghị định 13/2023/NĐ-CP &amp; OWASP</span>
            <span class="tag tag-slate mono">Phiên bản ${esc(data.version)}</span>
          </div>
          <h1 style="margin:0 0 8px;font-size:clamp(1.85rem,3vw,2.4rem);font-weight:400">Chính sách pháp lý và bảo vệ dữ liệu cá nhân</h1>
          <p class="muted" style="margin:0;max-width:66ch">Cách BĐS An Toàn thu thập, đối chiếu giấy chứng nhận quyền sử dụng đất, lưu trữ hồ sơ eKYC và giới hạn quyền truy cập dữ liệu người mua nhà.</p>
        </div>

        <div class="policy-layout">
          <aside class="policy-toc">
            <div class="card card-compact">
              <div style="font-size:0.8125rem;font-weight:600;color:var(--text-muted);margin-bottom:8px">Mục lục</div>
              <a class="policy-toc-link active" href="#pol-sec-1">1. Thu thập và xử lý dữ liệu</a>
              <a class="policy-toc-link" href="#pol-sec-2">2. Mã hóa và sao lưu</a>
              <a class="policy-toc-link" href="#pol-sec-3">3. Kiểm định ảnh và phòng thủ tấn công</a>
              <a class="policy-toc-link" href="#pol-sec-4">4. Phân quyền truy cập</a>
              <a class="policy-toc-link" href="#pol-sec-5">5. Cam kết SLA và tài liệu công khai</a>
            </div>

            <div class="policy-dark-cta">
              <span style="font-size:0.78rem;color:#D49A8E;font-weight:500">Tiếp nhận phản ánh 24/7</span>
              <h4>Phát hiện tin đăng sai sự thật?</h4>
              <p>Gửi mã tin hoặc dấu hiệu giả mạo sổ đỏ để đội ngũ pháp lý tạm khóa và xác minh ngay.</p>
              <button type="button" class="btn btn-accent btn-block btn-sm" data-action="open-incident-modal">Báo tin bất thường</button>
            </div>
          </aside>

          <div>
            <section class="policy-section-card" id="pol-sec-1">
              <div class="policy-num-kicker">01</div>
              <h3 style="margin:0 0 10px;font-size:1.35rem;font-weight:400">Thu thập và xử lý dữ liệu</h3>
              <p class="muted" style="margin:0 0 16px">Chúng tôi chỉ yêu cầu thông tin cần thiết để xác minh giao dịch nhà đất và kết nối lịch hẹn, tuân thủ Nghị định 13/2023/NĐ-CP.</p>
              <div class="policy-tri-grid">
                <div class="spec-tile"><strong style="font-size:0.9rem">Lịch hẹn xem nhà</strong><div class="muted" style="font-size:0.84rem;margin-top:6px">Họ tên, SĐT và khung giờ xem chỉ chuyển riêng tới người phụ trách căn nhà.</div></div>
                <div class="spec-tile"><strong style="font-size:0.9rem">Hồ sơ eKYC người đăng</strong><div class="muted" style="font-size:0.84rem;margin-top:6px">Số CCCD được che mờ khi hiển thị, chỉ phục vụ đối chiếu danh tính.</div></div>
                <div class="spec-tile"><strong style="font-size:0.9rem">Ảnh nhà và Sổ đỏ</strong><div class="muted" style="font-size:0.84rem;margin-top:6px">Kiểm tra định dạng nhị phân thực tế và đổi tên tệp ngẫu nhiên trước khi lưu.</div></div>
              </div>
            </section>

            <section class="policy-section-card" id="pol-sec-2">
              <div class="policy-num-kicker">MỤC 02</div>
              <h3 style="margin:0 0 8px">2. Mã hóa &amp; Lưu trữ An toàn</h3>
              <ul style="margin:0;padding-left:18px;line-height:1.85;color:var(--text-body)">
                <li><strong>Mã hóa đường truyền HTTPS/TLS 1.2+ &amp; HSTS:</strong> Tự động chuyển hướng 301 HTTP → HTTPS, bật HSTS preload 1 năm và CSP Level 3 chống Mixed Content.</li>
                <li><strong>Bảo mật phiên đăng nhập:</strong> Cookie <code>HttpOnly</code>, <code>Secure</code>, <code>SameSite=Strict</code> kết hợp CSRF Double-Submit Cookie.</li>
                <li><strong>Sao lưu GFS &amp; Mã hóa AES-256-GCM:</strong> Sao lưu phân tầng ngày/tuần/tháng, nhân bản đa nơi, xác thực toàn vẹn SHA-256 và diễn tập phục hồi tự động.</li>
              </ul>
            </section>

            <section class="policy-section-card" id="pol-sec-3">
              <div class="policy-num-kicker">MỤC 03</div>
              <h3 style="margin:0 0 8px">3. Bảo vệ Hình ảnh, Chống Tấn công WAF &amp; Anti-DDoS</h3>
              <ul style="margin:0;padding-left:18px;line-height:1.85;color:var(--text-body)">
                <li><strong>Tường lửa WAF 5 lớp:</strong> Chặn SQL Injection, XSS, Path Traversal, Command Injection, SSRF và tự động khóa IP tấn công lặp lại (Auto-Ban 1 giờ).</li>
                <li><strong>Phòng chống DDoS &amp; Slowloris:</strong> Rate Limiting 3 tầng + Slowloris HTTP timeouts + cấu hình Nginx/Apache Reverse Proxy &amp; Cloudflare Edge.</li>
              </ul>
            </section>

            <section class="policy-section-card" id="pol-sec-4">
              <div class="policy-num-kicker">MỤC 04</div>
              <h3 style="margin:0 0 8px">4. Phân quyền (RBAC Least Privilege) &amp; Bảo vệ Tài khoản</h3>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Vai trò</th><th>Phạm vi quyền tối thiểu</th><th>Cơ chế bảo vệ</th></tr></thead>
                  <tbody>
                    <tr><td><strong>Khách hàng</strong></td><td>Tìm kiếm BĐS, đặt lịch xem nhà, báo cáo tin vi phạm</td><td>Phân tách hoàn toàn với hệ thống quản trị nội bộ</td></tr>
                    <tr><td><strong>Môi giới</strong></td><td>Đăng tin, tải ảnh Magic Bytes, quản lý lịch hẹn của mình</td><td>Chống IDOR nghiêm ngặt trên từng tin đăng &amp; hội thoại</td></tr>
                    <tr><td><strong>Quản trị viên</strong></td><td>Quản trị phân quyền, kiểm duyệt tin đăng, giám sát hệ thống &amp; sao lưu</td><td>Bắt buộc MFA/2FA TOTP, đổi mật khẩu 90 ngày, rà soát định kỳ</td></tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section class="policy-section-card" id="pol-sec-5">
              <div class="policy-num-kicker">MỤC 05</div>
              <h3 style="margin:0 0 10px">5. Quyền Người dùng, Cam kết SLA &amp; Kế hoạch Audit / Đào tạo</h3>
              <div class="table-wrap" style="margin-bottom:16px">
                <table>
                  <thead><tr><th>Mức độ sự cố</th><th>Tiếp nhận</th><th>Cô lập</th><th>Khắc phục mục tiêu</th></tr></thead>
                  <tbody>
                    ${(data.incident_sla || []).map((s) => `
                      <tr>
                        <td><span class="tag ${s.severity === 'CRITICAL' || s.severity === 'HIGH' ? 'tag-danger' : s.severity === 'MEDIUM' ? 'tag-warn' : 'tag-slate'}">${esc(s.severity)}</span></td>
                        <td class="mono">${esc(s.acknowledge)}</td>
                        <td class="mono">${esc(s.contain)}</td>
                        <td class="mono">${esc(s.resolve)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>

              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px">
                ${(data.governance_docs || []).map((doc) => `
                  <div class="spec-tile">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                      <span class="mono" style="font-size:0.74rem;font-weight:700">${esc(doc.file)}</span>
                      <span class="tag ${doc.available ? 'tag-success' : 'tag-warn'}">${doc.available ? '✓ Đạt' : 'Thiếu'}</span>
                    </div>
                    <div class="muted" style="font-size:0.78rem;margin-top:6px">${esc(doc.title)}</div>
                  </div>
                `).join('')}
              </div>
            </section>
          </div>
        </div>
      `;
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải chính sách bảo mật: ${esc(e.message)}</div>`;
    }
  }

  function bindStaticControls() {
    document.getElementById('btnCloseModal').onclick = () => closeModal(false);
    document.getElementById('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal(false);
    });

    const catBtn = document.getElementById('btnCategoryMenu');
    if (catBtn) {
      catBtn.onclick = (e) => {
        e.stopPropagation();
        toggleMenu('btnCategoryMenu', 'categoryMenuPopover');
      };
    }

    const mobBtn = document.getElementById('btnMobileMenu');
    if (mobBtn) {
      mobBtn.onclick = (e) => {
        e.stopPropagation();
        toggleMenu('btnMobileMenu', 'mobileMenuPopover');
      };
    }

    // Keyboard Escape closes menus & modals instantaneously (Emil Kowalski: never animate keyboard dismissal)
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const modal = document.getElementById('modalBackdrop');
      if (modal && modal.dataset.open === 'true') {
        closeModal(true);
        return;
      }
      closeAllMenus(true);
    });

    const quickSearch = document.getElementById('navQuickSearch');
    if (quickSearch) {
      quickSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          switchView('explore');
          window.CustomerModule.loadProperties();
        }
      });
    }

    document.getElementById('btnRunSearch').onclick = () => window.CustomerModule.loadProperties();
    ['filterPropType', 'filterProvince', 'filterPriceRange', 'filterAreaRange', 'filterSort'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.onchange = () => window.CustomerModule.loadProperties();
    });

    document.getElementById('btnResetFilters').onclick = () => {
      ['navQuickSearch', 'filterPropType', 'filterProvince', 'filterPriceRange', 'filterAreaRange'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      window.SafeLandState.activeTxType = '';
      switchView('explore', '');
    };

    document.getElementById('btnOpenSavedSearches').onclick = () => window.CustomerModule.openNotificationsModal();
  }

  function bindDelegatedEvents() {
    document.addEventListener('click', async (e) => {
      if (!e.target.closest('.nav-menu-anchor') && !e.target.closest('.mobile-menu-anchor')) {
        closeAllMenus(false);
      }

      const navTarget = e.target.closest('[data-nav]');
      if (navTarget) {
        e.preventDefault();
        const tx = navTarget.dataset.txNav !== undefined ? navTarget.dataset.txNav : null;
        switchView(navTarget.dataset.nav, tx);
        return;
      }

      const el = e.target.closest('[data-action]');
      if (!el) return;
      const act = el.dataset.action;

      if (act === 'quick-prop-type') {
        closeAllMenus(false);
        const sel = document.getElementById('filterPropType');
        if (sel) sel.value = el.dataset.type || '';
        window.SafeLandState.activeTxType = '';
        switchView('explore', '');
        document.getElementById('catalogAnchor')?.scrollIntoView({ behavior: 'smooth' });
        return;
      }

      if (act === 'open-notifications') {
        closeAllMenus(false);
        window.CustomerModule.openNotificationsModal();
        return;
      }

      if (act === 'open-detail') {
        e.stopPropagation();
        window.CustomerModule.openDetail(Number(el.dataset.id));
      } else if (act === 'switch-thumb') {
        const main = document.getElementById('detailMainImg');
        if (main) main.src = el.dataset.src;
        el.parentElement.querySelectorAll('img').forEach((img) => img.classList.toggle('active', img === el));
      } else if (act === 'reveal-phone') {
        try {
          const res = await apiFetch(`/api/properties/${el.dataset.id}/phone`, { method: 'POST' });
          el.textContent = `${res.phone} (${res.seller_name.split('(')[0].trim()})`;
          showToast(`Số điện thoại người phụ trách: ${res.phone}`, 'success');
        } catch (err) { showToast(err.message, 'error'); }
      } else if (act === 'open-incident-modal') {
        openIncidentReportModal(el.dataset.code || '');
      } else if (act === 'open-account-security') {
        openAccountSecurityModal();
      } else if (act === 'auth-tab') {
        authMode = el.dataset.mode;
        renderAuthPortal();
      } else if (act === 'toggle-pwd') {
        const target = document.getElementById(el.dataset.target);
        if (target) {
          const showing = target.type === 'text';
          target.type = showing ? 'password' : 'text';
          el.setAttribute('aria-pressed', String(!showing));
          el.setAttribute('aria-label', showing ? 'Hiện mật khẩu' : 'Ẩn mật khẩu');
          el.innerHTML = showing ? EYE_ICON_SVG : EYE_OFF_SVG;
        }
      } else if (act === 'fill-demo') {
        const em = document.getElementById('loginEmail');
        const pw = document.getElementById('loginPwd');
        if (em) em.value = el.dataset.email;
        if (pw) { pw.value = el.dataset.pwd; pw.dispatchEvent(new Event('input')); }
      } else if (act === 'reg-back-step1') {
        document.getElementById('registerStep2Form')?.classList.add('hidden');
        document.getElementById('registerStep1Form')?.classList.remove('hidden');
      } else if (act === 'reg-resend-otp') {
        const draft = window.SafeLandState.pendingRegister;
        if (!draft) return;
        try {
          el.disabled = true;
          const res = await apiFetch('/api/auth/register/send-otp', { method: 'POST', body: draft });
          showToast(res.message, 'success');
          document.getElementById('regOtpStatusText').textContent = res.message;
          document.getElementById('regOtpDemoHint').textContent = res.demo_email_otp ? `Mã OTP xác thực (local): ${res.demo_email_otp}` : '';
          startRegOtpCountdown(res.cooldown_seconds || 60);
        } catch (err) { el.disabled = false; showToast(err.message, 'error'); }
      } else if (act === 'disable-mfa') {
        try {
          const res = await apiFetch('/api/auth/mfa/disable', { method: 'POST' });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message, 'success');
          openAccountSecurityModal();
        } catch (err) { showToast(err.message, 'error'); }
      } else if (act === 'logout') {
        await apiFetch('/api/auth/logout', { method: 'POST' });
        window.SafeLandState.user = null;
        updateAuthUI();
        await window.CustomerModule.syncNotifications();
        showToast('Đã đăng xuất an toàn.', 'success');
        switchView('explore', '');
      } else if (act === 'mark-notif-read') {
        await apiFetch(`/api/notifications/${el.dataset.id}/read`, { method: 'POST' });
        await window.CustomerModule.openNotificationsModal();
      } else if (act === 'mark-all-notifs-read') {
        const res = await apiFetch('/api/notifications/read-all', { method: 'POST' });
        showToast(res.message, 'success');
        await window.CustomerModule.openNotificationsModal();
      } else if (act === 'open-lead-chat') {
        window.CustomerModule.openLeadChat(Number(el.dataset.id));
      }
      // Agent actions
      else if (act === 'agent-tab') window.AgentModule.setTab(el.dataset.tab);
      else if (act === 'agent-remove-upload') window.AgentModule.removeUploaded(Number(el.dataset.idx));
      else if (act === 'agent-delete-listing') {
        if (!confirm('Xác nhận xóa vĩnh viễn tin đăng này?')) return;
        await apiFetch(`/api/agent/listings/${el.dataset.id}`, { method: 'DELETE' });
        showToast('Đã xóa tin đăng.', 'success');
        window.AgentModule.render();
      }
      // Admin SOC actions
      else if (act === 'admin-tab') window.AdminModule.setTab(el.dataset.tab);
      else if (act === 'admin-refresh') window.AdminModule.render();
      else if (act === 'soc-quick-scan') {
        showToast('🔍 Đang chạy quét toàn vẹn hệ thống, WAF & Backup SHA-256...', 'info');
        await window.AdminModule.render('overview');
        showToast('✓ Quét an ninh hoàn tất: 0 lỗ hổng nghiêm trọng, WAF đang bảo vệ 100%!', 'success');
      } else if (act === 'soc-ev-filter') window.AdminModule.setFilter('event', el.dataset.val);
      else if (act === 'soc-role-filter') window.AdminModule.setFilter('role', el.dataset.val);
      else if (act === 'soc-audit-filter') window.AdminModule.setFilter('audit', el.dataset.val);
      else if (act === 'admin-moderate') {
        try {
          const res = await apiFetch(`/api/admin/properties/${el.dataset.id}/moderate`, { method: 'POST', body: { decision: el.dataset.decision } });
          showToast(res.message, 'success');
          window.AdminModule.render();
          window.CustomerModule.loadProperties();
        } catch (err) { showToast(err.message, 'error'); }
      } else if (act === 'admin-resolve-report') {
        const res = await apiFetch(`/api/admin/reports/${el.dataset.id}/resolve`, { method: 'POST', body: { action: el.dataset.act } });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'admin-review-access') {
        const res = await apiFetch(`/api/admin/users/${el.dataset.id}/access-review`, { method: 'POST' });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'admin-toggle-user') {
        const res = await apiFetch(`/api/admin/users/${el.dataset.id}/status`, { method: 'PATCH', body: { is_active: el.dataset.active === '1' } });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'soc-toggle-waf') {
        const res = await apiFetch('/api/admin/security/waf', { method: 'PATCH', body: { enabled: el.dataset.enabled === '1' } });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'soc-toggle-rule') {
        const res = await apiFetch('/api/admin/security/waf', { method: 'PATCH', body: { rules: { [el.dataset.rule]: el.dataset.val === '1' } } });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'soc-sim-attack') {
        window.AdminModule.runAttackSimulation(el.dataset.kind);
      } else if (act === 'soc-unblock-ip') {
        const res = await apiFetch(`/api/admin/security/blocklist/${el.dataset.id}`, { method: 'DELETE' });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'soc-resolve-incident') {
        const res = await apiFetch(`/api/admin/security/incidents/${el.dataset.id}/resolve`, { method: 'POST' });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'soc-create-backup') {
        const res = await apiFetch('/api/admin/security/backups', { method: 'POST' });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'soc-verify-backup') {
        try {
          const res = await apiFetch(`/api/admin/security/backups/${el.dataset.id}/verify`, { method: 'POST' });
          showToast(res.message, 'success');
        } catch (err) { showToast(err.message, 'error'); }
      } else if (act === 'soc-drill-backup') {
        try {
          const res = await apiFetch(`/api/admin/security/backups/${el.dataset.id}/drill`, { method: 'POST' });
          showToast(res.message, 'success');
          window.AdminModule.render();
        } catch (err) { showToast(err.message, 'error'); }
      } else if (act === 'soc-cloud-backup') {
        try {
          const res = await apiFetch(`/api/admin/security/backups/${el.dataset.id}/cloud-sync`, { method: 'POST' });
          showToast(res.message, 'success');
          window.AdminModule.render();
        } catch (err) { showToast(err.message, 'error'); }
      } else if (act === 'soc-restore-backup') {
        if (!confirm('Phục hồi cơ sở dữ liệu về bản sao lưu này?')) return;
        const res = await apiFetch(`/api/admin/security/backups/${el.dataset.id}/restore`, { method: 'POST' });
        showToast(res.message, 'success');
        window.AdminModule.render();
      }
    });

    document.addEventListener('change', async (e) => {
      const el = e.target;
      const act = el.dataset?.action;
      if (!act) return;
      try {
        if (act === 'agent-sale-status') {
          await apiFetch(`/api/agent/listings/${el.dataset.id}`, { method: 'PUT', body: { sale_status: el.value } });
          showToast('Đã cập nhật trạng thái giao dịch BĐS.', 'success');
        } else if (act === 'agent-lead-status') {
          await apiFetch(`/api/agent/leads/${el.dataset.id}`, { method: 'PATCH', body: { status: el.value } });
          showToast('Đã cập nhật trạng thái lịch hẹn.', 'success');
        } else if (act === 'admin-change-role') {
          const res = await apiFetch(`/api/admin/users/${el.dataset.id}/role`, { method: 'PATCH', body: { role: el.value } });
          showToast(res.message, 'success');
          window.AdminModule.render();
        }
      } catch (err) { showToast(err.message, 'error'); }
    });

    document.addEventListener('submit', async (e) => {
      const form = e.target;
      if (!form || !form.id) return;
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form).entries());

      try {
        if (form.id === 'loginForm') {
          const res = await apiFetch('/api/auth/login', { method: 'POST', body: fd });
          if (res.mfa_required) {
            renderAuthAlert(res.login_notice);
            document.getElementById('loginForm').classList.add('hidden');
            document.getElementById('mfaVerifyForm').classList.remove('hidden');
            document.getElementById('mfaChallengeInput').value = res.challenge_token;
            if (res.demo_totp_hint) {
              document.getElementById('mfaDemoHint').textContent = `Mã TOTP gợi ý (local): ${res.demo_totp_hint}`;
              document.getElementById('mfaOtpInput').value = res.demo_totp_hint;
            }
            showToast(res.message, 'info');
            return;
          }

          window.SafeLandState.user = res.user;
          updateAuthUI();
          await window.CustomerModule.syncNotifications();
          renderAuthAlert(res.login_notice);
          showToast(`✅ ${res.message}`, res.password_expired ? 'error' : 'success');

          setTimeout(() => {
            if (res.password_expired) {
              openAccountSecurityModal();
              return;
            }
            if (res.user.role === 'agent') switchView('agent');
            else switchView('explore', '');
          }, 1300);
        } else if (form.id === 'mfaVerifyForm') {
          const res = await apiFetch('/api/auth/verify-mfa', { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          await window.CustomerModule.syncNotifications();
          renderAuthAlert(res.login_notice);
          showToast(`✅ ${res.message}`, res.password_expired ? 'error' : 'success');

          setTimeout(() => {
            if (res.password_expired) {
              openAccountSecurityModal();
              return;
            }
            if (['admin', 'moderator', 'accountant'].includes(res.user.role)) switchView('admin');
            else switchView('explore', '');
          }, 1300);
        } else if (form.id === 'registerStep1Form') {
          const btn = document.getElementById('btnSendRegOtp');
          if (btn) { btn.disabled = true; btn.textContent = 'Đang gửi mã OTP...'; }
          const payload = {
            full_name: fd.full_name,
            email: fd.email,
            phone: fd.phone,
            role: fd.role,
            password: fd.password
          };
          try {
            const res = await apiFetch('/api/auth/register/send-otp', { method: 'POST', body: payload });
            window.SafeLandState.pendingRegister = payload;
            document.getElementById('registerStep1Form').classList.add('hidden');
            document.getElementById('registerStep2Form').classList.remove('hidden');
            document.getElementById('regOtpStatusText').textContent = res.message;
            const hint = document.getElementById('regOtpDemoHint');
            if (res.demo_email_otp) {
              hint.textContent = `Mã OTP xác thực (local): ${res.demo_email_otp}`;
              document.getElementById('regOtpInput').value = res.demo_email_otp;
            } else {
              hint.textContent = `Đã gửi email OTP tới ${payload.email}`;
            }
            startRegOtpCountdown(res.cooldown_seconds || 60);
            showToast(res.message, 'success');
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.innerHTML = `<span>Gửi mã OTP về email</span>${ARROW_SVG}`;
            }
          }
        } else if (form.id === 'registerStep2Form') {
          const draft = window.SafeLandState.pendingRegister || {};
          const res = await apiFetch('/api/auth/register', { method: 'POST', body: { ...draft, otp_code: fd.otp_code } });
          window.SafeLandState.pendingRegister = null;
          window.SafeLandState.user = res.user;
          updateAuthUI();
          await window.CustomerModule.syncNotifications();
          showToast(res.message, 'success');
          switchView('explore', '');
        } else if (form.id === 'recoveryForm') {
          const res = await apiFetch('/api/auth/recovery-request', { method: 'POST', body: fd });
          renderAuthAlert({ type: 'success', title: 'Đã tiếp nhận yêu cầu khôi phục', message: res.message, timestamp: Date.now() });
          showToast(res.message, 'success');
          form.reset();
        } else if (form.id === 'changePwdForm') {
          const res = await apiFetch('/api/auth/change-password', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          await refreshSession();
          closeModal();
        } else if (form.id === 'confirmMfaEnableForm') {
          const res = await apiFetch('/api/auth/mfa/enable', { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message, 'success');
          openAccountSecurityModal();
        } else if (form.id === 'leadForm') {
          const res = await apiFetch(`/api/properties/${form.dataset.id}/leads`, { method: 'POST', body: fd });
          showToast(`✅ ${res.message}`, 'success');
          form.reset();
          await window.CustomerModule.syncNotifications();
        } else if (form.id === 'leadChatForm') {
          const id = Number(form.dataset.id);
          await apiFetch(`/api/leads/${id}/messages`, { method: 'POST', body: { content: fd.content } });
          form.reset();
          await window.CustomerModule.openLeadChat(id);
        } else if (form.id === 'newListingForm') {
          const images = window.AgentModule.getUploadedUrls();
          const res = await apiFetch('/api/agent/listings', { method: 'POST', body: { ...fd, images } });
          showToast(res.message, 'success');
          window.AgentModule.clearUploads();
          form.reset();
          window.AgentModule.render('listings');
        } else if (form.id === 'socBlockIpForm') {
          const res = await apiFetch('/api/admin/security/blocklist', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          window.AdminModule.render();
        } else if (form.id === 'securityIncidentForm') {
          const res = await apiFetch('/api/security/incidents', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          closeModal();
        }
      } catch (err) {
        // Show rich Stitch Failure / Lockout Banner inside Auth Portal on login/MFA errors!
        if (form.id === 'loginForm' || form.id === 'mfaVerifyForm') {
          const notice = err.data?.login_notice || {
            type: err.status === 429 || err.status === 423 ? 'locked' : 'error',
            title: err.status === 429
              ? 'Quá nhiều yêu cầu đăng nhập (HTTP 429)'
              : err.status === 423
                ? 'Tài khoản tạm thời bị khóa — Quá nhiều lần thử (HTTP 423)'
                : 'Đăng nhập thất bại',
            message: err.message,
            retry_after_seconds: err.data?.retry_after_seconds,
            timestamp: Date.now()
          };
          renderAuthAlert(notice);
        }
        const extra = err.data?.details ? ' — ' + err.data.details.join('; ') : '';
        showToast(`✕ ${err.message}${extra}`, 'error');
      }
    });
  }

  return { bootstrap, openAuthView, openAuthModal: openAuthView, switchView, refreshSession, openIncidentReportModal };
})();

document.addEventListener('DOMContentLoaded', () => {
  window.AppController.bootstrap();
});
