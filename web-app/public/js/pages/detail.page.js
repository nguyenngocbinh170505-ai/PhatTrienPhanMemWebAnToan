/* ============================================================================
   Page 3: Property Detail & Appointment Dossier (/bat-dong-san/:id)
   Owner: web-app/public/js/pages/detail.page.js
   Responsibilities:
     - Quiet Luxury Property Dossier Header + Full-Width Architectural Gallery
     - 4-Column Hairline Spec Rail + HD Video Tour Player (when video_url exists)
     - Sticky Verified eKYC Seller Panel, Masked Phone Reveal & Appointment Form
   ============================================================================ */
'use strict';

window.DetailPage = (function () {
  const { esc, fmtPrice, fmtDate, showToast, apiFetch } = window.SafeLandAPI;

  let bound = false;

  function bindOnce() {
    if (bound) return;
    bound = true;

    const root = document.getElementById('propertyDetailRoot');
    if (!root) return;

    root.addEventListener('click', async (e) => {
      const thumb = e.target.closest('[data-action="switch-thumb"]');
      if (thumb) {
        const mainImg = document.getElementById('detailMainImg');
        if (mainImg) mainImg.src = thumb.dataset.src;
        root.querySelectorAll('.detail-thumbs img').forEach((img) => img.classList.remove('active'));
        thumb.classList.add('active');
        return;
      }

      const phoneBtn = e.target.closest('[data-action="reveal-phone"]');
      if (phoneBtn) {
        try {
          const data = await apiFetch(`/api/properties/${phoneBtn.dataset.id}/reveal-phone`, { method: 'POST' });
          phoneBtn.textContent = `SĐT liên hệ: ${data.phone}`;
          showToast('Đã ghi nhận lượt xem số điện thoại liên hệ chính chủ.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    root.addEventListener('submit', async (e) => {
      if (e.target.id !== 'leadForm') return;
      e.preventDefault();
      const form = e.target;
      const fd = new FormData(form);
      const body = Object.fromEntries(fd.entries());
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.classList.add('is-loading');
      try {
        const data = await apiFetch(`/api/properties/${form.dataset.id}/leads`, { method: 'POST', body });
        showToast(data.message || 'Đã gửi lịch hẹn xem nhà thành công!', 'success');
        form.reset();
        if (window.AppController && typeof window.AppController.syncNotifications === 'function') {
          window.AppController.syncNotifications();
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (submitBtn) submitBtn.classList.remove('is-loading');
      }
    });
  }

  async function mount(id) {
    bindOnce();
    const root = document.getElementById('propertyDetailRoot');
    if (!root) return;

    root.innerHTML =
      '<div class="card"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang tải hồ sơ chi tiết bất động sản...</span></div></div>';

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
      const txPath = p.transaction_type === 'rent' ? '/cho-thue' : '/mua-ban';
      const user = window.SafeLandState.user;

      document.title = `${p.title} · BĐS An Toàn`;

      const videoSection = p.video_url
        ? `
          <div class="detail-editorial-section" data-lux="rise">
            <h2>Video thực tế căn nhà</h2>
            <p class="muted" style="margin:0 0 12px;font-size:0.9rem">Video quay trực tiếp hiện trạng, truyền phát bảo mật qua kênh nội bộ (HTTP 206 Range).</p>
            <div class="detail-video-frame">
              <video controls preload="metadata" poster="${esc(imgs[0])}">
                <source src="${esc(p.video_url)}" type="video/mp4" />
              </video>
            </div>
          </div>
        `
        : '';

      root.innerHTML = `
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <button type="button" data-route="/">Trang chủ</button>
          <span>/</span>
          <button type="button" data-route="${txPath}">${txLabel}</button>
          <span>/</span>
          <span>${esc(p.province)}</span>
          <span>/</span>
          <span>${esc(p.district)}</span>
          <span>/</span>
          <strong style="color:var(--primary)">Mã hồ sơ #${esc(p.code)}</strong>
        </nav>

        <header class="detail-dossier-head" data-lux="rise">
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <span class="chip-emerald">Đã đối chiếu sổ đỏ &amp; eKYC</span>
              <span class="tag tag-slate">Cập nhật ${fmtDate(p.pushed_at || p.created_at)}</span>
            </div>
            <h1>${esc(p.title)}</h1>
            <div class="muted" style="font-size:0.9375rem">${esc(p.address)}</div>
          </div>
          <div class="detail-price-block">
            <div class="detail-price-main">${esc(fmtPrice(p.price, p.transaction_type))}</div>
            <div class="detail-price-sub">${p.transaction_type === 'rent' ? 'Giá thuê niêm yết' : 'Đơn giá tham chiếu'}: ${esc(pricePerM2)}</div>
          </div>
        </header>

        <div class="detail-hero-gallery" data-lux="rise">
          <div class="detail-gallery-main">
            <img id="detailMainImg" src="${esc(imgs[0])}" alt="${esc(p.title)}" />
            <span class="detail-watermark-corner">BĐS An Toàn · #${esc(p.code)}</span>
          </div>
          ${imgs.length > 1 ? `
            <div class="detail-thumbs">
              ${imgs.slice(0, 4).map((src, i) => `
                <img src="${esc(src)}" alt="Góc chụp ${i + 1} của ${esc(p.title)}" class="${i === 0 ? 'active' : ''}" data-action="switch-thumb" data-src="${esc(src)}" />
              `).join('')}
            </div>
          ` : ''}
        </div>

        <div class="detail-layout">
          <div>
            <dl class="detail-hairline-specs" data-lux="rise">
              <div class="detail-hairline-spec">
                <dt>Diện tích</dt>
                <dd>${esc(p.area)} m²</dd>
                <span>Hướng ${esc(p.direction || 'Đông Nam')}</span>
              </div>
              <div class="detail-hairline-spec">
                <dt>Phòng ngủ</dt>
                <dd>${p.bedrooms > 0 ? `${p.bedrooms} phòng` : 'Theo hiện trạng'}</dd>
                <span>${esc(p.property_type)}</span>
              </div>
              <div class="detail-hairline-spec">
                <dt>Phòng tắm</dt>
                <dd>${p.bathrooms > 0 ? `${p.bathrooms} phòng` : '—'}</dd>
                <span>${p.floors > 0 ? `Số tầng: ${p.floors}` : 'Bàn giao thực tế'}</span>
              </div>
              <div class="detail-hairline-spec">
                <dt style="color:var(--accent)">Pháp lý</dt>
                <dd>${esc(p.legal_status || 'Sổ đỏ')}</dd>
                <span style="color:var(--accent)">Đã đối chiếu bản gốc</span>
              </div>
            </dl>

            <div class="detail-editorial-section" data-lux="rise">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">
                <h2 style="margin:0">Thông tin chi tiết hồ sơ</h2>
                <button type="button" class="btn btn-danger-soft btn-sm" data-action="open-incident-modal" data-code="${esc(p.code)}">Báo tin bất thường</button>
              </div>
              <div style="color:var(--text-body);line-height:1.8;white-space:pre-line">${esc(p.description)}</div>
            </div>

            ${videoSection}
          </div>

          <aside class="detail-sidebar">
            <div class="detail-sidebar-panel">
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

            <form class="detail-sidebar-panel" id="leadForm" data-id="${p.id}" style="display:flex;flex-direction:column;gap:14px">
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

      if (window.LuxuryMotion && typeof window.LuxuryMotion.observe === 'function') {
        window.LuxuryMotion.observe(root);
      }
    } catch (e) {
      root.innerHTML = `<div class="card">Không thể tải chi tiết bất động sản: ${esc(e.message)}</div>`;
    }
  }

  return { mount };
})();
