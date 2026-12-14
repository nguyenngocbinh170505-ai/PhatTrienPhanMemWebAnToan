/* ============================================================================
   Unified User Profile & Agent Listing Workspace (/ho-so & /dang-tin)
   Owner: web-app/public/js/pages/agent.page.js
   ============================================================================ */
'use strict';

window.AgentModule = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, apiFetch } = window.SafeLandAPI;

  const AGENT_ONLY_TABS = new Set(['upload', 'listings', 'leads', 'documents', 'wallet', 'analytics']);
  const VALID_TABS = new Set(['profile', 'saved', 'chats', 'security', 'agent-upgrade', 'upload', 'listings', 'leads', 'documents', 'wallet', 'analytics']);

  let activeTab = 'profile';
  let cachedWishlist = [];
  let cachedSavedSearches = [];
  let cachedMyLeads = [];
  let cachedListings = [];
  let cachedLeads = [];
  let cachedDocs = [];
  let cachedWallet = { balance: 0, membership_plan: 'free', transactions: [], plans: [] };
  let cachedAnalytics = {
    summary: { total_listings: 0, approved_listings: 0, total_views: 0, total_phone_clicks: 0, total_leads: 0, conversion_rate: 0 },
    topListings: []
  };
  let uploadedFiles = [];

  function getCleanName(fullName) {
    if (window.AppController && typeof window.AppController.getCleanDisplayName === 'function') {
      return window.AppController.getCleanDisplayName(fullName);
    }
    return String(fullName || 'Thành viên').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || 'Thành viên';
  }

  function getInitials(fullName) {
    if (window.AppController && typeof window.AppController.getUserInitials === 'function') {
      return window.AppController.getUserInitials(fullName);
    }
    const clean = getCleanName(fullName);
    const parts = clean.split(/\s+/).filter(Boolean);
    if (!parts.length) return 'U';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return parts.slice(-2).map((w) => w[0]).join('').toUpperCase();
  }

  function getProvincesList() {
    const locs = window.SafeLandState.meta.locations || [];
    return [...new Set(locs.map((l) => l.province))].sort((a, b) => a.localeCompare(b, 'vi'));
  }

  function resolveEffectiveTab(requestedTab, canPost) {
    let next = requestedTab && VALID_TABS.has(requestedTab) ? requestedTab : activeTab;
    if (!VALID_TABS.has(next)) next = canPost ? 'upload' : 'profile';
    if (!canPost && AGENT_ONLY_TABS.has(next)) return 'agent-upgrade';
    if (canPost && next === 'agent-upgrade') return 'upload';
    return next;
  }

  function syncUrlForTab(tab) {
    if (!window.history || !window.history.replaceState) return;
    let nextUrl = '/ho-so';
    let nextTitle = 'Hồ sơ tài khoản & Kênh đăng tin · HTB LAND';
    if (tab === 'upload') {
      nextUrl = '/dang-tin';
      nextTitle = 'Kênh đăng tin & hồ sơ sổ đỏ · HTB LAND';
    } else if (AGENT_ONLY_TABS.has(tab)) {
      nextUrl = `/dang-tin?tab=${encodeURIComponent(tab)}`;
      nextTitle = 'Kênh đăng tin & hồ sơ sổ đỏ · HTB LAND';
    } else if (tab !== 'profile') {
      nextUrl = `/ho-so?tab=${encodeURIComponent(tab)}`;
    }
    const current = window.location.pathname + window.location.search;
    if (current !== nextUrl) {
      window.history.replaceState({ page: 'agent' }, '', nextUrl);
    }
    document.title = nextTitle;
  }

  async function render(initialTab = null) {
    const root = document.getElementById('agentPortalRoot');
    if (!root) return;
    const user = window.SafeLandState.user;

    if (!user) {
      root.innerHTML = `
        <div class="agent-gate-card" data-lux="rise">
          <span class="chip-emerald">Không gian Tài khoản &amp; Kênh đăng tin</span>
          <h1 class="gate-title">Quản lý hồ sơ cá nhân và đăng tin nhà đất xác thực</h1>
          <p class="muted gate-desc">Đăng nhập để chỉnh sửa hồ sơ cá nhân, bảo mật 2FA TOTP, quản lý tin đã lưu, lịch hẹn xem nhà và đăng tin bất động sản đối chiếu sổ đỏ.</p>
          <div class="gate-actions">
            <button type="button" class="btn btn-primary btn-lg" id="btnAgentLoginPrompt">
              <span>Đăng nhập tài khoản</span>
              <span class="btn-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>
            </button>
            <button type="button" class="btn btn-outline btn-lg" data-route="/dang-ky">Tạo tài khoản mới</button>
          </div>
        </div>
      `;
      document.getElementById('btnAgentLoginPrompt').onclick = () => window.AppController.openAuthView('', 'login');
      if (window.LuxuryMotion) window.LuxuryMotion.observe(root);
      return;
    }

    const canPost = Boolean(user.permissions && user.permissions.includes('agent:listings'));
    activeTab = resolveEffectiveTab(initialTab, canPost);

    root.innerHTML = '<div class="card"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang nạp không gian hồ sơ &amp; kênh đăng tin...</span></div></div>';
    try {
      const baseRequests = [
        apiFetch('/api/wishlist').catch(() => ({ items: [] })),
        apiFetch('/api/saved-searches').catch(() => ({ items: [] })),
        apiFetch('/api/my-leads').catch(() => ({ items: [] }))
      ];
      const agentRequests = canPost
        ? [
            apiFetch('/api/agent/listings'),
            apiFetch('/api/agent/leads'),
            apiFetch('/api/documents/my').catch(() => ({ items: [] })),
            apiFetch('/api/agent/wallet').catch(() => ({ balance: user.wallet_balance || 0, membership_plan: user.membership_plan || 'free', transactions: [], plans: [] })),
            apiFetch('/api/agent/analytics').catch(() => ({ summary: { total_listings: 0, approved_listings: 0, total_views: 0, total_phone_clicks: 0, total_leads: 0, conversion_rate: 0 }, topListings: [] }))
          ]
        : [];

      const results = await Promise.all([...baseRequests, ...agentRequests]);
      cachedWishlist = results[0]?.items || [];
      cachedSavedSearches = results[1]?.items || [];
      cachedMyLeads = results[2]?.items || [];

      if (canPost) {
        cachedListings = results[3]?.items || [];
        cachedLeads = results[4]?.items || [];
        cachedDocs = results[5]?.items || [];
        cachedWallet = results[6] || { balance: 0, membership_plan: 'free', transactions: [], plans: [] };
        cachedAnalytics = results[7] || { summary: {}, topListings: [] };
      } else {
        cachedListings = [];
        cachedLeads = [];
        cachedDocs = [];
      }

      paintPortal(root, user);
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải dữ liệu hồ sơ: ${esc(e.message)}</div>`;
    }
  }

  function paintPortal(root, user) {
    if (!root || !user) return;
    const canPost = Boolean(user.permissions && user.permissions.includes('agent:listings'));
    activeTab = resolveEffectiveTab(activeTab, canPost);

    const roleLabels = {
      customer: 'Khách hàng',
      agent: 'Môi giới eKYC',
      moderator: 'Kiểm duyệt viên',
      accountant: 'Kế toán đối soát',
      admin: 'SOC Admin'
    };
    const cleanName = getCleanName(user.full_name);
    const initials = getInitials(user.full_name);
    const brokerCode = `BRK-${88400 + Number(user.id || 1)}-VN`;
    const savedTotal = cachedWishlist.length + cachedSavedSearches.length;
    const newLeadsCount = cachedLeads.filter((x) => x.status === 'new').length;
    const avatarHtml = user.avatar
      ? `<img src="${esc(user.avatar)}" alt="${esc(cleanName)}" class="profile-side-avatar-img" />`
      : `<div class="profile-side-avatar">${esc(initials)}</div>`;

    root.innerHTML = `
      <div class="profile-workspace" data-lux="rise">
        <aside class="profile-sidebar" aria-label="Điều hướng hồ sơ và kênh đăng tin">
          <div class="profile-side-card">
            <div class="profile-side-identity">
              ${avatarHtml}
              <div class="profile-side-idtext">
                <strong>${esc(cleanName)}</strong>
                <span class="muted">${esc(user.email || '')}</span>
              </div>
            </div>
            <div class="profile-side-pills">
              <span class="tag tag-slate">${esc(roleLabels[user.role] || user.role)}</span>
              <span class="tag ${user.ekyc_status === 'verified' ? 'tag-verified' : user.ekyc_status === 'pending' ? 'tag-warn' : 'tag-slate'}">
                ${user.ekyc_status === 'verified' ? '✓ eKYC' : user.ekyc_status === 'pending' ? 'Chờ eKYC' : 'Chưa eKYC'}
              </span>
              ${user.mfa_enabled ? '<span class="tag tag-success">2FA</span>' : ''}
            </div>
            ${canPost ? `
              <div class="profile-side-wallet">
                <div>
                  <span class="muted">Số dư ví</span>
                  <strong>${esc(fmtVnd(cachedWallet.balance ?? user.wallet_balance ?? 0))}</strong>
                </div>
                <span class="mono profile-side-code">${esc(brokerCode)}</span>
              </div>
            ` : ''}
          </div>

          <nav class="profile-nav-groups">
            <div class="profile-nav-group">
              <div class="profile-nav-heading">Tài khoản &amp; Hồ sơ</div>
              <button type="button" class="profile-nav-btn ${activeTab === 'profile' ? 'active' : ''}" data-action="agent-tab" data-tab="profile">
                <span>Hồ sơ cá nhân</span>
              </button>
              <button type="button" class="profile-nav-btn ${activeTab === 'saved' ? 'active' : ''}" data-action="agent-tab" data-tab="saved">
                <span>Tin yêu thích &amp; Bộ lọc</span>
                ${savedTotal ? `<span class="profile-nav-badge">${savedTotal}</span>` : ''}
              </button>
              <button type="button" class="profile-nav-btn ${activeTab === 'chats' ? 'active' : ''}" data-action="agent-tab" data-tab="chats">
                <span>Lịch hẹn &amp; Hội thoại</span>
                ${cachedMyLeads.length ? `<span class="profile-nav-badge">${cachedMyLeads.length}</span>` : ''}
              </button>
              <button type="button" class="profile-nav-btn ${activeTab === 'security' ? 'active' : ''}" data-action="agent-tab" data-tab="security">
                <span>Bảo mật &amp; 2FA</span>
                ${!user.mfa_enabled ? '<span class="profile-nav-dot" title="Chưa bật 2FA"></span>' : ''}
              </button>
            </div>

            <div class="profile-nav-group">
              <div class="profile-nav-heading">Kênh đăng tin BĐS</div>
              ${canPost ? `
                <button type="button" class="profile-nav-btn ${activeTab === 'upload' ? 'active' : ''}" data-action="agent-tab" data-tab="upload">
                  <span>Đăng tin mới</span>
                </button>
                <button type="button" class="profile-nav-btn ${activeTab === 'listings' ? 'active' : ''}" data-action="agent-tab" data-tab="listings">
                  <span>Tin đăng của tôi</span>
                  <span class="profile-nav-badge">${cachedListings.length}</span>
                </button>
                <button type="button" class="profile-nav-btn ${activeTab === 'leads' ? 'active' : ''}" data-action="agent-tab" data-tab="leads">
                  <span>Khách hàng &amp; Lịch hẹn</span>
                  ${cachedLeads.length ? `<span class="profile-nav-badge ${newLeadsCount ? 'is-accent' : ''}">${newLeadsCount ? `${newLeadsCount} mới` : cachedLeads.length}</span>` : ''}
                </button>
                <button type="button" class="profile-nav-btn ${activeTab === 'documents' ? 'active' : ''}" data-action="agent-tab" data-tab="documents">
                  <span>Kho Sổ đỏ bảo mật</span>
                  ${cachedDocs.length ? `<span class="profile-nav-badge">${cachedDocs.length}</span>` : ''}
                </button>
                <button type="button" class="profile-nav-btn ${activeTab === 'wallet' ? 'active' : ''}" data-action="agent-tab" data-tab="wallet">
                  <span>Ví điện tử &amp; Hóa đơn</span>
                </button>
                <button type="button" class="profile-nav-btn ${activeTab === 'analytics' ? 'active' : ''}" data-action="agent-tab" data-tab="analytics">
                  <span>Thống kê hiệu quả</span>
                </button>
              ` : `
                <button type="button" class="profile-nav-btn ${activeTab === 'agent-upgrade' ? 'active' : ''}" data-action="agent-tab" data-tab="agent-upgrade">
                  <span>Mở kênh đăng tin BĐS</span>
                </button>
              `}
            </div>
          </nav>
        </aside>

        <div class="profile-main" id="agentTabContent">${renderTabBody(user, canPost)}</div>
      </div>
    `;

    bindDynamicControls(user);
    if (window.LuxuryMotion) window.LuxuryMotion.observe(root);
  }

  function renderSectionHead(title, subtitle, rightHtml = '') {
    return `
      <header class="profile-section-head">
        <div>
          <h1>${esc(title)}</h1>
          <p class="muted">${subtitle}</p>
        </div>
        ${rightHtml ? `<div class="profile-section-actions">${rightHtml}</div>` : ''}
      </header>
    `;
  }

  function renderProfileTab(user, canPost) {
    const cleanName = getCleanName(user.full_name);
    const initials = getInitials(user.full_name);
    const brokerCode = `BRK-${88400 + Number(user.id || 1)}-VN`;
    const ageDays = Math.floor((Date.now() - (user.password_changed_at || user.created_at || Date.now())) / 86400000);
    const roleLabels = {
      customer: 'Khách hàng',
      agent: 'Môi giới / Chủ nhà eKYC',
      moderator: 'Kiểm duyệt viên',
      accountant: 'Kế toán đối soát',
      admin: 'Quản trị viên SOC'
    };

    const previewVisual = user.avatar
      ? `<img src="${esc(user.avatar)}" alt="${esc(cleanName)}" class="profile-avatar-lg-img" id="profileAvatarPreviewImg" />`
      : `<div class="profile-avatar-lg" id="profileAvatarPreviewInitials">${esc(initials)}</div>`;

    return `
      ${renderSectionHead(
        'Hồ sơ cá nhân',
        'Quản lý thông tin liên hệ hiển thị, ảnh đại diện xác thực và trạng thái tài khoản HTB LAND.'
      )}

      <div class="profile-grid-2">
        <div class="card profile-card">
          <h3 class="profile-card-title">Ảnh đại diện &amp; Thông tin liên hệ</h3>

          <div class="profile-avatar-row">
            ${previewVisual}
            <div class="profile-avatar-controls">
              <div class="profile-avatar-title">Ảnh đại diện tài khoản</div>
              <div class="muted profile-avatar-sub">Chấp nhận JPG, PNG, WebP tối đa 2MB. Hệ thống kiểm tra Magic Bytes &amp; tự động xóa dữ liệu vị trí EXIF.</div>
              <label class="btn btn-outline btn-sm profile-upload-label">
                <span>Tải ảnh đại diện mới</span>
                <input type="file" id="profileAvatarInput" accept="image/jpeg,image/png,image/webp" class="hidden" />
              </label>
            </div>
          </div>

          <form id="profileUpdateForm" class="profile-form-stack">
            <label>Họ và tên hiển thị *
              <input name="full_name" required minlength="2" maxlength="100" value="${esc(cleanName)}" placeholder="Nguyễn Minh Tuấn" />
            </label>
            <div class="profile-form-row-2">
              <label>Số điện thoại liên hệ
                <input type="tel" name="phone" value="${esc(user.phone || '')}" placeholder="0912 345 678" />
              </label>
              <label>Email đăng nhập
                <input type="email" value="${esc(user.email || '')}" disabled />
              </label>
            </div>
            <div class="profile-form-actions">
              <button type="submit" class="btn btn-primary">Lưu thay đổi</button>
            </div>
          </form>
        </div>

        <div class="card profile-card">
          <h3 class="profile-card-title">Trạng thái định danh &amp; Bảo mật</h3>
          <dl class="profile-meta-list">
            <div>
              <dt>Vai trò tài khoản</dt>
              <dd><strong>${esc(roleLabels[user.role] || user.role)}</strong></dd>
            </div>
            ${canPost ? `
              <div>
                <dt>Mã đối tác môi giới</dt>
                <dd><strong class="mono">${esc(brokerCode)}</strong> · Gói ${esc(String(user.membership_plan || 'free').toUpperCase())}</dd>
              </div>
            ` : ''}
            <div>
              <dt>Xác thực danh tính eKYC</dt>
              <dd>
                <span class="tag ${user.ekyc_status === 'verified' ? 'tag-verified' : user.ekyc_status === 'pending' ? 'tag-warn' : 'tag-slate'}">
                  ${user.ekyc_status === 'verified' ? '✓ Đã duyệt CCCD' : user.ekyc_status === 'pending' ? 'Đang chờ kiểm duyệt' : 'Chưa xác thực'}
                </span>
              </dd>
            </div>
            <div>
              <dt>Xác thực 2 lớp (2FA TOTP)</dt>
              <dd>
                <span class="tag ${user.mfa_enabled ? 'tag-success' : 'tag-warn'}">
                  ${user.mfa_enabled ? 'Đang bảo vệ 2FA' : 'Chưa bật 2FA'}
                </span>
              </dd>
            </div>
            <div>
              <dt>Chu kỳ mật khẩu</dt>
              <dd>${ageDays} / 90 ngày</dd>
            </div>
            <div>
              <dt>Ngày tham gia</dt>
              <dd>${fmtDate(user.created_at)}</dd>
            </div>
          </dl>

          <div class="profile-quick-links">
            <button type="button" class="btn btn-outline btn-sm" data-action="agent-tab" data-tab="security">Cài đặt 2FA &amp; Đổi mật khẩu</button>
            ${user.ekyc_status !== 'verified' ? '<button type="button" class="btn btn-accent btn-sm" data-action="agent-tab" data-tab="security">Xác thực eKYC ngay</button>' : ''}
          </div>
        </div>
      </div>
    `;
  }

  function renderSavedTab() {
    return `
      ${renderSectionHead(
        'Tin yêu thích & Bộ lọc đã lưu',
        'Theo dõi các bất động sản bạn quan tâm và áp dụng lại nhanh tiêu chí tìm kiếm.'
      )}

      <div class="profile-grid-2">
        <div class="card profile-card" id="profileWishlistSection">
          <div class="profile-card-head">
            <h3 class="profile-card-title">Bất động sản yêu thích (${cachedWishlist.length})</h3>
            <button type="button" class="btn btn-outline btn-sm" data-route="/mua-ban">Khám phá thêm</button>
          </div>
          ${cachedWishlist.length ? `
            <div class="profile-list-stack">
              ${cachedWishlist.map((p) => `
                <div class="profile-list-item">
                  <div class="profile-list-main">
                    <strong>${esc(p.title)}</strong>
                    <div class="muted profile-list-sub">
                      <span class="profile-price-inline">${esc(fmtPrice(p.price, p.transaction_type))}</span> · ${p.area} m² · ${esc(p.district)}, ${esc(p.province)}
                    </div>
                  </div>
                  <div class="profile-list-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-action="open-detail" data-id="${p.id}">Xem</button>
                    <button type="button" class="btn btn-outline btn-sm" data-action="toggle-wishlist" data-id="${p.id}">Bỏ lưu</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<p class="muted profile-empty">Bạn chưa lưu bất động sản nào. Nhấn biểu tượng ♡ trên thẻ nhà đất để lưu.</p>'}
        </div>

        <div class="card profile-card">
          <div class="profile-card-head">
            <h3 class="profile-card-title">Bộ lọc tìm kiếm đã lưu (${cachedSavedSearches.length})</h3>
          </div>
          ${cachedSavedSearches.length ? `
            <div class="profile-list-stack">
              ${cachedSavedSearches.map((s) => `
                <div class="profile-list-item">
                  <div class="profile-list-main">
                    <div class="profile-list-title-row">
                      <strong>${esc(s.name)}</strong>
                      <span class="tag tag-success">${s.current_matches || 0} tin khớp</span>
                    </div>
                    <div class="muted profile-list-sub">
                      Thông báo: ${s.notify_email ? 'Email' : ''} ${s.notify_web ? '· Web' : ''} · Lưu lúc ${fmtDate(s.created_at)}
                    </div>
                  </div>
                  <div class="profile-list-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-action="apply-saved-search" data-filters="${esc(JSON.stringify(s.filters || {}))}">Áp dụng</button>
                    <button type="button" class="btn btn-outline btn-sm" data-action="delete-saved-search" data-id="${s.id}">Xóa</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<p class="muted profile-empty">Chưa có bộ lọc nào được lưu. Bạn có thể bấm "Lưu bộ lọc" ngay tại trang Mua bán / Cho thuê.</p>'}
        </div>
      </div>
    `;
  }

  function renderChatsTab() {
    const me = window.SafeLandState.user;
    return `
      ${renderSectionHead(
        'Lịch hẹn & Hội thoại',
        'Trao đổi 2 chiều trực tiếp với người phụ trách bất động sản và theo dõi khung giờ xem nhà.'
      )}
      <div class="card profile-card">
        ${cachedMyLeads.length ? `
          <div class="profile-list-stack">
            ${cachedMyLeads.map((l) => {
              const isSeller = me && me.id === l.seller_id;
              const counterpart = getCleanName(isSeller ? l.customer_name : l.seller_name);
              const phone = (isSeller ? l.customer_phone : l.seller_phone) || '';
              return `
                <div class="profile-list-item">
                  <div class="profile-list-main">
                    <div class="profile-list-title-row">
                      <strong class="mono">#${esc(l.property_code)}</strong>
                      <strong>${esc(counterpart)}</strong>
                      <span class="tag ${l.lead_type === 'appointment' ? 'tag-warn' : 'tag-verified'}">
                        ${l.lead_type === 'appointment' ? 'Hẹn xem nhà' : 'Tư vấn trực tiếp'}
                      </span>
                    </div>
                    <div class="muted profile-list-sub">${esc(l.property_title || '')}</div>
                    ${l.appointment_date ? `<div class="profile-appt-time">Lịch hẹn: ${esc(l.appointment_date)} lúc ${esc(l.appointment_time || '09:30')}</div>` : ''}
                  </div>
                  <div class="profile-list-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${l.id}">Nhắn tin</button>
                    ${phone ? `<button type="button" class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(phone)}" data-name="${esc(counterpart)}">Gọi</button>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : '<p class="muted profile-empty">Bạn chưa có cuộc hội thoại hay lịch hẹn xem nhà nào. Hãy mở chi tiết bất kỳ căn nhà nào để bắt đầu trao đổi.</p>'}
      </div>
    `;
  }

  function renderSecurityTab(user) {
    const ageDays = Math.floor((Date.now() - (user.password_changed_at || user.created_at || Date.now())) / 86400000);
    const isStaff = ['admin', 'moderator', 'accountant'].includes(user.role);

    return `
      ${renderSectionHead(
        'Bảo mật tài khoản, 2FA & eKYC',
        'Thiết lập xác thực đa nhân tố TOTP, định danh CCCD gắn chip và thay đổi mật khẩu định kỳ 90 ngày.'
      )}

      <div class="profile-security-stack">
        <div class="card profile-card">
          <div class="profile-card-head">
            <div>
              <h3 class="profile-card-title">Xác thực hai lớp (MFA / 2FA TOTP)</h3>
              <p class="muted profile-card-desc">Bảo vệ đăng nhập bằng mã 6 chữ số chuẩn RFC 6238 từ Google Authenticator / Authy.</p>
            </div>
            ${!user.mfa_enabled ? `
              <button type="button" class="btn btn-primary btn-sm" id="btnInlineMfaSetup">Kích hoạt 2FA</button>
            ` : (!isStaff ? `
              <button type="button" class="btn btn-danger-soft btn-sm" id="btnInlineMfaDisable">Tắt 2FA</button>
            ` : '<span class="tag tag-success">Bắt buộc với Quản trị</span>')}
          </div>
          <div id="inlineMfaSetupArea"></div>
        </div>

        <div class="card profile-card">
          <div class="profile-card-head">
            <div>
              <h3 class="profile-card-title">Định danh người dùng / Môi giới (eKYC CCCD)</h3>
              <p class="muted profile-card-desc">Gửi số CCCD gắn chip 12 số để kiểm duyệt viên xác thực hồ sơ chính chủ hoặc môi giới.</p>
            </div>
            <span class="tag ${user.ekyc_status === 'verified' ? 'tag-verified' : user.ekyc_status === 'pending' ? 'tag-warn' : 'tag-slate'}">
              ${user.ekyc_status === 'verified' ? '✓ Đã xác thực eKYC' : user.ekyc_status === 'pending' ? 'Đang chờ duyệt' : 'Chưa gửi hồ sơ'}
            </span>
          </div>
          ${user.ekyc_status !== 'verified' ? `
            <form id="ekycSubmitForm" class="profile-form-stack">
              <div class="profile-form-row-2">
                <label>Số CCCD gắn chip (12 chữ số) *
                  <input name="cccd" required pattern="[0-9]{12}" maxlength="12" placeholder="001095001234" />
                </label>
                <label>Ghi chú chứng chỉ / hồ sơ
                  <input name="note" placeholder="Chứng chỉ hành nghề môi giới hoặc chính chủ" />
                </label>
              </div>
              <div class="profile-form-actions">
                <button type="submit" class="btn btn-accent btn-sm">Gửi hồ sơ duyệt eKYC</button>
              </div>
            </form>
          ` : '<p class="muted profile-empty">Hồ sơ CCCD của bạn đã được xác thực. Các tin đăng và thông tin hiển thị đều mang huy hiệu eKYC.</p>'}
        </div>

        <div class="card profile-card">
          <div class="profile-card-head">
            <div>
              <h3 class="profile-card-title">Đổi mật khẩu an toàn</h3>
              <p class="muted profile-card-desc">Bắt buộc trên 12 ký tự (chữ hoa, thường, số, ký tự đặc biệt) và không trùng 5 mật khẩu gần nhất.</p>
            </div>
            <span class="tag ${ageDays >= 80 ? 'tag-warn' : 'tag-slate'}">Tuổi mật khẩu: ${ageDays}/90 ngày</span>
          </div>
          <form id="changePwdForm" class="profile-form-stack">
            <div class="profile-form-row-2">
              <label>Mật khẩu hiện tại *
                <input type="password" name="current_password" required autocomplete="current-password" />
              </label>
              <label>Mật khẩu mới (trên 12 ký tự) *
                <input type="password" name="new_password" id="profileNewPwdInput" required minlength="13" autocomplete="new-password" />
              </label>
            </div>
            <div class="pwd-strength-bar" id="profilePwdBars">
              <div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div><div class="pwd-bar-seg"></div>
            </div>
            <div class="profile-form-actions">
              <button type="submit" class="btn btn-primary btn-sm">Cập nhật mật khẩu</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  function renderCustomerAgentUpgradeTab(user) {
    const ekycLabel = user.ekyc_status === 'verified'
      ? 'Đã xác thực'
      : user.ekyc_status === 'pending'
        ? 'Đang chờ duyệt'
        : 'Chưa xác thực';
    return `
      ${renderSectionHead(
        'Mở kênh đăng tin Bất động sản',
        'Dành cho chủ nhà chính chủ và chuyên viên môi giới muốn xuất bản tin bán/cho thuê có kiểm định sổ đỏ.'
      )}
      <div class="card profile-card">
        <span class="chip-emerald">Quy chuẩn đối tác HTB LAND</span>
        <h3 class="profile-upgrade-title">Tài khoản hiện tại của bạn đang ở chế độ Khách hàng</h3>
        <p class="muted profile-upgrade-desc">
          Để bảo vệ người mua khỏi tin giả mạo, quyền đăng tin chỉ mở cho tài khoản Môi giới/Chủ nhà đã hoàn tất đối chiếu danh tính.
          Bạn có thể hoàn tất hồ sơ eKYC trong mục <strong>Bảo mật &amp; 2FA</strong> hoặc đăng ký tài khoản ở vai trò <strong>Môi giới / Chủ nhà đăng tin</strong>.
        </p>
        <div class="profile-quick-links">
          <button type="button" class="btn btn-primary" data-action="agent-tab" data-tab="security">Xác thực eKYC ngay (${esc(ekycLabel)})</button>
          <button type="button" class="btn btn-outline" data-route="/dang-ky">Đăng ký kênh Môi giới</button>
        </div>
      </div>
    `;
  }

  function renderUploadedList() {
    if (!uploadedFiles.length) {
      return `
        <div class="audit-file-item audit-file-empty">
          <div class="muted audit-empty-note">Chưa có tệp nào được tải lên. Hãy chọn ảnh BĐS (JPG/PNG/WebP) để hệ thống kiểm tra Magic Bytes &amp; đổi tên UUID tự động.</div>
        </div>
      `;
    }
    return uploadedFiles.map((f, idx) => `
      <div class="audit-file-item">
        <div class="audit-file-head">
          <div>
            <strong class="audit-file-name">${esc(f.name)}</strong>
            <div class="mono muted audit-file-meta">${(f.size / 1024).toFixed(1)} KB • URL: ${esc(f.url)}</div>
          </div>
          <button type="button" class="btn-ghost-sm" data-action="agent-remove-upload" data-idx="${idx}" aria-label="Xóa ảnh">✕</button>
        </div>
        <div class="audit-chips">
          <span class="chip-emerald">✓ Kiểm tra Magic Bytes</span>
          <span class="chip-emerald">✓ Đổi tên UUID</span>
          <span class="chip-emerald">✓ Xóa EXIF GPS</span>
        </div>
      </div>
    `).join('');
  }

  function renderTabBody(user, canPost) {
    if (activeTab === 'profile') return renderProfileTab(user, canPost);
    if (activeTab === 'saved') return renderSavedTab();
    if (activeTab === 'chats') return renderChatsTab();
    if (activeTab === 'security') return renderSecurityTab(user);
    if (activeTab === 'agent-upgrade' || !canPost) return renderCustomerAgentUpgradeTab(user);

    if (activeTab === 'upload') {
      const provinces = getProvincesList();
      return `
        ${renderSectionHead(
          'Đăng tin bất động sản mới',
          'Mọi ảnh tải lên được kiểm tra Magic Bytes, xóa EXIF GPS và kiểm duyệt nội dung trước khi hiển thị.',
          '<button type="button" class="btn btn-outline btn-sm" data-action="agent-tab" data-tab="listings">Xem danh sách tin</button>'
        )}
        <form id="newListingForm">
          <div class="agent-upload-grid">
            <div class="card profile-form-stack">
              <div class="profile-card-head">
                <h3 class="profile-card-title">Thông tin Bất động sản</h3>
                <span class="muted profile-req-hint">* Bắt buộc nhập</span>
              </div>

              <label>Tiêu đề tin đăng *
                <input name="title" required minlength="10" placeholder="VD: Căn hộ cao cấp 2PN view sông Sài Gòn, Sổ hồng riêng chính chủ" />
              </label>

              <div class="agent-grid-3">
                <label>Giao dịch *
                  <select name="transaction_type">
                    <option value="buy">Mua bán</option>
                    <option value="rent">Cho thuê</option>
                  </select>
                </label>
                <label>Loại BĐS *
                  <select name="property_type">
                    <option value="Căn hộ">Căn hộ chung cư</option>
                    <option value="Nhà phố">Nhà phố liền kề</option>
                    <option value="Biệt thự">Biệt thự</option>
                    <option value="Đất nền">Đất nền thổ cư</option>
                    <option value="Shophouse">Shophouse</option>
                  </select>
                </label>
                <label>Pháp lý *
                  <select name="legal_status">
                    <option value="Sổ đỏ / Sổ hồng">Sổ đỏ / Sổ hồng</option>
                    <option value="Hợp đồng mua bán">Hợp đồng mua bán</option>
                    <option value="Đang chờ sổ">Đang chờ sổ</option>
                  </select>
                </label>
              </div>

              <div class="agent-grid-4">
                <label>Giá (VNĐ) *
                  <input type="number" name="price" required min="1000000" placeholder="4850000000" />
                </label>
                <label>Diện tích (m²) *
                  <input type="number" name="area" required min="5" step="0.5" placeholder="86" />
                </label>
                <label>Phòng ngủ
                  <input type="number" name="bedrooms" min="0" value="2" />
                </label>
                <label>Phòng tắm
                  <input type="number" name="bathrooms" min="0" value="2" />
                </label>
              </div>

              <div class="agent-grid-3">
                <label>Tỉnh / Thành phố *
                  <select name="province" required>
                    ${provinces.map((p) => `<option value="${esc(p)}" ${p === 'TP. Hồ Chí Minh' ? 'selected' : ''}>${esc(p)}</option>`).join('')}
                  </select>
                </label>
                <label>Quận / Huyện *
                  <input name="district" required placeholder="VD: TP. Thủ Đức" value="TP. Thủ Đức" />
                </label>
                <label>Phường / Xã
                  <input name="ward" placeholder="VD: Thảo Điền" value="Thảo Điền" />
                </label>
              </div>

              <label>Địa chỉ chi tiết *
                <input name="address" required placeholder="Số nhà, Đường, Phường/Xã, Quận/Huyện, Tỉnh/Thành phố" />
              </label>

              <div>
                <div class="agent-desc-head">
                  <span>Mô tả chi tiết *</span>
                  <span class="chip-emerald">Chống Stored XSS tự động</span>
                </div>
                <textarea name="description" rows="4" required placeholder="Nhập thông tin chi tiết về kết cấu, tiện ích xung quanh, tình trạng pháp lý..."></textarea>
              </div>
            </div>

            <div class="card profile-card">
              <div class="profile-card-head">
                <h3 class="profile-card-title">Ảnh nhà &amp; Hiện trạng</h3>
                <span class="tag tag-slate mono">media-auditor</span>
              </div>

              <label class="dropzone" for="agentImageInput">
                <strong class="dropzone-title">Chọn hoặc kéo thả ảnh nhà đất vào đây</strong>
                <div class="muted dropzone-sub">Định dạng JPG, PNG, WebP (tối đa 5MB mỗi ảnh, tự kiểm tra chữ ký nhị phân)</div>
                <input type="file" id="agentImageInput" accept="image/jpeg,image/png,image/webp" multiple class="hidden" />
              </label>

              <div class="agent-upload-status">
                <span>Tệp đã kiểm định (${uploadedFiles.length})</span>
                <span class="chip-emerald">Hợp lệ</span>
              </div>
              <div id="agentUploadedList">${renderUploadedList()}</div>
            </div>
          </div>

          <div class="anti-idor-bar">
            <div class="anti-idor-copy">
              <strong>Khóa quyền sở hữu tin đăng theo tài khoản</strong>
              <div class="muted">Tin đăng chỉ được chỉnh sửa hoặc xóa bởi chính tài khoản đã gửi (Anti-IDOR).</div>
            </div>
            <div class="anti-idor-actions">
              <button type="reset" class="btn btn-outline">Làm mới</button>
              <button type="submit" class="btn btn-accent btn-lg">
                <span>Gửi tin kiểm duyệt</span>
                <span class="btn-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>
              </button>
            </div>
          </div>
        </form>
      `;
    }

    if (activeTab === 'listings') {
      const s = cachedAnalytics.summary || {};
      return `
        ${renderSectionHead(
          'Tin đăng của tôi',
          'Theo dõi trạng thái kiểm duyệt, hiệu quả hiển thị và đẩy tin nổi bật.',
          '<button type="button" class="btn btn-primary btn-sm" data-action="agent-tab" data-tab="upload">+ Đăng tin mới</button>'
        )}

        <div class="profile-kpi-strip">
          <div class="profile-kpi-card">
            <span class="profile-kpi-label">Số dư ví</span>
            <strong class="profile-kpi-val">${esc(fmtVnd(cachedWallet.balance ?? user.wallet_balance ?? 0))}</strong>
          </div>
          <div class="profile-kpi-card">
            <span class="profile-kpi-label">Tin đã duyệt / Tổng</span>
            <strong class="profile-kpi-val">${s.approved_listings || 0} / ${s.total_listings ?? cachedListings.length}</strong>
          </div>
          <div class="profile-kpi-card">
            <span class="profile-kpi-label">Tổng lượt xem</span>
            <strong class="profile-kpi-val">${s.total_views || 0}</strong>
          </div>
          <div class="profile-kpi-card">
            <span class="profile-kpi-label">Khách hẹn xem</span>
            <strong class="profile-kpi-val">${s.total_leads ?? cachedLeads.length}</strong>
          </div>
        </div>

        <div class="table-wrap profile-listings-wrap">
          <table class="profile-listings-table">
            <thead>
              <tr><th>Mã tin &amp; Tiêu đề</th><th>Giá / Diện tích</th><th>Trạng thái</th><th>Kiểm duyệt</th><th>Hiệu quả</th><th>Thao tác</th></tr>
            </thead>
            <tbody>
              ${cachedListings.length ? cachedListings.map((p) => `
                <tr>
                  <td>
                    <div class="profile-listing-code-row">
                      <strong class="mono">${esc(p.code)}</strong>
                      <span class="tag tag-slate">${esc((p.tier || 'standard').toUpperCase())}</span>
                      ${p.is_visible ? '' : '<span class="tag tag-warn">Đang ẩn</span>'}
                    </div>
                    <div class="profile-listing-title">${esc(p.title)}</div>
                  </td>
                  <td class="profile-listing-price-col"><strong>${esc(fmtPrice(p.price, p.transaction_type))}</strong><br/><span class="muted">${p.area} m² • ${esc(p.province)}</span></td>
                  <td>
                    <select class="table-select" data-action="agent-sale-status" data-id="${p.id}">
                      <option value="available" ${p.sale_status === 'available' ? 'selected' : ''}>Đang bán</option>
                      <option value="deposited" ${p.sale_status === 'deposited' ? 'selected' : ''}>Đã cọc</option>
                      <option value="sold" ${p.sale_status === 'sold' ? 'selected' : ''}>Hoàn tất</option>
                    </select>
                  </td>
                  <td><span class="tag ${p.moderation_status === 'approved' ? 'tag-success' : p.moderation_status === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(p.moderation_status.toUpperCase())}</span></td>
                  <td class="mono tabular profile-metrics-cell">👁 ${p.views_count || 0}<br/>📞 ${p.phone_clicks || 0} · ♥ ${p.saves_count || 0}</td>
                  <td>
                    <div class="profile-table-actions profile-table-actions--grid">
                      <button type="button" class="btn btn-outline btn-sm" data-action="open-detail" data-id="${p.id}">Xem</button>
                      <button type="button" class="btn btn-accent btn-sm" data-action="agent-promote-modal" data-id="${p.id}">Đẩy VIP</button>
                      <button type="button" class="btn btn-outline btn-sm" data-action="agent-toggle-vis" data-id="${p.id}" data-vis="${p.is_visible ? '0' : '1'}">${p.is_visible ? 'Ẩn' : 'Hiện'}</button>
                      <button type="button" class="btn btn-danger-soft btn-sm" data-action="agent-delete-listing" data-id="${p.id}">Xóa</button>
                    </div>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" class="profile-table-empty">Bạn chưa có tin đăng nào.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'documents') {
      const catLabels = { so_do: 'Sổ đỏ / Sổ hồng', hop_dong: 'Hợp đồng mua bán', ekyc: 'Hồ sơ eKYC' };
      return `
        ${renderSectionHead(
          'Kho hồ sơ Sổ đỏ bảo mật',
          'Lưu ngoài thư mục public/, kiểm tra Magic Bytes, băm SHA-256 và kiểm soát quyền tải chống IDOR.'
        )}
        <div class="card profile-card profile-doc-upload-card">
          <div class="agent-grid-3 agent-doc-grid">
            <label>Loại hồ sơ
              <select id="legalDocCategory">
                <option value="so_do">Sổ đỏ / Sổ hồng</option>
                <option value="hop_dong">Hợp đồng mua bán</option>
                <option value="ekyc">Hồ sơ eKYC</option>
              </select>
            </label>
            <label>Gắn với tin đăng (tùy chọn)
              <select id="legalDocPropertyId">
                <option value="">-- Không gắn tin cụ thể --</option>
                ${cachedListings.map((p) => `<option value="${p.id}">#${esc(p.code)} — ${esc(p.title.slice(0, 42))}</option>`).join('')}
              </select>
            </label>
            <label class="btn btn-accent btn-sm profile-upload-label">
              <span>+ Tải lên PDF / Ảnh sổ đỏ</span>
              <input type="file" id="legalDocFileInput" accept="application/pdf,image/jpeg,image/png,image/webp" class="hidden" />
            </label>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Tên tệp &amp; Mã UUID</th><th>Loại hồ sơ</th><th>Dung lượng</th><th>SHA-256 toàn vẹn</th><th>Kiểm duyệt</th><th>Tải xuống an toàn</th></tr></thead>
            <tbody>
              ${cachedDocs.length ? cachedDocs.map((d) => `
                <tr>
                  <td><strong>${esc(d.original_name)}</strong><br/><span class="mono muted profile-doc-uuid">${esc(d.uuid_name)}</span></td>
                  <td><span class="tag tag-slate">${esc(catLabels[d.doc_category] || d.doc_category)}</span></td>
                  <td class="tabular">${(Number(d.size_bytes || 0) / 1024).toFixed(1)} KB</td>
                  <td class="mono muted">${esc((d.sha256_hash || '').slice(0, 20))}…</td>
                  <td><span class="tag tag-success">${esc((d.scan_status || 'verified').toUpperCase())}</span></td>
                  <td><a class="btn btn-outline btn-sm" href="/api/documents/${d.id}/download" target="_blank" rel="noopener">Tải qua API quyền</a></td>
                </tr>
              `).join('') : '<tr><td colspan="6" class="profile-table-empty">Chưa có hồ sơ pháp lý nào được tải lên.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'wallet') {
      return `
        ${renderSectionHead(
          'Ví điện tử & Hóa đơn',
          'Nạp tiền qua VietQR, nâng cấp gói Hội viên Môi giới Pro và xuất hóa đơn giao dịch.'
        )}
        <div class="profile-grid-2 profile-wallet-grid">
          <div class="card profile-card">
            <h3 class="profile-card-title">Nạp tiền vào Ví HTB LAND</h3>
            <form id="walletDepositForm" class="profile-form-stack">
              <label>Số tiền nạp (VNĐ)
                <input type="number" name="amount" value="2000000" min="50000" step="50000" required />
              </label>
              <label>Phương thức thanh toán
                <select name="method">
                  <option value="VietQR Ngân hàng">VietQR Chuyển khoản 24/7 (Tự động)</option>
                  <option value="Ví MoMo">Ví điện tử MoMo</option>
                  <option value="Thẻ Visa / Mastercard">Thẻ Quốc tế Visa / Mastercard</option>
                </select>
              </label>
              <div class="wallet-qr-box">
                <div class="wallet-qr-badge">VIETQR<br/>24/7</div>
                <div class="muted wallet-qr-meta">
                  Ngân hàng: <strong>Vietcombank — HTB LAND</strong><br/>
                  STK: <span class="mono">00110088996688</span><br/>
                  Nội dung: <span class="mono">NAPVI ${esc(user.email || '')}</span>
                </div>
              </div>
              <button type="submit" class="btn btn-accent">Xác nhận nạp tiền ngay</button>
            </form>
          </div>

          <div class="card profile-card">
            <h3 class="profile-card-title">Gói Hội Viên Môi Giới Pro</h3>
            <p class="muted profile-card-desc">Giảm ngay <strong>20%</strong> chi phí nâng cấp Tin VIP / Tin Nổi Bật và ưu tiên duyệt eKYC Tích Xanh.</p>
            <div class="wallet-pro-price">1.500.000 VNĐ / 30 ngày</div>
            <button type="button" class="btn btn-primary" data-action="agent-buy-pro">Nâng cấp Hội viên Pro ngay</button>
            <div class="muted wallet-promo-hint">Gợi ý mã khuyến mãi: <span class="mono">SAFELAND20</span> (-20%), <span class="mono">VIPNEW50</span> (-50%).</div>
          </div>
        </div>

        <h3 class="profile-subhead">Lịch sử giao dịch &amp; Hóa đơn</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Mã hóa đơn</th><th>Loại</th><th>Phương thức</th><th>Số tiền</th><th>Mô tả</th><th>Thời gian</th><th>Hóa đơn</th></tr></thead>
            <tbody>
              ${(cachedWallet.transactions || []).length ? (cachedWallet.transactions || []).map((t) => `
                <tr>
                  <td class="mono"><strong>${esc(t.invoice_code)}</strong></td>
                  <td><span class="tag ${t.amount >= 0 ? 'tag-success' : 'tag-slate'}">${esc(String(t.type || '').toUpperCase())}</span></td>
                  <td>${esc(t.method)}</td>
                  <td class="${t.amount >= 0 ? 'tx-amount-plus' : 'tx-amount-minus'}">${t.amount >= 0 ? '+' : ''}${esc(fmtVnd(t.amount))}</td>
                  <td>${esc(t.description)} ${t.promo_code ? `<span class="tag tag-verified">${esc(t.promo_code)}</span>` : ''}</td>
                  <td class="muted">${fmtDate(t.created_at)}</td>
                  <td><button type="button" class="btn btn-outline btn-sm" data-action="agent-print-invoice" data-inv="${esc(t.invoice_code)}">Xuất HĐ</button></td>
                </tr>
              `).join('') : '<tr><td colspan="7" class="profile-table-empty">Chưa có giao dịch ví nào.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'analytics') {
      const top = cachedAnalytics.topListings || [];
      const maxViews = Math.max(...top.map((x) => x.views_count || 0), 1);
      return `
        ${renderSectionHead(
          'Thống kê hiệu quả tin đăng',
          'So sánh lượt xem thực tế, lượt bấm xem số điện thoại và lượt lưu tin yêu thích.'
        )}
        <div class="card profile-card">
          ${top.length ? top.map((item) => {
            const pct = Math.max(6, Math.round(((item.views_count || 0) / maxViews) * 100));
            return `
              <div class="analytics-bar-row">
                <div class="analytics-bar-meta">
                  <strong>#${esc(item.code)} — ${esc(item.title.slice(0, 66))}</strong>
                  <span class="mono">👁 ${item.views_count || 0} · 📞 ${item.phone_clicks || 0} · ♥ ${item.saves_count || 0}</span>
                </div>
                <div class="agent-bar-track">
                  <div class="agent-bar-fill" style="width:${pct}%"></div>
                </div>
              </div>
            `;
          }).join('') : '<p class="muted profile-empty">Chưa có dữ liệu hiệu quả tin đăng.</p>'}
        </div>
      `;
    }

    // leads tab
    return `
      ${renderSectionHead(
        'Khách hàng & Lịch hẹn xem nhà',
        'Cập nhật trạng thái chăm sóc khách hàng và nhắn tin 2 chiều trực tiếp.'
      )}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Khách hàng</th><th>BĐS quan tâm</th><th>Lịch hẹn &amp; Ghi chú</th><th>Trạng thái</th><th>Hội thoại &amp; Gọi</th></tr></thead>
          <tbody>
            ${cachedLeads.length ? cachedLeads.map((l) => `
              <tr>
                <td><strong>${esc(getCleanName(l.customer_name))}</strong><br/><span class="mono muted">${esc(l.customer_phone)}</span></td>
                <td><strong class="mono">${esc(l.property_code)}</strong><br/><span class="muted">${esc(l.property_title.slice(0, 48))}</span></td>
                <td>
                  ${l.appointment_date ? `<span class="tag tag-teal">${esc(l.appointment_date)} ${esc(l.appointment_time || '')}</span><br/>` : ''}
                  <span>${esc(l.message || 'Yêu cầu tư vấn')}</span>
                </td>
                <td>
                  <select class="table-select" data-action="agent-lead-status" data-id="${l.id}">
                    ${['new', 'contacted', 'viewed', 'closed', 'cancelled'].map((st) => `<option value="${st}" ${l.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <div class="profile-table-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${l.id}">Nhắn tin</button>
                    <button type="button" class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(l.customer_phone)}" data-name="${esc(l.customer_name)}">Gọi khách</button>
                  </div>
                </td>
              </tr>
            `).join('') : '<tr><td colspan="5" class="profile-table-empty">Chưa có lịch hẹn xem nhà hay hội thoại nào.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  function bindDynamicControls(user) {
    // Profile Avatar Upload (Magic Bytes + EXIF strip)
    const avatarInp = document.getElementById('profileAvatarInput');
    if (avatarInp) {
      avatarInp.onchange = async () => {
        const file = avatarInp.files && avatarInp.files[0];
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
          showToast('Ảnh đại diện tối đa 2MB.', 'error');
          avatarInp.value = '';
          return;
        }
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          const res = await apiFetch('/api/auth/avatar', {
            method: 'POST',
            body: { data_url: dataUrl }
          });
          if (res.user) {
            window.SafeLandState.user = res.user;
            if (window.AppController && typeof window.AppController.updateAuthUI === 'function') {
              window.AppController.updateAuthUI();
            }
          }
          showToast(res.message || 'Đã cập nhật ảnh đại diện.', 'success');
          paintPortal(document.getElementById('agentPortalRoot'), window.SafeLandState.user || user);
        } catch (err) {
          showToast(`Không thể tải ảnh đại diện: ${err.message}`, 'error');
        } finally {
          avatarInp.value = '';
        }
      };
    }

    // Inline 2FA TOTP controls in Security tab
    const startMfaBtn = document.getElementById('btnInlineMfaSetup');
    if (startMfaBtn) {
      startMfaBtn.onclick = async () => {
        try {
          const setup = await apiFetch('/api/auth/mfa/setup', { method: 'POST' });
          const area = document.getElementById('inlineMfaSetupArea');
          if (!area) return;
          area.innerHTML = `
            <div class="spec-tile profile-mfa-setup-box">
              <div class="mono">Khóa bí mật TOTP: <strong>${esc(setup.secret)}</strong></div>
              ${setup.demo_current_code ? `<div class="muted">Mã hiện tại (local): <strong class="mono">${esc(setup.demo_current_code)}</strong></div>` : ''}
            </div>
            <form id="confirmMfaEnableForm" class="profile-mfa-confirm-row">
              <input name="otp_code" required maxlength="6" placeholder="Nhập mã 6 số Authenticator" value="${esc(setup.demo_current_code || '')}" />
              <button type="submit" class="btn btn-accent btn-sm">Xác nhận kích hoạt 2FA</button>
            </form>
          `;
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    const disableMfaBtn = document.getElementById('btnInlineMfaDisable');
    if (disableMfaBtn) {
      disableMfaBtn.onclick = async () => {
        if (!window.confirm('Xác nhận tắt xác thực 2FA cho tài khoản này?')) return;
        try {
          const res = await apiFetch('/api/auth/mfa/disable', { method: 'POST' });
          window.SafeLandState.user = res.user;
          if (window.AppController && typeof window.AppController.updateAuthUI === 'function') {
            window.AppController.updateAuthUI();
          }
          showToast(res.message || 'Đã tắt 2FA.', 'info');
          paintPortal(document.getElementById('agentPortalRoot'), window.SafeLandState.user);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    // Live strength meter for inline password change
    const newPwdInp = document.getElementById('profileNewPwdInput');
    if (newPwdInp) {
      newPwdInp.oninput = () => {
        const val = newPwdInp.value || '';
        const score = [
          val.length > 12,
          /[a-z]/.test(val) && /[A-Z]/.test(val),
          /[0-9]/.test(val),
          /[^A-Za-z0-9]/.test(val)
        ].filter(Boolean).length;
        document.querySelectorAll('#profilePwdBars .pwd-bar-seg').forEach((seg, idx) => {
          seg.classList.toggle('on', idx < score);
        });
      };
    }

    // Agent Legal Document Upload
    const docInp = document.getElementById('legalDocFileInput');
    if (docInp) {
      docInp.onchange = async () => {
        const file = docInp.files && docInp.files[0];
        if (!file) return;
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          const category = document.getElementById('legalDocCategory')?.value || 'so_do';
          const propId = document.getElementById('legalDocPropertyId')?.value || '';
          const res = await apiFetch('/api/documents/upload', {
            method: 'POST',
            body: {
              original_name: file.name,
              doc_category: category,
              property_id: propId ? Number(propId) : null,
              data_url: dataUrl
            }
          });
          showToast(res.message || `Đã lưu hồ sơ bảo mật ${file.name} (SHA-256 xác thực).`, 'success');
          await render('documents');
        } catch (err) {
          showToast(`Từ chối hồ sơ ${file.name}: ${err.message}`, 'error');
        } finally {
          docInp.value = '';
        }
      };
    }

    // Agent Listing Photo Upload
    const inp = document.getElementById('agentImageInput');
    if (inp) {
      inp.onchange = async () => {
        const files = Array.from(inp.files || []).slice(0, 5);
        for (const file of files) {
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
            const res = await apiFetch('/api/agent/upload-image', {
              method: 'POST',
              body: { filename: file.name, data_url: dataUrl }
            });
            uploadedFiles.push({ name: file.name, size: file.size, url: res.url });
            showToast(`✓ Kiểm tra Magic Bytes thành công: ${file.name}`, 'success');
          } catch (err) {
            showToast(`Từ chối tệp ${file.name}: ${err.message}`, 'error');
          }
        }
        const listEl = document.getElementById('agentUploadedList');
        if (listEl) listEl.innerHTML = renderUploadedList();
        inp.value = '';
      };
    }
  }

  function openPromoteModal(id) {
    openModal(`
      <h3 style="margin-top:0">Đẩy tin &amp; Nâng cấp Gói hiển thị VIP</h3>
      <form id="promoteListingForm" data-id="${id}" class="profile-form-stack">
        <label>Chọn hình thức nâng cấp
          <select name="action">
            <option value="push">Đẩy tin lên đầu ngay lập tức (50.000đ)</option>
            <option value="schedule_push">Hẹn giờ đẩy tin tự động (50.000đ)</option>
            <option value="upgrade_vip">Nâng cấp Tin VIP Vàng 15 ngày (450.000đ)</option>
            <option value="upgrade_featured">Nâng cấp Tin Nổi Bật Kim Cương 15 ngày (950.000đ)</option>
            <option value="renew">Gia hạn hiển thị thêm 30 ngày (100.000đ)</option>
          </select>
        </label>
        <label>Thời điểm hẹn giờ (nếu chọn Hẹn giờ đẩy tin)
          <input type="datetime-local" name="scheduled_at" />
        </label>
        <label>Mã giảm giá / Khuyến mãi (tùy chọn: SAFELAND20 hoặc VIPNEW50)
          <input name="promo_code" placeholder="Nhập mã khuyến mãi..." />
        </label>
        <button type="submit" class="btn btn-accent">Thanh toán từ Ví &amp; Thực hiện</button>
      </form>
    `);
  }

  function openEkycModal() {
    openModal(`
      <h3 style="margin-top:0">Xác thực danh tính (eKYC CCCD)</h3>
      <p class="muted" style="font-size:0.88rem">Sau khi được Quản trị viên duyệt CCCD, các tin đăng và hồ sơ của bạn sẽ hiển thị dấu xác thực uy tín eKYC.</p>
      <form id="ekycSubmitForm" class="profile-form-stack">
        <label>Số CCCD gắn chip (12 chữ số) *
          <input name="cccd" required pattern="[0-9]{12}" maxlength="12" placeholder="Ví dụ: 001095001234" />
        </label>
        <label>Ghi chú chứng chỉ hành nghề môi giới
          <input name="note" placeholder="Mã chứng chỉ môi giới BĐS hoặc sàn giao dịch..." />
        </label>
        <button type="submit" class="btn btn-accent btn-sm">Gửi hồ sơ duyệt eKYC</button>
      </form>
    `);
  }

  function openInvoiceModal(invoiceCode) {
    const tx = (cachedWallet?.transactions || []).find((t) => t.invoice_code === invoiceCode);
    if (!tx) return;
    const user = window.SafeLandState.user || {};
    openModal(`
      <div style="border:1px solid var(--accent);border-radius:6px;padding:22px">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border);padding-bottom:12px;margin-bottom:14px">
          <div>
            <h3 style="margin:0;color:var(--primary)">HÓA ĐƠN ĐIỆN TỬ HTB LAND</h3>
            <div class="muted" style="font-size:0.84rem">Mã hóa đơn: <strong class="mono">${esc(tx.invoice_code)}</strong></div>
          </div>
          <span class="tag tag-success">ĐÃ THANH TOÁN</span>
        </div>
        <p><strong>Khách hàng:</strong> ${esc(getCleanName(user.full_name || ''))} (${esc(user.email || '')})</p>
        <p><strong>Nội dung:</strong> ${esc(tx.description)}</p>
        <p><strong>Phương thức:</strong> ${esc(tx.method)}</p>
        <p><strong>Thời gian:</strong> ${fmtDate(tx.created_at)}</p>
        ${tx.discount > 0 ? `<p><strong>Khuyến mãi (${esc(tx.promo_code)}):</strong> -${esc(fmtVnd(tx.discount))}</p>` : ''}
        <div style="font-family:var(--font-display);font-size:1.35rem;font-weight:500;color:var(--accent);margin-top:12px">Tổng tiền: ${esc(fmtVnd(Math.abs(tx.amount)))}</div>
        <div style="margin-top:16px">
          <button type="button" class="btn btn-primary btn-sm" id="btnPrintNow">In / Lưu PDF</button>
        </div>
      </div>
    `);
    const printBtn = document.getElementById('btnPrintNow');
    if (printBtn) printBtn.onclick = () => window.print();
  }

  function removeUploaded(idx) {
    uploadedFiles.splice(idx, 1);
    const listEl = document.getElementById('agentUploadedList');
    if (listEl) listEl.innerHTML = renderUploadedList();
  }

  function getUploadedUrls() {
    return uploadedFiles.map((f) => f.url);
  }

  function clearUploads() {
    uploadedFiles = [];
  }

  function setTab(tab) {
    const user = window.SafeLandState.user;
    if (!user) return;
    const canPost = Boolean(user.permissions && user.permissions.includes('agent:listings'));
    activeTab = resolveEffectiveTab(tab, canPost);
    syncUrlForTab(activeTab);
    paintPortal(document.getElementById('agentPortalRoot'), user);
  }

  return {
    render,
    setTab,
    removeUploaded,
    removeUpload: removeUploaded,
    getUploadedUrls,
    clearUploads,
    openPromoteModal,
    openEkycModal,
    openInvoiceModal
  };
})();

window.AgentPage = window.AgentModule;
