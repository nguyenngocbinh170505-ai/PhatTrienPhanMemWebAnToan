'use strict';

window.CustomerModule = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, closeModal, apiFetch } = window.SafeLandAPI;
  let activeChatLeadId = null;
  let chatPollTimer = null;

  function populateLocationFilters() {
    const locs = window.SafeLandState.meta.locations || [];
    const provSel = document.getElementById('filterProvince');
    if (!provSel) return;
    const pinned = ['TP. Hồ Chí Minh', 'Hà Nội', 'Đà Nẵng', 'Bình Dương', 'Hải Phòng', 'Cần Thơ'];
    const provinces = [...new Set(locs.map((l) => l.province))].sort((a, b) => {
      const ia = pinned.indexOf(a);
      const ib = pinned.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, 'vi');
    });
    provSel.innerHTML = '<option value="">Toàn quốc</option>' +
      provinces.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  }

  function collectCurrentFilters() {
    const params = {};
    const q = document.getElementById('navQuickSearch')?.value.trim();
    const tx = window.SafeLandState.activeTxType;
    const propType = document.getElementById('filterPropType')?.value;
    const prov = document.getElementById('filterProvince')?.value;
    const priceRange = document.getElementById('filterPriceRange')?.value;
    const areaRange = document.getElementById('filterAreaRange')?.value;
    const sort = document.getElementById('filterSort')?.value;

    if (q) params.q = q;
    if (tx) params.transaction_type = tx;
    if (propType) params.property_type = propType;
    if (prov) params.province = prov;
    if (priceRange) {
      const [minP, maxP] = priceRange.split('-');
      params.min_price = minP;
      params.max_price = maxP;
    }
    if (areaRange) {
      const [minA, maxA] = areaRange.split('-');
      params.min_area = minA;
      params.max_area = maxA;
    }
    if (sort) params.sort = sort;
    return params;
  }

  async function loadProperties(customFilters = null) {
    const params = customFilters || collectCurrentFilters();
    const qs = new URLSearchParams(params).toString();
    const grid = document.getElementById('propertyGrid');
    const summary = document.getElementById('resultSummary');
    const heading = document.getElementById('listingsHeading');

    if (heading) {
      heading.textContent = window.SafeLandState.activeTxType === 'buy'
        ? 'Bất động sản Mua bán Đã xác thực'
        : window.SafeLandState.activeTxType === 'rent'
          ? 'Bất động sản Cho thuê Minh bạch'
          : 'Bất động sản Nổi bật';
    }

    try {
      const data = await apiFetch(`/api/properties${qs ? '?' + qs : ''}`);
      window.SafeLandState.properties = data.items || [];
      if (summary) {
        summary.textContent = `Hiển thị ${data.total} bất động sản đã hoàn tất quy trình kiểm duyệt pháp lý và xác thực chủ sở hữu.`;
      }
      renderPropertyGrid(data.items || []);
    } catch (e) {
      if (grid) grid.innerHTML = `<div class="card">Không thể tải dữ liệu: ${esc(e.message)}</div>`;
    }
  }

  function renderPropertyGrid(items) {
    const grid = document.getElementById('propertyGrid');
    if (!grid) return;
    if (!items.length) {
      grid.innerHTML = `
        <div class="card" style="grid-column:1/-1;text-align:center;padding:42px">
          <h3 style="margin-top:0">Không tìm thấy bất động sản phù hợp</h3>
          <p class="muted">Vui lòng thử điều chỉnh khu vực, loại hình hoặc khoảng giá để xem thêm tin đã xác thực.</p>
          <button class="btn btn-outline btn-sm" id="btnEmptyReset">Xem tất cả tin đăng</button>
        </div>
      `;
      const btn = document.getElementById('btnEmptyReset');
      if (btn) btn.onclick = () => document.getElementById('btnResetFilters')?.click();
      return;
    }

    grid.innerHTML = items.map((p) => {
      const cover = (p.images && p.images[0]) || '/images/properties/apt-scandinavian.jpg';
      return `
        <article class="prop-card" data-action="open-detail" data-id="${p.id}">
          <div class="prop-media">
            <img src="${esc(cover)}" alt="${esc(p.title)}" loading="lazy" />
            <span class="prop-verified-pill">✓ Đã xác thực Sổ đỏ</span>
            <span class="prop-watermark">BĐS An Toàn • Đã kiểm duyệt</span>
          </div>
          <div class="prop-body">
            <div class="prop-price-row">
              <span class="prop-price">${esc(fmtPrice(p.price, p.transaction_type))}</span>
              <span class="prop-area">${esc(p.area)} m²</span>
            </div>
            <h3 class="prop-title">${esc(p.title)}</h3>
            <div class="prop-loc">📍 ${esc(p.district)}, ${esc(p.province)}</div>
            <div class="prop-cta-wrap">
              <button type="button" class="btn btn-outline btn-block btn-sm" data-action="open-detail" data-id="${p.id}">Xem chi tiết</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  // Full-Page Stitch Property Detail & Appointment View (#view-detail)
  async function openDetail(id) {
    const root = document.getElementById('propertyDetailRoot');
    if (!root) return;
    window.AppController.switchView('detail');
    root.innerHTML = '<div class="card muted">Đang tải hồ sơ chi tiết bất động sản...</div>';

    try {
      const data = await apiFetch(`/api/properties/${id}`);
      const p = data.item;
      const imgs = (p.images && p.images.length) ? p.images : ['/images/properties/villa-thaodien.jpg'];
      const pricePerM2 = p.price_per_m2 > 0
        ? (p.transaction_type === 'rent'
          ? `~${Math.round(p.price_per_m2 / 1000).toLocaleString('vi-VN')} nghìn/m²`
          : `~${(p.price_per_m2 / 1000000).toFixed(1).replace('.', ',')} triệu/m²`)
        : '—';
      const cleanSellerName = String(p.seller_name || 'Nguyễn Minh Tuấn').split('(')[0].trim();
      const initials = cleanSellerName.split(' ').slice(-2).map((w) => w[0]).join('').toUpperCase();
      const txLabel = p.transaction_type === 'rent' ? 'Cho thuê' : 'Mua bán';
      const user = window.SafeLandState.user;

      root.innerHTML = `
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <button type="button" data-nav="explore" data-tx-nav="">Trang chủ</button>
          <span>/</span>
          <button type="button" data-nav="${p.transaction_type === 'rent' ? 'rent' : 'buy'}" data-tx-nav="${esc(p.transaction_type)}">${txLabel}</button>
          <span>/</span>
          <span>${esc(p.province)}</span>
          <span>/</span>
          <span>${esc(p.district)}</span>
          <span>/</span>
          <strong style="color:var(--primary)">Mã tin #${esc(p.code)}</strong>
        </nav>

        <div class="detail-layout">
          <div>
            <!-- 16:9 Gallery + Watermark + 4 Thumbs -->
            <div class="detail-gallery-main">
              <img id="detailMainImg" src="${esc(imgs[0])}" alt="${esc(p.title)}" />
              <span class="prop-verified-pill">✓ Đã xác thực Sổ đỏ</span>
              <span class="detail-watermark-center">🛡 BĐS An Toàn • Bản quyền đã xác thực • #${esc(p.code)}</span>
            </div>
            <div class="detail-thumbs">
              ${imgs.slice(0, 4).map((src, i) => `
                <img src="${esc(src)}" alt="Ảnh ${i + 1}" class="${i === 0 ? 'active' : ''}" data-action="switch-thumb" data-src="${esc(src)}" />
              `).join('')}
            </div>

            <!-- Main Property Info Card -->
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <span class="chip-emerald">✓ Chính chủ xác thực eKYC</span>
                  <span class="tag tag-slate">Cập nhật: ${fmtDate(p.pushed_at || p.created_at)}</span>
                </div>
                <button type="button" class="btn btn-danger-soft btn-sm" data-action="open-incident-modal" data-code="${esc(p.code)}">🚩 Báo cáo sự cố / Tin lừa đảo</button>
              </div>

              <h1 style="margin:0 0 8px;font-size:1.55rem;line-height:1.3">${esc(p.title)}</h1>
              <div class="muted" style="font-size:0.88rem;margin-bottom:16px">📍 ${esc(p.address)}</div>

              <div style="display:flex;gap:32px;flex-wrap:wrap;padding-top:14px;border-top:1px solid var(--border)">
                <div>
                  <div class="muted" style="font-size:0.78rem">${p.transaction_type === 'rent' ? 'Giá thuê niêm yết' : 'Giá bán niêm yết'}</div>
                  <div style="font-family:var(--font-display);font-size:1.5rem;font-weight:800;color:var(--primary)" class="tabular">${esc(fmtPrice(p.price, p.transaction_type))}</div>
                </div>
                <div style="padding-left:24px;border-left:1px solid var(--border)">
                  <div class="muted" style="font-size:0.78rem">Đơn giá tham chiếu</div>
                  <div style="font-size:1.05rem;font-weight:600;color:var(--text-body);margin-top:4px" class="tabular">${esc(pricePerM2)}</div>
                </div>
              </div>
            </div>

            <!-- 4 Crisp Spec Tiles -->
            <div class="spec-grid-4">
              <div class="spec-tile">
                <div class="spec-tile-label">📐 Diện tích đất</div>
                <div class="spec-tile-val">${esc(p.area)} m²</div>
                <div class="spec-tile-sub">${esc(p.direction || 'Đông Nam')}</div>
              </div>
              <div class="spec-tile">
                <div class="spec-tile-label">🛏 Phòng ngủ</div>
                <div class="spec-tile-val">${p.bedrooms > 0 ? `${p.bedrooms} Phòng` : 'Linh hoạt'}</div>
                <div class="spec-tile-sub">${p.bedrooms >= 3 ? 'Có phòng master' : 'Thiết kế tối ưu'}</div>
              </div>
              <div class="spec-tile">
                <div class="spec-tile-label">🛁 Phòng tắm</div>
                <div class="spec-tile-val">${p.bathrooms > 0 ? `${p.bathrooms} Phòng` : '—'}</div>
                <div class="spec-tile-sub">Thiết bị cao cấp</div>
              </div>
              <div class="spec-tile">
                <div class="spec-tile-label" style="color:var(--emerald-text)">✓ Pháp lý</div>
                <div class="spec-tile-val">${esc(p.legal_status || 'Sổ đỏ')}</div>
                <div class="spec-tile-sub" style="color:var(--emerald-text)">Đã đối chiếu gốc</div>
              </div>
            </div>

            <!-- Sanitized Description Card -->
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px">
                <h3 style="margin:0">Mô tả chi tiết</h3>
                <span class="tag tag-teal">🛡 Nội dung đã được làm sạch XSS</span>
              </div>
              <div style="color:var(--text-body);line-height:1.72;white-space:pre-line">${esc(p.description)}</div>
            </div>
          </div>

          <!-- Sticky Right Sidebar: Agent eKYC + Appointment Form -->
          <aside class="detail-sidebar">
            <div class="card">
              <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
                <div class="user-avatar" style="width:46px;height:46px;font-size:1rem;border-radius:10px">${esc(initials || 'MT')}</div>
                <div>
                  <div style="font-weight:700;font-size:0.96rem;display:flex;align-items:center;gap:5px">
                    ${esc(cleanSellerName)}
                    ${p.seller_ekyc === 'verified' ? '<span style="color:var(--emerald)">✓</span>' : ''}
                  </div>
                  <div class="muted" style="font-size:0.78rem">Chuyên viên Môi giới Cao cấp</div>
                </div>
              </div>
              <div class="chip-emerald" style="width:100%;justify-content:center;padding:8px 10px;border-radius:6px">
                ✓ Đã xác thực eKYC &amp; Chứng chỉ hành nghề
              </div>
              <div class="agent-stats-2">
                <div class="agent-stat-box"><strong>48</strong><span>Giao dịch thành công</span></div>
                <div class="agent-stat-box"><strong>4.9 / 5.0</strong><span>Đánh giá khách hàng</span></div>
              </div>
              <button type="button" class="btn btn-outline btn-block btn-sm" style="margin-top:12px" data-action="reveal-phone" data-id="${p.id}">
                📞 Xem số điện thoại (${esc(p.seller_phone_masked || '0988 *** 899')})
              </button>
            </div>

            <form class="card" id="leadForm" data-id="${p.id}" style="display:flex;flex-direction:column;gap:12px">
              <div>
                <h3 style="margin:0 0 4px">Đặt lịch xem nhà</h3>
                <p class="muted" style="margin:0;font-size:0.8rem">Đặt lịch trực tiếp với môi giới đã xác thực, hoàn toàn miễn phí.</p>
              </div>
              <input type="hidden" name="lead_type" value="appointment" />
              <label>Họ và tên *
                <input name="customer_name" required placeholder="Nguyễn Văn An" value="${esc(user?.full_name?.split('(')[0]?.trim() || '')}" />
              </label>
              <label>Số điện thoại *
                <input name="customer_phone" required placeholder="0901 234 567" value="${esc(user?.phone || '')}" />
              </label>
              <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:8px">
                <label>Ngày xem *
                  <input type="date" name="appointment_date" required value="2026-12-15" />
                </label>
                <label>Giờ xem
                  <input type="time" name="appointment_time" value="09:30" />
                </label>
              </div>
              <label>Ghi chú
                <textarea name="message" rows="3" placeholder="Yêu cầu xem sổ đỏ gốc, hỏi thêm về lộ giới..."></textarea>
              </label>
              <button type="submit" class="btn btn-primary btn-block">Xác nhận đặt lịch xem nhà</button>
              <div style="font-size:0.74rem;color:var(--text-muted);display:flex;flex-direction:column;gap:5px;padding-top:6px;border-top:1px solid var(--border)">
                <div>🛡 Bảo vệ Rate Limiting chống spam: Giới hạn tần suất trên mỗi phiên truy cập.</div>
                <div>🔒 Kết nối mã hóa HTTPS (TLS 1.3) — Thông tin cá nhân của bạn được bảo mật tuyệt đối.</div>
              </div>
            </form>
          </aside>
        </div>
      `;
    } catch (e) {
      root.innerHTML = `<div class="card">Không thể tải chi tiết bất động sản: ${esc(e.message)}</div>`;
    }
  }

  async function syncNotifications() {
    const badge = document.getElementById('savedSearchCount');
    if (!window.SafeLandState.user) {
      window.SafeLandState.notifications = [];
      window.SafeLandState.unreadNotifications = 0;
      if (badge) badge.textContent = '0';
      return;
    }
    try {
      const res = await apiFetch('/api/notifications');
      window.SafeLandState.notifications = res.items || [];
      window.SafeLandState.unreadNotifications = res.unread_count || 0;
      if (badge) badge.textContent = String(window.SafeLandState.unreadNotifications);
    } catch (_) {}
  }

  async function openNotificationsModal() {
    if (!window.SafeLandState.user) {
      window.AppController.switchView('auth');
      showToast('Vui lòng đăng nhập để xem thông báo bảo mật & lịch hẹn.', 'info');
      return;
    }
    await syncNotifications();
    const notifs = window.SafeLandState.notifications || [];
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px">
        <h3 style="margin:0">🔔 Thông báo Bảo mật &amp; Lịch hẹn</h3>
        ${notifs.some((n) => !n.is_read) ? '<button class="btn btn-outline btn-sm" data-action="mark-all-notifs-read">Đánh dấu đã đọc tất cả</button>' : ''}
      </div>
      ${notifs.length ? notifs.map((n) => `
        <div class="audit-json-item ${n.category === 'security_alert' ? 'sev-HIGH' : n.category === 'security_login' ? '' : 'sev-WARN'}" style="${n.is_read ? 'opacity:0.75' : 'background:#F8FAFC'}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <strong style="font-size:0.86rem">${esc(n.title)}</strong>
            <span class="mono muted" style="font-size:0.72rem">${fmtDate(n.created_at)}</span>
          </div>
          <div style="font-size:0.82rem;color:var(--text-body);margin-top:4px">${esc(n.body)}</div>
          <div style="margin-top:8px;display:flex;gap:6px">
            ${!n.is_read ? `<button class="btn btn-outline btn-sm" data-action="mark-notif-read" data-id="${n.id}">✓ Đã đọc</button>` : ''}
            ${n.link_view === 'chat' && n.link_tab ? `<button class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${esc(n.link_tab)}">Mở hội thoại</button>` : ''}
          </div>
        </div>
      `).join('') : '<div class="muted" style="text-align:center;padding:26px">Chưa có thông báo mới nào.</div>'}
    `);
  }

  async function openLeadChat(leadId) {
    activeChatLeadId = leadId;
    try {
      const data = await apiFetch(`/api/leads/${leadId}/messages`);
      const me = window.SafeLandState.user;
      const all = [];
      if (data.lead.message || data.lead.appointment_date) {
        all.push({
          sender_id: data.lead.customer_id,
          sender_name: data.lead.customer_name,
          content: (data.lead.appointment_date ? `[📅 Hẹn xem ${data.lead.appointment_date} ${data.lead.appointment_time || ''}] ` : '') + (data.lead.message || 'Quan tâm bất động sản này.'),
          created_at: data.lead.created_at
        });
      }
      for (const m of data.messages) all.push(m);

      openModal(`
        <h3 style="margin:0 0 4px">💬 Hội thoại bảo mật (Chống IDOR) — ${esc(data.lead.property_code)}</h3>
        <div class="muted" style="font-size:0.8rem;margin-bottom:12px">${esc(data.lead.property_title)}</div>
        <div id="leadChatThread" style="max-height:280px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:12px;background:var(--bg-canvas);display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
          ${all.map((m) => `
            <div style="align-self:${me && m.sender_id === me.id ? 'flex-end' : 'flex-start'};max-width:82%;background:${me && m.sender_id === me.id ? 'var(--primary)' : '#FFFFFF'};color:${me && m.sender_id === me.id ? '#FFFFFF' : 'var(--primary)'};border:1px solid var(--border);padding:8px 12px;border-radius:8px;font-size:0.83rem">
              <div style="font-size:0.7rem;opacity:0.75;margin-bottom:3px">${esc(m.sender_name)} • ${fmtDate(m.created_at)}</div>
              <div>${esc(m.content)}</div>
            </div>
          `).join('')}
        </div>
        <form id="leadChatForm" data-id="${leadId}" style="display:flex;gap:8px">
          <input name="content" id="leadChatInput" required placeholder="Nhập tin nhắn trao đổi trực tiếp..." />
          <button type="submit" class="btn btn-primary btn-sm">Gửi</button>
        </form>
      `);
    } catch (e) {
      showToast(e.message, 'error');
    }
  }

  function stopLeadChatPoll() {
    activeChatLeadId = null;
    if (chatPollTimer) { clearInterval(chatPollTimer); chatPollTimer = null; }
  }

  return {
    populateLocationFilters,
    loadProperties,
    renderPropertyGrid,
    openDetail,
    syncNotifications,
    openNotificationsModal,
    openLeadChat,
    stopLeadChatPoll
  };
})();
