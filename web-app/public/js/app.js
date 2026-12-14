/* ============================================================================
   BĐS An Toàn — Slim App Shell Orchestrator
   Responsibilities:
     - Session bootstrap, auth header chip, RBAC lazy-mounting for Page 7 (/admin)
     - Header navigation indicator, dropdown/mobile menus, quick search bridge
     - Shared modals (Notifications Bell, Account Security/MFA, Incident Report, Lead Chat)
     - Dispatches Clean URL routes via window.AppRouter to independent page modules
   ============================================================================ */
'use strict';

window.AppController = (function () {
  const { esc, fmtDate, showToast, openModal, closeModal, apiFetch } = window.SafeLandAPI;

  let adminScriptPromise = null;
  let pendingAuthPrefill = '';

  function ensureAdminAssetsLoaded() {
    if (!document.getElementById('adminPageCss')) {
      const link = document.createElement('link');
      link.id = 'adminPageCss';
      link.rel = 'stylesheet';
      link.href = '/css/pages/admin.css?v=27';
      document.head.appendChild(link);
    }
    if (window.AdminModule) return Promise.resolve();
    if (adminScriptPromise) return adminScriptPromise;
    adminScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/pages/admin.page.js?v=27';
      script.onload = () => resolve();
      script.onerror = () => {
        adminScriptPromise = null;
        reject(new Error('Không thể tải mô-đun Quản trị SOC.'));
      };
      document.body.appendChild(script);
    });
    return adminScriptPromise;
  }

  function syncAdminPortalMount(isAdminControl) {
    const mainNav = document.getElementById('mainNav');
    const mainContainer = document.getElementById('mainAppContainer');
    const existingNavBtn = document.getElementById('navAdminBtn');
    const existingView = document.getElementById('page-admin');

    if (isAdminControl) {
      if (mainNav && !existingNavBtn) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nav-btn nav-btn-soc';
        btn.id = 'navAdminBtn';
        btn.dataset.route = '/admin';
        btn.dataset.navKey = 'admin';
        btn.textContent = 'SOC Admin';
        mainNav.appendChild(btn);
      }
      if (mainContainer && !existingView) {
        const sec = document.createElement('section');
        sec.className = 'view';
        sec.id = 'page-admin';
        sec.dataset.page = 'admin';
        sec.innerHTML = '<div id="adminPortalRoot"></div>';
        mainContainer.appendChild(sec);
      }
    } else {
      if (existingNavBtn) existingNavBtn.remove();
      if (existingView) existingView.remove();
    }
    updateNavIndicator(true);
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
    const navRect = nav.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    const x = btnRect.left - navRect.left;
    const w = btnRect.width;
    if (immediate) indicator.style.transition = 'none';
    indicator.style.transform = `translateX(${x}px) scaleX(${w})`;
    indicator.classList.add('is-ready');
    if (immediate) {
      void indicator.offsetWidth;
      indicator.style.transition = '';
    }
  }

  function closeAllMenus(instant = false) {
    document.querySelectorAll('.menu-popover[data-open="true"]').forEach((pop) => {
      pop.dataset.instant = instant ? 'true' : 'false';
      pop.dataset.open = 'false';
      const anchor = pop.parentElement;
      const btn = anchor && anchor.querySelector('[aria-expanded]');
      if (btn) btn.setAttribute('aria-expanded', 'false');
      if (instant) {
        requestAnimationFrame(() => { pop.dataset.instant = 'false'; });
      }
    });
  }

  function toggleMenu(btnId, popId) {
    const btn = document.getElementById(btnId);
    const pop = document.getElementById(popId);
    if (!btn || !pop) return;
    const willOpen = pop.dataset.open !== 'true';
    closeAllMenus(false);
    if (willOpen) {
      pop.dataset.instant = 'false';
      pop.dataset.open = 'true';
      btn.setAttribute('aria-expanded', 'true');
    }
  }

  async function refreshSession() {
    try {
      const me = await apiFetch('/api/auth/me');
      window.SafeLandState.user = me.user || null;
      window.SafeLandState.csrfToken = me.csrfToken || '';
      window.SafeLandState.demoMode = Boolean(me.demoMode);
      updateAuthUI();
      await syncNotifications();
    } catch (e) {
      console.error('Session refresh failed:', e);
    }
  }

  async function loadMeta() {
    try {
      const meta = await apiFetch('/api/meta');
      window.SafeLandState.meta = meta;
      if (window.CatalogPage) window.CatalogPage.populateProvinces();
    } catch (e) {
      console.error('Meta load failed:', e);
    }
  }

  function updateAuthUI() {
    const user = window.SafeLandState.user;
    const authArea = document.getElementById('authArea');
    const isAdminControl = Boolean(user && user.permissions && user.permissions.includes('admin:panel'));
    syncAdminPortalMount(isAdminControl);

    if (!authArea) return;
    if (!user) {
      authArea.innerHTML =
        '<button type="button" class="btn-text-nav" id="btnOpenAuth" data-route="/dang-nhap">Đăng nhập</button>' +
        '<button type="button" class="btn btn-outline btn-sm nav-register-btn" id="btnOpenRegister" data-route="/dang-ky">Đăng ký</button>';
      return;
    }

    const roleLabels = {
      customer: 'Khách hàng',
      agent: 'Môi giới eKYC',
      moderator: 'Kiểm duyệt viên',
      accountant: 'Kế toán đối soát',
      admin: 'SOC Admin'
    };
    const initials = (user.full_name || 'U').split(' ').slice(-2).map((w) => w[0]).join('').toUpperCase();
    authArea.innerHTML = `
      <div class="user-chip">
        <span class="user-avatar">${esc(initials)}</span>
        <div class="user-meta">
          <strong>${esc(user.full_name.split('(')[0].trim())}</strong>
          <span>${esc(roleLabels[user.role] || user.role)}${user.mfa_enabled ? ' · 2FA' : ''}</span>
        </div>
        <button type="button" class="btn-ghost-sm" data-action="open-account-security" title="Cài đặt bảo mật & MFA">⚙</button>
        <button type="button" class="btn-ghost-sm" data-action="logout" title="Đăng xuất">Thoát</button>
      </div>
    `;
  }

  async function syncNotifications() {
    const badge = document.getElementById('savedSearchCount');
    if (!window.SafeLandState.user) {
      window.SafeLandState.notifications = [];
      window.SafeLandState.unreadNotifications = 0;
      if (badge) {
        badge.textContent = '0';
        badge.dataset.count = '0';
      }
      return;
    }
    try {
      const data = await apiFetch('/api/notifications');
      window.SafeLandState.notifications = data.items || [];
      window.SafeLandState.unreadNotifications = data.unread || 0;
      if (badge) {
        badge.textContent = String(data.unread || 0);
        badge.dataset.count = String(data.unread || 0);
      }
    } catch (_) {}
  }

  async function openNotificationsDrawer() {
    if (!window.SafeLandState.user) {
      openAuthView('', 'login');
      showToast('Vui lòng đăng nhập để xem lịch hẹn và thông báo tài khoản.', 'info');
      return;
    }
    await syncNotifications();
    const list = window.SafeLandState.notifications || [];
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:16px">
        <h3 style="margin:0">Thông báo &amp; Nhật ký bảo mật tài khoản</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnMarkAllNotif">Đánh dấu đã đọc</button>
      </div>
      ${list.length === 0 ? '<p class="muted">Chưa có thông báo mới.</p>' : list.slice(0, 15).map((n) => `
        <div class="audit-json-item ${n.category === 'security_alert' ? 'sev-HIGH' : ''}">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
            <strong>${esc(n.title)}</strong>
            <span class="muted mono" style="font-size:0.75rem">${fmtDate(n.created_at)}</span>
          </div>
          <div class="muted" style="font-size:0.875rem;margin-top:4px">${esc(n.message)}</div>
        </div>
      `).join('')}
    `);
    const markBtn = document.getElementById('btnMarkAllNotif');
    if (markBtn) {
      markBtn.onclick = async () => {
        try {
          await apiFetch('/api/notifications/read-all', { method: 'POST' });
          await syncNotifications();
          showToast('Đã đánh dấu tất cả thông báo là đã đọc.', 'success');
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  }

  async function openLeadChat(leadId) {
    try {
      const data = await apiFetch(`/api/leads/${leadId}/messages`);
      const msgs = data.items || [];
      openModal(`
        <h3 style="margin-top:0">Hội thoại lịch hẹn #${leadId}</h3>
        <div style="max-height:260px;overflow-y:auto;margin-bottom:14px;display:flex;flex-direction:column;gap:8px">
          ${msgs.length === 0 ? '<p class="muted">Chưa có tin nhắn nào.</p>' : msgs.map((m) => `
            <div class="audit-json-item">
              <div style="font-size:0.8rem;font-weight:600">${esc(m.sender_name || 'Thành viên')} <span class="muted mono" style="font-weight:400">${fmtDate(m.created_at)}</span></div>
              <div style="margin-top:4px">${esc(m.content)}</div>
            </div>
          `).join('')}
        </div>
        <form id="leadChatForm" data-id="${leadId}" style="display:flex;gap:8px">
          <input name="content" required placeholder="Nhập phản hồi lịch hẹn..." />
          <button type="submit" class="btn btn-accent btn-sm">Gửi</button>
        </form>
      `);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openAccountSecurityModal() {
    const user = window.SafeLandState.user;
    if (!user) return openAuthView('', 'login');
    const ageDays = Math.floor((Date.now() - (user.password_changed_at || Date.now())) / (24 * 60 * 60 * 1000));
    openModal(`
      <h3 style="margin-top:0">Cài đặt Bảo mật Tài khoản &amp; MFA/2FA</h3>
      <div class="spec-tile" style="margin-bottom:16px">
        <div style="font-weight:600">${esc(user.full_name)} <span class="muted mono">(${esc(user.email)})</span></div>
        <div class="muted" style="font-size:0.84rem;margin-top:4px">
          Vai trò: <strong>${esc(user.role)}</strong> · MFA/2FA: <strong>${user.mfa_enabled ? 'Đang bật (TOTP)' : 'Chưa bật'}</strong> · Tuổi mật khẩu: <strong>${ageDays}/90 ngày</strong>
        </div>
      </div>

      ${!user.mfa_enabled ? `
        <div class="card card-compact" style="margin-bottom:16px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
            <div>
              <strong>Bật xác thực đa nhân tố (MFA/2FA TOTP)</strong>
              <div class="muted" style="font-size:0.82rem">Tăng cường lớp bảo vệ bằng mã 6 số chuẩn RFC 6238.</div>
            </div>
            <button type="button" class="btn btn-outline btn-sm" id="btnStartMfaSetup">Tạo mã 2FA</button>
          </div>
          <div id="mfaSetupArea" style="margin-top:12px"></div>
        </div>
      ` : ''}

      <form id="changePwdForm" style="display:flex;flex-direction:column;gap:12px">
        <h4 style="margin:0">Đổi mật khẩu (chuẩn &gt; 12 ký tự, không trùng 5 mật khẩu gần nhất)</h4>
        <label>Mật khẩu hiện tại *<input type="password" name="current_password" required /></label>
        <label>Mật khẩu mới *<input type="password" name="new_password" required minlength="13" /></label>
        <button type="submit" class="btn btn-primary btn-sm">Cập nhật mật khẩu</button>
      </form>
    `);

    const startBtn = document.getElementById('btnStartMfaSetup');
    if (startBtn) {
      startBtn.onclick = async () => {
        try {
          const setup = await apiFetch('/api/auth/mfa/setup', { method: 'POST' });
          document.getElementById('mfaSetupArea').innerHTML = `
            <div class="spec-tile" style="margin-bottom:10px">
              <div class="mono" style="font-size:0.8rem">Secret: <strong>${esc(setup.secret)}</strong></div>
              ${setup.current_demo_code ? `<div class="muted" style="font-size:0.8rem;margin-top:4px">Mã hiện tại (local): <strong class="mono">${esc(setup.current_demo_code)}</strong></div>` : ''}
            </div>
            <form id="confirmMfaEnableForm" style="display:flex;gap:8px">
              <input name="otp_code" required maxlength="6" placeholder="Nhập mã 6 số" value="${esc(setup.current_demo_code || '')}" />
              <button type="submit" class="btn btn-accent btn-sm">Kích hoạt 2FA</button>
            </form>
          `;
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  }

  function openIncidentReportModal(propertyCode = '') {
    openModal(`
      <h3 style="margin-top:0">Báo tin bất thường hoặc dấu hiệu giả mạo</h3>
      <p class="muted" style="font-size:0.9rem;margin-top:0">Thông tin phản ánh được chuyển thẳng tới bộ phận kiểm duyệt và lưu nhật ký xử lý sự cố (IRP).</p>
      <form id="securityIncidentForm" style="display:flex;flex-direction:column;gap:12px">
        <label>Tiêu đề sự việc *
          <input name="title" required placeholder="Ví dụ: Nghi ngờ ảnh sổ đỏ chỉnh sửa / rao giá ảo" value="${propertyCode ? `Báo tin bất thường #${esc(propertyCode)}` : ''}" />
        </label>
        <label>Mức độ ưu tiên
          <select name="severity">
            <option value="HIGH">Cao (Nghi ngờ lừa đảo / giả mạo sổ đỏ)</option>
            <option value="MEDIUM" selected>Trung bình (Sai thông tin / giá không khớp)</option>
            <option value="LOW">Thấp (Góp ý hiển thị)</option>
          </select>
        </label>
        <label>Mô tả chi tiết *
          <textarea name="description" required rows="4" placeholder="Mô tả chi tiết dấu hiệu bất thường hoặc mã tin liên quan..."></textarea>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-outline btn-sm" id="btnCancelInc">Đóng</button>
          <button type="submit" class="btn btn-accent btn-sm">Gửi báo cáo</button>
        </div>
      </form>
    `);
    const cancel = document.getElementById('btnCancelInc');
    if (cancel) cancel.onclick = closeModal;
  }

  function setActivePageElement(pageId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active', 'view-entering'));
    const target = document.getElementById(pageId);
    if (target) {
      target.classList.add('active', 'view-entering');
      requestAnimationFrame(() => target.classList.remove('view-entering'));
    }
  }

  function syncNavHighlight(route) {
    let activeKey = route.page;
    if (route.page === 'catalog') {
      activeKey = route.tx === 'buy' ? 'buy' : route.tx === 'rent' ? 'rent' : '';
    }
    document.querySelectorAll('#mainNav .nav-btn').forEach((b) => {
      b.classList.toggle('active', Boolean(activeKey) && b.dataset.navKey === activeKey);
    });
    updateNavIndicator(false);
  }

  async function handleRoute(route) {
    closeAllMenus(false);
    if (window.AuthPage) window.AuthPage.clearLockoutTimer();

    // RBAC Guard for Page 7: /admin
    if (route.page === 'admin') {
      const user = window.SafeLandState.user;
      if (!user || !user.permissions || !user.permissions.includes('admin:panel')) {
        showToast('Trang SOC Admin chỉ dành cho tài khoản quản trị đã xác thực.', 'error');
        window.AppRouter.navigate('/dang-nhap', { replace: true });
        return;
      }
      syncAdminPortalMount(true);
    }

    const mainContainer = document.getElementById('mainAppContainer');
    const siteFooter = document.getElementById('siteFooter');
    if (mainContainer) mainContainer.classList.toggle('soc-fullwidth', route.page === 'admin');
    if (siteFooter) siteFooter.classList.toggle('hidden', route.page === 'admin');

    setActivePageElement(`page-${route.page}`);
    syncNavHighlight(route);
    window.scrollTo({ top: 0, behavior: 'auto' });

    if (route.page === 'home') {
      await window.HomePage.mount();
    } else if (route.page === 'catalog') {
      await window.CatalogPage.mount(route);
    } else if (route.page === 'detail') {
      await window.DetailPage.mount(route.id);
    } else if (route.page === 'agent') {
      await window.AgentPage.render();
    } else if (route.page === 'security') {
      await window.SecurityPage.mount();
    } else if (route.page === 'auth') {
      const prefill = pendingAuthPrefill;
      pendingAuthPrefill = '';
      window.AuthPage.mount(prefill, route.mode || 'login');
    } else if (route.page === 'admin') {
      const root = document.getElementById('adminPortalRoot');
      if (root) root.innerHTML = '<div class="card" style="margin:24px"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang nạp trung tâm SOC Admin...</span></div></div>';
      try {
        await ensureAdminAssetsLoaded();
        await window.AdminModule.render();
      } catch (err) {
        showToast(err.message, 'error');
        window.AppRouter.navigate('/');
      }
    }

    // Safety net: ensure any [data-lux] nodes inside the newly active page are always observed
    const activePageEl = document.getElementById(`page-${route.page}`);
    if (activePageEl && window.LuxuryMotion && typeof window.LuxuryMotion.observe === 'function') {
      window.LuxuryMotion.observe(activePageEl);
    }
  }

  function openAuthView(prefillEmail = '', mode = 'login') {
    pendingAuthPrefill = prefillEmail || '';
    window.AppRouter.navigate(mode === 'register' ? '/dang-ky' : '/dang-nhap');
  }

  // Backward-compatible shim for any internal callers using switchView()
  function switchView(viewName, txFilter = null) {
    if (viewName === 'explore' || viewName === 'home') {
      if (txFilter === 'buy') return window.AppRouter.navigate('/mua-ban');
      if (txFilter === 'rent') return window.AppRouter.navigate('/cho-thue');
      return window.AppRouter.navigate('/');
    }
    if (viewName === 'buy') return window.AppRouter.navigate('/mua-ban');
    if (viewName === 'rent') return window.AppRouter.navigate('/cho-thue');
    if (viewName === 'agent') return window.AppRouter.navigate('/dang-tin');
    if (viewName === 'security') return window.AppRouter.navigate('/phap-ly');
    if (viewName === 'auth') return window.AppRouter.navigate('/dang-nhap');
    if (viewName === 'admin') return window.AppRouter.navigate('/admin');
    return window.AppRouter.navigate('/');
  }

  function bindStaticControls() {
    document.getElementById('btnCloseModal').onclick = () => closeModal(false);
    document.getElementById('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal(false);
    });

    document.getElementById('btnCategoryMenu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMenu('btnCategoryMenu', 'categoryMenuPopover');
    });
    document.getElementById('btnMobileMenu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMenu('btnMobileMenu', 'mobileMenuPopover');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.nav-menu-anchor') && !e.target.closest('.mobile-menu-anchor')) {
        closeAllMenus(false);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllMenus(true);
        const modal = document.getElementById('modalBackdrop');
        if (modal && modal.dataset.open === 'true') closeModal(true);
      }
    });
    window.addEventListener('resize', () => updateNavIndicator(true));
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => updateNavIndicator(true));
    }

    document.getElementById('btnOpenSavedSearches')?.addEventListener('click', openNotificationsDrawer);

    let searchTimer = null;
    document.getElementById('navQuickSearch')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      const q = e.target.value.trim();
      searchTimer = setTimeout(() => {
        const cur = window.AppRouter.getCurrent();
        if (cur.page === 'catalog') {
          window.CatalogPage.loadListings();
        } else if (q.length >= 2) {
          window.AppRouter.navigate(`/danh-muc?q=${encodeURIComponent(q)}`);
        }
      }, 360);
    });
  }

  function bindDelegatedEvents() {
    document.addEventListener('click', async (e) => {
      const routeHit = e.target.closest('[data-route]');
      if (routeHit) {
        e.preventDefault();
        window.AppRouter.navigate(routeHit.dataset.route);
        return;
      }

      const legacyNav = e.target.closest('[data-nav]');
      if (legacyNav) {
        e.preventDefault();
        switchView(legacyNav.dataset.nav, legacyNav.dataset.txNav || null);
        return;
      }

      const actEl = e.target.closest('[data-action]');
      if (!actEl) return;
      const act = actEl.dataset.action;

      try {
        if (act === 'open-detail') {
          window.AppRouter.navigate(`/bat-dong-san/${actEl.dataset.id}`);
        } else if (act === 'quick-prop-type') {
          closeAllMenus(false);
          window.AppRouter.navigate(`/danh-muc?type=${encodeURIComponent(actEl.dataset.type || '')}`);
        } else if (act === 'open-notifications') {
          closeAllMenus(false);
          openNotificationsDrawer();
        } else if (act === 'open-incident-modal') {
          closeAllMenus(false);
          openIncidentReportModal(actEl.dataset.code || '');
        } else if (act === 'open-account-security') {
          openAccountSecurityModal();
        } else if (act === 'logout') {
          await apiFetch('/api/auth/logout', { method: 'POST' });
          window.SafeLandState.user = null;
          updateAuthUI();
          await syncNotifications();
          showToast('Đã đăng xuất an toàn.', 'info');
          window.AppRouter.navigate('/');
        } else if (act === 'agent-tab') {
          window.AgentPage.render(actEl.dataset.tab);
        } else if (act === 'agent-remove-upload') {
          window.AgentPage.removeUpload(Number(actEl.dataset.idx));
        } else if (act === 'agent-push-listing') {
          const res = await apiFetch(`/api/agent/listings/${actEl.dataset.id}/push`, { method: 'POST' });
          showToast(res.message, 'success');
          window.AgentPage.render('listings');
        } else if (act === 'agent-delete-listing') {
          if (!window.confirm('Xác nhận xóa tin đăng này?')) return;
          await apiFetch(`/api/agent/listings/${actEl.dataset.id}`, { method: 'DELETE' });
          showToast('Đã xóa tin đăng.', 'info');
          window.AgentPage.render('listings');
        } else if (act === 'open-lead-chat') {
          openLeadChat(Number(actEl.dataset.id));
        } else if (act === 'admin-tab') {
          window.AdminModule.render(actEl.dataset.tab);
        } else if (act === 'admin-approve-listing') {
          await apiFetch(`/api/admin/listings/${actEl.dataset.id}/moderate`, { method: 'POST', body: { action: 'approve' } });
          showToast('Đã duyệt tin và hiển thị công khai.', 'success');
          window.AdminModule.render();
        } else if (act === 'admin-reject-listing') {
          const reason = window.prompt('Lý do từ chối duyệt tin:') || 'Thiếu hồ sơ đối chiếu sổ đỏ.';
          await apiFetch(`/api/admin/listings/${actEl.dataset.id}/moderate`, { method: 'POST', body: { action: 'reject', note: reason } });
          showToast('Đã từ chối tin đăng.', 'info');
          window.AdminModule.render();
        } else if (act === 'admin-verify-ekyc') {
          await apiFetch(`/api/admin/users/${actEl.dataset.id}/ekyc`, { method: 'POST', body: { status: actEl.dataset.status } });
          showToast('Đã cập nhật trạng thái eKYC.', 'success');
          window.AdminModule.render();
        } else if (act === 'admin-toggle-active') {
          await apiFetch(`/api/admin/users/${actEl.dataset.id}/toggle-active`, { method: 'POST' });
          showToast('Đã cập nhật trạng thái tài khoản.', 'success');
          window.AdminModule.render();
        } else if (act === 'admin-unblock-ip') {
          await apiFetch(`/api/admin/security/blocklist/${encodeURIComponent(actEl.dataset.ip)}`, { method: 'DELETE' });
          showToast('Đã gỡ chặn IP khỏi WAF.', 'success');
          window.AdminModule.render();
        } else if (act === 'admin-create-backup') {
          const res = await apiFetch('/api/admin/security/backups', { method: 'POST', body: { trigger: 'manual' } });
          showToast(res.message, 'success');
          window.AdminModule.render();
        } else if (act === 'admin-verify-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${actEl.dataset.id}/verify`, { method: 'POST' });
          showToast(res.valid ? 'SHA-256 hợp lệ 100%.' : 'CẢNH BÁO: sai lệch SHA-256!', res.valid ? 'success' : 'error');
        } else if (act === 'admin-drill-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${actEl.dataset.id}/drill`, { method: 'POST' });
          showToast(res.ok ? `Diễn tập phục hồi PASS (${res.integrity})` : 'Diễn tập phục hồi thất bại', res.ok ? 'success' : 'error');
        } else if (act === 'admin-resolve-incident') {
          await apiFetch(`/api/admin/security/incidents/${actEl.dataset.id}/resolve`, { method: 'POST', body: { resolution: 'Đã xác minh & xử lý theo IRP.' } });
          showToast('Đã đóng sự cố bảo mật.', 'success');
          window.AdminModule.render();
        }
      } catch (err) {
        showToast(err.message, 'error');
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
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.addEventListener('submit', async (e) => {
      const form = e.target;
      if (!form || !form.id || form.id === 'leadForm') return;
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form).entries());

      try {
        if (form.id === 'loginForm') {
          const res = await apiFetch('/api/auth/login', { method: 'POST', body: fd });
          if (res.mfa_required) {
            window.AuthPage.renderAuthAlert(res.login_notice);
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
          await syncNotifications();
          window.AuthPage.renderAuthAlert(res.login_notice);
          showToast(`✅ ${res.message}`, res.password_expired ? 'error' : 'success');
          setTimeout(() => {
            if (res.password_expired) return openAccountSecurityModal();
            window.AppRouter.navigate(res.user.role === 'agent' ? '/dang-tin' : '/');
          }, 1100);
        } else if (form.id === 'mfaVerifyForm') {
          const res = await apiFetch('/api/auth/verify-mfa', { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          await syncNotifications();
          window.AuthPage.renderAuthAlert(res.login_notice);
          showToast(`✅ ${res.message}`, res.password_expired ? 'error' : 'success');
          setTimeout(() => {
            if (res.password_expired) return openAccountSecurityModal();
            window.AppRouter.navigate(['admin', 'moderator', 'accountant'].includes(res.user.role) ? '/admin' : '/');
          }, 1100);
        } else if (form.id === 'registerStep1Form') {
          const btn = document.getElementById('btnSendRegOtp');
          if (btn) { btn.disabled = true; btn.textContent = 'Đang gửi mã OTP...'; }
          const payload = { full_name: fd.full_name, email: fd.email, phone: fd.phone, role: fd.role, password: fd.password };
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
            window.AuthPage.startRegOtpCountdown(res.cooldown_seconds || 60);
            showToast(res.message, 'success');
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.innerHTML = `<span>Gửi mã OTP về email</span>${window.AuthPage.getArrowSvg()}`;
            }
          }
        } else if (form.id === 'registerStep2Form') {
          const draft = window.SafeLandState.pendingRegister || {};
          const res = await apiFetch('/api/auth/register', { method: 'POST', body: { ...draft, otp_code: fd.otp_code } });
          window.SafeLandState.pendingRegister = null;
          window.SafeLandState.user = res.user;
          updateAuthUI();
          await syncNotifications();
          showToast(res.message, 'success');
          window.AppRouter.navigate('/');
        } else if (form.id === 'recoveryForm') {
          const res = await apiFetch('/api/auth/recovery-request', { method: 'POST', body: fd });
          window.AuthPage.renderAuthAlert({ type: 'success', title: 'Đã tiếp nhận yêu cầu khôi phục', message: res.message, timestamp: Date.now() });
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
        } else if (form.id === 'leadChatForm') {
          const id = Number(form.dataset.id);
          await apiFetch(`/api/leads/${id}/messages`, { method: 'POST', body: { content: fd.content } });
          form.reset();
          await openLeadChat(id);
        } else if (form.id === 'newListingForm') {
          const images = window.AgentPage.getUploadedUrls();
          const res = await apiFetch('/api/agent/listings', { method: 'POST', body: { ...fd, images } });
          showToast(res.message, 'success');
          window.AgentPage.clearUploads();
          form.reset();
          window.AgentPage.render('listings');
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
          window.AuthPage.renderAuthAlert(notice);
        }
        const extra = err.data?.details ? ' — ' + err.data.details.join('; ') : '';
        showToast(`✕ ${err.message}${extra}`, 'error');
      }
    });
  }

  async function bootstrap() {
    bindStaticControls();
    bindDelegatedEvents();
    await Promise.all([refreshSession(), loadMeta()]);
    window.AppRouter.init(handleRoute);
  }

  return {
    bootstrap,
    openAuthView,
    openAuthModal: openAuthView,
    switchView,
    refreshSession,
    syncNotifications,
    openIncidentReportModal
  };
})();

document.addEventListener('DOMContentLoaded', () => {
  window.AppController.bootstrap();
});
