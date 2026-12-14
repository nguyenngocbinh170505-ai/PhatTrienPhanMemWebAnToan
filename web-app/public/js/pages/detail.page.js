/* ============================================================================
   Page 3: Property Detail & Appointment Dossier (/bat-dong-san/:id)
   Owner: web-app/public/js/pages/detail.page.js
   Responsibilities:
     - Media Switcher: Photos Gallery + Interactive WebGL VR 360° + HTTP 206 Video Tour
     - 4-Column Hairline Spec Rail, Amenities, Nearby Places & Interactive Loan Calculator
     - Direct 2-Way Seller–Buyer Chat Launcher, Wishlist, Compare & Violation Report
     - Verified eKYC Seller Panel, Masked Phone Reveal, Appointment/Inquiry Form & Similar Listings
   ============================================================================ */
'use strict';

window.DetailPage = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, apiFetch } = window.SafeLandAPI;

  let bound = false;
  let currentProperty = null;

  function bindLoanCalculator(propertyPrice) {
    const pctEl = document.getElementById('loanPct');
    const rateEl = document.getElementById('loanRate');
    const yrsEl = document.getElementById('loanYears');
    if (!pctEl || !rateEl || !yrsEl) return;

    const recalc = () => {
      const pct = Number(pctEl.value);
      const annualRate = Number(rateEl.value);
      const years = Number(yrsEl.value);
      const pctValEl = document.getElementById('loanPctVal');
      const rateValEl = document.getElementById('loanRateVal');
      const yrsValEl = document.getElementById('loanYearsVal');
      if (pctValEl) pctValEl.textContent = `${pct}%`;
      if (rateValEl) rateValEl.textContent = `${annualRate}%`;
      if (yrsValEl) yrsValEl.textContent = `${years} năm`;

      const principal = (propertyPrice * pct) / 100;
      const r = annualRate / 100 / 12;
      const n = years * 12;
      const monthly = r > 0 ? (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1) : principal / n;
      const totalPay = monthly * n;
      const totalInt = Math.max(0, totalPay - principal);
      const pRatio = totalPay > 0 ? Math.round((principal / totalPay) * 100) : 100;

      const outEl = document.getElementById('loanMonthlyOut');
      const barPEl = document.getElementById('loanBarP');
      const barIEl = document.getElementById('loanBarI');
      const sumEl = document.getElementById('loanSummaryOut');
      if (outEl) outEl.textContent = `${fmtVnd(Math.round(monthly))}/tháng`;
      if (barPEl) barPEl.style.width = `${pRatio}%`;
      if (barIEl) barIEl.style.width = `${100 - pRatio}%`;
      if (sumEl) {
        sumEl.textContent = `Số tiền vay: ${fmtVnd(Math.round(principal))} · Tổng tiền lãi: ${fmtVnd(Math.round(totalInt))} · Vốn tự có: ${fmtVnd(Math.round(propertyPrice - principal))}`;
      }
    };

    [pctEl, rateEl, yrsEl].forEach((el) => el.addEventListener('input', recalc));
    recalc();
  }

  async function startSellerChat(propId) {
    const user = window.SafeLandState.user;
    if (!user) {
      showToast('Vui lòng đăng nhập để mở phòng chat 2 chiều với người bán.', 'info');
      window.AppController.openAuthView('', 'login');
      return;
    }
    try {
      const myLeadsRes = await apiFetch('/api/my-leads');
      const existing = (myLeadsRes.items || []).find((l) => Number(l.property_id) === Number(propId));
      if (existing) {
        await window.AppController.openLeadChat(existing.id);
        return;
      }
      const p = currentProperty || {};
      const res = await apiFetch(`/api/properties/${propId}/leads`, {
        method: 'POST',
        body: {
          lead_type: 'inquiry',
          customer_name: String(user.full_name || 'Khách hàng').split('(')[0].trim(),
          customer_phone: user.phone || '0901234567',
          customer_email: user.email || '',
          message: `Xin chào, tôi quan tâm hồ sơ #${p.code || propId} và muốn trao đổi trực tiếp.`
        }
      });
      await window.AppController.syncNotifications();
      await window.AppController.openLeadChat(res.id);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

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

      const mediaBtn = e.target.closest('[data-action="detail-media-tab"]');
      if (mediaBtn) {
        const mode = mediaBtn.dataset.mode;
        root.querySelectorAll('[data-action="detail-media-tab"]').forEach((b) => {
          b.classList.toggle('active', b === mediaBtn);
        });
        document.getElementById('detailMediaPhoto')?.classList.toggle('hidden', mode !== 'photo');
        document.getElementById('detailMediaVr')?.classList.toggle('hidden', mode !== 'vr360');
        document.getElementById('detailMediaVideo')?.classList.toggle('hidden', mode !== 'video');

        if (mode === 'vr360') {
          if (window.VR360Viewer && typeof window.VR360Viewer.mount === 'function') {
            window.VR360Viewer.mount('detailMediaVr', mediaBtn.dataset.theme || 'luxury-living');
          }
        } else if (window.VR360Viewer && typeof window.VR360Viewer.stop === 'function') {
          window.VR360Viewer.stop();
        }
        return;
      }

      const phoneBtn = e.target.closest('[data-action="reveal-phone"]');
      if (phoneBtn) {
        try {
          const data = await apiFetch(`/api/properties/${phoneBtn.dataset.id}/phone`, { method: 'POST' });
          phoneBtn.textContent = `SĐT liên hệ: ${data.phone}`;
          showToast('Đã ghi nhận lượt xem số điện thoại liên hệ chính chủ.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      const chatBtn = e.target.closest('[data-action="start-seller-chat"]');
      if (chatBtn) {
        await startSellerChat(Number(chatBtn.dataset.id));
      }
    });

    root.addEventListener('change', (e) => {
      if (e.target.id === 'detailLeadType') {
        const isAppt = e.target.value === 'appointment';
        const wrap = document.getElementById('detailApptDateWrap');
        const dateInp = wrap?.querySelector('input[name="appointment_date"]');
        if (wrap) wrap.classList.toggle('hidden', !isAppt);
        if (dateInp) dateInp.required = isAppt;
      }
    });

    root.addEventListener('submit', async (e) => {
      const form = e.target;
      if (form.id === 'leadForm') {
        e.preventDefault();
        const fd = new FormData(form);
        const body = Object.fromEntries(fd.entries());
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.classList.add('is-loading');
        try {
          const data = await apiFetch(`/api/properties/${form.dataset.id}/leads`, { method: 'POST', body });
          showToast(data.message || 'Đã gửi yêu cầu thành công!', 'success');
          form.reset();
          if (window.AppController && typeof window.AppController.syncNotifications === 'function') {
            window.AppController.syncNotifications();
          }
          const confirmBox = document.getElementById('detailLeadConfirmBox');
          if (confirmBox && window.SafeLandState.user && data.id) {
            confirmBox.classList.remove('hidden');
            confirmBox.innerHTML = `
              <strong>✓ Đã chuyển yêu cầu tới người bán</strong>
              <span>Bạn có thể mở phòng chat 2 chiều để trao đổi thêm bất cứ lúc nào.</span>
              <button type="button" class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${data.id}">💬 Mở phòng chat 2 chiều ngay</button>
            `;
          }
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (submitBtn) submitBtn.classList.remove('is-loading');
        }
        return;
      }

      if (form.id === 'reportPropertyForm') {
        e.preventDefault();
        const fd = new FormData(form);
        const body = Object.fromEntries(fd.entries());
        try {
          const res = await apiFetch(`/api/properties/${form.dataset.id}/report`, { method: 'POST', body });
          showToast(res.message || 'Đã gửi báo cáo tin vi phạm tới bộ phận kiểm duyệt.', 'success');
          form.reset();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });
  }

  async function mount(id) {
    bindOnce();
    if (window.VR360Viewer && typeof window.VR360Viewer.stop === 'function') {
      window.VR360Viewer.stop();
    }
    const root = document.getElementById('propertyDetailRoot');
    if (!root) return;

    root.innerHTML =
      '<div class="card"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang tải hồ sơ chi tiết bất động sản...</span></div></div>';

    try {
      const data = await apiFetch(`/api/properties/${id}`);
      const p = data.item;
      const similar = data.similar || [];
      currentProperty = p;
      window.SafeLandState.currentDetailPropertyId = p.id;
      window.SafeLandState.currentDetailProperty = p;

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
      const isSaved = Boolean(window.SafeLandState.wishlistIds && window.SafeLandState.wishlistIds.has(p.id));
      const isCompared = Boolean(window.SafeLandState.compareIds && window.SafeLandState.compareIds.includes(p.id));

      document.title = `${p.title} · BĐS An Toàn`;

      const defaultLoanPct = 70;
      const defaultRate = 7.2;
      const defaultYears = 20;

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
              <span class="tag tag-slate tabular">👁 ${p.views_count || 0} lượt xem · ♥ ${p.saves_count || 0} lưu</span>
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
          <div class="detail-media-tabs" role="tablist" aria-label="Chế độ xem bất động sản">
            <button type="button" class="detail-media-tab active" data-action="detail-media-tab" data-mode="photo">🖼 Hình ảnh (${imgs.length})</button>
            <button type="button" class="detail-media-tab" data-action="detail-media-tab" data-mode="vr360" data-theme="${esc(p.vr360_theme || 'luxury-living')}">🌐 Toàn cảnh VR 360°</button>
            <button type="button" class="detail-media-tab" data-action="detail-media-tab" data-mode="video">🎬 Video thực tế</button>
          </div>

          <div class="detail-media-stage" id="detailMediaPhoto">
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

          <div class="detail-media-stage detail-vr-stage hidden" id="detailMediaVr"></div>

          <div class="detail-media-stage hidden" id="detailMediaVideo">
            ${p.video_url
              ? `
                <div class="detail-video-frame">
                  <video controls playsinline preload="metadata" poster="${esc(imgs[0])}">
                    <source src="${esc(p.video_url)}" type="video/mp4" />
                  </video>
                </div>`
              : `
                <div class="card" style="padding:40px;text-align:center">
                  <p class="muted" style="margin:0">Chủ nhà chưa tải lên video MP4 — Hãy chuyển sang tab <strong>Toàn cảnh VR 360°</strong> để xoay 360° từng phòng ngay trên trình duyệt.</p>
                </div>`}
          </div>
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

              ${(p.amenities && p.amenities.length) ? `
                <div class="amenity-chips">
                  ${p.amenities.map((a) => `<span class="chip-emerald">✓ ${esc(a)}</span>`).join('')}
                </div>` : ''}
            </div>

            ${(p.nearby && p.nearby.length) ? `
              <div class="detail-editorial-section" data-lux="rise">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
                  <h2 style="margin:0">Tiện ích xung quanh (Tọa độ: ${Number(p.lat || 0).toFixed(4)}, ${Number(p.lng || 0).toFixed(4)})</h2>
                  <button type="button" class="btn btn-outline btn-sm" data-route="/ban-do">Xem trên Bản đồ bán kính</button>
                </div>
                <div class="nearby-grid">
                  ${p.nearby.map((n) => `
                    <div class="nearby-tile">
                      <strong>${esc(n.type)}:</strong> ${esc(n.name)} <span class="muted">(${esc(n.distance)})</span>
                    </div>
                  `).join('')}
                </div>
              </div>` : ''}

            <div class="loan-box" data-lux="rise">
              <h2 style="margin:0 0 6px;font-size:1.35rem;font-weight:400">Ước tính tài chính &amp; khoản vay ngân hàng</h2>
              <p class="muted" style="margin:0;font-size:0.875rem">Tính nhanh mức trả góp tham khảo theo giá trị tài sản ${esc(fmtPrice(p.price, p.transaction_type))}.</p>
              <div class="loan-grid">
                <label>Tỷ lệ vay vốn (%): <strong id="loanPctVal">${defaultLoanPct}%</strong>
                  <input type="range" id="loanPct" min="10" max="85" value="${defaultLoanPct}" />
                </label>
                <label>Lãi suất dự kiến (%/năm): <strong id="loanRateVal">${defaultRate}%</strong>
                  <input type="range" id="loanRate" min="4" max="15" step="0.1" value="${defaultRate}" />
                </label>
                <label>Thời hạn vay (năm): <strong id="loanYearsVal">${defaultYears} năm</strong>
                  <input type="range" id="loanYears" min="3" max="35" value="${defaultYears}" />
                </label>
                <div class="loan-monthly-card">
                  <div class="muted" style="font-size:0.78rem">Ước tính gốc + lãi hàng tháng</div>
                  <div id="loanMonthlyOut" class="loan-monthly-val">—</div>
                </div>
              </div>
              <div class="loan-bar">
                <div class="loan-bar-principal" id="loanBarP"></div>
                <div class="loan-bar-interest" id="loanBarI"></div>
              </div>
              <div id="loanSummaryOut" class="muted" style="font-size:0.84rem"></div>
            </div>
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
              <button type="button" class="btn btn-accent btn-block btn-sm" style="margin-top:10px" data-action="start-seller-chat" data-id="${p.id}">
                💬 Nhắn tin trực tiếp với người bán
              </button>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px">
                <button type="button" class="btn btn-outline btn-sm ${isSaved ? 'is-saved' : ''}" data-action="toggle-wishlist" data-id="${p.id}" aria-pressed="${isSaved ? 'true' : 'false'}">
                  ${isSaved ? '♥ Đã lưu yêu thích' : '♡ Lưu tin yêu thích'}
                </button>
                <button type="button" class="btn btn-outline btn-sm ${isCompared ? 'is-compared' : ''}" data-action="toggle-compare" data-id="${p.id}" aria-pressed="${isCompared ? 'true' : 'false'}">
                  ${isCompared ? '⇄ Đã chọn so sánh' : '⇄ So sánh'}
                </button>
              </div>
            </div>

            <form class="detail-sidebar-panel" id="leadForm" data-id="${p.id}" style="display:flex;flex-direction:column;gap:14px">
              <div>
                <h2 style="margin:0 0 4px;font-size:1.35rem;font-weight:400">Đặt lịch xem nhà / Tư vấn</h2>
                <p class="muted" style="margin:0;font-size:0.875rem">Hẹn trực tiếp với người phụ trách đã xác thực, không thu phí xem nhà.</p>
              </div>
              <label>Hình thức liên hệ
                <select name="lead_type" id="detailLeadType">
                  <option value="appointment">📅 Đặt lịch hẹn xem nhà trực tiếp</option>
                  <option value="inquiry">💬 Nhắn tin tư vấn nhanh</option>
                </select>
              </label>
              <label>Họ và tên *
                <input name="customer_name" required placeholder="Nguyễn Văn An" value="${esc(user?.full_name?.split('(')[0]?.trim() || '')}" />
              </label>
              <label>Số điện thoại *
                <input name="customer_phone" required placeholder="0901 234 567" value="${esc(user?.phone || '')}" />
              </label>
              <div id="detailApptDateWrap" style="display:grid;grid-template-columns:1.2fr 1fr;gap:10px">
                <label>Ngày xem *
                  <input type="date" name="appointment_date" required value="2026-12-15" />
                </label>
                <label>Giờ xem
                  <input type="time" name="appointment_time" value="09:30" />
                </label>
              </div>
              <label>Lời nhắn cho người phụ trách
                <textarea name="message" rows="3" placeholder="Muốn xem bản gốc sổ đỏ, hỏi thêm về quy hoạch lộ giới..."></textarea>
              </label>
              <button type="submit" class="btn btn-accent btn-block btn-lg">
                <span>Gửi yêu cầu ngay</span>
                <span class="btn-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>
              </button>
              <div id="detailLeadConfirmBox" class="detail-chat-confirm hidden"></div>
              <p class="muted" style="margin:0;font-size:0.8125rem;padding-top:10px;border-top:1px solid var(--border);line-height:1.55">
                Thông tin liên hệ được mã hóa đường truyền và chỉ chuyển riêng tới người phụ trách mã hồ sơ #${esc(p.code)}.
              </p>
            </form>

            <details class="detail-report-box">
              <summary>🚩 Báo cáo tin vi phạm / Tin ảo</summary>
              <form id="reportPropertyForm" data-id="${p.id}" style="display:flex;flex-direction:column;gap:10px;margin-top:12px">
                <label>Lý do báo cáo
                  <select name="reason" required>
                    <option value="Tin ảo / Sai giá thực tế">Tin ảo / Sai giá thực tế</option>
                    <option value="Trùng lặp tin đăng">Trùng lặp tin đăng</option>
                    <option value="Nghi ngờ lừa đảo / Sai pháp lý">Nghi ngờ lừa đảo / Sai pháp lý</option>
                    <option value="Hình ảnh không đúng thực tế">Hình ảnh không đúng thực tế</option>
                  </select>
                </label>
                <textarea name="details" rows="2" placeholder="Mô tả chi tiết dấu hiệu vi phạm..."></textarea>
                <button type="submit" class="btn btn-danger-soft btn-sm">Gửi báo cáo kiểm duyệt</button>
              </form>
            </details>
          </aside>
        </div>

        ${similar.length ? `
          <div style="margin-top:40px;padding-top:28px;border-top:1px solid var(--border)" data-lux="rise">
            <h2 style="margin:0 0 6px;font-weight:400">Hồ sơ bất động sản tương tự</h2>
            <p class="muted" style="margin:0;font-size:0.9rem">Các tài sản cùng khu vực hoặc tầm giá đã đối chiếu sổ đỏ.</p>
            <div class="similar-grid">
              ${similar.map((s) => `
                <article class="similar-card" data-action="open-detail" data-id="${s.id}">
                  <img src="${esc((s.images && s.images[0]) || '/images/properties/apt-scandinavian.jpg')}" alt="${esc(s.title)}" loading="lazy" />
                  <div class="similar-card-body">
                    <div style="font-weight:600;color:var(--accent)">${esc(fmtPrice(s.price, s.transaction_type))} · ${s.area} m²</div>
                    <div style="font-weight:600;font-size:0.92rem;margin:4px 0">${esc(s.title)}</div>
                    <div class="muted" style="font-size:0.8rem">${esc(s.district)}, ${esc(s.province)}</div>
                  </div>
                </article>
              `).join('')}
            </div>
          </div>` : ''}
      `;

      bindLoanCalculator(p.price);

      if (window.LuxuryMotion && typeof window.LuxuryMotion.observe === 'function') {
        window.LuxuryMotion.observe(root);
      }
    } catch (e) {
      root.innerHTML = `<div class="card">Không thể tải chi tiết bất động sản: ${esc(e.message)}</div>`;
    }
  }

  return { mount };
})();
