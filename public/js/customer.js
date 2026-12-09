'use strict';

window.CustomerModule = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, apiFetch } = window.SafeLandAPI;

  function populateLocationFilters() {
    const locs = window.SafeLandState.meta.locations || [];
    const provSel = document.getElementById('filterProvince');
    if (!provSel) return;
    const pinned = ['Hà Nội', 'TP. Hồ Chí Minh', 'Đà Nẵng', 'Hải Phòng', 'Cần Thơ', 'TP. Huế'];
    const provinces = [...new Set(locs.map((l) => l.province))].sort((a, b) => {
      const ia = pinned.indexOf(a);
      const ib = pinned.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, 'vi');
    });
    provSel.innerHTML = '<option value="">Tất cả Tỉnh/Thành (63)</option>' +
      provinces.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  }

  function updateDistrictFilter() {
    const prov = document.getElementById('filterProvince').value;
    const locs = window.SafeLandState.meta.locations || [];
    const distSel = document.getElementById('filterDistrict');
    const wardSel = document.getElementById('filterWard');
    const districts = [...new Set(locs.filter((l) => !prov || l.province === prov).map((l) => l.district))];
    distSel.innerHTML = '<option value="">Quận/Huyện</option>' +
      districts.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    wardSel.innerHTML = '<option value="">Phường/Xã</option>';
  }

  function updateWardFilter() {
    const prov = document.getElementById('filterProvince').value;
    const dist = document.getElementById('filterDistrict').value;
    const locs = window.SafeLandState.meta.locations || [];
    const wardSel = document.getElementById('filterWard');
    const wards = [...new Set(locs.filter((l) => (!prov || l.province === prov) && (!dist || l.district === dist)).map((l) => l.ward))];
    wardSel.innerHTML = '<option value="">Phường/Xã</option>' +
      wards.map((w) => `<option value="${esc(w)}">${esc(w)}</option>`).join('');
  }

  function collectCurrentFilters() {
    const params = {};
    const q = document.getElementById('filterQ')?.value.trim();
    const tx = window.SafeLandState.activeTxType;
    const propType = document.getElementById('filterPropType')?.value;
    const prov = document.getElementById('filterProvince')?.value;
    const dist = document.getElementById('filterDistrict')?.value;
    const ward = document.getElementById('filterWard')?.value;
    const priceRange = document.getElementById('filterPriceRange')?.value;
    const areaRange = document.getElementById('filterAreaRange')?.value;
    const bedrooms = document.getElementById('filterBedrooms')?.value;
    const direction = document.getElementById('filterDirection')?.value;
    const legal = document.getElementById('filterLegal')?.value;
    const sort = document.getElementById('filterSort')?.value;

    if (q) params.q = q;
    if (tx) params.transaction_type = tx;
    if (propType) params.property_type = propType;
    if (prov) params.province = prov;
    if (dist) params.district = dist;
    if (ward) params.ward = ward;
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
    if (bedrooms) params.bedrooms = bedrooms;
    if (direction) params.direction = direction;
    if (legal) params.legal_status = legal;
    if (sort) params.sort = sort;
    return params;
  }

  async function loadProperties(customFilters = null) {
    const params = customFilters || collectCurrentFilters();
    const qs = new URLSearchParams(params).toString();
    const grid = document.getElementById('propertyGrid');
    const summary = document.getElementById('resultSummary');
    try {
      const data = await apiFetch(`/api/properties${qs ? '?' + qs : ''}`);
      window.SafeLandState.properties = data.items || [];
      if (summary) summary.textContent = `Tìm thấy ${data.total} bất động sản đã kiểm duyệt & xác thực pháp lý.`;
      renderPropertyGrid(data.items || []);
    } catch (e) {
      if (grid) grid.innerHTML = `<div class="card">Không thể tải dữ liệu: ${esc(e.message)}</div>`;
    }
  }

  function renderBanners() {
    const strip = document.getElementById('bannerStrip');
    if (!strip) return;
    const u = window.SafeLandState.user;
    const isStaff = Boolean(u && ['admin', 'moderator', 'accountant'].includes(u.role));
    const banners = (window.SafeLandState.meta.banners || []).filter((b) => isStaff || b.target_url !== '#security');
    strip.innerHTML = banners.map((b) => `
      <div class="banner-item">
        <div>
          <span class="banner-badge">${esc(b.badge)}</span>
          <div style="font-weight:700;margin-top:4px">${esc(b.title)}</div>
          <div class="muted" style="font-size:0.82rem">${esc(b.subtitle)}</div>
        </div>
        <button class="btn btn-outline btn-sm" data-nav="${b.target_url === '#agent' ? 'agent' : b.target_url === '#security' ? 'security' : 'explore'}">Khám phá →</button>
      </div>
    `).join('');
  }

  function renderPropertyGrid(items) {
    const grid = document.getElementById('propertyGrid');
    if (!grid) return;
    if (!items.length) {
      grid.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;padding:40px">
        <h3>Không tìm thấy bất động sản phù hợp</h3>
        <p class="muted">Hãy nới lỏng tiêu chí bộ lọc hoặc lưu bộ lọc để nhận thông báo khi có tin mới.</p>
      </div>`;
      return;
    }

    const { wishlistIds, compareIds } = window.SafeLandState;
    grid.innerHTML = items.map((p, idx) => {
      const isSaved = wishlistIds.has(p.id);
      const isCompared = compareIds.includes(p.id);
      const statusBadge = p.sale_status === 'deposited'
        ? '<span class="tag tag-deposited">Đã cọc</span>'
        : p.sale_status === 'sold'
          ? '<span class="tag tag-sold">Đã bán/thuê</span>' : '';
      const tierBadge = p.tier === 'featured'
        ? '<span class="tag tag-featured">★ NỔI BẬT</span>'
        : p.tier === 'vip' ? '<span class="tag tag-vip">VIP</span>' : '';

      return `
        <article class="prop-card tier-${esc(p.tier)}" style="animation-delay:${Math.min(idx * 45, 360)}ms">
          <div class="prop-thumb" data-action="open-detail" data-id="${p.id}">
            <img src="${esc(p.images[0] || '')}" alt="${esc(p.title)}" loading="lazy" />
            <div class="thumb-badges">
              ${tierBadge}
              <span class="tag ${p.transaction_type === 'buy' ? 'tag-buy' : 'tag-rent'}">${p.transaction_type === 'buy' ? 'Mua bán' : 'Cho thuê'}</span>
              <span class="tag tag-vr">360° VR</span>
              ${statusBadge}
            </div>
            <div class="thumb-actions">
              <button class="thumb-icon-btn ${isSaved ? 'saved' : ''}" data-action="toggle-wishlist" data-id="${p.id}" title="Lưu tin yêu thích">♥</button>
              <button class="thumb-icon-btn ${isCompared ? 'compared' : ''}" data-action="toggle-compare" data-id="${p.id}" title="So sánh bất động sản">⇄</button>
            </div>
          </div>
          <div class="prop-body">
            <div class="prop-price-row">
              <div class="prop-meta-kicker">${esc(p.property_type)} • ${p.area} m²</div>
              <div class="prop-price">${esc(fmtPrice(p.price, p.transaction_type))}</div>
            </div>
            <h3 class="prop-title" data-action="open-detail" data-id="${p.id}">${esc(p.title)}</h3>
            <div class="prop-loc">📍 ${esc(p.ward)}, ${esc(p.district)}, ${esc(p.province)}</div>
            <div class="prop-specs">
              ${p.bedrooms > 0 ? `<span>🛏 ${p.bedrooms} PN</span>` : `<span>📐 ${p.area} m²</span>`}
              <span>🧭 ${esc(p.direction)}</span>
              <span>📜 ${esc(p.legal_status)}</span>
              ${p.transaction_type === 'buy' && p.price_per_m2 > 0 ? `<span class="prop-unit-price">~${Math.round(p.price_per_m2 / 1000000)} tr/m²</span>` : ''}
            </div>
            <div class="prop-footer">
              <div class="seller-mini">
                <span>${esc(p.seller_name)}</span>
                ${p.seller_ekyc === 'verified' ? '<span class="verified-tick" title="Môi giới đã xác thực CCCD eKYC">✓ Tích xanh</span>' : ''}
              </div>
              <button class="link-btn" data-action="open-detail" data-id="${p.id}">Xem chi tiết →</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  async function openDetail(id) {
    try {
      window.SafeLandState.currentDetailPropertyId = Number(id) || null;
      const data = await apiFetch(`/api/properties/${id}`);
      const p = data.item;
      const similar = data.similar || [];
      const defaultLoanPct = 70;
      const defaultRate = 7.2;
      const defaultYears = 20;

      openModal(`
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding-right:34px">
          <div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
              <span class="tag tag-buy">${esc(p.code)}</span>
              <span class="tag ${p.transaction_type === 'buy' ? 'tag-buy' : 'tag-rent'}">${p.transaction_type === 'buy' ? 'Mua bán' : 'Cho thuê'} • ${esc(p.property_type)}</span>
              <span class="tag tag-success">📜 ${esc(p.legal_status)}</span>
              ${p.seller_ekyc === 'verified' ? '<span class="tag tag-verified">✓ Môi giới xác thực eKYC</span>' : ''}
            </div>
            <h2 style="margin:0;color:var(--primary)">${esc(p.title)}</h2>
            <div class="muted" style="margin-top:4px">📍 ${esc(p.address)} • 👁 ${p.views_count} lượt xem • ♥ ${p.saves_count} lượt lưu</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:1.55rem;font-weight:800;color:var(--primary)">${esc(fmtPrice(p.price, p.transaction_type))}</div>
            <div class="muted">${p.area} m² • ${p.transaction_type === 'buy' ? `~${Math.round(p.price_per_m2 / 1000000)} triệu/m²` : 'Thuê theo tháng'}</div>
          </div>
        </div>

        <div class="detail-grid">
          <div>
            <div class="pill-tabs" style="margin-bottom:10px" id="detailMediaTabs">
              <button class="pill-tab active" data-action="media-tab" data-mode="photo">🖼 Hình ảnh (${p.images.length})</button>
              <button class="pill-tab" data-action="media-tab" data-mode="vr360" data-theme="${esc(p.vr360_theme)}">🌐 Toàn cảnh VR 360°</button>
              <button class="pill-tab" data-action="media-tab" data-mode="video">🎬 Video thực tế</button>
            </div>

            <div class="media-stage" id="detailMediaPhoto">
              <img id="detailMainImg" src="${esc(p.images[0] || '')}" alt="${esc(p.title)}" />
            </div>
            <div class="media-stage hidden" id="detailMediaVr"></div>
            <div class="media-stage hidden" id="detailMediaVideo" style="background:#071311">
              ${p.video_url
                ? (p.video_url.endsWith('.mp4') || p.video_url.endsWith('.webm')
                    ? `<div style="position:relative">
                        <video id="detailVideoPlayer" controls playsinline preload="metadata" poster="${esc(p.images[0] || '')}" style="width:100%;height:390px;object-fit:cover;display:block;background:#000">
                          <source src="${esc(p.video_url)}" type="video/mp4" />
                          Trình duyệt của bạn không hỗ trợ phát video HTML5.
                        </video>
                        <div style="position:absolute;top:12px;left:12px;background:rgba(8,22,19,0.78);color:#f6d594;border:1px solid rgba(200,154,75,0.45);padding:5px 11px;border-radius:99px;font-size:0.75rem;font-weight:700;pointer-events:none">🎬 VIDEO THỰC TẾ HD • STREAM AN TOÀN</div>
                      </div>`
                    : `<div style="padding:36px;color:#fff;text-align:center"><div style="margin-bottom:10px">Video thực tế chuẩn HTTPS:</div><a href="${esc(p.video_url)}" target="_blank" rel="noopener" class="btn btn-gold">▶ Mở Video thực tế HTTPS</a></div>`)
                : `<div style="padding:48px;color:#fff;text-align:center">📹 Chủ nhà chưa đính kèm video — Hãy trải nghiệm chế độ <strong>Toàn cảnh VR 360°</strong> tương tác trực tiếp!</div>`}
            </div>

            ${p.images.length > 1 ? `
              <div class="media-thumbs">
                ${p.images.map((img, i) => `<img src="${esc(img)}" class="${i === 0 ? 'active' : ''}" data-action="switch-thumb" data-src="${esc(img)}" />`).join('')}
              </div>` : ''}

            <h3 style="margin:18px 0 8px">Thông số kỹ thuật &amp; Mô tả tổng quan</h3>
            <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));margin-bottom:12px">
              <div class="kpi-card" style="padding:10px"><div class="kpi-label">Diện tích</div><strong>${p.area} m²</strong></div>
              <div class="kpi-card" style="padding:10px"><div class="kpi-label">Phòng ngủ</div><strong>${p.bedrooms} PN</strong></div>
              <div class="kpi-card" style="padding:10px"><div class="kpi-label">Phòng tắm</div><strong>${p.bathrooms} WC</strong></div>
              <div class="kpi-card" style="padding:10px"><div class="kpi-label">Số tầng</div><strong>${p.floors}</strong></div>
              <div class="kpi-card" style="padding:10px"><div class="kpi-label">Hướng nhà</div><strong>${esc(p.direction)}</strong></div>
            </div>
            <p style="white-space:pre-line;margin:0 0 14px">${esc(p.description)}</p>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">
              ${(p.amenities || []).map((a) => `<span class="tag tag-verified">✓ ${esc(a)}</span>`).join('')}
            </div>

            ${(p.nearby && p.nearby.length) ? `
              <h4 style="margin:12px 0 8px">Tiện ích xung quanh (Tọa độ: ${p.lat.toFixed(4)}, ${p.lng.toFixed(4)})</h4>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                ${p.nearby.map((n) => `<div class="card" style="padding:10px"><strong>${esc(n.type)}</strong>: ${esc(n.name)} <span class="muted">(${esc(n.distance)})</span></div>`).join('')}
              </div>` : ''}

            <!-- Loan Calculator -->
            <div class="loan-box" data-price="${p.price}">
              <h4 style="margin:0 0 8px">🧮 Công cụ Tính toán Tài chính &amp; Khoản vay Ngân hàng</h4>
              <div class="form-grid-2" style="margin:8px 0">
                <label>Tỷ lệ vay (%): <span id="loanPctVal">${defaultLoanPct}%</span>
                  <input type="range" id="loanPct" min="10" max="85" value="${defaultLoanPct}" />
                </label>
                <label>Lãi suất (%/năm): <span id="loanRateVal">${defaultRate}%</span>
                  <input type="range" id="loanRate" min="4" max="15" step="0.1" value="${defaultRate}" />
                </label>
                <label>Thời hạn vay (năm): <span id="loanYearsVal">${defaultYears} năm</span>
                  <input type="range" id="loanYears" min="3" max="35" value="${defaultYears}" />
                </label>
                <div style="background:#fff;border-radius:10px;padding:10px;border:1px solid var(--border)">
                  <div class="muted" style="font-size:0.78rem">Ước tính trả hàng tháng</div>
                  <div id="loanMonthlyOut" style="font-size:1.25rem;font-weight:800;color:var(--primary)">—</div>
                </div>
              </div>
              <div class="loan-bar">
                <div class="loan-bar-principal" id="loanBarP" style="width:60%"></div>
                <div class="loan-bar-interest" id="loanBarI" style="width:40%"></div>
              </div>
              <div id="loanSummaryOut" class="muted" style="font-size:0.82rem"></div>
            </div>
          </div>

          <!-- Seller & Actions Sidebar -->
          <div>
            <div class="card" style="margin-bottom:14px">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
                <div class="user-avatar" style="width:42px;height:42px;font-size:1rem">${esc((p.seller_name || 'M')[0])}</div>
                <div>
                  <strong>${esc(p.seller_name)}</strong>
                  <div class="muted" style="font-size:0.8rem">${p.seller_ekyc === 'verified' ? '✓ Đã xác thực CCCD eKYC' : 'Môi giới / Chủ nhà'}</div>
                </div>
              </div>
              <button class="btn btn-primary" style="width:100%;margin-bottom:8px" data-action="reveal-phone" data-id="${p.id}" id="btnRevealPhone">
                📞 Hiện số điện thoại (${esc(p.seller_phone_masked)})
              </button>
              <div style="display:flex;gap:8px">
                <button class="btn btn-outline btn-sm" style="flex:1" data-action="toggle-wishlist" data-id="${p.id}">♥ Lưu tin</button>
                <button class="btn btn-outline btn-sm" style="flex:1" data-action="toggle-compare" data-id="${p.id}">⇄ So sánh</button>
              </div>
            </div>

            <!-- Inquiry & Schedule Viewing Form -->
            <form class="card" id="leadForm" data-id="${p.id}" style="margin-bottom:14px">
              <h4 style="margin:0 0 10px">📅 Nhắn tin / Đặt lịch hẹn xem nhà</h4>
              <div style="display:flex;flex-direction:column;gap:9px">
                <select name="lead_type" id="leadTypeSelect">
                  <option value="appointment">Đặt lịch hẹn xem nhà trực tiếp</option>
                  <option value="inquiry">Nhắn tin tư vấn nhanh</option>
                </select>
                <input name="customer_name" required placeholder="Họ tên của bạn" value="${esc(window.SafeLandState.user?.full_name || '')}" />
                <input name="customer_phone" required placeholder="Số điện thoại (vd: 0912345678)" value="${esc(window.SafeLandState.user?.phone || '')}" />
                <div class="form-grid-2" id="apptDateWrap" style="margin:0">
                  <input type="date" name="appointment_date" value="2026-12-15" />
                  <input type="time" name="appointment_time" value="09:30" />
                </div>
                <textarea name="message" rows="2" placeholder="Lời nhắn tới môi giới/chủ nhà..."></textarea>
                <button type="submit" class="btn btn-gold">Gửi yêu cầu ngay</button>
              </div>
            </form>

            <!-- Report Violation -->
            <details class="card" style="padding:12px">
              <summary style="cursor:pointer;font-weight:700;color:var(--danger);font-size:0.86rem">🚩 Báo cáo tin vi phạm / Tin ảo</summary>
              <form id="reportForm" data-id="${p.id}" style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
                <select name="reason" required>
                  <option value="Tin ảo / Sai giá thực tế">Tin ảo / Sai giá thực tế</option>
                  <option value="Trùng lặp tin đăng">Trùng lặp tin đăng</option>
                  <option value="Nghi ngờ lừa đảo / Sai pháp lý">Nghi ngờ lừa đảo / Sai pháp lý</option>
                  <option value="Hình ảnh không đúng thực tế">Hình ảnh không đúng thực tế</option>
                </select>
                <textarea name="details" rows="2" placeholder="Mô tả chi tiết dấu hiệu vi phạm..."></textarea>
                <button type="submit" class="btn btn-danger btn-sm">Gửi báo cáo kiểm duyệt</button>
              </form>
            </details>
          </div>
        </div>

        ${similar.length ? `
          <div style="margin-top:22px;padding-top:18px;border-top:1px solid var(--border)">
            <h3 style="margin:0 0 12px">Bất động sản tương tự cùng khu vực / tầm giá</h3>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px">
              ${similar.map((s) => `
                <div class="card" style="padding:12px;cursor:pointer" data-action="open-detail" data-id="${s.id}">
                  <strong style="color:var(--primary)">${esc(fmtPrice(s.price, s.transaction_type))} • ${s.area}m²</strong>
                  <div style="font-weight:600;font-size:0.88rem;margin:4px 0">${esc(s.title)}</div>
                  <div class="muted" style="font-size:0.78rem">📍 ${esc(s.district)}, ${esc(s.province)}</div>
                </div>
              `).join('')}
            </div>
          </div>` : ''}
      `);

      bindLoanCalculator(p.price);
    } catch (e) {
      showToast(e.message, 'error');
    }
  }

  function bindLoanCalculator(propertyPrice) {
    const pctEl = document.getElementById('loanPct');
    const rateEl = document.getElementById('loanRate');
    const yrsEl = document.getElementById('loanYears');
    if (!pctEl) return;

    const recalc = () => {
      const pct = Number(pctEl.value);
      const annualRate = Number(rateEl.value);
      const years = Number(yrsEl.value);
      document.getElementById('loanPctVal').textContent = `${pct}%`;
      document.getElementById('loanRateVal').textContent = `${annualRate}%`;
      document.getElementById('loanYearsVal').textContent = `${years} năm`;

      const principal = (propertyPrice * pct) / 100;
      const r = annualRate / 100 / 12;
      const n = years * 12;
      const monthly = r > 0 ? (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1) : principal / n;
      const totalPay = monthly * n;
      const totalInt = Math.max(0, totalPay - principal);
      const pRatio = totalPay > 0 ? Math.round((principal / totalPay) * 100) : 100;

      document.getElementById('loanMonthlyOut').textContent = fmtVnd(Math.round(monthly)) + '/tháng';
      document.getElementById('loanBarP').style.width = `${pRatio}%`;
      document.getElementById('loanBarI').style.width = `${100 - pRatio}%`;
      document.getElementById('loanSummaryOut').textContent =
        `Số tiền vay: ${fmtVnd(Math.round(principal))} • Tổng tiền lãi: ${fmtVnd(Math.round(totalInt))} • Vốn tự có: ${fmtVnd(Math.round(propertyPrice - principal))}`;
    };

    [pctEl, rateEl, yrsEl].forEach((el) => el.addEventListener('input', recalc));
    recalc();
  }

  async function syncWishlist() {
    if (!window.SafeLandState.user) {
      window.SafeLandState.wishlistIds = new Set();
      document.getElementById('wishlistCount').textContent = '0';
      return;
    }
    try {
      const data = await apiFetch('/api/wishlist');
      window.SafeLandState.wishlistIds = new Set((data.items || []).map((i) => i.id));
      document.getElementById('wishlistCount').textContent = String(window.SafeLandState.wishlistIds.size);
    } catch {}
  }

  async function toggleWishlist(id) {
    if (!window.SafeLandState.user) {
      showToast('Vui lòng đăng nhập để lưu tin yêu thích (Wishlist).', 'error');
      window.AppController.openAuthModal();
      return;
    }
    try {
      const res = await apiFetch(`/api/wishlist/${id}`, { method: 'POST' });
      if (res.saved) window.SafeLandState.wishlistIds.add(id);
      else window.SafeLandState.wishlistIds.delete(id);
      document.getElementById('wishlistCount').textContent = String(window.SafeLandState.wishlistIds.size);
      renderPropertyGrid(window.SafeLandState.properties);
      showToast(res.message, 'success');
    } catch (e) {
      showToast(e.message, 'error');
    }
  }

  async function openWishlistModal() {
    if (!window.SafeLandState.user) {
      showToast('Đăng nhập để xem danh sách tin yêu thích của bạn.', 'error');
      window.AppController.openAuthModal();
      return;
    }
    try {
      const data = await apiFetch('/api/wishlist');
      const items = data.items || [];
      openModal(`
        <h2>♥ Danh sách Bất động sản Yêu thích (${items.length})</h2>
        ${items.length ? items.map((p) => `
          <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;padding:12px">
            <div>
              <strong>${esc(p.title)}</strong>
              <div class="muted">${esc(fmtPrice(p.price, p.transaction_type))} • ${p.area}m² • ${esc(p.district)}, ${esc(p.province)}</div>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-primary btn-sm" data-action="open-detail" data-id="${p.id}">Xem</button>
              <button class="btn btn-outline btn-sm" data-action="toggle-wishlist" data-id="${p.id}">Bỏ lưu</button>
            </div>
          </div>
        `).join('') : '<p class="muted">Bạn chưa lưu bất động sản nào.</p>'}
      `);
    } catch (e) { showToast(e.message, 'error'); }
  }

  function toggleCompare(id) {
    const list = window.SafeLandState.compareIds;
    const idx = list.indexOf(id);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      if (list.length >= 3) {
        showToast('Chỉ có thể so sánh tối đa 3 bất động sản cùng lúc.', 'error');
        return;
      }
      list.push(id);
    }
    updateCompareDock();
    renderPropertyGrid(window.SafeLandState.properties);
  }

  function updateCompareDock() {
    const dock = document.getElementById('compareDock');
    const ids = window.SafeLandState.compareIds;
    document.getElementById('compareCount').textContent = String(ids.length);
    if (ids.length === 0) {
      dock.classList.add('hidden');
      return;
    }
    dock.classList.remove('hidden');
    const chips = ids.map((id) => {
      const p = window.SafeLandState.properties.find((x) => x.id === id);
      return `<span class="compare-chip">${esc(p ? p.code : '#' + id)}</span>`;
    });
    document.getElementById('compareChips').innerHTML = chips.join('');
  }

  async function openCompareModal() {
    const ids = window.SafeLandState.compareIds;
    if (ids.length < 2) {
      showToast('Hãy chọn ít nhất 2 bất động sản để đối chiếu so sánh.', 'error');
      return;
    }
    try {
      const data = await apiFetch(`/api/compare?ids=${ids.join(',')}`);
      const items = data.items || [];
      openModal(`
        <h2>⇄ So sánh Bất động sản (${items.length} lựa chọn)</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tiêu chí</th>
                ${items.map((p) => `<th>${esc(p.code)}<br/><span style="font-weight:500">${esc(p.title.slice(0, 48))}...</span></th>`).join('')}
              </tr>
            </thead>
            <tbody>
              <tr><td><strong>Giá bán / thuê</strong></td>${items.map((p) => `<td style="font-weight:800;color:var(--primary)">${esc(fmtPrice(p.price, p.transaction_type))}</td>`).join('')}</tr>
              <tr><td><strong>Đơn giá / m²</strong></td>${items.map((p) => `<td>${p.transaction_type === 'buy' ? fmtVnd(p.price_per_m2) + '/m²' : '—'}</td>`).join('')}</tr>
              <tr><td><strong>Diện tích</strong></td>${items.map((p) => `<td>${p.area} m²</td>`).join('')}</tr>
              <tr><td><strong>Khu vực</strong></td>${items.map((p) => `<td>${esc(p.ward)}, ${esc(p.district)}, ${esc(p.province)}</td>`).join('')}</tr>
              <tr><td><strong>Phòng ngủ / Tầng</strong></td>${items.map((p) => `<td>${p.bedrooms} PN • ${p.bathrooms} WC • ${p.floors} tầng</td>`).join('')}</tr>
              <tr><td><strong>Hướng nhà</strong></td>${items.map((p) => `<td>${esc(p.direction)}</td>`).join('')}</tr>
              <tr><td><strong>Pháp lý</strong></td>${items.map((p) => `<td><span class="tag tag-success">${esc(p.legal_status)}</span></td>`).join('')}</tr>
              <tr><td><strong>Tiện ích nổi bật</strong></td>${items.map((p) => `<td>${(p.amenities || []).map(esc).join(', ')}</td>`).join('')}</tr>
              <tr><td><strong>Môi giới</strong></td>${items.map((p) => `<td>${esc(p.seller_name)} ${p.seller_ekyc === 'verified' ? '<span class="verified-tick">✓</span>' : ''}</td>`).join('')}</tr>
            </tbody>
          </table>
        </div>
      `);
    } catch (e) { showToast(e.message, 'error'); }
  }

  async function syncSavedSearches() {
    const badge = document.getElementById('savedSearchCount');
    if (!window.SafeLandState.user) {
      if (badge) { badge.textContent = '0'; badge.style.background = ''; }
      return;
    }
    try {
      const [notifRes, savedRes] = await Promise.all([
        apiFetch('/api/notifications'),
        apiFetch('/api/saved-searches')
      ]);
      const unread = notifRes.unread_count || 0;
      window.SafeLandState.notifications = notifRes.items || [];
      window.SafeLandState.unreadNotifications = unread;
      window.SafeLandState.savedSearches = savedRes.items || [];
      if (badge) {
        badge.textContent = String(unread > 0 ? unread : (savedRes.items || []).length);
        badge.style.background = unread > 0 ? 'var(--danger)' : 'var(--accent)';
      }
    } catch {}
  }

  async function saveCurrentSearch() {
    if (!window.SafeLandState.user) {
      showToast('Đăng nhập để lưu bộ lọc và bật thông báo tin mới.', 'error');
      window.AppController.openAuthModal();
      return;
    }
    const filters = collectCurrentFilters();
    const defaultName = [filters.property_type || 'BĐS', filters.province || 'Toàn quốc', filters.transaction_type === 'rent' ? '(Thuê)' : '(Mua)'].join(' ');
    openModal(`
      <h2>🔖 Lưu bộ lọc &amp; Nhận thông báo tin mới</h2>
      <form id="saveSearchForm" style="display:flex;flex-direction:column;gap:12px">
        <label>Tên gợi nhớ bộ lọc
          <input name="name" required value="${esc(defaultName)}" />
        </label>
        <div class="card mono" style="padding:10px;background:var(--surface-alt)">${esc(JSON.stringify(filters))}</div>
        <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="notify_email" checked style="width:auto" /> Gửi thông báo qua Email khi có tin mới khớp nhu cầu</label>
        <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="notify_web" checked style="width:auto" /> Thông báo trực tiếp trên Web</label>
        <button type="submit" class="btn btn-primary">Lưu bộ lọc tìm kiếm</button>
      </form>
    `);
    document.getElementById('saveSearchForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await apiFetch('/api/saved-searches', {
          method: 'POST',
          body: { name: fd.get('name'), filters, notify_email: Boolean(fd.get('notify_email')), notify_web: Boolean(fd.get('notify_web')) }
        });
        showToast(res.message, 'success');
        window.SafeLandAPI.closeModal();
        syncSavedSearches();
      } catch (err) { showToast(err.message, 'error'); }
    };
  }

  async function openSavedSearchesModal(initialTab = 'notifications') {
    if (!window.SafeLandState.user) {
      showToast('Đăng nhập để xem thông báo và các bộ lọc đã lưu.', 'error');
      window.AppController.openAuthModal();
      return;
    }
    try {
      const [notifRes, savedRes, leadsRes] = await Promise.all([
        apiFetch('/api/notifications'),
        apiFetch('/api/saved-searches'),
        apiFetch('/api/my-leads')
      ]);
      const notifs = notifRes.items || [];
      const unread = notifRes.unread_count || 0;
      const saved = savedRes.items || [];
      const myLeads = leadsRes.items || [];
      const badge = document.getElementById('savedSearchCount');
      if (badge) {
        badge.textContent = String(unread > 0 ? unread : saved.length);
        badge.style.background = unread > 0 ? 'var(--danger)' : 'var(--accent)';
      }

      openModal(`
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-right:34px;margin-bottom:12px">
          <h2 style="margin:0">🔔 Trung tâm Thông báo, Hội thoại &amp; Bộ lọc</h2>
          ${unread > 0 ? `<button class="btn btn-outline btn-sm" data-action="mark-all-notifs-read">✓ Đánh dấu tất cả đã đọc (${unread})</button>` : ''}
        </div>

        <div class="pill-tabs" style="margin-bottom:14px">
          <button class="pill-tab ${initialTab === 'notifications' ? 'active' : ''}" data-action="notif-modal-tab" data-tab="notifications">
            🔔 Thông báo (${unread} mới)
          </button>
          <button class="pill-tab ${initialTab === 'chats' ? 'active' : ''}" data-action="notif-modal-tab" data-tab="chats">
            💬 Lịch hẹn &amp; Tư vấn (${myLeads.length})
          </button>
          <button class="pill-tab ${initialTab === 'saved' ? 'active' : ''}" data-action="notif-modal-tab" data-tab="saved">
            🔖 Bộ lọc đã lưu (${saved.length})
          </button>
        </div>

        <div id="notifModalTab-notifications" class="${initialTab === 'notifications' ? '' : 'hidden'}">
          ${notifs.length ? notifs.map((n) => `
            <div class="card" style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:10px;padding:13px;border-left:4px solid ${n.is_read ? 'var(--border)' : 'var(--danger)'};background:${n.is_read ? '#fff' : '#fffaf2'}">
              <div style="flex:1">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <strong>${esc(n.title)}</strong>
                  ${n.is_read ? '' : '<span class="tag tag-danger">MỚI</span>'}
                </div>
                <div style="font-size:0.86rem;margin:4px 0">${esc(n.body)}</div>
                <div class="muted" style="font-size:0.76rem">🕒 ${fmtDate(n.created_at)}</div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0">
                ${n.link_view ? `<button class="btn btn-primary btn-sm" data-action="open-notif-link" data-id="${n.id}" data-view="${esc(n.link_view)}" data-tab="${esc(n.link_tab || '')}">${n.link_view === 'chat' ? '💬 Mở chat' : 'Xem ngay →'}</button>` : ''}
                ${!n.is_read ? `<button class="btn btn-outline btn-sm" data-action="mark-notif-read" data-id="${n.id}">Đã đọc</button>` : ''}
              </div>
            </div>
          `).join('') : '<p class="muted">Hiện chưa có thông báo mới nào.</p>'}
        </div>

        <div id="notifModalTab-chats" class="${initialTab === 'chats' ? '' : 'hidden'}">
          ${myLeads.length ? myLeads.map((l) => {
            const isAgent = window.SafeLandState.user.id === l.seller_id;
            const counterpartName = isAgent ? l.customer_name : l.seller_name;
            const counterpartPhone = isAgent ? l.customer_phone : l.seller_phone;
            return `
              <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;padding:13px">
                <div>
                  <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                    <strong>${esc(l.property_code)} — ${esc(counterpartName)}</strong>
                    <span class="tag ${l.lead_type === 'appointment' ? 'tag-vip' : 'tag-verified'}">${l.lead_type === 'appointment' ? '📅 Hẹn xem nhà' : '💬 Tư vấn'}</span>
                  </div>
                  <div class="muted" style="font-size:0.82rem;margin-top:3px">${esc(l.property_title)}</div>
                  ${l.appointment_date ? `<div style="font-size:0.8rem;font-weight:600;color:var(--primary)">Lịch hẹn: ${esc(l.appointment_date)} lúc ${esc(l.appointment_time || '09:00')}</div>` : ''}
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0">
                  <button class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${l.id}">💬 Nhắn tin</button>
                  <button class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(counterpartPhone)}" data-name="${esc(counterpartName)}">📞 Gọi</button>
                </div>
              </div>
            `;
          }).join('') : '<p class="muted">Bạn chưa có lịch hẹn xem nhà hay cuộc hội thoại tư vấn nào.</p>'}
        </div>

        <div id="notifModalTab-saved" class="${initialTab === 'saved' ? '' : 'hidden'}">
          ${saved.length ? saved.map((s) => `
            <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;padding:12px">
              <div>
                <strong>${esc(s.name)}</strong>
                <span class="tag tag-success" style="margin-left:6px">${s.current_matches} tin khớp</span>
                <div class="muted" style="font-size:0.8rem">Thông báo: ${s.notify_email ? 'Email' : ''} ${s.notify_web ? '• Web' : ''} • Lưu lúc ${fmtDate(s.created_at)}</div>
              </div>
              <div style="display:flex;gap:6px">
                <button class="btn btn-primary btn-sm" data-action="apply-saved-search" data-filters="${esc(JSON.stringify(s.filters))}">Áp dụng</button>
                <button class="btn btn-outline btn-sm" data-action="delete-saved-search" data-id="${s.id}">Xóa</button>
              </div>
            </div>
          `).join('') : '<p class="muted">Chưa có bộ lọc tìm kiếm nào được lưu.</p>'}
        </div>
      `);
    } catch (e) { showToast(e.message, 'error'); }
  }

  let chatPollTimer = null;

  function stopLeadChatPoll() {
    if (chatPollTimer) clearInterval(chatPollTimer);
    chatPollTimer = null;
  }

  function renderChatBubbles(lead, messages) {
    const me = window.SafeLandState.user;
    const all = [];
    if (lead.message || lead.appointment_date) {
      all.push({
        sender_id: lead.customer_id,
        sender_name: lead.customer_name,
        content: (lead.appointment_date ? `[📅 Đặt lịch xem ngày ${lead.appointment_date} lúc ${lead.appointment_time || '09:00'}] ` : '') + (lead.message || 'Tôi quan tâm bất động sản này, vui lòng tư vấn giúp tôi.'),
        created_at: lead.created_at
      });
    }
    for (const m of messages) all.push(m);

    return all.map((m) => {
      const isMe = me && m.sender_id === me.id;
      return `
        <div class="chat-bubble ${isMe ? 'me' : 'other'}">
          <div class="chat-meta">${esc(m.sender_name)} • ${fmtDate(m.created_at)}</div>
          <div>${esc(m.content)}</div>
        </div>
      `;
    }).join('');
  }

  async function openLeadChat(leadId) {
    stopLeadChatPoll();
    try {
      const data = await apiFetch(`/api/leads/${leadId}/messages`);
      const { lead, messages } = data;
      const isAgent = window.SafeLandState.user && window.SafeLandState.user.id === lead.seller_id;
      const counterpartName = isAgent ? lead.customer_name : lead.seller_name;
      const counterpartPhone = isAgent ? lead.customer_phone : lead.seller_phone;
      const quickSamples = isAgent
        ? [
            'Chào anh/chị, em xác nhận lịch hẹn xem nhà nhé!',
            'BĐS hiện vẫn còn, sổ đỏ chính chủ, anh/chị muốn xem thêm thông tin gì ạ?',
            'Em sẽ có mặt trước 15 phút và gọi anh/chị khi đến nơi ạ.'
          ]
        : [
            'Cho tôi hỏi giá này còn thương lượng không?',
            'Bất động sản này pháp lý sổ đỏ đã sẵn sàng công chứng chưa?',
            'Xác nhận giúp tôi khung giờ xem nhà nhé!'
          ];

      openModal(`
        <div style="max-width:740px;margin:0 auto">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding-right:34px;margin-bottom:12px">
            <div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <span class="tag tag-buy">${esc(lead.property_code)}</span>
                <span class="tag ${lead.lead_type === 'appointment' ? 'tag-vip' : 'tag-verified'}">${lead.lead_type === 'appointment' ? '📅 Hẹn xem nhà' : '💬 Tư vấn trực tiếp'}</span>
              </div>
              <h3 style="margin:6px 0 2px;color:var(--primary)">Hội thoại với ${esc(counterpartName)}</h3>
              <div class="muted" style="font-size:0.82rem">${esc(lead.property_title)} • ${esc(fmtPrice(lead.price, lead.transaction_type))}</div>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-gold btn-sm" data-action="call-phone" data-phone="${esc(counterpartPhone)}" data-name="${esc(counterpartName)}">📞 Gọi ${esc(counterpartPhone)}</button>
            </div>
          </div>

          <div class="chat-thread" id="leadChatThread">${renderChatBubbles(lead, messages)}</div>

          <div class="quick-replies">
            ${quickSamples.map((txt) => `<button type="button" class="btn btn-outline btn-sm" data-action="quick-chat-reply" data-text="${esc(txt)}">${esc(txt)}</button>`).join('')}
          </div>

          <form id="leadChatForm" data-id="${lead.id}" style="display:flex;gap:8px;margin-top:8px">
            <input name="content" id="leadChatInput" required placeholder="Nhập tin nhắn tư vấn trực tiếp..." autocomplete="off" />
            <button type="submit" class="btn btn-primary">Gửi 💬</button>
          </form>
        </div>
      `);

      const thread = document.getElementById('leadChatThread');
      if (thread) thread.scrollTop = thread.scrollHeight;

      // Auto-refresh chat messages every 3 seconds while modal is open
      chatPollTimer = setInterval(async () => {
        const el = document.getElementById('leadChatThread');
        if (!el) { stopLeadChatPoll(); return; }
        try {
          const fresh = await apiFetch(`/api/leads/${leadId}/messages`);
          const wasBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 25;
          el.innerHTML = renderChatBubbles(fresh.lead, fresh.messages);
          if (wasBottom) el.scrollTop = el.scrollHeight;
        } catch {}
      }, 3000);
    } catch (e) {
      showToast(e.message, 'error');
    }
  }

  function renderInsights() {
    const news = window.SafeLandState.meta.news || [];
    const projects = window.SafeLandState.meta.projects || [];
    const newsGrid = document.getElementById('newsGrid');
    const projGrid = document.getElementById('projectsGrid');

    if (newsGrid) {
      newsGrid.innerHTML = news.map((n) => `
        <article class="news-card">
          <img src="${esc(n.cover_image)}" alt="${esc(n.title)}" />
          <div class="news-card-body">
            <div><span class="tag tag-vip">${esc(n.category)}</span> <span class="muted" style="margin-left:6px">👁 ${n.views}</span></div>
            <h3 style="margin:0;font-size:1.02rem">${esc(n.title)}</h3>
            <p class="muted" style="margin:0">${esc(n.summary)}</p>
            <button class="btn btn-outline btn-sm" style="margin-top:auto" data-action="read-news" data-id="${n.id}">Đọc chi tiết →</button>
          </div>
        </article>
      `).join('');
    }

    if (projGrid) {
      projGrid.innerHTML = projects.map((pr) => `
        <article class="news-card">
          <img src="${esc(pr.cover_image)}" alt="${esc(pr.name)}" />
          <div class="news-card-body">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span class="tag tag-featured">★ ${pr.rating}/5.0</span>
              <span class="tag tag-success">${esc(pr.status)}</span>
            </div>
            <h3 style="margin:0;font-size:1.05rem">${esc(pr.name)}</h3>
            <div class="muted">Chủ đầu tư: <strong>${esc(pr.developer)}</strong> • ${esc(pr.district)}, ${esc(pr.province)}</div>
            <div style="font-weight:700;color:var(--primary)">Giá tham khảo: ${esc(pr.price_range)}</div>
            <div class="muted" style="font-size:0.82rem">Quy mô: ${esc(pr.scale)}</div>
            <p style="margin:4px 0 0;font-size:0.88rem">${esc(pr.review_summary)}</p>
          </div>
        </article>
      `).join('');
    }

    window.FengShuiTool.render();
  }

  async function openNewsModal(id) {
    try {
      const data = await apiFetch(`/api/news/${id}`);
      const n = data.item;
      openModal(`
        <span class="tag tag-vip">${esc(n.category)}</span>
        <h2 style="margin:10px 0 6px">${esc(n.title)}</h2>
        <div class="muted" style="margin-bottom:14px">Tác giả: ${esc(n.author)} • ${fmtDate(n.published_at)} • 👁 ${n.views} lượt xem</div>
        <img src="${esc(n.cover_image)}" alt="" style="width:100%;max-height:260px;object-fit:cover;border-radius:14px;margin-bottom:14px" />
        <p style="font-weight:600">${esc(n.summary)}</p>
        <p style="white-space:pre-line;line-height:1.7">${esc(n.content)}</p>
      `);
    } catch (e) { showToast(e.message, 'error'); }
  }

  return {
    populateLocationFilters,
    updateDistrictFilter,
    updateWardFilter,
    loadProperties,
    renderBanners,
    renderPropertyGrid,
    openDetail,
    syncWishlist,
    toggleWishlist,
    openWishlistModal,
    toggleCompare,
    updateCompareDock,
    openCompareModal,
    syncSavedSearches,
    saveCurrentSearch,
    openSavedSearchesModal,
    openLeadChat,
    stopLeadChatPoll,
    renderInsights,
    openNewsModal
  };
})();
