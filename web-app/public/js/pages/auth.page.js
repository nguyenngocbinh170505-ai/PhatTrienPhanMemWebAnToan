/* ============================================================================
   Page 5: Architectural Split Auth Portal (/dang-nhap, /dang-ky, Khôi phục)
   Owner: web-app/public/js/pages/auth.page.js
   Responsibilities:
     - Login, MFA/2FA TOTP Verification, 2-Step Email OTP Registration
     - Password strength meter, lockout countdown, structured login_notice alerts
     - Account recovery request & interactive showcase carousel
   ============================================================================ */
'use strict';

window.AuthPage = (function () {
  const { esc, fmtDate, showToast, apiFetch } = window.SafeLandAPI;

  let lockoutInterval = null;
  let carouselInterval = null;
  let switchAnimTimer = null;
  let authMode = 'login';
  let activeResetToken = '';
  let activeSlide = 0;
  let regCountdownTimer = null;
  let bound = false;

  const SHOWCASE_SLIDES = [
    {
      badge: 'Chuẩn bảo mật TLS 1.3 · 2FA',
      title: 'Dành cho giao dịch minh bạch',
      subtitle: 'Kiểm duyệt pháp lý Sổ đỏ, xóa dữ liệu EXIF bảo vệ chủ nhà và xác thực môi giới eKYC trên từng hồ sơ.',
      url: 'htbland.vn/ho-so-phap-ly',
      img: '/images/properties/penthouse-river.jpg',
      alt: 'Penthouse ven sông đã xác thực pháp lý trên HTB LAND',
      frameKicker: 'Hồ sơ xác thực',
      frameTitle: 'Không gian sống tinh tuyển, pháp lý rõ ràng từng mét vuông.',
      tagRight: '✓ Sổ đỏ chính chủ',
      tagLeft: 'Môi giới eKYC',
      ctaLabel: 'Xem hồ sơ'
    },
    {
      badge: 'Xác thực đa lớp · Email OTP',
      title: 'Bảo vệ tài khoản đa lớp',
      subtitle: 'Mã hóa phiên bằng cookie HttpOnly & SameSite=Strict, bắt buộc TOTP 2FA cho quản trị và khóa brute-force tự động.',
      url: 'htbland.vn/bao-mat-tai-khoan',
      img: '/images/properties/villa-thaodien.jpg',
      alt: 'Biệt thự Thảo Điền kiến trúc xanh với lớp bảo mật đa tầng',
      frameKicker: 'Lớp phòng thủ',
      frameTitle: 'Đăng nhập an toàn với mã TOTP 6 số và nhật ký Audit Log thời gian thực.',
      tagRight: '✓ TOTP 2FA',
      tagLeft: 'WAF & Anti-Bruteforce',
      ctaLabel: 'Kiểm tra bảo mật'
    },
    {
      badge: 'Kết nối trực tiếp · Không trung gian',
      title: 'Kết nối trực tiếp chủ tin',
      subtitle: 'Đặt lịch xem nhà thực tế, trao đổi hai chiều với người phụ trách và nhận cảnh báo bất thường về giá khu vực.',
      url: 'htbland.vn/dat-lich-xem-nha',
      img: '/images/properties/duplex-hotay.jpg',
      alt: 'Căn hộ Duplex Hồ Tây với tính năng đặt lịch xem nhà trực tiếp',
      frameKicker: 'Lịch hẹn trực tiếp',
      frameTitle: 'Trao đổi minh bạch cùng chuyên viên phụ trách hồ sơ và lưu tin yêu thích.',
      tagRight: '✓ Chat 2 chiều',
      tagLeft: 'Cảnh báo giá ảo',
      ctaLabel: 'Khám phá ngay'
    }
  ];

  const EYE_ICON_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z"></path><circle cx="10" cy="10" r="2.2"></circle></svg>';
  const EYE_OFF_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 3 14 14"></path><path d="M8.5 5.2A7.7 7.7 0 0 1 10 5c4.7 0 7.5 5 7.5 5a13 13 0 0 1-2.5 3"></path><path d="M12.2 14.6A7.5 7.5 0 0 1 10 15c-4.7 0-7.5-5-7.5-5a13.3 13.3 0 0 1 3-3.4"></path></svg>';
  const ARROW_SVG = '<span class="btn-orb auth-arrow-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>';
  const MAIL_ICON_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.75" y="4.5" width="14.5" height="11" rx="2.5"></rect><path d="m3.5 6 6.5 4.6L16.5 6"></path></svg>';
  const LOCK_ICON_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2.2"></rect><path d="M7 9V6.5a3 3 0 0 1 6 0V9"></path></svg>';
  const USER_ICON_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="6.75" r="3"></circle><path d="M4.5 16.25a5.5 5.5 0 0 1 11 0"></path></svg>';
  const PHONE_ICON_SVG = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 3.5h2.2l1.1 3.1-1.5 1.1a10.4 10.4 0 0 0 5 5l1.1-1.5 3.1 1.1v2.2a1.8 1.8 0 0 1-2 1.8A11.8 11.8 0 0 1 3.7 5.5a1.8 1.8 0 0 1 1.8-2Z"></path></svg>';
  const KEY_ICON_SVG = '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6.8" cy="10" r="3.3"></circle><path d="M10.1 10h6.4"></path><path d="M14.2 10v2.5"></path><path d="M16.5 10v1.8"></path></svg>';
  const HOME_BACK_ICON_SVG = '<svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.5 4.5 7 9l4.5 4.5"></path></svg>';
  const CHEVRON_LEFT_SVG = '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4.5 6.5 9 11 13.5"></path><path d="M6.5 9h5"></path></svg>';
  const CHEVRON_RIGHT_SVG = '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5 11.5 9 7 13.5"></path><path d="M6.5 9h5"></path></svg>';
  const BROWSER_LOCK_SVG = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.2" y="7.2" width="9.6" height="6.2" rx="1.4"></rect><path d="M5.4 7.2V5.3a2.6 2.6 0 0 1 5.2 0v1.9"></path></svg>';

  function clearLockoutTimer() {
    if (lockoutInterval) { clearInterval(lockoutInterval); lockoutInterval = null; }
  }

  function clearCarouselTimer() {
    if (carouselInterval) { clearInterval(carouselInterval); carouselInterval = null; }
    if (switchAnimTimer) { clearTimeout(switchAnimTimer); switchAnimTimer = null; }
  }

  function formatMmSs(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function defaultSlideForMode(mode) {
    if (mode === 'register') return 1;
    if (mode === 'forgot' || mode === 'reset' || mode === 'recovery') return 2;
    return 0;
  }

  function normalizeAuthMode(mode) {
    if (mode === 'register') return 'register';
    if (mode === 'forgot' || mode === 'recovery') return 'forgot';
    if (mode === 'reset') return 'reset';
    return 'login';
  }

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
          <div class="auth-alert-sub-warn">Số lần thử còn lại trước khi tạm khóa 15 phút: ${notice.remaining_attempts}/${notice.max_attempts || 5}</div>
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
            btn.innerHTML = `<span>Đăng nhập vào tài khoản</span>${ARROW_SVG}`;
          }
        } else {
          if (pill) pill.textContent = `Mở khóa sau ${formatMmSs(left)}`;
          if (btn) btn.textContent = `Đã tạm khóa (${formatMmSs(left)})`;
        }
      }, 1000);
    }
  }

  function updateShowcaseSlide(nextIdx, animate = true) {
    const len = SHOWCASE_SLIDES.length;
    activeSlide = ((Number(nextIdx) % len) + len) % len;
    const slide = SHOWCASE_SLIDES[activeSlide];
    const card = document.getElementById('authShowcaseCard');
    if (!card || !slide) return;

    const frame = document.getElementById('showcaseFrameBox');
    const applyContent = () => {
      const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      setText('showcaseBadgeText', slide.badge);
      setText('showcaseTitle', slide.title);
      setText('showcaseSub', slide.subtitle);
      setText('showcaseUrl', slide.url);
      setText('showcaseFrameKicker', slide.frameKicker);
      setText('showcaseFrameTitle', slide.frameTitle);
      setText('showcaseTagRight', slide.tagRight);
      setText('showcaseTagLeft', slide.tagLeft);
      setText('showcaseFrameCta', slide.ctaLabel);

      const img = document.getElementById('showcaseImg');
      if (img) {
        img.src = slide.img;
        img.alt = slide.alt;
      }

      card.querySelectorAll('.auth-carousel-dot').forEach((dot, idx) => {
        const isCurrent = idx === activeSlide;
        dot.classList.toggle('active', isCurrent);
        dot.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
      });
    };

    if (animate && frame) {
      if (switchAnimTimer) clearTimeout(switchAnimTimer);
      frame.classList.add('is-switching');
      applyContent();
      switchAnimTimer = setTimeout(() => {
        frame.classList.remove('is-switching');
      }, 180);
    } else {
      applyContent();
    }
  }

  function startCarouselTimer() {
    clearCarouselTimer();
    const card = document.getElementById('authShowcaseCard');
    if (!card) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    carouselInterval = setInterval(() => {
      const currentCard = document.getElementById('authShowcaseCard');
      const view = currentCard?.closest('#page-auth');
      if (!currentCard || !view || !view.classList.contains('active')) {
        clearCarouselTimer();
        return;
      }
      if (currentCard.dataset.paused === '1') return;
      updateShowcaseSlide(activeSlide + 1, true);
    }, 6200);
  }

  function bindShowcaseHoverPause() {
    const card = document.getElementById('authShowcaseCard');
    if (!card) return;
    card.onmouseenter = () => { card.dataset.paused = '1'; };
    card.onmouseleave = () => { delete card.dataset.paused; };
    card.onfocusin = () => { card.dataset.paused = '1'; };
    card.onfocusout = () => { delete card.dataset.paused; };
  }

  function renderAuthPortal(prefillEmail = '') {
    const root = document.getElementById('authPortalRoot');
    if (!root) return;
    clearLockoutTimer();
    clearCarouselTimer();

    const isDemo = Boolean(window.SafeLandState.demoMode);
    const pwdMap = isDemo ? {
      'admin@safeland.vn': 'Admin@SafeLand2026!',
      'mod@safeland.vn': 'Mod@SafeLand2026!',
      'ketoan@safeland.vn': 'Ketoan@SafeLand2026!',
      'moigioi@safeland.vn': 'Agent@SafeLand2026!',
      'khachhang@safeland.vn': 'Khach@SafeLand2026!'
    } : {};

    const slide = SHOWCASE_SLIDES[activeSlide] || SHOWCASE_SLIDES[0];

    const ttlMins = Number(window.SafeLandState.resetTokenTtlMinutes || 15);
    const recaptchaKey = String(window.SafeLandState.recaptchaSiteKey || '').trim();
    const headHtml = authMode === 'register'
      ? `
        <h1>Khởi tạo hồ sơ<span class="auth-head-accent">Xác thực định danh số</span></h1>
        <p class="auth-switch-top">Đã có tài khoản? <button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="login">Đăng nhập</button></p>
      `
      : authMode === 'forgot'
        ? `
          <h1>Quên mật khẩu<span class="auth-head-accent">Khôi phục qua Email an toàn</span></h1>
          <p class="auth-switch-top"><button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="login">← Quay lại đăng nhập</button></p>
        `
        : authMode === 'reset'
          ? `
            <h1>Đặt lại mật khẩu<span class="auth-head-accent">Chuẩn mạnh &gt; 12 ký tự</span></h1>
            <p class="auth-switch-top"><button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="login">← Quay lại đăng nhập</button></p>
          `
          : `
            <h1>An tâm giao dịch<span class="auth-head-accent">Bất động sản minh bạch</span></h1>
            <p class="auth-switch-top">Chưa có tài khoản? <button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="register">Đăng ký ngay</button></p>
          `;

    root.innerHTML = `
      <div class="auth-page-wrap">
        <div class="auth-split-shell">
          <!-- Left Centered Form Column with Subtle Architectural Matrix -->
          <div class="auth-form-col">
            <button type="button" class="auth-brand-top" data-nav="home" aria-label="Về trang chủ HTB LAND">
              <span class="auth-brand-mark" aria-hidden="true">
                <img src="/images/htb-land-logo.svg?v=2" alt="" width="26" height="26" />
              </span>
              <span>HTB LAND</span>
            </button>

            <div class="auth-form-inner ${authMode === 'register' ? 'auth-form-inner--wide' : ''}">
              <div class="auth-monogram" aria-hidden="true">
                <img src="/images/htb-land-logo.svg?v=2" alt="" width="52" height="52" />
              </div>
              <div class="auth-form-head">${headHtml}</div>

              <!-- Live Success / Failure / Lockout Alert Banner -->
              <div id="authAlertContainer"></div>

              ${authMode === 'login' ? `
                <form id="loginForm" class="auth-field-stack">
                  <label class="auth-field-wrap" for="loginEmail">
                    <span class="sr-only">Địa chỉ email</span>
                    <div class="auth-pill-field auth-pill-field--no-right">
                      <span class="auth-field-icon">${MAIL_ICON_SVG}</span>
                      <input type="email" name="email" id="loginEmail" required autocomplete="email" value="${esc(prefillEmail)}" placeholder="ten@domain.vn" />
                    </div>
                  </label>

                  <label class="auth-field-wrap" for="loginPwd">
                    <span class="sr-only">Mật khẩu</span>
                    <div class="auth-pill-field">
                      <span class="auth-field-icon">${LOCK_ICON_SVG}</span>
                      <input type="password" name="password" id="loginPwd" required autocomplete="current-password" value="${esc(pwdMap[prefillEmail] || '')}" placeholder="Nhập mật khẩu tài khoản" />
                      <button type="button" class="pwd-eye-btn" data-action="toggle-pwd" data-target="loginPwd" aria-label="Hiện mật khẩu" aria-pressed="false">${EYE_ICON_SVG}</button>
                    </div>
                  </label>

                  <div class="auth-forgot-center">
                    <button type="button" class="auth-link-muted" data-action="auth-tab" data-mode="forgot">Quên mật khẩu?</button>
                  </div>

                  <label class="auth-check-row auth-check-row--center">
                    <input type="checkbox" name="remember_me" id="loginRemember" />
                    <span>Ghi nhớ phiên đăng nhập trên thiết bị này</span>
                  </label>

                  <div class="auth-cta-stack">
                    <button type="submit" class="auth-btn-pill-dark" id="btnLoginSubmit">
                      <span>Đăng nhập vào tài khoản</span>
                      ${ARROW_SVG}
                    </button>
                    <button type="button" class="auth-btn-pill-soft" data-nav="home">
                      ${HOME_BACK_ICON_SVG}
                      <span>Quay lại trang chủ</span>
                    </button>
                  </div>
                </form>

                <form id="mfaVerifyForm" class="auth-field-stack hidden">
                  <div class="auth-step-head">
                    <span><span class="step-num">2</span> Xác thực hai lớp (TOTP)</span>
                    <span class="tag tag-warn">Mã 6 chữ số</span>
                  </div>
                  <div class="totp-box-wrap">
                    <div class="auth-mfa-desc">Nhập mã 6 chữ số từ ứng dụng Authenticator để hoàn tất đăng nhập quản trị.</div>
                    <input type="hidden" name="challenge_token" id="mfaChallengeInput" />
                    <input name="otp_code" id="mfaOtpInput" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" class="totp-input-lg" />
                    <div id="mfaDemoHint" class="mono auth-mfa-hint"></div>
                    <div class="auth-mfa-foot">
                      <span class="muted">Mã đổi sau mỗi 30 giây</span>
                      <button type="button" class="auth-inline-link" data-action="auth-tab" data-mode="recovery">Dùng mã dự phòng</button>
                    </div>
                  </div>
                  <div class="auth-cta-stack">
                    <button type="submit" class="auth-btn-pill-dark">
                      <span>Xác thực mã và đăng nhập</span>
                      ${ARROW_SVG}
                    </button>
                    <button type="button" class="auth-btn-pill-soft" data-action="auth-tab" data-mode="login">
                      ${HOME_BACK_ICON_SVG}
                      <span>Quay lại bước mật khẩu</span>
                    </button>
                  </div>
                </form>

                <div class="auth-sso-row">
                  <button type="button" class="auth-sso-link" data-action="auth-tab" data-mode="forgot">
                    ${KEY_ICON_SVG}
                    <span>Khôi phục mật khẩu qua Email</span>
                  </button>
                </div>

                ${isDemo ? `
                  <div class="auth-demo-strip">
                    <span class="auth-demo-label">Điền nhanh (Local):</span>
                    <div class="auth-demo-btns">
                      <button type="button" class="auth-demo-chip" data-action="fill-demo" data-email="khachhang@safeland.vn" data-pwd="Khach@SafeLand2026!">Khách hàng</button>
                      <button type="button" class="auth-demo-chip" data-action="fill-demo" data-email="moigioi@safeland.vn" data-pwd="Agent@SafeLand2026!">Môi giới</button>
                    </div>
                  </div>` : ''}
              ` : authMode === 'register' ? `
                <form id="registerStep1Form" class="auth-field-stack">
                  <div class="auth-step-head">
                    <span><span class="step-num">1</span> Thông tin tài khoản</span>
                    <span class="auth-step-muted">Bước 1 / 2</span>
                  </div>

                  <div class="auth-row-2">
                    <label class="auth-field-wrap">
                      <span class="auth-field-label-row"><span>Họ và tên *</span></span>
                      <div class="auth-pill-field auth-pill-field--no-right">
                        <span class="auth-field-icon">${USER_ICON_SVG}</span>
                        <input name="full_name" required autocomplete="name" placeholder="Nguyễn Văn An" />
                      </div>
                    </label>
                    <label class="auth-field-wrap">
                      <span class="auth-field-label-row"><span>Số điện thoại *</span></span>
                      <div class="auth-pill-field auth-pill-field--no-right">
                        <span class="auth-field-icon">${PHONE_ICON_SVG}</span>
                        <input type="tel" name="phone" required autocomplete="tel" placeholder="0912 345 678" />
                      </div>
                    </label>
                  </div>

                  <label class="auth-field-wrap">
                    <span class="auth-field-label-row"><span>Địa chỉ email *</span></span>
                    <div class="auth-pill-field auth-pill-field--no-right">
                      <span class="auth-field-icon">${MAIL_ICON_SVG}</span>
                      <input type="email" name="email" required autocomplete="email" placeholder="ten@domain.vn" />
                    </div>
                  </label>

                  <label class="auth-field-wrap">
                    <span class="auth-field-label-row"><span>Nhu cầu sử dụng</span></span>
                    <div class="auth-pill-field auth-pill-select">
                      <span class="auth-field-icon">${USER_ICON_SVG}</span>
                      <select name="role">
                        <option value="customer">Tìm mua hoặc thuê nhà đất</option>
                        <option value="agent">Môi giới / Chủ nhà đăng tin</option>
                      </select>
                    </div>
                  </label>

                  <label class="auth-field-wrap" for="regPwd">
                    <span class="auth-field-label-row">
                      <span>Mật khẩu *</span>
                      <span class="auth-field-hint">Trên 12 ký tự</span>
                    </span>
                    <div class="auth-pill-field">
                      <span class="auth-field-icon">${LOCK_ICON_SVG}</span>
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
                    <span>Tôi đồng ý với <button type="button" class="auth-inline-link" data-nav="security">Chính sách pháp lý &amp; bảo vệ dữ liệu cá nhân</button>.</span>
                  </label>

                  <div class="auth-cta-stack">
                    <button type="submit" class="auth-btn-pill-dark" id="btnSendRegOtp">
                      <span>Gửi mã OTP về email</span>
                      ${ARROW_SVG}
                    </button>
                    <button type="button" class="auth-btn-pill-soft" data-nav="home">
                      ${HOME_BACK_ICON_SVG}
                      <span>Quay lại trang chủ</span>
                    </button>
                  </div>
                </form>

                <form id="registerStep2Form" class="auth-field-stack hidden">
                  <div class="auth-step-head">
                    <span><span class="step-num">2</span> Xác thực email bằng OTP</span>
                    <span class="auth-step-muted">Bước 2 / 2</span>
                  </div>
                  <div class="auth-alert auth-alert-success auth-reg-otp-alert">
                    <div class="auth-alert-title">Nhập mã OTP 6 chữ số đã gửi về email</div>
                    <div id="regOtpStatusText"></div>
                    <div id="regOtpDemoHint" class="mono auth-alert-sub-warn"></div>
                  </div>
                  <label class="auth-field-wrap" for="regOtpInput">
                    <span class="auth-field-label-row"><span>Mã OTP 6 chữ số</span></span>
                    <input name="otp_code" id="regOtpInput" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456" class="totp-input-lg" />
                  </label>
                  <button type="submit" class="auth-btn-pill-dark">
                    <span>Xác nhận và tạo tài khoản</span>
                    ${ARROW_SVG}
                  </button>
                  <div class="auth-reg-actions">
                    <button type="button" class="auth-btn-pill-inline" data-action="reg-back-step1">← Sửa thông tin</button>
                    <button type="button" class="btn-ghost-sm" id="btnResendRegOtp" data-action="reg-resend-otp" disabled>Gửi lại mã (60s)</button>
                  </div>
                </form>
              ` : authMode === 'forgot' ? `
                <form id="forgotPasswordForm" class="auth-field-stack">
                  <label class="auth-field-wrap" for="forgotEmail">
                    <span class="auth-field-label-row">
                      <span>Email tài khoản đã đăng ký *</span>
                      <span class="auth-field-hint">Hiệu lực ${ttlMins} phút</span>
                    </span>
                    <div class="auth-pill-field auth-pill-field--no-right">
                      <span class="auth-field-icon">${MAIL_ICON_SVG}</span>
                      <input type="email" name="email" id="forgotEmail" required autocomplete="email" placeholder="ten@domain.vn" />
                    </div>
                  </label>

                  <div class="auth-recaptcha-box" id="forgotRecaptchaBox">
                    ${recaptchaKey
                      ? `<div class="g-recaptcha" data-sitekey="${esc(recaptchaKey)}"></div>`
                      : `
                        <label class="auth-recaptcha-row" for="localRecaptchaCheck">
                          <input type="checkbox" id="localRecaptchaCheck" />
                          <span>Tôi không phải người máy <strong>(Google reCAPTCHA v2)</strong></span>
                        </label>
                        <input type="hidden" name="recaptcha_token" id="forgotRecaptchaToken" value="" />
                        <div class="auth-recaptcha-meta">Bảo vệ chống spam · Giới hạn 3 yêu cầu / 15 phút theo IP &amp; Email</div>
                      `}
                  </div>

                  <p class="auth-recovery-hint">
                    Hệ thống luôn phản hồi trung tính để chống dò tìm tài khoản (OWASP). Liên kết đặt lại chỉ dùng 1 lần.
                  </p>

                  <div class="auth-cta-stack">
                    <button type="submit" class="auth-btn-pill-dark" id="btnForgotSubmit">
                      <span>Gửi liên kết đặt lại mật khẩu</span>
                      ${ARROW_SVG}
                    </button>
                    <button type="button" class="auth-btn-pill-soft" data-action="auth-tab" data-mode="login">
                      ${HOME_BACK_ICON_SVG}
                      <span>Quay lại đăng nhập</span>
                    </button>
                  </div>
                </form>
              ` : `
                <form id="resetPasswordForm" class="auth-field-stack">
                  ${activeResetToken
                    ? `
                      <div class="auth-token-pill" id="resetTokenVerifiedBadge">
                        <span>✓ Đã tiếp nhận mã khôi phục hợp lệ (Referrer-Policy: no-referrer)</span>
                      </div>
                      <input type="hidden" name="token" id="resetTokenInput" value="${esc(activeResetToken)}" />
                    `
                    : `
                      <label class="auth-field-wrap" for="resetManualToken">
                        <span class="auth-field-label-row">
                          <span>Mã khôi phục (64 ký tự hex) *</span>
                          <span class="auth-field-hint">Từ email</span>
                        </span>
                        <div class="auth-pill-field auth-pill-field--no-right">
                          <span class="auth-field-icon">${KEY_ICON_SVG}</span>
                          <input name="token" id="resetManualToken" required pattern="[a-fA-F0-9]{64}" maxlength="64" placeholder="Dán token 64 ký tự hex từ liên kết email" class="mono" />
                        </div>
                      </label>
                    `}

                  <label class="auth-field-wrap" for="resetNewPwd">
                    <span class="auth-field-label-row">
                      <span>Mật khẩu mới *</span>
                      <span class="auth-field-hint">Trên 12 ký tự</span>
                    </span>
                    <div class="auth-pill-field">
                      <span class="auth-field-icon">${LOCK_ICON_SVG}</span>
                      <input type="password" name="newPassword" id="resetNewPwd" required minlength="13" autocomplete="new-password" placeholder="Tạo mật khẩu mới trên 12 ký tự" />
                      <button type="button" class="pwd-eye-btn" data-action="toggle-pwd" data-target="resetNewPwd" aria-label="Hiện mật khẩu" aria-pressed="false">${EYE_ICON_SVG}</button>
                    </div>
                  </label>

                  <div>
                    <div class="pwd-strength-bar" id="resetPwdBars">
                      <div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div>
                    </div>
                    <div class="pwd-rules" id="resetPwdRules">
                      <span data-r="len">○ Trên 12 ký tự</span>
                      <span data-r="alpha">○ Chữ hoa &amp; thường</span>
                      <span data-r="num">○ Chữ số</span>
                      <span data-r="sym">○ Ký tự đặc biệt</span>
                    </div>
                  </div>

                  <label class="auth-field-wrap" for="resetConfirmPwd">
                    <span class="auth-field-label-row"><span>Xác nhận mật khẩu mới *</span></span>
                    <div class="auth-pill-field">
                      <span class="auth-field-icon">${LOCK_ICON_SVG}</span>
                      <input type="password" name="confirmPassword" id="resetConfirmPwd" required minlength="13" autocomplete="new-password" placeholder="Nhập lại mật khẩu mới" />
                      <button type="button" class="pwd-eye-btn" data-action="toggle-pwd" data-target="resetConfirmPwd" aria-label="Hiện mật khẩu" aria-pressed="false">${EYE_ICON_SVG}</button>
                    </div>
                  </label>

                  <div class="auth-totp-panel">
                    <label class="auth-field-wrap" for="resetTotpInput">
                      <span class="auth-field-label-row">
                        <span>Mã xác thực 2FA (TOTP)</span>
                        <span class="auth-field-hint">Bắt buộc với Admin</span>
                      </span>
                      <div class="auth-pill-field auth-pill-field--no-right">
                        <span class="auth-field-icon">${LOCK_ICON_SVG}</span>
                        <input name="totpCode" id="resetTotpInput" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="Nhập 6 số Authenticator (nếu là Admin bật 2FA)" class="mono" />
                      </div>
                    </label>
                  </div>

                  <div class="auth-cta-stack">
                    <button type="submit" class="auth-btn-pill-dark" id="btnResetSubmit">
                      <span>Cập nhật mật khẩu mới</span>
                      ${ARROW_SVG}
                    </button>
                    <button type="button" class="auth-btn-pill-soft" data-action="auth-tab" data-mode="login">
                      ${HOME_BACK_ICON_SVG}
                      <span>Quay lại đăng nhập</span>
                    </button>
                  </div>
                </form>
              `}
            </div>

            <p class="auth-legal-foot">
              Khi tiếp tục, bạn đồng ý với
              <button type="button" class="auth-inline-link" data-nav="security">Chính sách bảo mật &amp; Dữ liệu cá nhân</button>.
              Phiên mã hóa HTTPS, Cookie HttpOnly &amp; tự khóa 15 phút sau 5 lần nhập sai.
            </p>
          </div>

          <!-- Right Column: Luxury Architectural Showcase Card with Carousel -->
          <div class="auth-showcase-col">
            <div class="auth-showcase-card" id="authShowcaseCard">
              <div class="auth-showcase-top">
                <div class="auth-status-pill">
                  <span class="auth-status-dot" aria-hidden="true"></span>
                  <span id="showcaseBadgeText">${esc(slide.badge)}</span>
                </div>
              </div>

              <div class="auth-showcase-hero">
                <div class="auth-showcase-title-row">
                  <div class="auth-avatar-pair" aria-hidden="true">
                    <span class="auth-avatar-chip">Q</span>
                    <span class="auth-avatar-chip auth-avatar-chip--warm">H</span>
                  </div>
                  <h2 id="showcaseTitle">${esc(slide.title)}</h2>
                  <div class="auth-avatar-pair" aria-hidden="true">
                    <span class="auth-avatar-chip auth-avatar-chip--ink">N</span>
                    <span class="auth-avatar-chip">K</span>
                  </div>
                </div>
                <p class="auth-showcase-sub" id="showcaseSub">${esc(slide.subtitle)}</p>
              </div>

              <div class="auth-browser-frame" id="showcaseFrameBox">
                <div class="auth-browser-bar">
                  <div class="auth-browser-dots" aria-hidden="true">
                    <span class="auth-dot-r"></span>
                    <span class="auth-dot-y"></span>
                    <span class="auth-dot-g"></span>
                  </div>
                  <div class="auth-browser-url" id="showcaseUrl">${esc(slide.url)}</div>
                  <span class="auth-browser-lock" aria-hidden="true">${BROWSER_LOCK_SVG}</span>
                </div>

                <div class="auth-browser-viewport">
                  <img id="showcaseImg" src="${esc(slide.img)}" alt="${esc(slide.alt)}" />
                  <div class="auth-browser-scrim"></div>

                  <div class="auth-mini-nav" aria-hidden="true">
                    <span class="auth-mini-brand">HTB LAND</span>
                    <span class="auth-mini-links"><span>Mua bán</span><span>Sổ đỏ</span><span>eKYC</span></span>
                    <span class="auth-mini-cta">Đặt lịch xem</span>
                  </div>

                  <div class="auth-float-tag auth-float-tag--right" id="showcaseTagRight">${esc(slide.tagRight)}</div>
                  <div class="auth-float-tag auth-float-tag--left" id="showcaseTagLeft">${esc(slide.tagLeft)}</div>

                  <div class="auth-mini-stage">
                    <div class="auth-mini-callout">
                      <span class="auth-mini-kicker" id="showcaseFrameKicker">${esc(slide.frameKicker)}</span>
                      <h3 id="showcaseFrameTitle">${esc(slide.frameTitle)}</h3>
                    </div>
                    <span class="auth-mini-bottom-cta"><span id="showcaseFrameCta">${esc(slide.ctaLabel)}</span> →</span>
                  </div>

                  <div class="auth-mini-watermark">Verified · HTB LAND</div>
                </div>
              </div>

              <div class="auth-carousel-nav" role="region" aria-label="Điều hướng thẻ giới thiệu">
                <button type="button" class="auth-carousel-btn" data-action="auth-slide-prev" aria-label="Slide trước">
                  ${CHEVRON_LEFT_SVG}
                </button>
                <div class="auth-carousel-dots" role="tablist" aria-label="Chọn slide giới thiệu">
                  ${SHOWCASE_SLIDES.map((s, idx) => `
                    <button
                      type="button"
                      role="tab"
                      class="auth-carousel-dot ${idx === activeSlide ? 'active' : ''}"
                      data-action="auth-slide-goto"
                      data-slide="${idx}"
                      aria-selected="${idx === activeSlide ? 'true' : 'false'}"
                      aria-label="${esc(s.title)}"
                    ></button>
                  `).join('')}
                </div>
                <button type="button" class="auth-carousel-btn" data-action="auth-slide-next" aria-label="Slide tiếp theo">
                  ${CHEVRON_RIGHT_SVG}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    bindPasswordStrengthMeter('regPwd', '#regPwdBars .pwd-bar-seg', '#regPwdRules span');
    bindPasswordStrengthMeter('resetNewPwd', '#resetPwdBars .pwd-bar-seg', '#resetPwdRules span');
    bindForgotRecaptcha(recaptchaKey);
    bindShowcaseHoverPause();
    startCarouselTimer();
  }

  function bindForgotRecaptcha(recaptchaKey) {
    if (recaptchaKey) {
      if (!document.getElementById('googleRecaptchaScript')) {
        const s = document.createElement('script');
        s.id = 'googleRecaptchaScript';
        s.src = 'https://www.google.com/recaptcha/api.js';
        s.async = true;
        s.defer = true;
        document.head.appendChild(s);
      }
      return;
    }
    const chk = document.getElementById('localRecaptchaCheck');
    const hidden = document.getElementById('forgotRecaptchaToken');
    if (chk && hidden) {
      chk.onchange = () => {
        hidden.value = chk.checked ? 'dev-recaptcha-verified' : '';
      };
    }
  }

  function bindPasswordStrengthMeter(inputId = 'regPwd', barsSel = '#regPwdBars .pwd-bar-seg', rulesSel = '#regPwdRules span') {
    const pwdInput = document.getElementById(inputId);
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
      document.querySelectorAll(barsSel).forEach((seg, i) => {
        seg.classList.toggle('on', i < score);
      });
      document.querySelectorAll(rulesSel).forEach((sp) => {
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

  function bindOnce() {
    if (bound) return;
    bound = true;
    const root = document.getElementById('authPortalRoot');
    if (!root) return;

    root.addEventListener('click', async (e) => {
      const actEl = e.target.closest('[data-action]');
      if (!actEl) return;
      const act = actEl.dataset.action;

      if (act === 'auth-tab') {
        const nextMode = normalizeAuthMode(actEl.dataset.mode || 'login');
        authMode = nextMode;
        if (nextMode !== 'reset') activeResetToken = '';
        activeSlide = defaultSlideForMode(nextMode);
        clearLockoutTimer();
        if (window.AppRouter) {
          const nextPath = nextMode === 'register'
            ? '/dang-ky'
            : nextMode === 'forgot'
              ? '/quen-mat-khau'
              : nextMode === 'reset'
                ? '/reset-password'
                : '/dang-nhap';
          if (window.location.pathname !== nextPath) {
            window.history.replaceState({ page: 'auth' }, '', nextPath);
          }
          document.title = nextMode === 'register'
            ? 'Đăng ký tài khoản xác thực · HTB LAND'
            : nextMode === 'forgot'
              ? 'Quên mật khẩu · HTB LAND'
              : nextMode === 'reset'
                ? 'Đặt lại mật khẩu · HTB LAND'
                : 'Đăng nhập & Xác thực tài khoản · HTB LAND';
        }
        renderAuthPortal();
        return;
      }

      if (act === 'auth-slide-prev') {
        updateShowcaseSlide(activeSlide - 1, true);
        startCarouselTimer();
        return;
      }

      if (act === 'auth-slide-next') {
        updateShowcaseSlide(activeSlide + 1, true);
        startCarouselTimer();
        return;
      }

      if (act === 'auth-slide-goto') {
        updateShowcaseSlide(Number(actEl.dataset.slide) || 0, true);
        startCarouselTimer();
        return;
      }

      if (act === 'toggle-pwd') {
        const input = document.getElementById(actEl.dataset.target);
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        actEl.setAttribute('aria-pressed', showing ? 'false' : 'true');
        actEl.setAttribute('aria-label', showing ? 'Hiện mật khẩu' : 'Ẩn mật khẩu');
        actEl.innerHTML = showing ? EYE_ICON_SVG : EYE_OFF_SVG;
        return;
      }

      if (act === 'fill-demo') {
        const emailInput = document.getElementById('loginEmail');
        const pwdInput = document.getElementById('loginPwd');
        if (emailInput) emailInput.value = actEl.dataset.email || '';
        if (pwdInput) pwdInput.value = actEl.dataset.pwd || '';
        showToast(`Đã điền nhanh tài khoản thử nghiệm ${actEl.dataset.email || ''}.`, 'info');
        return;
      }

      if (act === 'reg-back-step1') {
        const s1 = document.getElementById('registerStep1Form');
        const s2 = document.getElementById('registerStep2Form');
        if (s2) s2.classList.add('hidden');
        if (s1) s1.classList.remove('hidden');
        return;
      }

      if (act === 'reg-resend-otp') {
        const draft = window.SafeLandState.pendingRegister;
        if (!draft) return;
        try {
          const res = await apiFetch('/api/auth/register/send-otp', { method: 'POST', body: draft });
          const hint = document.getElementById('regOtpDemoHint');
          if (hint && res.demo_email_otp) {
            hint.textContent = `Mã OTP xác thực (local): ${res.demo_email_otp}`;
            const otpInp = document.getElementById('regOtpInput');
            if (otpInp) otpInp.value = res.demo_email_otp;
          }
          startRegOtpCountdown(res.cooldown_seconds || 60);
          showToast(res.message || 'Đã gửi lại mã OTP mới.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });
  }

  function mount(prefillEmail = '', mode = 'login', query = {}) {
    bindOnce();
    authMode = normalizeAuthMode(mode);
    if (authMode === 'reset') {
      activeResetToken = String(query?.token || activeResetToken || '').trim();
      if (window.location.search && window.location.pathname.includes('reset-password')) {
        window.history.replaceState({ page: 'auth' }, '', '/reset-password');
      }
    } else {
      activeResetToken = '';
    }
    activeSlide = defaultSlideForMode(authMode);
    renderAuthPortal(prefillEmail);
  }

  function setMode(mode) {
    bindOnce();
    authMode = normalizeAuthMode(mode);
    activeSlide = defaultSlideForMode(authMode);
    renderAuthPortal();
  }

  function getArrowSvg() {
    return ARROW_SVG;
  }

  return {
    mount,
    setMode,
    render: renderAuthPortal,
    renderAuthAlert,
    clearLockoutTimer,
    startRegOtpCountdown,
    getArrowSvg
  };
})();
