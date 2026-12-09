'use strict';

window.AppController = (function () {
  const { esc, fmtDate, showToast, openModal, closeModal, apiFetch } = window.SafeLandAPI;

  function isStaffRole(u) {
    return Boolean(u && ['admin', 'moderator', 'accountant'].includes(u.role));
  }

  async function bootstrap() {
    bindStaticControls();
    bindDelegatedEvents();
    await Promise.all([refreshSession(), loadMeta()]);
    await window.CustomerModule.loadProperties();
    if (isStaffRole(window.SafeLandState.user)) renderSecurityPolicyView();
    if (window.AssistantWidget) window.AssistantWidget.init();
    setInterval(async () => {
      if (!window.SafeLandState.user) return;
      const prevUnread = window.SafeLandState.unreadNotifications || 0;
      const prevTopId = (window.SafeLandState.notifications || [])[0]?.id || 0;
      await window.CustomerModule.syncSavedSearches();
      const nowUnread = window.SafeLandState.unreadNotifications || 0;
      const latest = (window.SafeLandState.notifications || [])[0];
      const latestId = latest?.id || 0;
      if (nowUnread > prevUnread || (latestId && latestId !== prevTopId && !latest.is_read)) {
        showToast(`🔔 ${latest ? latest.title : `Bạn có ${nowUnread} thông báo mới!`}`, 'info');
        if (window.SafeLandState.currentView === 'agent') window.AgentModule.render();
        if (window.SafeLandState.currentView === 'admin') window.AdminModule.render();
        if (window.SafeLandState.currentView === 'explore') window.CustomerModule.loadProperties();
      }
    }, 4000);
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
      if (window.SafeLandState.user?.password_expired) {
        showToast('⚠ Mật khẩu của bạn đã quá hạn 90 ngày! Vui lòng đổi mật khẩu ngay để tiếp tục.', 'error');
        openAccountSecurityModal();
      }
      await Promise.all([
        window.CustomerModule.syncWishlist(),
        window.CustomerModule.syncSavedSearches()
      ]);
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
      window.CustomerModule.renderBanners();
      const news = window.SafeLandState.meta.news || [];
      const homeNews = document.getElementById('homeNewsPreview');
      if (homeNews && news.length) {
        homeNews.innerHTML = news.slice(0, 3).map((n) => `
          <article class="editorial-news-card">
            <div class="kicker-eyebrow" style="margin:0">${esc(n.category)} • ${fmtDate(n.published_at).slice(0, 10)}</div>
            <h3>${esc(n.title)}</h3>
            <p class="muted" style="margin:0;font-size:0.84rem;line-height:1.55;flex:1">${esc(n.summary)}</p>
            <div><button class="link-btn" data-action="read-news" data-id="${n.id}">Đọc bài viết →</button></div>
          </article>
        `).join('');
      }
      window.CustomerModule.renderInsights();
    } catch (e) {
      console.error('Meta load failed:', e);
    }
  }

  function updateAuthUI() {
    const authArea = document.getElementById('authArea');
    const protoText = document.getElementById('protocolText');
    if (protoText) {
      protoText.textContent = window.location.protocol === 'https:' ? 'HTTPS TLS • WAF' : 'WAF • TLS Ready';
    }
    const u = window.SafeLandState.user;
    const staff = isStaffRole(u);

    // Show "An toàn Web" page & links ONLY for Admin, Moderator, and Accountant roles
    document.getElementById('navSecurityBtn')?.classList.toggle('hidden', !staff);
    document.getElementById('footerSecurityBtn')?.classList.toggle('hidden', !staff);
    if (window.CustomerModule?.renderBanners) window.CustomerModule.renderBanners();
    if (!staff && window.SafeLandState.currentView === 'security') {
      switchView('explore');
    }

    if (!u) {
      authArea.innerHTML = `<button class="btn btn-primary btn-sm" id="btnOpenAuth">Đăng nhập / Đăng ký</button>`;
      document.getElementById('btnOpenAuth').onclick = () => openAuthModal();
      return;
    }

    authArea.innerHTML = `
      <div class="user-chip">
        <div class="user-avatar">${esc(u.full_name[0] || 'U')}</div>
        <div class="user-meta">
          <strong>${esc(u.full_name.split('(')[0].trim())}</strong>
          <span>${esc(u.role)} ${u.mfa_enabled ? '• 2FA' : ''}</span>
        </div>
        <button class="btn-ghost-sm" data-action="open-account-security" title="Bảo mật tài khoản, Đổi mật khẩu & 2FA">🔐</button>
        <button class="btn-ghost-sm" data-action="logout" title="Đăng xuất">Thoát</button>
      </div>
    `;
  }

  function switchView(viewName) {
    if (viewName === 'security' && !isStaffRole(window.SafeLandState.user)) {
      showToast('Trang An toàn Web chỉ dành cho tài khoản Admin, Kiểm duyệt viên và Kế toán.', 'error');
      return;
    }
    if (!document.getElementById(`view-${viewName}`)) return;
    window.SafeLandState.currentView = viewName;
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${viewName}`));
    document.querySelectorAll('#mainNav .nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === viewName));

    if (viewName === 'map') window.MapSearchModule.init();
    else if (viewName === 'agent') window.AgentModule.render();
    else if (viewName === 'admin') window.AdminModule.render();
    else if (viewName === 'security') renderSecurityPolicyView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openAuthModal(prefillEmail = '') {
    const isDemo = Boolean(window.SafeLandState.demoMode);
    const pwdMap = isDemo ? {
      'admin@safeland.vn': 'Admin@SafeLand2026!',
      'mod@safeland.vn': 'Mod@SafeLand2026!',
      'ketoan@safeland.vn': 'Ketoan@SafeLand2026!',
      'moigioi@safeland.vn': 'Agent@SafeLand2026!',
      'khachhang@safeland.vn': 'Khach@SafeLand2026!'
    } : {};

    openModal(`
      <div style="max-width:560px;margin:0 auto">
        <div class="pill-tabs" style="margin-bottom:14px">
          <button class="pill-tab active" data-action="auth-mode" data-mode="login">🔐 Đăng nhập (Hỗ trợ MFA 2FA)</button>
          <button class="pill-tab" data-action="auth-mode" data-mode="register">✨ Đăng ký tài khoản mới</button>
        </div>

        <div id="authLoginBox">
          ${isDemo ? `
          <div style="background:var(--surface-alt);padding:12px;border-radius:12px;margin-bottom:14px">
            <div style="font-size:0.8rem;font-weight:700;margin-bottom:6px;color:var(--primary)">Tài khoản trải nghiệm nhanh (Chế độ Demo cục bộ):</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="admin@safeland.vn" data-pwd="Admin@SafeLand2026!">Admin (2FA)</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="mod@safeland.vn" data-pwd="Mod@SafeLand2026!">Kiểm duyệt (2FA)</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="ketoan@safeland.vn" data-pwd="Ketoan@SafeLand2026!">Kế toán (2FA)</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="moigioi@safeland.vn" data-pwd="Agent@SafeLand2026!">Môi giới 1 (Gia Huy)</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="moigioi2@safeland.vn" data-pwd="Agent2@SafeLand2026!">Môi giới 2 (Khánh Linh)</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="fill-demo" data-email="khachhang@safeland.vn" data-pwd="Khach@SafeLand2026!">Khách hàng</button>
            </div>
          </div>` : ''}

          <form id="loginForm" style="display:flex;flex-direction:column;gap:12px">
            <label>Email <input type="email" name="email" id="loginEmail" required value="${esc(prefillEmail)}" placeholder="email@safeland.vn" /></label>
            <label>Mật khẩu <input type="password" name="password" id="loginPwd" required value="${esc(pwdMap[prefillEmail] || '')}" placeholder="•••••••••••••" /></label>
            <div style="display:flex;justify-content:flex-end;margin-top:-4px">
              <button type="button" class="link-btn" style="font-size:0.82rem" data-action="auth-forgot-open">Quên mật khẩu?</button>
            </div>
            <button type="submit" class="btn btn-primary">Đăng nhập an toàn</button>
          </form>

          <form id="mfaVerifyForm" class="hidden" style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
            <div class="card" style="background:var(--accent-soft);border-color:var(--accent)">
              <strong>🛡 Xác thực 2 lớp (MFA / TOTP RFC 6238)</strong>
              <p class="muted" style="margin:4px 0 0;font-size:0.82rem">Tài khoản quản trị bắt buộc xác thực mã OTP 6 chữ số thay đổi mỗi 30 giây.</p>
              <div id="mfaDemoHint" class="mono" style="margin-top:8px;font-weight:700;color:var(--primary)"></div>
            </div>
            <input type="hidden" name="challenge_token" id="mfaChallengeInput" />
            <label>Nhập mã OTP 6 chữ số
              <input name="otp_code" id="mfaOtpInput" required pattern="[0-9]{6}" maxlength="6" placeholder="123456" class="mono" style="font-size:1.3rem;letter-spacing:0.3em;text-align:center" />
            </label>
            <button type="submit" class="btn btn-gold">Xác nhận mã 2FA</button>
          </form>
        </div>

        <div id="registerFlowBox" class="hidden">
          <form id="registerStep1Form" style="display:flex;flex-direction:column;gap:11px">
            <div class="card" style="padding:10px 12px;background:var(--surface-alt);font-size:0.81rem">
              <strong>📧 Xác thực Email OTP 2 bước:</strong> Hệ thống sẽ gửi mã OTP 6 chữ số về email của bạn trước khi kích hoạt tài khoản. Mật khẩu bắt buộc &gt;12 ký tự (chữ hoa, thường, số, ký tự đặc biệt).
              <div style="margin-top:4px;color:${window.SafeLandState.smtpConfigured ? 'var(--success)' : 'var(--warn)'};font-weight:700">
                ${window.SafeLandState.smtpConfigured ? '✓ Máy chủ SMTP TLS đã sẵn sàng gửi Email xác thực' : 'ℹ Chưa cấu hình máy chủ SMTP (.env) — mã OTP sẽ hiển thị tạm tại giao diện'}
              </div>
            </div>
            <label>Họ và tên <input name="full_name" required placeholder="Nguyễn Văn A" /></label>
            <label>Email nhận mã OTP <input type="email" name="email" required placeholder="emailcuaban@gmail.com" /></label>
            <label>Số điện thoại <input name="phone" required placeholder="0912345678" /></label>
            <label>Loại tài khoản
              <select name="role">
                <option value="customer">Khách hàng tìm mua / thuê BĐS</option>
                <option value="agent">Người bán / Môi giới BĐS (Tặng 500k ví)</option>
              </select>
            </label>
            <label>Mật khẩu mạnh (&gt;12 ký tự) <input type="password" name="password" id="regPassword" required minlength="13" placeholder="Ví dụ: SafeLand@2026!Pro" /></label>
            <label>Nhập lại mật khẩu <input type="password" name="confirm_password" id="regConfirmPwd" required minlength="13" placeholder="Nhập lại chính xác mật khẩu ở trên" /></label>
            <button type="submit" class="btn btn-primary" id="btnSendRegOtp">📧 Gửi mã OTP 6 số về Email</button>
          </form>

          <form id="registerStep2Form" class="hidden" style="display:flex;flex-direction:column;gap:12px">
            <div class="card" style="background:var(--accent-soft);border-color:var(--accent)">
              <strong>📧 Nhập mã OTP xác thực Email</strong>
              <p id="regOtpStatusText" class="muted" style="margin:4px 0 0;font-size:0.83rem"></p>
              <div id="regOtpDemoHint" class="mono" style="margin-top:6px;font-weight:700;color:var(--primary)"></div>
            </div>
            <label>Mã OTP 6 chữ số từ Email
              <input name="otp_code" id="regOtpInput" required pattern="[0-9]{6}" maxlength="6" placeholder="123456" class="mono" style="font-size:1.35rem;letter-spacing:0.32em;text-align:center" />
            </label>
            <button type="submit" class="btn btn-gold">✓ Xác nhận OTP &amp; Hoàn tất đăng ký</button>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <button type="button" class="btn btn-outline btn-sm" data-action="reg-back-step1">← Quay lại sửa thông tin</button>
              <button type="button" class="btn btn-ghost-sm" id="btnResendRegOtp" data-action="reg-resend-otp" disabled>Gửi lại mã (60s)</button>
            </div>
          </form>
        </div>

        <div id="forgotFlowBox" class="hidden">
          <form id="forgotStep1Form" style="display:flex;flex-direction:column;gap:12px">
            <div class="card" style="padding:12px 14px;background:var(--surface-alt);font-size:0.82rem">
              <strong>🔑 Khôi phục mật khẩu qua Email OTP</strong>
              <p class="muted" style="margin:4px 0 0;font-size:0.8rem">Nhập email tài khoản của bạn. Hệ thống sẽ gửi mã OTP 6 chữ số (hiệu lực 5 phút) về hộp thư để bạn đặt lại mật khẩu mới an toàn.</p>
            </div>
            <label>Email tài khoản đã đăng ký
              <input type="email" name="email" id="forgotEmailInput" required placeholder="emailcuaban@gmail.com" />
            </label>
            <button type="submit" class="btn btn-primary" id="btnSendForgotOtp">📧 Gửi mã OTP khôi phục về Email</button>
            <div style="text-align:center">
              <button type="button" class="link-btn" style="font-size:0.83rem" data-action="auth-forgot-back-login">← Quay lại đăng nhập</button>
            </div>
          </form>

          <form id="forgotStep2Form" class="hidden" style="display:flex;flex-direction:column;gap:11px">
            <div class="card" style="background:var(--accent-soft);border-color:var(--accent)">
              <strong>📧 Nhập mã OTP &amp; Tạo mật khẩu mới</strong>
              <p id="forgotOtpStatusText" class="muted" style="margin:4px 0 0;font-size:0.82rem"></p>
              <div id="forgotOtpDemoHint" class="mono" style="margin-top:6px;font-weight:700;color:var(--primary)"></div>
            </div>
            <label>Mã OTP 6 chữ số từ Email
              <input name="otp_code" id="forgotOtpInput" required pattern="[0-9]{6}" maxlength="6" placeholder="123456" class="mono" style="font-size:1.35rem;letter-spacing:0.32em;text-align:center" />
            </label>
            <label>Mật khẩu mới (&gt;12 ký tự: hoa, thường, số, ký tự đặc biệt)
              <input type="password" name="new_password" id="forgotNewPwd" required minlength="13" placeholder="Ví dụ: HtbLand@2026!New" />
            </label>
            <label>Nhập lại mật khẩu mới
              <input type="password" name="confirm_password" id="forgotConfirmPwd" required minlength="13" placeholder="Nhập lại chính xác mật khẩu mới" />
            </label>
            <button type="submit" class="btn btn-gold">✓ Xác nhận &amp; Đặt lại mật khẩu</button>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <button type="button" class="btn btn-outline btn-sm" data-action="forgot-back-step1">← Đổi email khác</button>
              <button type="button" class="btn btn-ghost-sm" id="btnResendForgotOtp" data-action="forgot-resend-otp" disabled>Gửi lại mã (60s)</button>
            </div>
          </form>
        </div>
      </div>
    `);
  }

  let forgotCountdownTimer = null;
  function startForgotOtpCountdown(sec = 60) {
    if (forgotCountdownTimer) clearInterval(forgotCountdownTimer);
    let left = sec;
    const btn = document.getElementById('btnResendForgotOtp');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = `Gửi lại mã (${left}s)`;
    forgotCountdownTimer = setInterval(() => {
      left -= 1;
      const b = document.getElementById('btnResendForgotOtp');
      if (!b) { clearInterval(forgotCountdownTimer); return; }
      if (left <= 0) {
        clearInterval(forgotCountdownTimer);
        b.disabled = false;
        b.textContent = '↻ Gửi lại mã OTP';
      } else {
        b.textContent = `Gửi lại mã (${left}s)`;
      }
    }, 1000);
  }

  let regCountdownTimer = null;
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
      <h2>🔐 Bảo vệ Tài khoản Cá nhân &amp; MFA/2FA</h2>
      ${u.password_expired ? `
        <div class="card" style="background:rgba(201,59,59,0.12);border-color:var(--danger);margin-bottom:12px">
          <strong style="color:var(--danger)">⚠ MẬT KHẨU ĐÃ QUÁ HẠN 90 NGÀY (${u.password_age_days} ngày)</strong>
          <div style="font-size:0.84rem;margin-top:4px">Theo chính sách bảo mật, mọi thao tác hệ thống đang bị tạm khóa cho tới khi bạn đổi mật khẩu mới đạt chuẩn an toàn.</div>
        </div>` : ''}
      <div class="detail-grid" style="margin-top:12px">
        <form class="card" id="changePwdForm" style="display:flex;flex-direction:column;gap:10px">
          <h3 style="margin:0">Đổi mật khẩu định kỳ (90 ngày)</h3>
          <div class="muted" style="font-size:0.8rem">Tuổi mật khẩu hiện tại: <strong>${u.password_age_days} ngày</strong>. Không được trùng 5 mật khẩu gần nhất, độ dài &gt;12 ký tự gồm chữ hoa, thường, số, ký tự đặc biệt.</div>
          <label>Mật khẩu hiện tại <input type="password" name="current_password" required /></label>
          <label>Mật khẩu mới <input type="password" name="new_password" required minlength="13" /></label>
          <button type="submit" class="btn btn-primary">Cập nhật mật khẩu</button>
        </form>

        <div class="card">
          <h3 style="margin-top:0">Xác thực Đa nhân tố (MFA / 2FA TOTP)</h3>
          <p>Trạng thái hiện tại: <span class="tag ${u.mfa_enabled ? 'tag-success' : 'tag-warn'}">${u.mfa_enabled ? 'ĐANG BẬT BẢO VỆ 2FA' : 'CHƯA BẬT'}</span></p>
          ${!u.mfa_enabled ? `
            <button class="btn btn-gold btn-sm" id="btnStartMfaSetup">Khởi tạo khóa bí mật TOTP 2FA</button>
            <div id="mfaSetupArea" style="margin-top:12px"></div>
          ` : `
            <p class="muted" style="font-size:0.82rem">Tài khoản được bảo vệ lớp thứ hai bằng chuẩn TOTP RFC 6238 (tương thích Google Authenticator / Authy).</p>
            ${['admin', 'moderator', 'accountant'].includes(u.role)
              ? '<div class="tag tag-verified">Bắt buộc duy trì 2FA đối với tài khoản quản trị</div>'
              : '<button class="btn btn-danger btn-sm" data-action="disable-mfa">Tắt 2FA</button>'}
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
            <div class="mono" style="background:var(--surface-alt);padding:10px;border-radius:8px;word-break:break-all;font-size:0.78rem">
              Secret Base32: <strong>${esc(res.secret)}</strong><br/>
              ${res.demo_current_code ? `Mã xác thực TOTP hiện tại: <strong style="color:var(--primary)">${esc(res.demo_current_code)}</strong>` : ''}
            </div>
            <form id="confirmMfaEnableForm" style="display:flex;gap:8px;margin-top:10px">
              <input name="otp_code" required placeholder="Nhập mã 6 số" value="${esc(res.demo_current_code || '')}" />
              <button type="submit" class="btn btn-success btn-sm">Kích hoạt</button>
            </form>
          `;
        } catch (e) { showToast(e.message, 'error'); }
      };
    }
  }

  async function renderSecurityPolicyView() {
    const root = document.getElementById('securityPolicyRoot');
    if (!root) return;
    if (!isStaffRole(window.SafeLandState.user)) {
      root.innerHTML = '';
      return;
    }
    try {
      const data = await apiFetch('/api/security/policy');
      root.innerHTML = `
        <div class="section-header">
          <div>
            <h2>Chính sách Bảo mật, 10 Trụ cột An toàn Web &amp; Báo cáo Sự cố</h2>
            <p class="muted">Phiên bản ${esc(data.version)} — Tổng hợp đầy đủ kiến trúc phòng thủ chiều sâu (Defense-in-Depth) triển khai trên HTB Land.</p>
          </div>
          <span class="tag tag-success">✓ Đạt chuẩn 10/10 tiêu chí</span>
        </div>

        <div class="property-grid" style="margin-bottom:24px">
          ${data.pillars.map((pl) => `
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <span class="tag tag-vip">#${pl.id} • ${esc(pl.level)}</span>
                <span class="tag tag-success">● ${esc(pl.status)}</span>
              </div>
              <h3 style="margin:0 0 6px;font-size:1rem;color:var(--primary)">${esc(pl.title)}</h3>
              <p class="muted" style="margin:0;font-size:0.86rem">${esc(pl.detail)}</p>
            </div>
          `).join('')}
        </div>

        <div class="detail-grid" style="margin-top:0">
          <div class="card">
            <h3 style="margin-top:0">🎓 Nâng cao Nhận thức An toàn Thông tin</h3>
            <ul style="padding-left:18px;line-height:1.85">
              ${data.awareness_tips.map((t) => `<li>${esc(t)}</li>`).join('')}
            </ul>
            <div style="background:var(--surface-alt);padding:14px;border-radius:12px;margin-top:14px">
              <strong>Triển khai HTTPS/SSL chuẩn Let's Encrypt:</strong>
              <div class="muted" style="font-size:0.84rem;margin-top:4px">
                Hệ thống tích hợp sẵn máy chủ HTTPS TLS 1.2/1.3 kèm HSTS và bộ tệp triển khai production: <span class="mono">deploy/nginx-https.conf</span>, <span class="mono">deploy/apache-https.conf</span> và kịch bản tự động hóa <span class="mono">deploy/setup-https-letsencrypt.sh</span>.
              </div>
            </div>
          </div>

          <form class="card" id="securityIncidentForm" style="display:flex;flex-direction:column;gap:10px">
            <h3 style="margin:0">🚨 Quy trình Báo cáo &amp; Xử lý Sự cố Bảo mật</h3>
            <p class="muted" style="margin:0;font-size:0.84rem">Gửi trực tiếp tới Đội SOC khi phát hiện dấu hiệu giả mạo, rò rỉ dữ liệu hoặc lỗ hổng.</p>
            <input name="reporter_name" required placeholder="Họ tên người báo cáo" value="${esc(window.SafeLandState.user?.full_name || '')}" />
            <input type="email" name="reporter_email" required placeholder="Email nhận phản hồi" value="${esc(window.SafeLandState.user?.email || '')}" />
            <div class="form-grid-2" style="margin:0">
              <select name="incident_type">
                <option>Nghi ngờ lừa đảo / Phishing</option>
                <option>Phát hiện lỗ hổng bảo mật</option>
                <option>Tài khoản bị truy cập trái phép</option>
                <option>Rò rỉ thông tin cá nhân</option>
              </select>
              <select name="severity">
                <option value="HIGH">Mức độ: CAO</option>
                <option value="CRITICAL">Mức độ: KHẨN CẤP</option>
                <option value="MEDIUM">Mức độ: TRUNG BÌNH</option>
              </select>
            </div>
            <textarea name="description" rows="3" required placeholder="Mô tả chi tiết sự cố, thời gian, URL liên quan..."></textarea>
            <button type="submit" class="btn btn-danger">Gửi cảnh báo sự cố tới SOC</button>
          </form>
        </div>

        <!-- Phase 4 Governance: SLA, Audit/Pentest, Security Culture & Docs -->
        <div class="detail-grid" style="margin-top:20px">
          <div class="card">
            <h3 style="margin-top:0">⏱️ Cam kết Xử lý Sự cố (SLA — IRP 6 Bước)</h3>
            <p class="muted" style="font-size:0.83rem;margin-top:0">Chu trình NIST: Chuẩn bị → Phát hiện → Cô lập → Khắc phục → Phục hồi → Rút kinh nghiệm.</p>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Mức độ</th><th>Tiếp nhận</th><th>Cô lập</th><th>Khắc phục</th></tr></thead>
                <tbody>
                  ${(data.incident_sla || []).map((s) => `
                    <tr>
                      <td><span class="tag ${s.severity === 'CRITICAL' || s.severity === 'HIGH' ? 'tag-danger' : s.severity === 'MEDIUM' ? 'tag-warn' : 'tag-buy'}">${esc(s.severity)}</span></td>
                      <td class="mono">${esc(s.acknowledge)}</td>
                      <td class="mono">${esc(s.contain)}</td>
                      <td class="mono">${esc(s.resolve)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h3 style="margin-top:0">📋 Kế hoạch Audit, Pentest &amp; Đào tạo Định kỳ</h3>
            ${(data.audit_schedule || []).map((a) => `
              <div style="padding:7px 0;border-bottom:1px solid var(--surface-alt);font-size:0.83rem">
                <strong>${esc(a.activity)}</strong> <span class="tag tag-vip">${esc(a.cadence)}</span>
                <div class="muted" style="margin-top:2px">${esc(a.scope)}</div>
              </div>
            `).join('')}
            <h4 style="margin:12px 0 6px">🎓 Văn hóa Bảo mật &amp; Đào tạo Nhân sự</h4>
            ${(data.training_program || []).map((t) => `
              <div style="padding:5px 0;font-size:0.82rem">
                <strong>${esc(t.audience)}</strong> (<span class="mono">${esc(t.cadence)}</span>): <span class="muted">${esc(t.focus)}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <h3 style="margin-top:0">📚 Bộ Tài liệu Quản trị, Vận hành &amp; Hạ tầng Chống DDoS (docs/)</h3>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">
            ${(data.governance_docs || []).map((doc) => `
              <div style="background:var(--surface-alt);padding:12px;border-radius:10px">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <span class="mono" style="font-size:0.78rem;color:var(--primary);font-weight:700">${esc(doc.file)}</span>
                  <span class="tag ${doc.available ? 'tag-success' : 'tag-warn'}">${doc.available ? '✓ Sẵn sàng' : 'Thiếu'}</span>
                </div>
                <div class="muted" style="font-size:0.82rem;margin-top:6px">${esc(doc.title)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải chính sách bảo mật: ${esc(e.message)}</div>`;
    }
  }

  function bindStaticControls() {
    document.getElementById('btnCloseModal').onclick = closeModal;
    document.getElementById('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });

    // Search & filter controls
    document.querySelectorAll('.tx-tab').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.tx-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        window.SafeLandState.activeTxType = btn.dataset.tx;
        window.CustomerModule.loadProperties();
      };
    });

    document.getElementById('btnToggleAdvFilters').onclick = () => {
      document.getElementById('advFilterBox').classList.toggle('hidden');
    };
    document.getElementById('btnRunSearch').onclick = () => window.CustomerModule.loadProperties();
    document.getElementById('filterQ').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') window.CustomerModule.loadProperties();
    });
    document.getElementById('filterProvince').onchange = () => {
      window.CustomerModule.updateDistrictFilter();
      window.CustomerModule.loadProperties();
    };
    document.getElementById('filterDistrict').onchange = () => {
      window.CustomerModule.updateWardFilter();
      window.CustomerModule.loadProperties();
    };
    ['filterPropType', 'filterWard', 'filterPriceRange', 'filterAreaRange', 'filterBedrooms', 'filterDirection', 'filterLegal', 'filterSort'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.onchange = () => {
        if (id === 'filterPropType') {
          document.querySelectorAll('#quickCategoryPills .cat-pill').forEach((b) => b.classList.toggle('active', (b.dataset.type || '') === el.value));
        }
        window.CustomerModule.loadProperties();
      };
    });

    document.getElementById('btnResetFilters').onclick = () => {
      ['filterQ', 'filterPropType', 'filterProvince', 'filterDistrict', 'filterWard', 'filterPriceRange', 'filterAreaRange', 'filterBedrooms', 'filterDirection', 'filterLegal'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      window.SafeLandState.activeTxType = '';
      document.querySelectorAll('.tx-tab').forEach((b, i) => b.classList.toggle('active', i === 0));
      document.querySelectorAll('#quickCategoryPills .cat-pill').forEach((b, i) => b.classList.toggle('active', i === 0));
      window.CustomerModule.loadProperties();
    };

    document.getElementById('btnSaveCurrentSearch').onclick = () => window.CustomerModule.saveCurrentSearch();
    document.getElementById('btnOpenWishlist').onclick = () => window.CustomerModule.openWishlistModal();
    document.getElementById('btnOpenSavedSearches').onclick = () => window.CustomerModule.openSavedSearchesModal();
    document.getElementById('btnOpenCompareModal').onclick = () => window.CustomerModule.openCompareModal();
    document.getElementById('btnClearCompare').onclick = () => {
      window.SafeLandState.compareIds = [];
      window.CustomerModule.updateCompareDock();
      window.CustomerModule.renderPropertyGrid(window.SafeLandState.properties);
    };

    // Map controls
    document.getElementById('mapCityPreset').onchange = (e) => {
      const [lat, lng] = e.target.value.split(',').map(Number);
      window.MapSearchModule.setCity(lat, lng);
    };
    document.getElementById('mapRadiusSlider').oninput = (e) => window.MapSearchModule.setRadius(e.target.value);
    document.getElementById('btnMapSearchRadius').onclick = () => window.MapSearchModule.searchByRadius();
    document.getElementById('btnMapResetRadius').onclick = () => window.MapSearchModule.showAll();

    // Insights subtabs
    document.querySelectorAll('#insightsTabs .pill-tab').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('#insightsTabs .pill-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('#view-insights .subtab-panel').forEach((p) => p.classList.toggle('active', p.id === `subtab-${btn.dataset.subtab}`));
      };
    });
    document.getElementById('btnCalcFengShui').onclick = () => window.FengShuiTool.render();

    // Homepage live mortgage estimator
    const updateHomeLoanCalc = () => {
      const priceTy = Number(document.getElementById('homeLoanPrice')?.value || 12.8);
      const pct = Number(document.getElementById('homeLoanPct')?.value || 70);
      const years = Math.max(1, Number(document.getElementById('homeLoanYears')?.value || 20));
      const rate = Number(document.getElementById('homeLoanRate')?.value || 7.5);
      const pctLbl = document.getElementById('homeLoanPctLabel');
      if (pctLbl) pctLbl.textContent = `${pct}%`;
      const principalVnd = priceTy * 1e9 * (pct / 100);
      const downVnd = priceTy * 1e9 - principalVnd;
      const r = rate / 100 / 12;
      const n = years * 12;
      const monthly = r > 0 ? (principalVnd * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1) : principalVnd / n;
      const mEl = document.getElementById('homeLoanMonthly');
      const aEl = document.getElementById('homeLoanAmount');
      const dEl = document.getElementById('homeLoanDown');
      if (mEl) mEl.textContent = `${(monthly / 1e6).toFixed(1).replace('.', ',')} tr/th`;
      if (aEl) aEl.textContent = `${(principalVnd / 1e9).toFixed(2).replace('.', ',')} tỷ VNĐ`;
      if (dEl) dEl.textContent = `${(downVnd / 1e9).toFixed(2).replace('.', ',')} tỷ VNĐ`;
    };
    ['homeLoanPrice', 'homeLoanPct', 'homeLoanYears', 'homeLoanRate'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', updateHomeLoanCalc);
    });
    updateHomeLoanCalc();
  }

  function bindDelegatedEvents() {
    // Global click delegation (strict CSP — zero inline onclick!)
    document.addEventListener('click', async (e) => {
      const navTarget = e.target.closest('[data-nav]');
      if (navTarget) {
        e.preventDefault();
        switchView(navTarget.dataset.nav);
        return;
      }

      const el = e.target.closest('[data-action]');
      if (!el) return;
      const act = el.dataset.action;

      if (act === 'open-detail') {
        e.stopPropagation();
        window.CustomerModule.openDetail(Number(el.dataset.id));
      } else if (act === 'quick-cat') {
        const typeVal = el.dataset.type || '';
        const sel = document.getElementById('filterPropType');
        if (sel) sel.value = typeVal;
        document.querySelectorAll('#quickCategoryPills .cat-pill').forEach((b) => b.classList.toggle('active', b === el));
        window.CustomerModule.loadProperties();
      } else if (act === 'quick-province') {
        const provVal = el.dataset.province || '';
        const pSel = document.getElementById('filterProvince');
        if (pSel) {
          pSel.value = provVal;
          window.CustomerModule.updateDistrictFilter();
        }
        window.CustomerModule.loadProperties();
        document.getElementById('propertyGrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (act === 'open-ai-handover') {
        document.getElementById('aiFabBtn')?.click();
        setTimeout(() => document.getElementById('aiHeaderHandover')?.click(), 180);
      } else if (act === 'toggle-wishlist') {
        e.stopPropagation();
        window.CustomerModule.toggleWishlist(Number(el.dataset.id));
      } else if (act === 'toggle-compare') {
        e.stopPropagation();
        window.CustomerModule.toggleCompare(Number(el.dataset.id));
      } else if (act === 'focus-map-prop' && !e.target.closest('button')) {
        window.MapSearchModule.focusProperty(Number(el.dataset.lat), Number(el.dataset.lng));
      } else if (act === 'media-tab') {
        const mode = el.dataset.mode;
        document.querySelectorAll('#detailMediaTabs .pill-tab').forEach((b) => b.classList.toggle('active', b === el));
        document.getElementById('detailMediaPhoto').classList.toggle('hidden', mode !== 'photo');
        document.getElementById('detailMediaVr').classList.toggle('hidden', mode !== 'vr360');
        document.getElementById('detailMediaVideo').classList.toggle('hidden', mode !== 'video');
        if (mode === 'vr360') window.VR360Viewer.mount('detailMediaVr', el.dataset.theme);
        else window.VR360Viewer.stop();
        const vid = document.getElementById('detailVideoPlayer');
        if (vid && mode !== 'video') vid.pause();
      } else if (act === 'switch-thumb') {
        const main = document.getElementById('detailMainImg');
        if (main) main.src = el.dataset.src;
        el.parentElement.querySelectorAll('img').forEach((img) => img.classList.toggle('active', img === el));
      } else if (act === 'reveal-phone') {
        try {
          const res = await apiFetch(`/api/properties/${el.dataset.id}/phone`, { method: 'POST' });
          el.textContent = `📞 ${res.phone} (${res.seller_name})`;
          showToast(`Số điện thoại người đăng: ${res.phone}`, 'success');
        } catch (err) { showToast(err.message, 'error'); }
      } else if (act === 'read-news') {
        window.CustomerModule.openNewsModal(Number(el.dataset.id));
      } else if (act === 'apply-saved-search') {
        const filters = JSON.parse(el.dataset.filters || '{}');
        closeModal();
        switchView('explore');
        window.CustomerModule.loadProperties(filters);
        showToast('Đã áp dụng bộ lọc đã lưu!', 'success');
      } else if (act === 'delete-saved-search') {
        await apiFetch(`/api/saved-searches/${el.dataset.id}`, { method: 'DELETE' });
        window.CustomerModule.syncSavedSearches();
        window.CustomerModule.openSavedSearchesModal('saved');
      } else if (act === 'notif-modal-tab') {
        const t = el.dataset.tab;
        el.parentElement.querySelectorAll('.pill-tab').forEach((b) => b.classList.toggle('active', b === el));
        document.getElementById('notifModalTab-notifications')?.classList.toggle('hidden', t !== 'notifications');
        document.getElementById('notifModalTab-chats')?.classList.toggle('hidden', t !== 'chats');
        document.getElementById('notifModalTab-saved')?.classList.toggle('hidden', t !== 'saved');
      } else if (act === 'mark-notif-read') {
        await apiFetch(`/api/notifications/${el.dataset.id}/read`, { method: 'POST' });
        await window.CustomerModule.openSavedSearchesModal('notifications');
      } else if (act === 'mark-all-notifs-read') {
        const res = await apiFetch('/api/notifications/read-all', { method: 'POST' });
        showToast(res.message, 'success');
        await window.CustomerModule.openSavedSearchesModal('notifications');
      } else if (act === 'open-notif-link') {
        await apiFetch(`/api/notifications/${el.dataset.id}/read`, { method: 'POST' });
        window.CustomerModule.syncSavedSearches();
        const targetView = el.dataset.view || 'explore';
        const targetTab = el.dataset.tab || '';
        if (targetView === 'chat' && targetTab) {
          window.CustomerModule.openLeadChat(Number(targetTab));
        } else {
          closeModal();
          if (targetView === 'admin' && targetTab) {
            window.SafeLandState.currentView = 'admin';
            document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-admin'));
            document.querySelectorAll('#mainNav .nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === 'admin'));
            window.AdminModule.render(targetTab);
          } else if (targetView === 'agent' && targetTab) {
            switchView('agent');
            window.AgentModule.render(targetTab);
          } else {
            switchView(targetView);
          }
        }
      } else if (act === 'remove-draft-img') {
        const idx = Number(el.dataset.idx);
        const arr = window.SafeLandState.draftListingImages || [];
        if (idx >= 0 && idx < arr.length) {
          arr.splice(idx, 1);
          window.SafeLandState.draftListingImages = arr;
          window.AgentModule.renderDraftImagesPreview();
        }
      } else if (act === 'open-lead-chat') {
        window.CustomerModule.openLeadChat(Number(el.dataset.id));
      } else if (act === 'quick-chat-reply') {
        const inp = document.getElementById('leadChatInput');
        if (inp) { inp.value = el.dataset.text; inp.focus(); }
      } else if (act === 'call-phone') {
        const phone = el.dataset.phone || '';
        const name = el.dataset.name || 'Khách hàng';
        try { await navigator.clipboard?.writeText(phone); } catch {}
        showToast(`📞 Đang gọi ${name}: ${phone} (Đã sao chép SĐT vào clipboard!)`, 'success');
        window.location.href = `tel:${phone}`;
      } else if (act === 'auth-mode') {
        const m = el.dataset.mode;
        el.parentElement.querySelectorAll('.pill-tab').forEach((b) => b.classList.toggle('active', b === el));
        document.getElementById('authLoginBox')?.classList.toggle('hidden', m !== 'login');
        document.getElementById('registerFlowBox')?.classList.toggle('hidden', m !== 'register');
        document.getElementById('forgotFlowBox')?.classList.add('hidden');
      } else if (act === 'auth-forgot-open') {
        const pre = document.getElementById('loginEmail')?.value?.trim() || '';
        document.getElementById('authLoginBox')?.classList.add('hidden');
        document.getElementById('registerFlowBox')?.classList.add('hidden');
        document.getElementById('forgotFlowBox')?.classList.remove('hidden');
        document.getElementById('forgotStep1Form')?.classList.remove('hidden');
        document.getElementById('forgotStep2Form')?.classList.add('hidden');
        const inp = document.getElementById('forgotEmailInput');
        if (inp) {
          if (pre) inp.value = pre;
          inp.focus();
        }
      } else if (act === 'auth-forgot-back-login') {
        document.getElementById('forgotFlowBox')?.classList.add('hidden');
        document.getElementById('authLoginBox')?.classList.remove('hidden');
        document.getElementById('loginForm')?.classList.remove('hidden');
        document.getElementById('mfaVerifyForm')?.classList.add('hidden');
      } else if (act === 'forgot-back-step1') {
        document.getElementById('forgotStep2Form')?.classList.add('hidden');
        document.getElementById('forgotStep1Form')?.classList.remove('hidden');
      } else if (act === 'forgot-resend-otp') {
        const email = window.SafeLandState.pendingForgotEmail;
        if (!email) return;
        try {
          el.disabled = true;
          const res = await apiFetch('/api/auth/forgot-password/send-otp', { method: 'POST', body: { email } });
          showToast(res.message, 'success');
          document.getElementById('forgotOtpStatusText').textContent = res.message;
          document.getElementById('forgotOtpDemoHint').textContent = res.demo_email_otp ? `Mã OTP khôi phục (cục bộ): ${res.demo_email_otp}` : '';
          startForgotOtpCountdown(res.cooldown_seconds || 60);
        } catch (err) {
          el.disabled = false;
          showToast(err.message, 'error');
        }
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
          document.getElementById('regOtpDemoHint').textContent = res.demo_email_otp ? `Mã OTP xác thực (cục bộ): ${res.demo_email_otp}` : '';
          startRegOtpCountdown(res.cooldown_seconds || 60);
        } catch (err) {
          el.disabled = false;
          showToast(err.message, 'error');
        }
      } else if (act === 'fill-demo') {
        document.getElementById('loginEmail').value = el.dataset.email;
        document.getElementById('loginPwd').value = el.dataset.pwd;
      } else if (act === 'open-account-security') {
        openAccountSecurityModal();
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
        window.CustomerModule.syncWishlist();
        window.CustomerModule.syncSavedSearches();
        showToast('Đã đăng xuất an toàn.', 'success');
        switchView('explore');
      }
      // Agent actions
      else if (act === 'agent-tab') window.AgentModule.setTab(el.dataset.tab);
      else if (act === 'agent-new-listing') window.AgentModule.openNewListingModal();
      else if (act === 'agent-promote-modal') window.AgentModule.openPromoteModal(Number(el.dataset.id));
      else if (act === 'agent-ekyc-modal') window.AgentModule.openEkycModal();
      else if (act === 'agent-print-invoice') window.AgentModule.openInvoiceModal(el.dataset.inv);
      else if (act === 'agent-toggle-vis') {
        await apiFetch(`/api/agent/listings/${el.dataset.id}`, { method: 'PUT', body: { is_visible: el.dataset.vis === '1' } });
        showToast('Đã thay đổi trạng thái ẩn/hiện tin.', 'success');
        window.AgentModule.render();
      } else if (act === 'agent-delete-listing') {
        if (!confirm('Xác nhận xóa vĩnh viễn tin đăng này?')) return;
        await apiFetch(`/api/agent/listings/${el.dataset.id}`, { method: 'DELETE' });
        showToast('Đã xóa tin đăng.', 'success');
        window.AgentModule.render();
      } else if (act === 'agent-buy-pro') {
        try {
          const res = await apiFetch('/api/agent/wallet/membership', { method: 'POST' });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message, 'success');
          window.AgentModule.render();
        } catch (err) { showToast(err.message, 'error'); }
      }
      // Admin & SOC actions
      else if (act === 'admin-tab') window.AdminModule.setTab(el.dataset.tab);
      else if (act === 'admin-refresh') window.AdminModule.render();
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
      } else if (act === 'admin-ekyc') {
        const res = await apiFetch(`/api/admin/users/${el.dataset.id}/ekyc`, { method: 'POST', body: { status: el.dataset.st } });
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
      } else if (act === 'admin-reconcile') {
        const res = await apiFetch(`/api/admin/transactions/${el.dataset.id}/reconcile`, { method: 'POST' });
        showToast(res.message, 'success');
        window.AdminModule.render();
      } else if (act === 'admin-save-plan') {
        const id = el.dataset.id;
        const price = Number(document.getElementById(`planPrice-${id}`).value);
        const duration_days = Number(document.getElementById(`planDays-${id}`).value);
        const res = await apiFetch(`/api/admin/pricing/${id}`, { method: 'PUT', body: { price, duration_days } });
        showToast(res.message, 'success');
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
        if (!confirm('Phục hồi cơ sở dữ liệu về bản sao lưu này? Hệ thống sẽ tự tạo bản snapshot dự phòng trước khi phục hồi.')) return;
        const res = await apiFetch(`/api/admin/security/backups/${el.dataset.id}/restore`, { method: 'POST' });
        showToast(res.message, 'success');
        window.AdminModule.render();
      }
    });

    // Global change delegation for inline selects
    document.addEventListener('change', async (e) => {
      const el = e.target;
      const act = el.dataset?.action;
      if (!act) return;
      try {
        if (act === 'agent-sale-status') {
          await apiFetch(`/api/agent/listings/${el.dataset.id}`, { method: 'PUT', body: { sale_status: el.value } });
          showToast('Đã cập nhật trạng thái bán BĐS.', 'success');
        } else if (act === 'agent-lead-status') {
          await apiFetch(`/api/agent/leads/${el.dataset.id}`, { method: 'PATCH', body: { status: el.value } });
          showToast('Đã cập nhật trạng thái khách hàng.', 'success');
        } else if (act === 'admin-change-role') {
          const res = await apiFetch(`/api/admin/users/${el.dataset.id}/role`, { method: 'PATCH', body: { role: el.value } });
          showToast(res.message, 'success');
          window.AdminModule.render();
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Global submit delegation for all forms
    document.addEventListener('submit', async (e) => {
      const form = e.target;
      if (!form || !form.id) return;
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form).entries());

      try {
        if (form.id === 'loginForm') {
          const res = await apiFetch('/api/auth/login', { method: 'POST', body: fd });
          if (res.mfa_required) {
            document.getElementById('loginForm').classList.add('hidden');
            const mfaForm = document.getElementById('mfaVerifyForm');
            mfaForm.classList.remove('hidden');
            document.getElementById('mfaChallengeInput').value = res.challenge_token;
            if (res.demo_totp_hint) {
              document.getElementById('mfaDemoHint').textContent = `Mã xác thực TOTP hiện hành: ${res.demo_totp_hint}`;
              document.getElementById('mfaOtpInput').value = res.demo_totp_hint;
            }
            showToast(res.message, 'info');
            return;
          }
          window.SafeLandState.user = res.user;
          updateAuthUI();
          closeModal();
          showToast(res.message, res.password_expired ? 'error' : 'success');
          if (res.password_expired) {
            openAccountSecurityModal();
            return;
          }
          await Promise.all([
            window.CustomerModule.syncWishlist(),
            window.CustomerModule.syncSavedSearches()
          ]);
          if ((window.SafeLandState.unreadNotifications || 0) > 0) {
            showToast(`🔔 Bạn có ${window.SafeLandState.unreadNotifications} thông báo mới (bấm biểu tượng chuông 🔔 để xem)!`, 'info');
          }
          if (window.SafeLandState.currentView === 'agent') window.AgentModule.render();
          if (window.SafeLandState.currentView === 'admin') window.AdminModule.render();
        } else if (form.id === 'mfaVerifyForm') {
          const res = await apiFetch('/api/auth/verify-mfa', { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          closeModal();
          showToast(res.message, res.password_expired ? 'error' : 'success');
          if (res.password_expired) {
            openAccountSecurityModal();
            return;
          }
          await Promise.all([
            window.CustomerModule.syncWishlist(),
            window.CustomerModule.syncSavedSearches()
          ]);
          if ((window.SafeLandState.unreadNotifications || 0) > 0) {
            showToast(`🔔 Bạn có ${window.SafeLandState.unreadNotifications} thông báo chờ xử lý!`, 'info');
          }
          if (res.user.role === 'moderator') {
            window.SafeLandState.currentView = 'admin';
            document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-admin'));
            document.querySelectorAll('#mainNav .nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === 'admin'));
            window.AdminModule.render('moderation');
          } else if (['admin', 'accountant'].includes(res.user.role)) {
            switchView('admin');
          }
        } else if (form.id === 'registerStep1Form') {
          if (fd.password !== fd.confirm_password) {
            showToast('Mật khẩu nhập lại không khớp! Vui lòng kiểm tra lại.', 'error');
            document.getElementById('regConfirmPwd')?.focus();
            return;
          }
          const btn = document.getElementById('btnSendRegOtp');
          if (btn) { btn.disabled = true; btn.textContent = 'Đang gửi mã OTP...'; }
          try {
            const res = await apiFetch('/api/auth/register/send-otp', { method: 'POST', body: fd });
            window.SafeLandState.pendingRegister = fd;
            document.getElementById('registerStep1Form').classList.add('hidden');
            document.getElementById('registerStep2Form').classList.remove('hidden');
            document.getElementById('regOtpStatusText').textContent = res.message;
            const hint = document.getElementById('regOtpDemoHint');
            if (res.demo_email_otp) {
              hint.textContent = `Mã OTP xác thực (cục bộ): ${res.demo_email_otp}`;
              document.getElementById('regOtpInput').value = res.demo_email_otp;
            } else {
              hint.textContent = `✓ Đã gửi email xác thực tới ${fd.email}`;
              document.getElementById('regOtpInput').value = '';
            }
            document.getElementById('regOtpInput').focus();
            startRegOtpCountdown(res.cooldown_seconds || 60);
            showToast(res.message, 'success');
          } finally {
            if (btn) { btn.disabled = false; btn.textContent = '📧 Gửi mã OTP 6 số về Email'; }
          }
        } else if (form.id === 'registerStep2Form') {
          const draft = window.SafeLandState.pendingRegister || {};
          const res = await apiFetch('/api/auth/register', { method: 'POST', body: { ...draft, otp_code: fd.otp_code } });
          window.SafeLandState.pendingRegister = null;
          window.SafeLandState.user = res.user;
          updateAuthUI();
          closeModal();
          showToast(res.message, 'success');
          window.CustomerModule.syncWishlist();
          window.CustomerModule.syncSavedSearches();
        } else if (form.id === 'forgotStep1Form') {
          const btn = document.getElementById('btnSendForgotOtp');
          if (btn) { btn.disabled = true; btn.textContent = 'Đang gửi mã OTP...'; }
          try {
            const res = await apiFetch('/api/auth/forgot-password/send-otp', { method: 'POST', body: { email: fd.email } });
            window.SafeLandState.pendingForgotEmail = fd.email;
            document.getElementById('forgotStep1Form').classList.add('hidden');
            document.getElementById('forgotStep2Form').classList.remove('hidden');
            document.getElementById('forgotOtpStatusText').textContent = res.message;
            const hint = document.getElementById('forgotOtpDemoHint');
            if (res.demo_email_otp) {
              hint.textContent = `Mã OTP khôi phục (cục bộ): ${res.demo_email_otp}`;
              document.getElementById('forgotOtpInput').value = res.demo_email_otp;
            } else {
              hint.textContent = `✓ Đã gửi mã OTP khôi phục tới ${fd.email}`;
              document.getElementById('forgotOtpInput').value = '';
            }
            document.getElementById('forgotOtpInput').focus();
            startForgotOtpCountdown(res.cooldown_seconds || 60);
            showToast(res.message, 'success');
          } finally {
            if (btn) { btn.disabled = false; btn.textContent = '📧 Gửi mã OTP khôi phục về Email'; }
          }
        } else if (form.id === 'forgotStep2Form') {
          if (fd.new_password !== fd.confirm_password) {
            showToast('Mật khẩu mới nhập lại không khớp! Vui lòng kiểm tra lại.', 'error');
            document.getElementById('forgotConfirmPwd')?.focus();
            return;
          }
          const email = window.SafeLandState.pendingForgotEmail || document.getElementById('forgotEmailInput')?.value || '';
          const res = await apiFetch('/api/auth/forgot-password/reset', {
            method: 'POST',
            body: {
              email,
              otp_code: fd.otp_code,
              new_password: fd.new_password,
              confirm_password: fd.confirm_password
            }
          });
          window.SafeLandState.pendingForgotEmail = null;
          showToast(res.message, 'success');
          // Return smoothly to Login form with email prefilled
          document.getElementById('forgotFlowBox')?.classList.add('hidden');
          document.getElementById('authLoginBox')?.classList.remove('hidden');
          document.getElementById('loginForm')?.classList.remove('hidden');
          document.getElementById('mfaVerifyForm')?.classList.add('hidden');
          const le = document.getElementById('loginEmail');
          const lp = document.getElementById('loginPwd');
          if (le) le.value = email;
          if (lp) { lp.value = ''; lp.focus(); }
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
          showToast(res.message, 'success');
          form.reset();
          window.CustomerModule.syncSavedSearches();
          if (window.SafeLandState.user && res.id) {
            window.CustomerModule.openLeadChat(res.id);
          }
        } else if (form.id === 'leadChatForm') {
          const id = Number(form.dataset.id);
          await apiFetch(`/api/leads/${id}/messages`, { method: 'POST', body: { content: fd.content } });
          form.reset();
          const fresh = await apiFetch(`/api/leads/${id}/messages`);
          const thread = document.getElementById('leadChatThread');
          if (thread) {
            const me = window.SafeLandState.user;
            const all = [];
            if (fresh.lead.message || fresh.lead.appointment_date) {
              all.push({
                sender_id: fresh.lead.customer_id,
                sender_name: fresh.lead.customer_name,
                content: (fresh.lead.appointment_date ? `[📅 Đặt lịch xem ngày ${fresh.lead.appointment_date} lúc ${fresh.lead.appointment_time || '09:00'}] ` : '') + (fresh.lead.message || 'Tôi quan tâm bất động sản này, vui lòng tư vấn giúp tôi.'),
                created_at: fresh.lead.created_at
              });
            }
            for (const m of fresh.messages) all.push(m);
            thread.innerHTML = all.map((m) => `
              <div class="chat-bubble ${me && m.sender_id === me.id ? 'me' : 'other'}">
                <div class="chat-meta">${esc(m.sender_name)} • ${fmtDate(m.created_at)}</div>
                <div>${esc(m.content)}</div>
              </div>
            `).join('');
            thread.scrollTop = thread.scrollHeight;
          }
        } else if (form.id === 'reportForm') {
          const res = await apiFetch(`/api/properties/${form.dataset.id}/report`, { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
        } else if (form.id === 'newListingForm') {
          const payload = { ...fd, images: window.SafeLandState.draftListingImages || [] };
          const res = await apiFetch('/api/agent/listings', { method: 'POST', body: payload });
          window.SafeLandState.draftListingImages = [];
          showToast(res.message, 'success');
          closeModal();
          window.AgentModule.render();
          if (res.moderation_status === 'approved') window.CustomerModule.loadProperties();
        } else if (form.id === 'promoteListingForm') {
          const res = await apiFetch(`/api/agent/listings/${form.dataset.id}/promote`, { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message, 'success');
          closeModal();
          window.AgentModule.render();
        } else if (form.id === 'walletDepositForm') {
          const res = await apiFetch('/api/agent/wallet/deposit', { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message, 'success');
          window.AgentModule.render();
        } else if (form.id === 'ekycSubmitForm') {
          const res = await apiFetch('/api/auth/ekyc', { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message, 'success');
          closeModal();
          window.AgentModule.render();
        } else if (form.id === 'adminNewPromoForm') {
          const res = await apiFetch('/api/admin/promos', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          window.AdminModule.render();
        } else if (form.id === 'adminNewsForm') {
          const res = await apiFetch('/api/admin/news', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          loadMeta();
        } else if (form.id === 'adminSeoForm') {
          const res = await apiFetch('/api/admin/seo', { method: 'PUT', body: fd });
          showToast(res.message, 'success');
          loadMeta();
        } else if (form.id === 'adminLocationForm') {
          const res = await apiFetch('/api/admin/locations', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          loadMeta();
        } else if (form.id === 'socBlockIpForm') {
          const res = await apiFetch('/api/admin/security/blocklist', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          window.AdminModule.render();
        } else if (form.id === 'conciergeLeadForm') {
          const res = await apiFetch('/api/properties/1/leads', {
            method: 'POST',
            body: {
              lead_type: 'inquiry',
              customer_name: fd.customer_name,
              customer_phone: fd.customer_phone,
              message: `[Tư vấn riêng tư VIP] ${fd.message}`
            }
          });
          showToast(res.message || 'Đã gửi yêu cầu tư vấn riêng tư tới chuyên viên!', 'success');
          form.reset();
        } else if (form.id === 'securityIncidentForm') {
          const res = await apiFetch('/api/security/incidents', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
        }
      } catch (err) {
        const extra = err.data?.details ? ' — ' + err.data.details.join('; ') : '';
        showToast(err.message + extra, 'error');
      }
    });
  }

  return { bootstrap, openAuthModal, switchView, refreshSession };
})();

document.addEventListener('DOMContentLoaded', () => {
  window.AppController.bootstrap();
});
