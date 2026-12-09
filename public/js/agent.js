'use strict';

window.AgentModule = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, closeModal, apiFetch } = window.SafeLandAPI;
  let activeTab = 'listings';
  let cachedListings = [];
  let cachedLeads = [];
  let cachedWallet = null;
  let cachedAnalytics = null;

  async function render(initialTab = null) {
    if (initialTab) activeTab = initialTab;
    const root = document.getElementById('agentPortalRoot');
    if (!root) return;
    const user = window.SafeLandState.user;

    if (!user || !user.permissions.includes('agent:listings')) {
      root.innerHTML = `
        <div class="card" style="text-align:center;padding:44px">
          <h2>Phân hệ Người bán / Môi giới (Agent Portal)</h2>
          <p class="muted">Đăng nhập bằng tài khoản <strong>Môi giới</strong> (hoặc Admin) để đăng tin, đẩy tin VIP, quản lý khách hàng tiềm năng, ví điện tử và thống kê hiệu quả.</p>
          <button class="btn btn-primary" id="btnAgentLoginPrompt">Đăng nhập Kênh Môi giới</button>
        </div>
      `;
      document.getElementById('btnAgentLoginPrompt').onclick = () => window.AppController.openAuthModal('moigioi@safeland.vn');
      return;
    }

    root.innerHTML = `<div class="muted">Đang tải dữ liệu Kênh Môi giới...</div>`;
    try {
      const [lRes, ldRes, wRes, aRes] = await Promise.all([
        apiFetch('/api/agent/listings'),
        apiFetch('/api/agent/leads'),
        apiFetch('/api/agent/wallet'),
        apiFetch('/api/agent/analytics')
      ]);
      cachedListings = lRes.items || [];
      cachedLeads = ldRes.items || [];
      cachedWallet = wRes;
      cachedAnalytics = aRes;
      paintPortal(root, user);
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải dữ liệu môi giới: ${esc(e.message)}</div>`;
    }
  }

  function paintPortal(root, user) {
    const s = cachedAnalytics.summary;
    const ekycBadge = user.ekyc_status === 'verified'
      ? '<span class="tag tag-verified">✓ Tích Xanh eKYC Uy Tín</span>'
      : user.ekyc_status === 'pending'
        ? '<span class="tag tag-warn">⏳ eKYC Đang chờ duyệt</span>'
        : '<span class="tag tag-danger">Chưa xác thực eKYC</span>';

    root.innerHTML = `
      <div class="section-header">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h2 style="margin:0">Kênh Người bán / Môi giới</h2>
            ${ekycBadge}
            <span class="tag tag-featured">Gói: ${esc(user.membership_plan.toUpperCase())}</span>
          </div>
          <p class="muted">Quản lý nguồn hàng BĐS, đẩy tin VIP, chăm sóc khách hàng tiềm năng (Leads), ví điện tử &amp; thống kê chuyển đổi.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" data-action="agent-new-listing">+ Đăng tin BĐS mới</button>
          <button class="btn btn-outline" data-action="agent-ekyc-modal">🪪 Xác thực eKYC</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Số dư Ví điện tử</div><div class="kpi-val">${esc(fmtVnd(cachedWallet.balance))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Tổng tin đăng</div><div class="kpi-val">${s.total_listings}</div><div class="muted">${s.approved_listings} tin đã duyệt</div></div>
        <div class="kpi-card"><div class="kpi-label">Tổng lượt xem tin</div><div class="kpi-val">${s.total_views}</div></div>
        <div class="kpi-card"><div class="kpi-label">Lượt bấm xem SĐT</div><div class="kpi-val">${s.total_phone_clicks}</div></div>
        <div class="kpi-card"><div class="kpi-label">Khách hàng tiềm năng</div><div class="kpi-val">${s.total_leads}</div><div class="muted">Tỷ lệ chuyển đổi: ${s.conversion_rate}%</div></div>
      </div>

      <div class="pill-tabs" style="margin-bottom:16px">
        <button class="pill-tab ${activeTab === 'listings' ? 'active' : ''}" data-action="agent-tab" data-tab="listings">📋 Quản lý tin đăng (${cachedListings.length})</button>
        <button class="pill-tab ${activeTab === 'leads' ? 'active' : ''}" data-action="agent-tab" data-tab="leads">👥 Khách hàng &amp; Lịch hẹn (${cachedLeads.length}${cachedLeads.filter((x) => x.status === 'new').length ? ` • ${cachedLeads.filter((x) => x.status === 'new').length} MỚI` : ''})</button>
        <button class="pill-tab ${activeTab === 'wallet' ? 'active' : ''}" data-action="agent-tab" data-tab="wallet">💳 Ví điện tử &amp; Hóa đơn</button>
        <button class="pill-tab ${activeTab === 'analytics' ? 'active' : ''}" data-action="agent-tab" data-tab="analytics">📊 Thống kê hiệu quả</button>
      </div>

      <div id="agentTabContent">${renderTabBody()}</div>
    `;
  }

  function renderTabBody() {
    if (activeTab === 'listings') {
      return `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Mã tin / Tiêu đề</th>
                <th>Giá &amp; Diện tích</th>
                <th>Gói tin</th>
                <th>Trạng thái bán</th>
                <th>Kiểm duyệt</th>
                <th>Hiệu quả</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              ${cachedListings.map((p) => `
                <tr>
                  <td>
                    <strong>${esc(p.code)}</strong> ${p.is_visible ? '' : '<span class="tag tag-warn">Đang ẩn</span>'}<br/>
                    <span style="font-size:0.83rem">${esc(p.title)}</span>
                  </td>
                  <td><strong>${esc(fmtPrice(p.price, p.transaction_type))}</strong><br/><span class="muted">${p.area}m² • ${esc(p.district)}</span></td>
                  <td><span class="tag ${p.tier === 'featured' ? 'tag-featured' : p.tier === 'vip' ? 'tag-vip' : 'tag-buy'}">${esc(p.tier.toUpperCase())}</span></td>
                  <td>
                    <select data-action="agent-sale-status" data-id="${p.id}" style="width:auto;padding:5px 8px;font-size:0.8rem">
                      <option value="available" ${p.sale_status === 'available' ? 'selected' : ''}>Đang bán / thuê</option>
                      <option value="deposited" ${p.sale_status === 'deposited' ? 'selected' : ''}>Đã cọc</option>
                      <option value="sold" ${p.sale_status === 'sold' ? 'selected' : ''}>Đã bán / cho thuê</option>
                    </select>
                  </td>
                  <td>
                    <span class="tag ${p.moderation_status === 'approved' ? 'tag-success' : p.moderation_status === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(p.moderation_status.toUpperCase())}</span>
                  </td>
                  <td class="mono">👁 ${p.views_count} | 📞 ${p.phone_clicks} | ♥ ${p.saves_count}</td>
                  <td>
                    <div style="display:flex;gap:5px;flex-wrap:wrap">
                      <button class="btn btn-gold btn-sm" data-action="agent-promote-modal" data-id="${p.id}">🚀 Đẩy / VIP</button>
                      <button class="btn btn-outline btn-sm" data-action="agent-toggle-vis" data-id="${p.id}" data-vis="${p.is_visible ? '0' : '1'}">${p.is_visible ? 'Ẩn' : 'Hiện'}</button>
                      <button class="btn btn-danger btn-sm" data-action="agent-delete-listing" data-id="${p.id}">Xóa</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'leads') {
      return `
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Khách hàng</th><th>BĐS quan tâm</th><th>Loại</th><th>Lịch hẹn / Lời nhắn</th><th>Trạng thái chăm sóc</th><th>Liên hệ nhanh</th></tr>
            </thead>
            <tbody>
              ${cachedLeads.length ? cachedLeads.map((l) => `
                <tr>
                  <td>
                    <strong>${esc(l.customer_name)}</strong><br/>
                    <a href="tel:${esc(l.customer_phone)}" class="mono" style="color:var(--primary-2);text-decoration:none;font-weight:700">📞 ${esc(l.customer_phone)}</a>
                  </td>
                  <td><strong>${esc(l.property_code)}</strong><br/><span class="muted">${esc(l.property_title.slice(0, 42))}...</span></td>
                  <td><span class="tag ${l.lead_type === 'appointment' ? 'tag-vip' : 'tag-verified'}">${l.lead_type === 'appointment' ? '📅 Hẹn xem nhà' : '💬 Tư vấn'}</span></td>
                  <td>
                    ${l.appointment_date ? `<div><strong>${esc(l.appointment_date)} lúc ${esc(l.appointment_time)}</strong></div>` : ''}
                    <div class="muted">${esc(l.message || '—')}</div>
                  </td>
                  <td>
                    <select data-action="agent-lead-status" data-id="${l.id}" style="width:auto;padding:5px 8px">
                      <option value="new" ${l.status === 'new' ? 'selected' : ''}>Mới tiếp nhận</option>
                      <option value="contacted" ${l.status === 'contacted' ? 'selected' : ''}>Đã liên hệ</option>
                      <option value="viewed" ${l.status === 'viewed' ? 'selected' : ''}>Đã dẫn xem nhà</option>
                      <option value="closed" ${l.status === 'closed' ? 'selected' : ''}>Chốt cọc thành công</option>
                      <option value="cancelled" ${l.status === 'cancelled' ? 'selected' : ''}>Hủy lịch</option>
                    </select>
                  </td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      <button class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${l.id}">💬 Nhắn tin</button>
                      <button class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(l.customer_phone)}" data-name="${esc(l.customer_name)}">📞 Gọi khách</button>
                    </div>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" class="muted">Chưa có khách hàng tiềm năng nào.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'wallet') {
      return `
        <div class="detail-grid" style="margin-top:0">
          <div class="card">
            <h3 style="margin-top:0">Nạp tiền vào Ví HTB Land (VietQR / MoMo / Thẻ)</h3>
            <form id="walletDepositForm" style="display:flex;flex-direction:column;gap:10px">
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
              <div style="display:flex;align-items:center;gap:14px;background:var(--surface-alt);padding:12px;border-radius:12px">
                <div style="width:74px;height:74px;background:#fff;border:2px solid var(--primary);border-radius:8px;display:grid;place-items:center;font-weight:800;font-size:0.75rem;text-align:center">VIETQR<br/>24/7</div>
                <div class="muted" style="font-size:0.82rem">
                  Ngân hàng: <strong>Vietcombank — HTB Land</strong><br/>
                  STK: <span class="mono">00110088996688</span><br/>
                  Nội dung: <span class="mono">NAPVI ${esc(window.SafeLandState.user.email)}</span>
                </div>
              </div>
              <button type="submit" class="btn btn-primary">Xác nhận nạp tiền ngay</button>
            </form>
          </div>
          <div class="card">
            <h3 style="margin-top:0">Gói Hội Viên Môi Giới Pro</h3>
            <p class="muted">Giảm ngay <strong>20%</strong> chi phí nâng cấp Tin VIP / Tin Nổi Bật, ưu tiên duyệt eKYC Tích Xanh và tăng thứ hạng hiển thị.</p>
            <div style="font-size:1.35rem;font-weight:800;color:var(--primary);margin:10px 0">1.500.000 VNĐ / 30 ngày</div>
            <button class="btn btn-gold" data-action="agent-buy-pro">Nâng cấp Hội viên Pro ngay</button>
            <div class="muted" style="margin-top:10px;font-size:0.8rem">Gợi ý mã khuyến mãi khi đẩy tin: <span class="mono">SAFELAND20</span> (-20%), <span class="mono">VIPNEW50</span> (-50%).</div>
          </div>
        </div>

        <h3 style="margin:20px 0 10px">Lịch sử giao dịch &amp; Xuất hóa đơn</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Mã hóa đơn</th><th>Loại</th><th>Phương thức</th><th>Số tiền</th><th>Mô tả</th><th>Thời gian</th><th>Hóa đơn</th></tr></thead>
            <tbody>
              ${(cachedWallet.transactions || []).map((t) => `
                <tr>
                  <td class="mono"><strong>${esc(t.invoice_code)}</strong></td>
                  <td><span class="tag ${t.amount >= 0 ? 'tag-success' : 'tag-vip'}">${esc(t.type.toUpperCase())}</span></td>
                  <td>${esc(t.method)}</td>
                  <td style="font-weight:700;color:${t.amount >= 0 ? 'var(--success)' : 'var(--danger)'}">${t.amount >= 0 ? '+' : ''}${esc(fmtVnd(t.amount))}</td>
                  <td>${esc(t.description)} ${t.promo_code ? `<span class="tag tag-featured">${esc(t.promo_code)}</span>` : ''}</td>
                  <td class="muted">${fmtDate(t.created_at)}</td>
                  <td><button class="btn btn-outline btn-sm" data-action="agent-print-invoice" data-inv="${esc(t.invoice_code)}">🧾 Xuất HĐ</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    // Analytics Tab
    const maxViews = Math.max(...cachedAnalytics.topListings.map((x) => x.views_count), 1);
    return `
      <div class="card">
        <h3 style="margin-top:0">Báo cáo hiệu quả từng tin đăng (Lượt xem • Bấm SĐT • Lưu tin)</h3>
        ${cachedAnalytics.topListings.map((item) => {
          const pct = Math.max(6, Math.round((item.views_count / maxViews) * 100));
          return `
            <div style="margin-bottom:14px">
              <div style="display:flex;justify-content:space-between;font-size:0.86rem;margin-bottom:4px">
                <strong>${esc(item.code)} — ${esc(item.title.slice(0, 62))}</strong>
                <span class="mono">👁 ${item.views_count} | 📞 ${item.phone_clicks} | ♥ ${item.saves_count}</span>
              </div>
              <div style="height:10px;background:var(--surface-alt);border-radius:99px;overflow:hidden">
                <div style="width:${pct}%;height:100%;background:linear-gradient(90deg,var(--primary),var(--accent));border-radius:99px"></div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function setTab(tab) {
    activeTab = tab;
    const content = document.getElementById('agentTabContent');
    if (content) content.innerHTML = renderTabBody();
    document.querySelectorAll('[data-action="agent-tab"]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
  }

  function sortProvinces(locs) {
    const pinned = ['Hà Nội', 'TP. Hồ Chí Minh', 'Đà Nẵng', 'Hải Phòng', 'Cần Thơ', 'TP. Huế'];
    const all = [...new Set((locs || []).map((l) => l.province))];
    return all.sort((a, b) => {
      const ia = pinned.indexOf(a);
      const ib = pinned.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, 'vi');
    });
  }

  function compressImageToDataUrl(file, maxWidth = 1280, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Tệp không phải định dạng ảnh hợp lệ.'));
        img.onload = () => {
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderDraftImagesPreview() {
    const box = document.getElementById('draftImagesPreview');
    if (!box) return;
    const imgs = window.SafeLandState.draftListingImages || [];
    if (!imgs.length) {
      box.innerHTML = '<div class="muted" style="font-size:0.8rem">Chưa chọn ảnh nào — nếu để trống hệ thống sẽ tự gắn ảnh minh họa theo loại hình BĐS.</div>';
      return;
    }
    box.innerHTML = imgs.map((url, idx) => `
      <div style="position:relative;width:104px;height:78px;border-radius:10px;overflow:hidden;border:2px solid ${idx === 0 ? 'var(--accent)' : 'var(--border)'};background:#f4f7f6">
        <img src="${esc(url)}" alt="Ảnh ${idx + 1}" style="width:100%;height:100%;object-fit:cover" />
        ${idx === 0 ? '<span style="position:absolute;left:4px;bottom:4px;background:rgba(11,43,38,0.86);color:#f3d28f;font-size:0.64rem;font-weight:700;padding:1px 6px;border-radius:6px">Ảnh bìa</span>' : ''}
        <button type="button" data-action="remove-draft-img" data-idx="${idx}" title="Xóa ảnh này" style="position:absolute;top:3px;right:3px;width:22px;height:22px;border-radius:50%;border:0;background:rgba(180,35,24,0.9);color:#fff;font-size:0.72rem;cursor:pointer;line-height:1">✕</button>
      </div>
    `).join('');
  }

  function openNewListingModal() {
    const locs = window.SafeLandState.meta.locations || [];
    const provs = sortProvinces(locs);
    window.SafeLandState.draftListingImages = [];
    const firstLoc = locs.find((l) => l.province === provs[0]) || { district: 'Cầu Giấy', ward: 'Dịch Vọng Hậu' };

    openModal(`
      <h2>+ Đăng tin Bất động sản mới</h2>
      <form id="newListingForm" style="display:flex;flex-direction:column;gap:12px">
        <label>Tiêu đề tin đăng (tối thiểu 10 ký tự)
          <input name="title" required minlength="10" placeholder="Ví dụ: Biệt thự sân vườn trung tâm TP. Hải Dương, sổ đỏ chính chủ" />
        </label>
        <div class="form-grid-2" style="margin:0">
          <label>Loại giao dịch
            <select name="transaction_type"><option value="buy">Mua bán</option><option value="rent">Cho thuê</option></select>
          </label>
          <label>Loại hình BĐS
            <select name="property_type"><option>Căn hộ</option><option>Nhà phố</option><option>Biệt thự</option><option>Đất nền</option><option>Shophouse</option><option>Văn phòng</option><option>Kho xưởng</option><option>Condotel / Nghỉ dưỡng</option><option>Phòng trọ / CCMN</option></select>
          </label>
          <label>Tỉnh / Thành phố (${provs.length} tỉnh thành)
            <select name="province" id="newListingProvince">${provs.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select>
          </label>
          <label>Quận / Huyện / TP
            <input name="district" id="newListingDistrict" required value="${esc(firstLoc.district)}" placeholder="Nhập Quận/Huyện/TP..." />
          </label>
          <label>Phường / Xã
            <input name="ward" id="newListingWard" required value="${esc(firstLoc.ward)}" placeholder="Nhập Phường/Xã..." />
          </label>
          <label>Địa chỉ cụ thể
            <input name="address" required placeholder="Số nhà, tên đường..." />
          </label>
          <label>Mức giá (VNĐ)
            <input type="number" name="price" required value="8500000000" min="1000000" />
          </label>
          <label>Diện tích (m²)
            <input type="number" name="area" required value="105" min="10" />
          </label>
          <label>Số phòng ngủ
            <input type="number" name="bedrooms" value="3" min="0" />
          </label>
          <label>Hướng nhà
            <select name="direction"><option>Đông Nam</option><option>Đông</option><option>Nam</option><option>Tây</option><option>Bắc</option><option>Tây Nam</option><option>Đông Bắc</option><option>Tây Bắc</option></select>
          </label>
          <label>Pháp lý
            <select name="legal_status"><option>Sổ đỏ / Sổ hồng</option><option>Hợp đồng mua bán</option><option>Đang chờ sổ</option></select>
          </label>
          <label>Gói hiển thị
            <select name="tier">
              <option value="standard">Tin Thường (Miễn phí)</option>
              <option value="vip">Tin VIP Vàng (450.000đ)</option>
              <option value="featured">Tin Nổi Bật Kim Cương (950.000đ)</option>
            </select>
          </label>
        </div>

        <div class="card" style="padding:12px 14px;background:var(--surface-alt);border:1.5px dashed var(--accent)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
            <div>
              <strong>📷 Hình ảnh thực tế đính kèm (tối đa 6 ảnh)</strong>
              <div class="muted" style="font-size:0.78rem">Hỗ trợ JPG, PNG, WebP — tự động nén &amp; kiểm tra chữ ký ảnh an toàn</div>
            </div>
            <label class="btn btn-gold btn-sm" style="margin:0;cursor:pointer;display:inline-flex;align-items:center;gap:6px">
              📤 Chọn ảnh từ máy
              <input type="file" id="newListingImageInput" accept="image/jpeg,image/png,image/webp" multiple style="display:none" />
            </label>
          </div>
          <div id="draftImagesStatus" class="muted" style="font-size:0.78rem;margin-bottom:6px"></div>
          <div id="draftImagesPreview" style="display:flex;gap:8px;flex-wrap:wrap"></div>
        </div>

        <label>Mô tả chi tiết
          <textarea name="description" rows="3" required placeholder="Mô tả vị trí, nội thất, tiện ích xung quanh, tiềm năng..."></textarea>
        </label>
        <button type="submit" class="btn btn-primary" id="btnSubmitNewListing">Đăng tin &amp; Gửi kiểm duyệt</button>
      </form>
    `);

    renderDraftImagesPreview();

    const provSel = document.getElementById('newListingProvince');
    if (provSel) {
      provSel.onchange = () => {
        const match = locs.find((l) => l.province === provSel.value);
        if (match) {
          const dEl = document.getElementById('newListingDistrict');
          const wEl = document.getElementById('newListingWard');
          if (dEl) dEl.value = match.district;
          if (wEl) wEl.value = match.ward;
        }
      };
    }

    const fileInput = document.getElementById('newListingImageInput');
    if (fileInput) {
      fileInput.onchange = async () => {
        const files = Array.from(fileInput.files || []);
        if (!files.length) return;
        const current = window.SafeLandState.draftListingImages || [];
        const remaining = 6 - current.length;
        if (remaining <= 0) {
          showToast('Đã đạt tối đa 6 ảnh cho mỗi tin đăng.', 'error');
          fileInput.value = '';
          return;
        }
        const batch = files.slice(0, remaining);
        const statusEl = document.getElementById('draftImagesStatus');
        const submitBtn = document.getElementById('btnSubmitNewListing');
        if (submitBtn) submitBtn.disabled = true;
        try {
          for (let i = 0; i < batch.length; i++) {
            if (statusEl) statusEl.textContent = `⏳ Đang xử lý & tải ảnh ${i + 1}/${batch.length}...`;
            const dataUrl = await compressImageToDataUrl(batch[i]);
            const uploaded = await apiFetch('/api/agent/upload-image', {
              method: 'POST',
              body: { data_url: dataUrl }
            });
            current.push(uploaded.url);
            window.SafeLandState.draftListingImages = current;
            renderDraftImagesPreview();
          }
          if (statusEl) statusEl.textContent = `✓ Đã tải lên thành công ${current.length} ảnh thực tế!`;
          showToast(`Đã tải lên ${batch.length} ảnh thực tế an toàn!`, 'success');
        } catch (err) {
          if (statusEl) statusEl.textContent = '';
          showToast(err.message || 'Không thể tải ảnh lên.', 'error');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
          fileInput.value = '';
        }
      };
    }
  }

  function openPromoteModal(id) {
    openModal(`
      <h2>🚀 Quản lý Hiển thị, Đẩy tin &amp; Nâng cấp VIP</h2>
      <form id="promoteListingForm" data-id="${id}" style="display:flex;flex-direction:column;gap:12px">
        <label>Chọn hành động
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
        <button type="submit" class="btn btn-gold">Thanh toán từ Ví &amp; Thực hiện</button>
      </form>
    `);
  }

  function openEkycModal() {
    openModal(`
      <h2>🪪 Xác thực danh tính Môi giới (eKYC CCCD)</h2>
      <p class="muted">Sau khi được Quản trị viên duyệt CCCD, tất cả tin đăng của bạn sẽ hiển thị huy hiệu <strong>✓ Tích Xanh Uy Tín</strong> giúp tăng 3x độ tin cậy của khách hàng.</p>
      <form id="ekycSubmitForm" style="display:flex;flex-direction:column;gap:12px">
        <label>Số CCCD gắn chip (12 chữ số)
          <input name="cccd" required pattern="[0-9]{12}" placeholder="Ví dụ: 001095001234" />
        </label>
        <label>Ghi chú chứng chỉ hành nghề môi giới (nếu có)
          <input name="note" placeholder="Mã chứng chỉ môi giới BĐS hoặc tên sàn giao dịch..." />
        </label>
        <button type="submit" class="btn btn-primary">Gửi hồ sơ duyệt eKYC</button>
      </form>
    `);
  }

  function openInvoiceModal(invoiceCode) {
    const tx = (cachedWallet?.transactions || []).find((t) => t.invoice_code === invoiceCode);
    if (!tx) return;
    openModal(`
      <div style="border:2px solid var(--primary);border-radius:14px;padding:22px">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border);padding-bottom:12px;margin-bottom:14px">
          <div>
            <h2 style="margin:0;color:var(--primary)">HÓA ĐƠN ĐIỆN TỬ HTB LAND</h2>
            <div class="muted">Mã hóa đơn: <strong class="mono">${esc(tx.invoice_code)}</strong></div>
          </div>
          <span class="tag tag-success">ĐÃ THANH TOÁN</span>
        </div>
        <p><strong>Khách hàng:</strong> ${esc(window.SafeLandState.user.full_name)} (${esc(window.SafeLandState.user.email)})</p>
        <p><strong>Nội dung:</strong> ${esc(tx.description)}</p>
        <p><strong>Phương thức:</strong> ${esc(tx.method)}</p>
        <p><strong>Thời gian:</strong> ${fmtDate(tx.created_at)}</p>
        ${tx.discount > 0 ? `<p><strong>Khuyến mãi (${esc(tx.promo_code)}):</strong> -${esc(fmtVnd(tx.discount))}</p>` : ''}
        <div style="font-size:1.3rem;font-weight:800;color:var(--primary);margin-top:12px">Tổng tiền: ${esc(fmtVnd(Math.abs(tx.amount)))}</div>
        <div style="margin-top:16px;display:flex;gap:8px">
          <button class="btn btn-primary btn-sm" id="btnPrintNow">🖨 In / Lưu PDF</button>
        </div>
      </div>
    `);
    document.getElementById('btnPrintNow').onclick = () => window.print();
  }

  return { render, setTab, openNewListingModal, openPromoteModal, openEkycModal, openInvoiceModal, renderDraftImagesPreview };
})();
