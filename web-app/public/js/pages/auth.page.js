/* ============================================================================
   Page 5: Architectural Split Auth Portal (/dang-nhap, /dang-ky)
   Owner: web-app/public/js/pages/auth.page.js
   Responsibilities:
     - Login, MFA/2FA TOTP Verification, 2-Step Email OTP Registration
     - Password strength meter, lockout countdown, structured login_notice alerts
     - Account recovery request
   ============================================================================ */
'use strict';

window.AuthPage = (function () {
  const { esc, showToast, apiFetch } = window.SafeLandAPI;

  let lockoutInterval = null;
  let authMode = 'login';
  let regCountdownTimer = null;
  let bound = false;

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
            btn.innerHTML = '<span>Đăng nhập vào tài khoản</span>' + ARROW_SVG;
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
        const nextMode = actEl.dataset.mode || 'login';
        authMode = nextMode;
        clearLockoutTimer();
        if (window.AppRouter) {
          const nextPath = nextMode === 'register' ? '/dang-ky' : '/dang-nhap';
          if (window.location.pathname !== nextPath) {
            window.history.replaceState({ page: 'auth' }, '', nextPath);
          }
          document.title = nextMode === 'register'
            ? 'Đăng ký tài khoản xác thực · BĐS An Toàn'
            : 'Đăng nhập & Xác thực tài khoản · BĐS An Toàn';
        }
        renderAuthPortal();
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
        const emailInput = document.getElementById('loginEmailInput');
        const pwdInput = document.getElementById('loginPwdInput');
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

  function mount(prefillEmail = '', mode = 'login') {
    bindOnce();
    authMode = mode === 'register' ? 'register' : mode === 'recovery' ? 'recovery' : 'login';
    renderAuthPortal(prefillEmail);
  }

  function setMode(mode) {
    bindOnce();
    authMode = mode === 'register' ? 'register' : mode === 'recovery' ? 'recovery' : 'login';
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
