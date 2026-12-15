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
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, closeModal, apiFetch } = window.SafeLandAPI;

  let adminScriptPromise = null;
  let pendingAuthPrefill = '';
  let chatPollTimer = null;

  function ensureAdminAssetsLoaded() {
    if (!document.getElementById('adminPageCss')) {
      const link = document.createElement('link');
      link.id = 'adminPageCss';
      link.rel = 'stylesheet';
      link.href = '/css/pages/admin.css?v=37';
      document.head.appendChild(link);
    }
    if (window.AdminModule) return Promise.resolve();
    if (adminScriptPromise) return adminScriptPromise;
    adminScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/pages/admin.page.js?v=37';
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
        btn.textContent = 'Quản trị';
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
      await Promise.all([syncNotifications(), syncWishlist()]);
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

  function getCleanDisplayName(fullName) {
    return String(fullName || 'Thành viên').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || 'Thành viên';
  }

  function getUserInitials(fullName) {
    const clean = getCleanDisplayName(fullName);
    const parts = clean.split(/\s+/).filter(Boolean);
    if (!parts.length) return 'U';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return parts.slice(-2).map((w) => w[0]).join('').toUpperCase();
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
    const cleanName = getCleanDisplayName(user.full_name);
    const initials = getUserInitials(user.full_name);
    const canPost = Boolean(user.permissions && user.permissions.includes('agent:listings'));
    const hasVerifiedDot = user.ekyc_status === 'verified' || user.mfa_enabled;
    const avatarVisual = user.avatar
      ? `<img src="${esc(user.avatar)}" alt="${esc(cleanName)}" class="user-avatar-img" />`
      : `<span class="user-avatar">${esc(initials)}</span>`;

    authArea.innerHTML = `
      <div class="user-menu-anchor">
        <button type="button" class="user-pill-btn" id="btnUserMenu" aria-expanded="false" aria-controls="userMenuPopover" aria-haspopup="menu">
          <span class="user-avatar-wrap">
            ${avatarVisual}
            ${hasVerifiedDot ? '<span class="user-status-dot" aria-hidden="true"></span>' : ''}
          </span>
          <span class="user-meta">
            <strong>${esc(cleanName)}</strong>
            <span>${esc(roleLabels[user.role] || user.role)}${user.mfa_enabled ? ' · 2FA' : ''}</span>
          </span>
          <svg class="nav-chevron user-chevron" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">
            <path d="m4 6 4 4 4-4"></path>
          </svg>
        </button>

        <div class="menu-popover menu-popover--right user-menu-popover" id="userMenuPopover" role="menu" data-open="false">
          <div class="user-menu-header">
            <div class="user-menu-name">${esc(cleanName)}</div>
            <div class="user-menu-email">${esc(user.email || '')}</div>
            <div class="user-menu-badges">
              <span class="tag ${user.ekyc_status === 'verified' ? 'tag-verified' : user.ekyc_status === 'pending' ? 'tag-warn' : 'tag-slate'}">
                ${user.ekyc_status === 'verified' ? '✓ Đã xác thực eKYC' : user.ekyc_status === 'pending' ? 'Chờ duyệt eKYC' : 'Chưa eKYC'}
              </span>
              ${user.mfa_enabled ? '<span class="tag tag-success">2FA Bật</span>' : ''}
            </div>
            ${canPost ? `<div class="user-menu-wallet">Số dư ví: <strong>${esc(fmtVnd(user.wallet_balance || 0))}</strong></div>` : ''}
          </div>
          <button type="button" class="menu-item" role="menuitem" data-route="/ho-so">Hồ sơ cá nhân</button>
          ${canPost ? '<button type="button" class="menu-item" role="menuitem" data-route="/dang-tin">Kênh đăng tin BĐS</button>' : '<button type="button" class="menu-item" role="menuitem" data-route="/ho-so?tab=agent-upgrade">Mở kênh đăng tin BĐS</button>'}
          <button type="button" class="menu-item" role="menuitem" data-route="/ho-so?tab=saved">Tin yêu thích &amp; Bộ lọc</button>
          <button type="button" class="menu-item" role="menuitem" data-route="/ho-so?tab=chats">Lịch hẹn &amp; Hội thoại</button>
          <button type="button" class="menu-item" role="menuitem" data-route="/ho-so?tab=security">Bảo mật &amp; 2FA</button>
          ${isAdminControl ? '<button type="button" class="menu-item" role="menuitem" data-route="/admin">Trung tâm Quản trị</button>' : ''}
          <div class="menu-divider" role="separator"></div>
          <button type="button" class="menu-item user-menu-item--danger" role="menuitem" data-action="logout">Đăng xuất</button>
        </div>
      </div>
    `;
  }

  async function syncNotifications() {
    const badge = document.getElementById('savedSearchCount');
    if (!window.SafeLandState.user) {
      window.SafeLandState.notifications = [];
      window.SafeLandState.unreadNotifications = 0;
      window.SafeLandState.savedSearches = [];
      if (badge) {
        badge.textContent = '0';
        badge.dataset.count = '0';
      }
      return;
    }
    try {
      const [notifRes, savedRes] = await Promise.all([
        apiFetch('/api/notifications'),
        apiFetch('/api/saved-searches').catch(() => ({ items: [] }))
      ]);
      const unread = notifRes.unread_count ?? notifRes.unread ?? 0;
      const savedList = savedRes.items || [];
      window.SafeLandState.notifications = notifRes.items || [];
      window.SafeLandState.unreadNotifications = unread;
      window.SafeLandState.savedSearches = savedList;
      if (badge) {
        badge.textContent = String(unread);
        badge.dataset.count = String(unread);
      }
    } catch (_) {}
  }

  async function openNotificationsDrawer(initialTab = 'notifications') {
    if (!window.SafeLandState.user) {
      openAuthView('', 'login');
      showToast('Vui lòng đăng nhập để xem thông báo, hội thoại và bộ lọc đã lưu.', 'info');
      return;
    }
    try {
      const [notifRes, savedRes, leadsRes] = await Promise.all([
        apiFetch('/api/notifications'),
        apiFetch('/api/saved-searches').catch(() => ({ items: [] })),
        apiFetch('/api/my-leads').catch(() => ({ items: [] }))
      ]);
      const notifs = notifRes.items || [];
      const unread = notifRes.unread_count ?? notifRes.unread ?? 0;
      const saved = savedRes.items || [];
      const myLeads = leadsRes.items || [];

      const badge = document.getElementById('savedSearchCount');
      if (badge) {
        badge.textContent = String(unread);
        badge.dataset.count = String(unread);
      }

      openModal(`
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-right:34px;margin-bottom:12px">
          <h3 style="margin:0">Thông báo, Hội thoại &amp; Bộ lọc đã lưu</h3>
          ${unread > 0 ? '<button type="button" class="btn btn-outline btn-sm" id="btnMarkAllNotif">Đánh dấu tất cả đã đọc</button>' : ''}
        </div>

        <div class="modal-pill-tabs" role="tablist">
          <button type="button" class="modal-pill-tab ${initialTab === 'notifications' ? 'active' : ''}" data-action="notif-modal-tab" data-tab="notifications">
            🔔 Thông báo (${unread} mới)
          </button>
          <button type="button" class="modal-pill-tab ${initialTab === 'chats' ? 'active' : ''}" data-action="notif-modal-tab" data-tab="chats">
            💬 Hội thoại &amp; Lịch hẹn (${myLeads.length})
          </button>
          <button type="button" class="modal-pill-tab ${initialTab === 'saved' ? 'active' : ''}" data-action="notif-modal-tab" data-tab="saved">
            🔖 Bộ lọc đã lưu (${saved.length})
          </button>
        </div>

        <div id="notifModalTab-notifications" class="${initialTab === 'notifications' ? '' : 'hidden'}">
          ${notifs.length === 0 ? '<p class="muted">Chưa có thông báo mới.</p>' : notifs.slice(0, 20).map((n) => `
            <div class="notif-row ${!n.is_read ? 'is-unread' : ''}">
              <div style="flex:1">
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">
                  <strong>${esc(n.title)}</strong>
                  <span class="muted mono" style="font-size:0.75rem">${fmtDate(n.created_at)}</span>
                </div>
                <div class="muted" style="font-size:0.875rem;margin-top:4px">${esc(n.body || n.message || '')}</div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap">
                ${n.link_view ? `<button type="button" class="btn btn-primary btn-sm" data-action="open-notif-link" data-id="${n.id}" data-view="${esc(n.link_view)}" data-tab="${esc(n.link_tab || '')}">${n.link_view === 'chat' ? '💬 Mở chat' : 'Xem ngay'}</button>` : ''}
                ${!n.is_read ? `<button type="button" class="btn btn-outline btn-sm" data-action="mark-notif-read" data-id="${n.id}">Đã đọc</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>

        <div id="notifModalTab-chats" class="${initialTab === 'chats' ? '' : 'hidden'}">
          ${myLeads.length === 0 ? '<p class="muted">Bạn chưa có cuộc hội thoại hay lịch hẹn xem nhà nào. Hãy mở bất kỳ căn nhà nào và bấm "Nhắn tin trực tiếp với người bán".</p>' : myLeads.map((l) => {
            const isAgent = window.SafeLandState.user && window.SafeLandState.user.id === l.seller_id;
            const counterpartName = (isAgent ? l.customer_name : l.seller_name) || 'Thành viên';
            const counterpartPhone = (isAgent ? l.customer_phone : l.seller_phone) || '';
            return `
              <div class="notif-row">
                <div style="flex:1">
                  <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                    <strong>#${esc(l.property_code)} — ${esc(counterpartName.split('(')[0].trim())}</strong>
                    <span class="tag ${l.lead_type === 'appointment' ? 'tag-warn' : 'tag-verified'}">${l.lead_type === 'appointment' ? '📅 Hẹn xem nhà' : '💬 Tư vấn trực tiếp'}</span>
                  </div>
                  <div class="muted" style="font-size:0.84rem;margin-top:4px">${esc(l.property_title)}</div>
                  ${l.appointment_date ? `<div style="font-size:0.8rem;font-weight:600;color:var(--accent);margin-top:3px">Lịch hẹn: ${esc(l.appointment_date)} lúc ${esc(l.appointment_time || '09:30')}</div>` : ''}
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0">
                  <button type="button" class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${l.id}">💬 Nhắn tin</button>
                  ${counterpartPhone ? `<button type="button" class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(counterpartPhone)}" data-name="${esc(counterpartName)}">📞 Gọi</button>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <div id="notifModalTab-saved" class="${initialTab === 'saved' ? '' : 'hidden'}">
          ${saved.length === 0 ? '<p class="muted">Chưa có bộ lọc tìm kiếm nào được lưu. Bạn có thể lưu tiêu chí tìm kiếm từ trang Mua bán / Cho thuê.</p>' : saved.map((s) => `
            <div class="notif-row">
              <div style="flex:1">
                <strong>${esc(s.name)}</strong>
                <span class="tag tag-success" style="margin-left:6px">${s.current_matches} tin khớp</span>
                <div class="muted" style="font-size:0.8rem;margin-top:4px">Thông báo: ${s.notify_email ? 'Email' : ''} ${s.notify_web ? '· Web' : ''} · Lưu lúc ${fmtDate(s.created_at)}</div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0">
                <button type="button" class="btn btn-primary btn-sm" data-action="apply-saved-search" data-filters="${esc(JSON.stringify(s.filters || {}))}">Áp dụng</button>
                <button type="button" class="btn btn-outline btn-sm" data-action="delete-saved-search" data-id="${s.id}">Xóa</button>
              </div>
            </div>
          `).join('')}
        </div>
      `);

      const markBtn = document.getElementById('btnMarkAllNotif');
      if (markBtn) {
        markBtn.onclick = async () => {
          try {
            await apiFetch('/api/notifications/read-all', { method: 'POST' });
            await syncNotifications();
            showToast('Đã đánh dấu tất cả thông báo là đã đọc.', 'success');
            openNotificationsDrawer('notifications');
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function stopLeadChatPoll() {
    if (chatPollTimer) {
      clearInterval(chatPollTimer);
      chatPollTimer = null;
    }
  }

  function renderChatBubbles(lead, messages) {
    const me = window.SafeLandState.user;
    const all = [];
    if (lead && (lead.message || lead.appointment_date)) {
      all.push({
        sender_id: lead.customer_id,
        sender_name: lead.customer_name,
        content: (lead.appointment_date ? `[📅 Đặt lịch xem ngày ${lead.appointment_date} lúc ${lead.appointment_time || '09:30'}] ` : '') + (lead.message || 'Tôi quan tâm bất động sản này, vui lòng tư vấn giúp tôi.'),
        created_at: lead.created_at
      });
    }
    for (const m of (messages || [])) all.push(m);

    if (!all.length) {
      return '<p class="muted" style="margin:auto;text-align:center">Chưa có tin nhắn nào. Hãy gửi tin nhắn đầu tiên để trao đổi trực tiếp!</p>';
    }

    return all.map((m) => {
      const isMe = Boolean(me && m.sender_id === me.id);
      return `
        <div class="chat-bubble ${isMe ? 'me' : 'other'}">
          <div class="chat-meta">${esc((m.sender_name || 'Thành viên').split('(')[0].trim())} · ${fmtDate(m.created_at)}</div>
          <div>${esc(m.content)}</div>
        </div>
      `;
    }).join('');
  }

  async function openLeadChat(leadId) {
    stopLeadChatPoll();
    if (!window.SafeLandState.user) {
      openAuthView('', 'login');
      showToast('Vui lòng đăng nhập để mở phòng chat 2 chiều.', 'info');
      return;
    }
    try {
      const data = await apiFetch(`/api/leads/${leadId}/messages`);
      const lead = data.lead || {};
      const msgs = data.messages || data.items || [];
      const me = window.SafeLandState.user;
      const isAgent = Boolean(me && lead.seller_id && me.id === lead.seller_id);
      const counterpartName = (isAgent ? lead.customer_name : lead.seller_name) || 'Người phụ trách';
      const counterpartPhone = (isAgent ? lead.customer_phone : lead.seller_phone) || '';
      const quickSamples = isAgent
        ? [
            'Chào anh/chị, em xác nhận lịch hẹn xem nhà nhé!',
            'BĐS hiện vẫn còn, sổ đỏ chính chủ, anh/chị cần xem thêm giấy tờ gì ạ?',
            'Em sẽ có mặt trước 15 phút và gọi anh/chị khi đến nơi ạ.'
          ]
        : [
            'Cho tôi hỏi giá này còn thương lượng không?',
            'Sổ đỏ căn này đã sẵn sàng sang tên công chứng chưa?',
            'Xác nhận giúp tôi khung giờ xem nhà thực tế nhé!'
          ];

      openModal(`
        <div class="modal-wide">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding-right:36px;margin-bottom:12px">
            <div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <span class="tag tag-slate mono">#${esc(lead.property_code || leadId)}</span>
                <span class="tag ${lead.lead_type === 'appointment' ? 'tag-warn' : 'tag-verified'}">${lead.lead_type === 'appointment' ? '📅 Hẹn xem nhà' : '💬 Chat trực tiếp 2 chiều'}</span>
              </div>
              <h3 style="margin:6px 0 2px">Hội thoại với ${esc(counterpartName.split('(')[0].trim())}</h3>
              <div class="muted" style="font-size:0.84rem">${esc(lead.property_title || '')}${lead.price ? ` · ${esc(fmtPrice(lead.price, lead.transaction_type))}` : ''}</div>
            </div>
            ${counterpartPhone ? `
              <button type="button" class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(counterpartPhone)}" data-name="${esc(counterpartName)}">
                📞 Gọi ${esc(counterpartPhone)}
              </button>` : ''}
          </div>

          <div class="chat-thread" id="leadChatThread">${renderChatBubbles(lead, msgs)}</div>

          <div class="quick-replies">
            ${quickSamples.map((txt) => `<button type="button" class="quick-reply-chip" data-action="quick-chat-reply" data-text="${esc(txt)}">${esc(txt)}</button>`).join('')}
          </div>

          <form id="leadChatForm" data-id="${leadId}" style="display:flex;gap:8px">
            <input name="content" id="leadChatInput" required placeholder="Nhập tin nhắn trao đổi trực tiếp..." autocomplete="off" />
            <button type="submit" class="btn btn-accent btn-sm">Gửi tin nhắn</button>
          </form>
        </div>
      `);

      const thread = document.getElementById('leadChatThread');
      if (thread) thread.scrollTop = thread.scrollHeight;
      document.getElementById('leadChatInput')?.focus();

      chatPollTimer = setInterval(async () => {
        const el = document.getElementById('leadChatThread');
        if (!el) {
          stopLeadChatPoll();
          return;
        }
        try {
          const fresh = await apiFetch(`/api/leads/${leadId}/messages`);
          const wasBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 28;
          el.innerHTML = renderChatBubbles(fresh.lead || {}, fresh.messages || []);
          if (wasBottom) el.scrollTop = el.scrollHeight;
        } catch (_) {}
      }, 3000);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function updateWishlistButtonsDom(propId, isSaved) {
    document.querySelectorAll(`[data-action="toggle-wishlist"][data-id="${propId}"]`).forEach((btn) => {
      btn.classList.toggle('is-saved', isSaved);
      btn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
      if (btn.classList.contains('prop-action-btn')) {
        btn.textContent = isSaved ? '♥' : '♡';
      } else {
        btn.textContent = isSaved ? '♥ Đã lưu' : '♡ Yêu thích';
      }
    });
  }

  async function syncWishlist() {
    const badge = document.getElementById('wishlistCount');
    if (!window.SafeLandState.user) {
      window.SafeLandState.wishlistIds = new Set();
      if (badge) {
        badge.textContent = '0';
        badge.dataset.count = '0';
      }
      return;
    }
    try {
      const data = await apiFetch('/api/wishlist');
      const ids = (data.items || []).map((i) => i.id);
      window.SafeLandState.wishlistIds = new Set(ids);
      if (badge) {
        badge.textContent = String(ids.length);
        badge.dataset.count = String(ids.length);
      }
      document.querySelectorAll('[data-action="toggle-wishlist"][data-id]').forEach((btn) => {
        const id = Number(btn.dataset.id);
        updateWishlistButtonsDom(id, window.SafeLandState.wishlistIds.has(id));
      });
    } catch (_) {}
  }

  async function toggleWishlist(id) {
    if (!window.SafeLandState.user) {
      showToast('Vui lòng đăng nhập để lưu tin bất động sản yêu thích.', 'info');
      openAuthView('', 'login');
      return;
    }
    try {
      const res = await apiFetch(`/api/wishlist/${id}`, { method: 'POST' });
      if (res.saved) window.SafeLandState.wishlistIds.add(id);
      else window.SafeLandState.wishlistIds.delete(id);
      const badge = document.getElementById('wishlistCount');
      const count = window.SafeLandState.wishlistIds.size;
      if (badge) {
        badge.textContent = String(count);
        badge.dataset.count = String(count);
      }
      updateWishlistButtonsDom(id, Boolean(res.saved));
      showToast(res.message, 'success');
      if (document.getElementById('wishlistModalList')) {
        openWishlistModal();
      } else if (window.AppRouter.getCurrent().page === 'agent' && document.getElementById('profileWishlistSection') && window.AgentPage) {
        window.AgentPage.render('saved');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function openWishlistModal() {
    if (!window.SafeLandState.user) {
      showToast('Đăng nhập để xem danh sách bất động sản yêu thích của bạn.', 'info');
      openAuthView('', 'login');
      return;
    }
    try {
      const data = await apiFetch('/api/wishlist');
      const items = data.items || [];
      openModal(`
        <div id="wishlistModalList">
          <h3 style="margin-top:0;padding-right:34px">♥ Bất động sản Yêu thích (${items.length})</h3>
          ${items.length ? items.map((p) => `
            <div class="notif-row">
              <div style="flex:1">
                <strong>${esc(p.title)}</strong>
                <div class="muted" style="font-size:0.84rem;margin-top:4px">
                  ${esc(fmtPrice(p.price, p.transaction_type))} · ${p.area} m² · ${esc(p.district)}, ${esc(p.province)}
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0">
                <button type="button" class="btn btn-primary btn-sm" data-action="open-detail" data-id="${p.id}">Xem hồ sơ</button>
                <button type="button" class="btn btn-outline btn-sm" data-action="toggle-wishlist" data-id="${p.id}">Bỏ lưu</button>
              </div>
            </div>
          `).join('') : '<p class="muted">Bạn chưa lưu bất động sản nào. Nhấn biểu tượng ♡ trên thẻ nhà đất để lưu.</p>'}
        </div>
      `);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function updateCompareButtonsDom() {
    const ids = window.SafeLandState.compareIds || [];
    document.querySelectorAll('[data-action="toggle-compare"][data-id]').forEach((btn) => {
      const id = Number(btn.dataset.id);
      const active = ids.includes(id);
      btn.classList.toggle('is-compared', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (!btn.classList.contains('prop-action-btn')) {
        btn.textContent = active ? '⇄ Đã chọn' : '⇄ So sánh';
      }
    });
  }

  function updateCompareDock() {
    const dock = document.getElementById('compareDock');
    const countEl = document.getElementById('compareCount');
    const chipsEl = document.getElementById('compareChips');
    const ids = window.SafeLandState.compareIds || [];
    if (countEl) countEl.textContent = String(ids.length);
    if (!dock) return;
    if (ids.length === 0) {
      dock.classList.add('hidden');
      if (chipsEl) chipsEl.innerHTML = '';
    } else {
      dock.classList.remove('hidden');
      if (chipsEl) {
        chipsEl.innerHTML = ids.map((id) => {
          const p = (window.SafeLandState.properties || []).find((x) => x.id === id);
          return `<span class="compare-chip">#${esc(p ? p.code : String(id))}</span>`;
        }).join('');
      }
    }
    updateCompareButtonsDom();
  }

  function toggleCompare(id) {
    const list = window.SafeLandState.compareIds;
    const idx = list.indexOf(id);
    if (idx >= 0) {
      list.splice(idx, 1);
      showToast('Đã bỏ khỏi danh sách so sánh.', 'info');
    } else {
      if (list.length >= 3) {
        showToast('Chỉ có thể so sánh tối đa 3 bất động sản cùng lúc.', 'error');
        return;
      }
      list.push(id);
      showToast(`Đã thêm vào khay so sánh (${list.length}/3).`, 'success');
    }
    updateCompareDock();
  }

  function clearCompare() {
    window.SafeLandState.compareIds = [];
    updateCompareDock();
  }

  async function openCompareModal() {
    const ids = window.SafeLandState.compareIds || [];
    if (ids.length < 2) {
      showToast('Hãy chọn ít nhất 2 bất động sản (nút ⇄) để đối chiếu so sánh.', 'info');
      return;
    }
    try {
      const data = await apiFetch(`/api/compare?ids=${ids.join(',')}`);
      const items = data.items || [];
      openModal(`
        <div class="modal-wide">
          <h3 style="margin-top:0;padding-right:34px">⇄ So sánh Bất động sản (${items.length} hồ sơ)</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tiêu chí đối chiếu</th>
                  ${items.map((p) => `<th><span class="mono">#${esc(p.code)}</span><br/><span style="font-weight:500">${esc(p.title.slice(0, 48))}</span></th>`).join('')}
                </tr>
              </thead>
              <tbody>
                <tr><td><strong>Giá bán / thuê</strong></td>${items.map((p) => `<td style="font-weight:700;color:var(--accent)">${esc(fmtPrice(p.price, p.transaction_type))}</td>`).join('')}</tr>
                <tr><td><strong>Đơn giá / m²</strong></td>${items.map((p) => `<td>${p.transaction_type === 'buy' && p.price_per_m2 ? esc(fmtVnd(p.price_per_m2)) + '/m²' : '—'}</td>`).join('')}</tr>
                <tr><td><strong>Diện tích</strong></td>${items.map((p) => `<td>${p.area} m²</td>`).join('')}</tr>
                <tr><td><strong>Khu vực</strong></td>${items.map((p) => `<td>${esc(p.ward || '')}, ${esc(p.district)}, ${esc(p.province)}</td>`).join('')}</tr>
                <tr><td><strong>Phòng ngủ / WC / Tầng</strong></td>${items.map((p) => `<td>${p.bedrooms} PN · ${p.bathrooms} WC · ${p.floors || 1} tầng</td>`).join('')}</tr>
                <tr><td><strong>Hướng nhà</strong></td>${items.map((p) => `<td>${esc(p.direction || '—')}</td>`).join('')}</tr>
                <tr><td><strong>Pháp lý</strong></td>${items.map((p) => `<td><span class="tag tag-success">${esc(p.legal_status)}</span></td>`).join('')}</tr>
                <tr><td><strong>Tiện ích nổi bật</strong></td>${items.map((p) => `<td>${(p.amenities || []).map(esc).join(', ') || '—'}</td>`).join('')}</tr>
                <tr><td><strong>Người phụ trách</strong></td>${items.map((p) => `<td>${esc((p.seller_name || '').split('(')[0].trim())} ${p.seller_ekyc === 'verified' ? '✓' : ''}</td>`).join('')}</tr>
                <tr><td><strong>Chi tiết</strong></td>${items.map((p) => `<td><button type="button" class="btn btn-outline btn-sm" data-action="open-detail" data-id="${p.id}">Xem hồ sơ</button></td>`).join('')}</tr>
              </tbody>
            </table>
          </div>
        </div>
      `);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openCallPhoneModal(phone, name) {
    const cleanPhone = String(phone || '').trim();
    if (!cleanPhone) {
      showToast('Chưa có số điện thoại trực tiếp.', 'info');
      return;
    }
    openModal(`
      <h3 style="margin-top:0">📞 Liên hệ trực tiếp qua điện thoại</h3>
      <p class="muted" style="margin-top:0">Người phụ trách: <strong>${esc(String(name || 'Thành viên').split('(')[0].trim())}</strong></p>
      <div class="spec-tile" style="text-align:center;padding:20px;margin:14px 0">
        <div class="mono" style="font-size:1.5rem;font-weight:700;color:var(--accent)">${esc(cleanPhone)}</div>
      </div>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
        <button type="button" class="btn btn-outline btn-sm" id="btnCopyPhoneVal">Sao chép số</button>
        <a class="btn btn-accent btn-sm" href="tel:${esc(cleanPhone.replace(/\s+/g, ''))}">Gọi ngay</a>
      </div>
    `);
    const copyBtn = document.getElementById('btnCopyPhoneVal');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(cleanPhone);
          showToast('Đã sao chép số điện thoại.', 'success');
        } catch {
          showToast(`Số điện thoại: ${cleanPhone}`, 'info');
        }
      };
    }
  }

  function saveCurrentSearch(filters = {}) {
    if (!window.SafeLandState.user) {
      showToast('Vui lòng đăng nhập để lưu bộ lọc và nhận thông báo tin mới.', 'info');
      openAuthView('', 'login');
      return;
    }
    const cleanFilters = { ...(filters || {}) };
    const defaultName = [
      cleanFilters.property_type || 'Nhà đất',
      cleanFilters.province || 'Toàn quốc',
      cleanFilters.transaction_type === 'rent' ? '(Cho thuê)' : cleanFilters.transaction_type === 'buy' ? '(Mua bán)' : ''
    ].filter(Boolean).join(' ');

    openModal(`
      <h3 style="margin-top:0">🔖 Lưu bộ lọc &amp; Nhận thông báo tin mới</h3>
      <form id="saveSearchForm" style="display:flex;flex-direction:column;gap:12px">
        <label>Tên gợi nhớ bộ lọc *
          <input name="name" required value="${esc(defaultName)}" maxlength="100" />
        </label>
        <div class="spec-tile mono" style="font-size:0.78rem">${esc(JSON.stringify(cleanFilters))}</div>
        <label style="flex-direction:row;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" name="notify_email" checked style="width:auto" />
          <span>Gửi thông báo qua Email khi có bất động sản mới khớp tiêu chí</span>
        </label>
        <label style="flex-direction:row;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" name="notify_web" checked style="width:auto" />
          <span>Hiển thị thông báo trực tiếp trên chuông Web</span>
        </label>
        <button type="submit" class="btn btn-accent btn-sm" style="align-self:flex-end">Lưu bộ lọc</button>
      </form>
    `);

    const form = document.getElementById('saveSearchForm');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        try {
          const res = await apiFetch('/api/saved-searches', {
            method: 'POST',
            body: {
              name: fd.get('name'),
              filters: cleanFilters,
              notify_email: Boolean(fd.get('notify_email')),
              notify_web: Boolean(fd.get('notify_web'))
            }
          });
          showToast(res.message || 'Đã lưu bộ lọc tìm kiếm.', 'success');
          closeModal();
          await syncNotifications();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }
  }

  function openAccountSecurityModal() {
    const user = window.SafeLandState.user;
    if (!user) return openAuthView('', 'login');
    const ageDays = Math.floor((Date.now() - (user.password_changed_at || Date.now())) / (24 * 60 * 60 * 1000));
    const isStaff = ['admin', 'moderator', 'accountant'].includes(user.role);
    openModal(`
      <h3 style="margin-top:0">Cài đặt Bảo mật Tài khoản &amp; MFA/2FA</h3>
      <div class="spec-tile" style="margin-bottom:16px">
        <div style="font-weight:600">${esc(user.full_name)} <span class="muted mono">(${esc(user.email)})</span></div>
        <div class="muted" style="font-size:0.84rem;margin-top:4px">
          Vai trò: <strong>${esc(user.role)}</strong> · MFA/2FA: <strong>${user.mfa_enabled ? 'Đang bật (TOTP)' : 'Chưa bật'}</strong> · eKYC: <strong>${esc(user.ekyc_status || 'unverified')}</strong> · Tuổi mật khẩu: <strong>${ageDays}/90 ngày</strong>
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
      ` : (!isStaff ? `
        <div class="card card-compact" style="margin-bottom:16px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
            <div>
              <strong>Xác thực 2FA TOTP đang hoạt động</strong>
              <div class="muted" style="font-size:0.82rem">Tài khoản cá nhân có thể tắt 2FA khi cần thiết (tài khoản quản trị bắt buộc duy trì 2FA).</div>
            </div>
            <button type="button" class="btn btn-danger-soft btn-sm" id="btnDisableMfa">Tắt 2FA</button>
          </div>
        </div>
      ` : '')}

      ${user.ekyc_status !== 'verified' ? `
        <form id="ekycSubmitForm" class="card card-compact" style="margin-bottom:16px;display:flex;flex-direction:column;gap:10px">
          <h4 style="margin:0">Định danh eKYC (CCCD gắn chip 12 số)</h4>
          <label>Số CCCD 12 chữ số *<input name="cccd" required pattern="\\d{12}" maxlength="12" placeholder="001203004567" /></label>
          <label>Ghi chú đối chiếu<input name="note" placeholder="Hồ sơ xác thực chính chủ / môi giới" /></label>
          <button type="submit" class="btn btn-outline btn-sm" style="align-self:flex-start">Gửi hồ sơ eKYC</button>
        </form>
      ` : ''}

      <form id="changePwdForm" style="display:flex;flex-direction:column;gap:12px">
        <h4 style="margin:0">Đổi mật khẩu (chuẩn &gt; 12 ký tự, không trùng 5 mật khẩu gần nhất)</h4>
        <label>Mật khẩu hiện tại *<input type="password" name="current_password" required /></label>
        <label>Mật khẩu mới *<input type="password" name="new_password" required minlength="13" /></label>
        <button type="submit" class="btn btn-primary btn-sm">Cập nhật mật khẩu</button>
      </form>
    `);

    const disableBtn = document.getElementById('btnDisableMfa');
    if (disableBtn) {
      disableBtn.onclick = async () => {
        if (!window.confirm('Xác nhận tắt xác thực 2FA cho tài khoản này?')) return;
        try {
          const res = await apiFetch('/api/auth/mfa/disable', { method: 'POST' });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message || 'Đã tắt xác thực 2FA.', 'info');
          openAccountSecurityModal();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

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
    if (route.page !== 'detail' && window.VR360Viewer) {
      window.VR360Viewer.stop();
      window.SafeLandState.currentDetailPropertyId = null;
    }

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

    const navbar = document.getElementById('navbar');
    const mainContainer = document.getElementById('mainAppContainer');
    const siteFooter = document.getElementById('siteFooter');
    const aiRoot = document.getElementById('htbAssistantRoot');
    if (navbar) navbar.classList.toggle('hidden', route.page === 'admin');
    if (mainContainer) mainContainer.classList.toggle('soc-fullwidth', route.page === 'admin');
    if (siteFooter) siteFooter.classList.toggle('hidden', route.page === 'admin');
    if (aiRoot) aiRoot.classList.toggle('is-hidden-on-admin', route.page === 'admin');

    setActivePageElement(`page-${route.page}`);
    syncNavHighlight(route);
    window.scrollTo({ top: 0, behavior: 'auto' });

    if (route.page === 'home') {
      await window.HomePage.mount();
    } else if (route.page === 'catalog') {
      await window.CatalogPage.mount(route);
    } else if (route.page === 'detail') {
      await window.DetailPage.mount(route.id);
    } else if (route.page === 'map') {
      await window.MapPage.mount();
    } else if (route.page === 'insights') {
      await window.InsightsPage.mount(route);
    } else if (route.page === 'agent') {
      const targetTab = route.query?.tab || route.defaultTab || (String(route.path || '').startsWith('/ho-so') ? 'profile' : 'upload');
      await window.AgentPage.render(targetTab);
    } else if (route.page === 'security') {
      await window.SecurityPage.mount();
    } else if (route.page === 'auth') {
      const prefill = pendingAuthPrefill;
      pendingAuthPrefill = '';
      window.AuthPage.mount(prefill, route.mode || 'login');
    } else if (route.page === 'admin') {
      const root = document.getElementById('adminPortalRoot');
      if (root) root.innerHTML = '<div class="card" style="margin:24px"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang nạp khu vực Quản trị HTB LAND...</span></div></div>';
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
    if (viewName === 'map') return window.AppRouter.navigate('/ban-do');
    if (viewName === 'insights') return window.AppRouter.navigate('/cam-nang');
    if (viewName === 'profile') return window.AppRouter.navigate('/ho-so');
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
      if (!e.target.closest('.nav-menu-anchor') && !e.target.closest('.mobile-menu-anchor') && !e.target.closest('.user-menu-anchor')) {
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

    document.getElementById('btnOpenWishlist')?.addEventListener('click', openWishlistModal);
    document.getElementById('btnOpenSavedSearches')?.addEventListener('click', () => openNotificationsDrawer('notifications'));
    document.getElementById('btnOpenCompareModal')?.addEventListener('click', openCompareModal);
    document.getElementById('btnClearCompare')?.addEventListener('click', clearCompare);
  }

  function bindDelegatedEvents() {
    document.addEventListener('click', async (e) => {
      const userMenuBtn = e.target.closest('#btnUserMenu');
      if (userMenuBtn) {
        e.stopPropagation();
        toggleMenu('btnUserMenu', 'userMenuPopover');
        return;
      }

      const actEl = e.target.closest('[data-action]');
      const routeHit = e.target.closest('[data-route]');
      if (routeHit && !actEl) {
        e.preventDefault();
        window.AppRouter.navigate(routeHit.dataset.route);
        return;
      }

      const legacyNav = e.target.closest('[data-nav]');
      if (legacyNav && !actEl) {
        e.preventDefault();
        switchView(legacyNav.dataset.nav, legacyNav.dataset.txNav || null);
        return;
      }

      if (!actEl) return;
      const act = actEl.dataset.action;

      try {
        if (act === 'open-detail') {
          closeModal(false);
          window.AppRouter.navigate(`/bat-dong-san/${actEl.dataset.id}`);
        } else if (act === 'quick-prop-type') {
          closeAllMenus(false);
          window.AppRouter.navigate(`/danh-muc?type=${encodeURIComponent(actEl.dataset.type || '')}`);
        } else if (act === 'open-wishlist') {
          closeAllMenus(false);
          openWishlistModal();
        } else if (act === 'open-notifications') {
          closeAllMenus(false);
          openNotificationsDrawer('notifications');
        } else if (act === 'open-incident-modal') {
          closeAllMenus(false);
          openIncidentReportModal(actEl.dataset.code || '');
        } else if (act === 'open-account-security') {
          closeAllMenus(false);
          window.AppRouter.navigate('/ho-so?tab=security');
        } else if (act === 'toggle-wishlist') {
          e.stopPropagation();
          await toggleWishlist(Number(actEl.dataset.id));
        } else if (act === 'toggle-compare') {
          e.stopPropagation();
          toggleCompare(Number(actEl.dataset.id));
        } else if (act === 'call-phone') {
          openCallPhoneModal(actEl.dataset.phone, actEl.dataset.name);
        } else if (act === 'notif-modal-tab') {
          const tab = actEl.dataset.tab || 'notifications';
          document.querySelectorAll('[data-action="notif-modal-tab"]').forEach((b) => {
            b.classList.toggle('active', b.dataset.tab === tab);
          });
          ['notifications', 'chats', 'saved'].forEach((t) => {
            document.getElementById(`notifModalTab-${t}`)?.classList.toggle('hidden', t !== tab);
          });
        } else if (act === 'mark-notif-read') {
          await apiFetch(`/api/notifications/${actEl.dataset.id}/read`, { method: 'POST' });
          await syncNotifications();
          openNotificationsDrawer('notifications');
        } else if (act === 'open-notif-link') {
          await apiFetch(`/api/notifications/${actEl.dataset.id}/read`, { method: 'POST' }).catch(() => {});
          await syncNotifications();
          const view = actEl.dataset.view;
          const tab = actEl.dataset.tab;
          if (view === 'chat' && tab) {
            await openLeadChat(Number(tab));
          } else {
            closeModal(false);
            switchView(view || 'home');
            if (view === 'agent' && tab && window.AgentPage) {
              setTimeout(() => window.AgentPage.render(tab), 120);
            }
          }
        } else if (act === 'apply-saved-search') {
          const filters = JSON.parse(actEl.dataset.filters || '{}');
          closeModal(false);
          const targetRoute = filters.transaction_type === 'buy' ? '/mua-ban' : filters.transaction_type === 'rent' ? '/cho-thue' : '/danh-muc';
          window.SafeLandState.pendingSavedFilters = filters;
          window.AppRouter.navigate(targetRoute);
        } else if (act === 'delete-saved-search') {
          await apiFetch(`/api/saved-searches/${actEl.dataset.id}`, { method: 'DELETE' });
          showToast('Đã xóa bộ lọc đã lưu.', 'info');
          await syncNotifications();
          if (document.getElementById('notifModalTab-saved')) {
            openNotificationsDrawer('saved');
          } else if (window.AppRouter.getCurrent().page === 'agent' && window.AgentPage) {
            window.AgentPage.render('saved');
          }
        } else if (act === 'quick-chat-reply') {
          const inp = document.getElementById('leadChatInput');
          if (inp) {
            inp.value = actEl.dataset.text || '';
            inp.focus();
          }
        } else if (act === 'logout') {
          closeAllMenus(false);
          stopLeadChatPoll();
          await apiFetch('/api/auth/logout', { method: 'POST' });
          window.SafeLandState.user = null;
          updateAuthUI();
          await Promise.all([syncNotifications(), syncWishlist()]);
          showToast('Đã đăng xuất an toàn.', 'info');
          window.AppRouter.navigate('/');
        } else if (act === 'agent-tab') {
          window.AgentPage.setTab(actEl.dataset.tab);
        } else if (act === 'agent-ekyc-modal') {
          window.AgentPage.openEkycModal();
        } else if (act === 'agent-remove-upload') {
          window.AgentPage.removeUploaded(Number(actEl.dataset.idx));
        } else if (act === 'agent-promote-modal' || act === 'agent-push-listing') {
          window.AgentPage.openPromoteModal(Number(actEl.dataset.id));
        } else if (act === 'agent-toggle-vis') {
          const nextVis = actEl.dataset.vis === '1' ? 1 : 0;
          await apiFetch(`/api/agent/listings/${actEl.dataset.id}`, { method: 'PUT', body: { is_visible: nextVis } });
          showToast(nextVis ? 'Đã hiển thị lại tin đăng.' : 'Đã tạm ẩn tin đăng.', 'info');
          window.AgentPage.render('listings');
        } else if (act === 'agent-delete-listing') {
          if (!window.confirm('Xác nhận xóa tin đăng này?')) return;
          await apiFetch(`/api/agent/listings/${actEl.dataset.id}`, { method: 'DELETE' });
          showToast('Đã xóa tin đăng.', 'info');
          window.AgentPage.render('listings');
        } else if (act === 'agent-buy-pro') {
          const res = await apiFetch('/api/agent/wallet/membership', { method: 'POST', body: { plan_code: 'pro_agent' } });
          if (res.user) {
            window.SafeLandState.user = res.user;
            updateAuthUI();
          }
          showToast(res.message || 'Đã nâng cấp Hội viên Môi giới Pro!', 'success');
          window.AgentPage.render('wallet');
        } else if (act === 'agent-print-invoice') {
          window.AgentPage.openInvoiceModal(actEl.dataset.inv);
        } else if (act === 'open-lead-chat') {
          openLeadChat(Number(actEl.dataset.id));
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
      if (!form || !form.id || form.id === 'leadForm' || form.id === 'reportPropertyForm' || form.id === 'saveSearchForm') return;
      if (['adminNewPromoForm', 'adminNewsForm', 'adminSeoForm', 'adminLocationForm'].includes(form.id)) return;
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
          await Promise.all([syncNotifications(), syncWishlist()]);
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
          await Promise.all([syncNotifications(), syncWishlist()]);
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
          await Promise.all([syncNotifications(), syncWishlist()]);
          showToast(res.message, 'success');
          window.AppRouter.navigate('/');
        } else if (form.id === 'recoveryForm') {
          const res = await apiFetch('/api/auth/recovery-request', { method: 'POST', body: fd });
          window.AuthPage.renderAuthAlert({ type: 'success', title: 'Đã tiếp nhận yêu cầu khôi phục', message: res.message, timestamp: Date.now() });
          showToast(res.message, 'success');
          form.reset();
        } else if (form.id === 'profileUpdateForm') {
          const res = await apiFetch('/api/auth/profile', {
            method: 'PUT',
            body: { full_name: fd.full_name, phone: fd.phone }
          });
          if (res.user) {
            window.SafeLandState.user = res.user;
            updateAuthUI();
          }
          showToast(res.message || 'Đã cập nhật thông tin hồ sơ cá nhân.', 'success');
          if (window.AppRouter.getCurrent().page === 'agent' && window.AgentPage) {
            window.AgentPage.render('profile');
          }
        } else if (form.id === 'ekycSubmitForm') {
          const inModal = Boolean(document.getElementById('modalBody')?.contains(form));
          const res = await apiFetch('/api/auth/ekyc', { method: 'POST', body: fd });
          showToast(res.message || 'Đã gửi hồ sơ eKYC chờ duyệt.', 'success');
          await refreshSession();
          if (window.AppRouter.getCurrent().page === 'agent' && window.AgentPage) {
            if (inModal) closeModal();
            window.AgentPage.render(inModal ? undefined : 'security');
          } else {
            openAccountSecurityModal();
          }
        } else if (form.id === 'changePwdForm') {
          const inModal = Boolean(document.getElementById('modalBody')?.contains(form));
          const res = await apiFetch('/api/auth/change-password', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          await refreshSession();
          if (inModal) {
            closeModal();
          } else if (window.AppRouter.getCurrent().page === 'agent' && window.AgentPage) {
            window.AgentPage.render('security');
          }
        } else if (form.id === 'confirmMfaEnableForm') {
          const inModal = Boolean(document.getElementById('modalBody')?.contains(form));
          const res = await apiFetch('/api/auth/mfa/enable', { method: 'POST', body: fd });
          window.SafeLandState.user = res.user;
          updateAuthUI();
          showToast(res.message, 'success');
          if (inModal) {
            openAccountSecurityModal();
          } else if (window.AppRouter.getCurrent().page === 'agent' && window.AgentPage) {
            window.AgentPage.render('security');
          }
        } else if (form.id === 'leadChatForm') {
          const id = Number(form.dataset.id);
          await apiFetch(`/api/leads/${id}/messages`, { method: 'POST', body: { content: fd.content } });
          form.reset();
          const threadEl = document.getElementById('leadChatThread');
          if (threadEl) {
            const fresh = await apiFetch(`/api/leads/${id}/messages`);
            threadEl.innerHTML = renderChatBubbles(fresh.lead || {}, fresh.messages || []);
            threadEl.scrollTop = threadEl.scrollHeight;
            document.getElementById('leadChatInput')?.focus();
          } else {
            await openLeadChat(id);
          }
        } else if (form.id === 'newListingForm') {
          const images = window.AgentPage.getUploadedUrls();
          const res = await apiFetch('/api/agent/listings', { method: 'POST', body: { ...fd, images } });
          showToast(res.message, res.flagged ? 'error' : 'success');
          window.AgentPage.clearUploads();
          form.reset();
          window.AgentPage.render('listings');
        } else if (form.id === 'promoteListingForm') {
          const id = Number(form.dataset.id);
          const res = await apiFetch(`/api/agent/listings/${id}/promote`, { method: 'POST', body: fd });
          if (res.user) {
            window.SafeLandState.user = res.user;
            updateAuthUI();
          }
          showToast(res.message || 'Đã nâng cấp / đẩy tin thành công!', 'success');
          closeModal();
          window.AgentPage.render('listings');
        } else if (form.id === 'walletDepositForm') {
          const res = await apiFetch('/api/agent/wallet/deposit', { method: 'POST', body: fd });
          if (res.user) {
            window.SafeLandState.user = res.user;
            updateAuthUI();
          }
          showToast(res.message || 'Đã nạp tiền vào ví thành công!', 'success');
          window.AgentPage.render('wallet');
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
    if (window.AssistantWidget && typeof window.AssistantWidget.init === 'function') {
      window.AssistantWidget.init();
    }
    window.AppRouter.init(handleRoute);
  }

  window.CustomerModule = {
    stopLeadChatPoll,
    openLeadChat,
    openDetail: (id) => window.AppRouter.navigate(`/bat-dong-san/${id}`),
    syncSavedSearches: syncNotifications,
    syncWishlist,
    toggleWishlist,
    openWishlistModal,
    toggleCompare,
    openCompareModal,
    saveCurrentSearch
  };

  return {
    bootstrap,
    getCleanDisplayName,
    getUserInitials,
    updateAuthUI,
    openAuthView,
    openAuthModal: openAuthView,
    switchView,
    refreshSession,
    syncNotifications,
    openNotificationsDrawer,
    openLeadChat,
    stopLeadChatPoll,
    syncWishlist,
    toggleWishlist,
    openWishlistModal,
    toggleCompare,
    clearCompare,
    updateCompareDock,
    openCompareModal,
    saveCurrentSearch,
    openCallPhoneModal,
    openIncidentReportModal
  };
})();

document.addEventListener('DOMContentLoaded', () => {
  window.AppController.bootstrap();
});
