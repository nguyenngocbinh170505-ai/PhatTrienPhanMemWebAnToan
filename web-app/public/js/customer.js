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
        ? 'Nhà đất mua bán đã đối chiếu sổ đỏ'
        : window.SafeLandState.activeTxType === 'rent'
          ? 'Nhà đất cho thuê chính chủ'
          : 'Danh mục đã đối chiếu pháp lý';
    }

    try {
      const data = await apiFetch(`/api/properties${qs ? '?' + qs : ''}`);
      window.SafeLandState.properties = data.items || [];
      const hasActiveFilter = Boolean(
        params.q || params.property_type || params.province || params.min_price || params.min_area
      );
      if (!hasActiveFilter && !window.SafeLandState.activeTxType) {
        const heroFact = document.getElementById('heroFactCount');
        if (heroFact) heroFact.textContent = `${data.total} bất động sản`;
        if (window.ThreeUI && window.ThreeUI.SylvaHero && typeof window.ThreeUI.SylvaHero.setLiveCount === 'function') {
          window.ThreeUI.SylvaHero.setLiveCount(data.total);
        }
      }
      if (summary) {
        summary.textContent = `${data.total} hồ sơ đang mở lịch xem nhà, đã hoàn tất đối chiếu giấy chứng nhận và định danh người bán.`;
      }
      renderPropertyGrid(data.items || [], !hasActiveFilter && !window.SafeLandState.activeTxType);
    } catch (e) {
      if (grid) grid.innerHTML = `<div class="card">Không thể tải dữ liệu: ${esc(e.message)}</div>`;
    }
  }

  function renderPropertyGrid(items, allowLeadCard = false) {
    const grid = document.getElementById('propertyGrid');
    if (!grid) return;
    if (!items.length) {
      grid.innerHTML = `
        <div class="card" style="grid-column:1/-1;text-align:center;padding:48px 24px">
          <h3 style="margin-top:0">Chưa có bất động sản khớp điều kiện lọc</h3>
          <p class="muted">Thử mở rộng khu vực, loại hình hoặc khoảng giá để xem các hồ sơ đang mở khác.</p>
          <button type="button" class="btn btn-outline btn-sm" id="btnEmptyReset">Xem toàn bộ danh mục</button>
        </div>
      `;
      const btn = document.getElementById('btnEmptyReset');
      if (btn) btn.onclick = () => document.getElementById('btnResetFilters')?.click();
      return;
    }

    // Balance full-width Editorial Spreads so the 2-column gallery grid closes cleanly with zero orphan rows
    const leadIndices = new Set();
    if (allowLeadCard && items.length >= 4) {
      if (items.length >= 11 && items.length % 2 === 1) {
        leadIndices.add(0);
        leadIndices.add(Math.floor(items.length / 2));
        leadIndices.add(items.length - 1);
      } else if (items.length % 2 === 1) {
        leadIndices.add(0);
      } else if (items.length >= 8) {
        leadIndices.add(0);
        leadIndices.add(Math.floor(items.length / 2));
      }
    }

    // Organic tapering reveal delays (first 4 cards gently phased, rest arrive immediately on scroll)
    const ORGANIC_DELAYS = [0, 85, 145, 190];

    grid.innerHTML = items.map((p, index) => {
      const cover = (p.images && p.images[0]) || '/images/properties/apt-scandinavian.jpg';
      const isLead = leadIndices.has(index);
      const bedText = p.bedrooms > 0 ? ` · ${p.bedrooms} PN` : '';
      const legalLabel = p.legal_status || 'Đã đối chiếu sổ đỏ';
      const delayMs = isLead ? 0 : (ORGANIC_DELAYS[index % 2] || 0);

      if (isLead) {
        return `
          <article class="prop-card prop-card--lead" data-action="open-detail" data-id="${p.id}" data-lux="curtain" style="--lux-delay:${delayMs}ms">
            <div class="prop-media">
              <img src="${esc(cover)}" alt="${esc(p.title)}" />
            </div>
            <div class="prop-body">
              <div>
                <div class="prop-meta-top">
                  <span class="prop-legal-dot">${esc(legalLabel)}</span>
                  <span class="prop-code">#${esc(p.code)}</span>
                </div>
                <h3 class="prop-title" style="margin-top:12px">${esc(p.title)}</h3>
                <div class="prop-loc" style="margin-top:8px">${esc(p.district)}, ${esc(p.province)} · ${esc(p.property_type)}</div>
                <p class="prop-lead-excerpt" style="margin-top:18px">${esc(p.description || '')}</p>
              </div>
              <div class="prop-foot">
                <div>
                  <div class="prop-price">${esc(fmtPrice(p.price, p.transaction_type))}</div>
                  <div class="prop-specs-inline">${esc(p.area)} m²${bedText}</div>
                </div>
                <span class="prop-lead-cta">
                  <span>Xem hồ sơ nhà đất</span>
                  <svg class="m-arrow" viewBox="0 0 12 12" aria-hidden="true"><path class="m-arrow__stem" d="M1 6h8"></path><path class="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5"></path></svg>
                </span>
              </div>
            </div>
          </article>
        `;
      }

      return `
        <article class="prop-card" data-action="open-detail" data-id="${p.id}" data-lux="curtain" style="--lux-delay:${delayMs}ms">
          <div class="prop-media">
            <img src="${esc(cover)}" alt="${esc(p.title)}" loading="lazy" />
          </div>
          <div class="prop-body">
            <div class="prop-meta-top">
              <span class="prop-legal-dot">${esc(legalLabel)}</span>
              <span class="prop-code">#${esc(p.code)}</span>
            </div>
            <h3 class="prop-title">${esc(p.title)}</h3>
            <div class="prop-loc">${esc(p.district)}, ${esc(p.province)}</div>
            <div class="prop-foot">
              <span class="prop-price">${esc(fmtPrice(p.price, p.transaction_type))}</span>
              <span class="prop-specs-inline">${esc(p.area)} m²${bedText}</span>
            </div>
          </div>
        </article>
      `;
    }).join('');

    if (window.LuxuryMotion && typeof window.LuxuryMotion.observe === 'function') {
      window.LuxuryMotion.observe(grid);
    }
  }

  // Full-Page Stitch Property Detail & Appointment View (#view-detail)
  async function openDetail(id) {
    const root = document.getElementById('propertyDetailRoot');
    if (!root) return;
    window.AppController.switchView('detail');
    root.innerHTML = '<div class="card"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang tải hồ sơ chi tiết bất động sản...</span></div></div>';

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
            <!-- 16:10 Architectural Gallery + Corner Code Watermark + 4 Thumbs -->
            <div class="detail-gallery-main">
              <img id="detailMainImg" src="${esc(imgs[0])}" alt="${esc(p.title)}" />
              <span class="detail-watermark-corner">BĐS An Toàn · #${esc(p.code)}</span>
            </div>
            <div class="detail-thumbs">
              ${imgs.slice(0, 4).map((src, i) => `
                <img src="${esc(src)}" alt="Góc chụp ${i + 1} của ${esc(p.title)}" class="${i === 0 ? 'active' : ''}" data-action="switch-thumb" data-src="${esc(src)}" />
              `).join('')}
            </div>

            <!-- Main Property Info Card -->
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <span class="chip-emerald">Đã đối chiếu sổ đỏ &amp; eKYC</span>
                  <span class="tag tag-slate">Cập nhật ${fmtDate(p.pushed_at || p.created_at)}</span>
                </div>
                <button type="button" class="btn btn-danger-soft btn-sm" data-action="open-incident-modal" data-code="${esc(p.code)}">Báo tin bất thường</button>
              </div>

              <h1 style="margin:0 0 8px;font-size:1.75rem;line-height:1.25;font-weight:400">${esc(p.title)}</h1>
              <div class="muted" style="font-size:0.9375rem;margin-bottom:18px">${esc(p.address)}</div>

              <div style="display:flex;gap:32px;flex-wrap:wrap;padding-top:16px;border-top:1px solid var(--border)">
                <div>
                  <div class="muted" style="font-size:0.8125rem">${p.transaction_type === 'rent' ? 'Giá thuê niêm yết' : 'Giá bán niêm yết'}</div>
                  <div style="font-family:var(--font-display);font-size:1.65rem;font-weight:600;color:var(--primary)" class="tabular">${esc(fmtPrice(p.price, p.transaction_type))}</div>
                </div>
                <div style="padding-left:24px;border-left:1px solid var(--border)">
                  <div class="muted" style="font-size:0.8125rem">Đơn giá tham chiếu</div>
                  <div style="font-size:1.0625rem;font-weight:500;color:var(--text-body);margin-top:6px" class="tabular">${esc(pricePerM2)}</div>
                </div>
              </div>
            </div>

            <!-- 4 Crisp Spec Tiles -->
            <div class="spec-grid-4">
              <div class="spec-tile">
                <div class="spec-tile-label">Diện tích</div>
                <div class="spec-tile-val">${esc(p.area)} m²</div>
                <div class="spec-tile-sub">Hướng ${esc(p.direction || 'Đông Nam')}</div>
              </div>
              <div class="spec-tile">
                <div class="spec-tile-label">Phòng ngủ</div>
                <div class="spec-tile-val">${p.bedrooms > 0 ? `${p.bedrooms} phòng` : 'Theo hiện trạng'}</div>
                <div class="spec-tile-sub">${esc(p.property_type)}</div>
              </div>
              <div class="spec-tile">
                <div class="spec-tile-label">Phòng tắm</div>
                <div class="spec-tile-val">${p.bathrooms > 0 ? `${p.bathrooms} phòng` : '—'}</div>
                <div class="spec-tile-sub">${p.floors > 0 ? `Tầng / số tầng: ${p.floors}` : 'Bàn giao thực tế'}</div>
              </div>
              <div class="spec-tile">
                <div class="spec-tile-label" style="color:var(--emerald-text)">Pháp lý</div>
                <div class="spec-tile-val">${esc(p.legal_status || 'Sổ đỏ')}</div>
                <div class="spec-tile-sub" style="color:var(--emerald-text)">Đã đối chiếu bản gốc</div>
              </div>
            </div>

            <!-- Description Card -->
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap">
                <h2 style="margin:0;font-size:1.35rem;font-weight:400">Thông tin chi tiết</h2>
                <span class="tag tag-teal">Hồ sơ đã kiểm duyệt nội dung</span>
              </div>
              <div style="color:var(--text-body);line-height:1.75;white-space:pre-line">${esc(p.description)}</div>
            </div>
          </div>

          <!-- Sticky Right Sidebar: Verified Seller + Appointment Form -->
          <aside class="detail-sidebar">
            <div class="card">
              <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">
                <div class="user-avatar" style="width:44px;height:44px;font-size:1.05rem">${esc(initials || 'MT')}</div>
                <div>
                  <div style="font-weight:600;font-size:1rem">${esc(cleanSellerName)}</div>
                  <div class="muted" style="font-size:0.8125rem">Người phụ trách hồ sơ · ${p.seller_ekyc === 'verified' ? 'eKYC đã xác thực' : 'Đang xác thực'}</div>
                </div>
              </div>
              <dl class="agent-facts-dl">
                <div><dt>Mã hồ sơ</dt><dd class="mono">#${esc(p.code)}</dd></div>
                <div><dt>Khu vực</dt><dd>${esc(p.district)}</dd></div>
              </dl>
              <button type="button" class="btn btn-outline btn-block btn-sm" style="margin-top:16px" data-action="reveal-phone" data-id="${p.id}">
                Hiện số điện thoại (${esc(p.seller_phone_masked || '0988 *** 899')})
              </button>
            </div>

            <form class="card" id="leadForm" data-id="${p.id}" style="display:flex;flex-direction:column;gap:14px">
              <div>
                <h2 style="margin:0 0 4px;font-size:1.35rem;font-weight:400">Đặt lịch xem nhà</h2>
                <p class="muted" style="margin:0;font-size:0.875rem">Hẹn trực tiếp với người phụ trách đã xác thực, không thu phí xem nhà.</p>
              </div>
              <input type="hidden" name="lead_type" value="appointment" />
              <label>Họ và tên *
                <input name="customer_name" required placeholder="Nguyễn Văn An" value="${esc(user?.full_name?.split('(')[0]?.trim() || '')}" />
              </label>
              <label>Số điện thoại *
                <input name="customer_phone" required placeholder="0901 234 567" value="${esc(user?.phone || '')}" />
              </label>
              <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:10px">
                <label>Ngày xem *
                  <input type="date" name="appointment_date" required value="2026-12-15" />
                </label>
                <label>Giờ xem
                  <input type="time" name="appointment_time" value="09:30" />
                </label>
              </div>
              <label>Ghi chú cho buổi xem
                <textarea name="message" rows="3" placeholder="Muốn xem bản gốc sổ đỏ, hỏi thêm về quy hoạch lộ giới..."></textarea>
              </label>
              <button type="submit" class="btn btn-accent btn-block btn-lg">
                <span>Gửi lịch hẹn xem nhà</span>
                <span class="btn-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>
              </button>
              <p class="muted" style="margin:0;font-size:0.8125rem;padding-top:10px;border-top:1px solid var(--border);line-height:1.55">
                Thông tin liên hệ được mã hóa đường truyền và chỉ chuyển riêng tới người phụ trách mã hồ sơ #${esc(p.code)}.
              </p>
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
      if (badge) {
        badge.textContent = '0';
        badge.dataset.count = '0';
      }
      return;
    }
    try {
      const res = await apiFetch('/api/notifications');
      window.SafeLandState.notifications = res.items || [];
      window.SafeLandState.unreadNotifications = res.unread_count || 0;
      if (badge) {
        const c = String(window.SafeLandState.unreadNotifications);
        badge.textContent = c;
        badge.dataset.count = c;
      }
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
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:16px">
        <h3 style="margin:0;font-size:1.35rem;font-weight:400">Thông báo lịch hẹn và tài khoản</h3>
        ${notifs.some((n) => !n.is_read) ? '<button type="button" class="btn btn-outline btn-sm" data-action="mark-all-notifs-read">Đánh dấu đã đọc</button>' : ''}
      </div>
      ${notifs.length ? notifs.map((n) => `
        <div class="audit-json-item ${n.category === 'security_alert' ? 'sev-HIGH' : n.category === 'security_login' ? '' : 'sev-WARN'}" style="${n.is_read ? 'opacity:0.78' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <strong style="font-size:0.9rem">${esc(n.title)}</strong>
            <span class="mono muted" style="font-size:0.75rem">${fmtDate(n.created_at)}</span>
          </div>
          <div style="font-size:0.875rem;color:var(--text-body);margin-top:4px">${esc(n.body)}</div>
          <div style="margin-top:10px;display:flex;gap:8px">
            ${!n.is_read ? `<button type="button" class="btn btn-outline btn-sm" data-action="mark-notif-read" data-id="${n.id}">Đã đọc</button>` : ''}
            ${n.link_view === 'chat' && n.link_tab ? `<button type="button" class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${esc(n.link_tab)}">Mở hội thoại</button>` : ''}
          </div>
        </div>
      `).join('') : '<div class="muted" style="text-align:center;padding:28px">Chưa có thông báo mới.</div>'}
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
        <h3 style="margin:0 0 4px;font-size:1.3rem;font-weight:400">Hội thoại lịch hẹn — #${esc(data.lead.property_code)}</h3>
        <div class="muted" style="font-size:0.875rem;margin-bottom:14px">${esc(data.lead.property_title)}</div>
        <div id="leadChatThread" style="max-height:280px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:12px;background:var(--bg-canvas);display:flex;flex-direction:column;gap:8px;margin-bottom:14px">
          ${all.map((m) => `
            <div style="align-self:${me && m.sender_id === me.id ? 'flex-end' : 'flex-start'};max-width:82%;background:${me && m.sender_id === me.id ? 'var(--primary)' : 'var(--surface)'};color:${me && m.sender_id === me.id ? 'var(--surface)' : 'var(--primary)'};border:1px solid var(--border);padding:9px 13px;border-radius:4px;font-size:0.875rem">
              <div style="font-size:0.75rem;opacity:0.75;margin-bottom:3px">${esc(m.sender_name)} · ${fmtDate(m.created_at)}</div>
              <div>${esc(m.content)}</div>
            </div>
          `).join('')}
        </div>
        <form id="leadChatForm" data-id="${leadId}" style="display:flex;gap:8px">
          <input name="content" id="leadChatInput" required placeholder="Nhập tin nhắn trao đổi trực tiếp..." />
          <button type="submit" class="btn btn-primary btn-sm">Gửi tin</button>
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
