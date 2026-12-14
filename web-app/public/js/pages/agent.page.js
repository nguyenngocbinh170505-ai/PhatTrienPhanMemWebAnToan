'use strict';

window.AgentModule = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, apiFetch } = window.SafeLandAPI;
  let activeTab = 'upload';
  let cachedListings = [];
  let cachedLeads = [];
  let cachedDocs = [];
  let cachedWallet = { balance: 0, membership_plan: 'free', transactions: [], plans: [] };
  let cachedAnalytics = {
    summary: { total_listings: 0, approved_listings: 0, total_views: 0, total_phone_clicks: 0, total_leads: 0, conversion_rate: 0 },
    topListings: []
  };
  let uploadedFiles = [];

  function getProvincesList() {
    const locs = window.SafeLandState.meta.locations || [];
    return [...new Set(locs.map((l) => l.province))].sort((a, b) => a.localeCompare(b, 'vi'));
  }

  async function render(initialTab = null) {
    if (initialTab) activeTab = initialTab;
    const root = document.getElementById('agentPortalRoot');
    if (!root) return;
    const user = window.SafeLandState.user;

    if (!user || !user.permissions.includes('agent:listings')) {
      root.innerHTML = `
        <div class="agent-gate-card" data-lux="rise">
          <span class="chip-emerald">Kênh đăng tin xác thực eKYC</span>
          <h1 style="margin:14px 0 8px;font-size:1.85rem;font-weight:400">Đăng tin nhà đất và hồ sơ sổ đỏ</h1>
          <p class="muted" style="margin:0 0 22px">Dành cho môi giới và chủ nhà đã xác thực danh tính. Tệp ảnh tải lên được kiểm tra định dạng nhị phân thực tế và chuyển qua bộ phận đối chiếu pháp lý trước khi hiển thị.</p>
          <button type="button" class="btn btn-accent btn-lg" id="btnAgentLoginPrompt">
            <span>Đăng nhập kênh môi giới</span>
            <span class="btn-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>
          </button>
        </div>
      `;
      document.getElementById('btnAgentLoginPrompt').onclick = () => window.AppController.openAuthView('moigioi@safeland.vn', 'login');
      if (window.LuxuryMotion) window.LuxuryMotion.observe(root);
      return;
    }

    root.innerHTML = '<div class="card"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang tải kênh đăng tin, ví điện tử và hồ sơ sổ đỏ...</span></div></div>';
    try {
      const [lRes, ldRes, docRes, wRes, aRes] = await Promise.all([
        apiFetch('/api/agent/listings'),
        apiFetch('/api/agent/leads'),
        apiFetch('/api/documents/my').catch(() => ({ items: [] })),
        apiFetch('/api/agent/wallet').catch(() => ({ balance: user.wallet_balance || 0, membership_plan: user.membership_plan || 'free', transactions: [], plans: [] })),
        apiFetch('/api/agent/analytics').catch(() => ({ summary: { total_listings: 0, approved_listings: 0, total_views: 0, total_phone_clicks: 0, total_leads: 0, conversion_rate: 0 }, topListings: [] }))
      ]);
      cachedListings = lRes.items || [];
      cachedLeads = ldRes.items || [];
      cachedDocs = docRes.items || [];
      cachedWallet = wRes;
      cachedAnalytics = aRes;
      paintPortal(root, user);
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải dữ liệu môi giới: ${esc(e.message)}</div>`;
    }
  }

  function paintPortal(root, user) {
    const brokerCode = `BRK-${88400 + Number(user.id || 1)}-VN`;
    const s = cachedAnalytics.summary || {};
    const newLeadsCount = cachedLeads.filter((x) => x.status === 'new').length;
    const planLabel = String(user.membership_plan || 'free').toUpperCase();

    root.innerHTML = `
      <header class="agent-masthead" data-lux="rise">
        <div>
          <div class="catalog-kicker">Kênh đối tác xác thực eKYC</div>
          <h1>Kênh đăng tin và hồ sơ sổ đỏ</h1>
          <p class="muted" style="margin:0">Mọi tệp ảnh tải lên đều được kiểm tra Magic Bytes, xóa EXIF GPS và gắn quyền sở hữu chống IDOR.</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="tag tag-slate mono">Mã môi giới: ${esc(brokerCode)}</span>
          <span class="tag tag-slate">Gói: ${esc(planLabel)}</span>
          <span class="tag ${user.ekyc_status === 'verified' ? 'tag-verified' : user.ekyc_status === 'pending' ? 'tag-warn' : 'tag-danger'}">
            ${user.ekyc_status === 'verified' ? '✓ eKYC đã xác thực' : 'eKYC: ' + esc(user.ekyc_status)}
          </span>
          <button type="button" class="btn btn-outline btn-sm" data-action="agent-ekyc-modal">🪪 Xác thực eKYC</button>
        </div>
      </header>

      <div class="agent-kpi-grid" data-lux="rise">
        <div class="agent-kpi-card">
          <div class="agent-kpi-label">Số dư Ví điện tử</div>
          <div class="agent-kpi-val">${esc(fmtVnd(cachedWallet.balance))}</div>
          <div class="muted" style="font-size:0.78rem">Gói: ${esc(planLabel)}</div>
        </div>
        <div class="agent-kpi-card">
          <div class="agent-kpi-label">Tổng tin đăng</div>
          <div class="agent-kpi-val">${s.total_listings ?? cachedListings.length}</div>
          <div class="muted" style="font-size:0.78rem">${s.approved_listings || 0} tin đã duyệt</div>
        </div>
        <div class="agent-kpi-card">
          <div class="agent-kpi-label">Tổng lượt xem tin</div>
          <div class="agent-kpi-val">${s.total_views || 0}</div>
          <div class="muted" style="font-size:0.78rem">Hiển thị thực tế</div>
        </div>
        <div class="agent-kpi-card">
          <div class="agent-kpi-label">Lượt bấm xem SĐT</div>
          <div class="agent-kpi-val">${s.total_phone_clicks || 0}</div>
          <div class="muted" style="font-size:0.78rem">Chủ động liên hệ</div>
        </div>
        <div class="agent-kpi-card">
          <div class="agent-kpi-label">Khách hàng tiềm năng</div>
          <div class="agent-kpi-val">${s.total_leads ?? cachedLeads.length}</div>
          <div class="muted" style="font-size:0.78rem">Tỷ lệ chuyển đổi: ${s.conversion_rate || 0}%</div>
        </div>
      </div>

      <div class="agent-steps-rail" data-lux="rise">
        <div class="agent-step-item"><span class="agent-step-num">01</span><div><strong>Thông tin nhà đất</strong><span>Loại hình, địa chỉ 63 tỉnh thành &amp; giá minh bạch</span></div></div>
        <div class="agent-step-item"><span class="agent-step-num">02</span><div><strong>Ảnh thực tế &amp; Sổ đỏ</strong><span>Quét Magic Bytes, xóa EXIF &amp; đổi tên UUID</span></div></div>
        <div class="agent-step-item"><span class="agent-step-num">03</span><div><strong>Kiểm duyệt &amp; Mở lịch hẹn</strong><span>Chuyển kiểm duyệt viên đối chiếu trước khi đăng</span></div></div>
      </div>

      <div class="agent-tabs-bar">
        <button type="button" class="btn ${activeTab === 'upload' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="upload">Đăng tin mới</button>
        <button type="button" class="btn ${activeTab === 'listings' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="listings">Tin đăng của tôi (${cachedListings.length})</button>
        <button type="button" class="btn ${activeTab === 'leads' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="leads">Lịch hẹn &amp; Tư vấn (${cachedLeads.length}${newLeadsCount ? ` · ${newLeadsCount} mới` : ''})</button>
        <button type="button" class="btn ${activeTab === 'documents' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="documents">Hồ sơ Sổ đỏ bảo mật (${cachedDocs.length})</button>
        <button type="button" class="btn ${activeTab === 'wallet' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="wallet">Ví điện tử &amp; Hóa đơn</button>
        <button type="button" class="btn ${activeTab === 'analytics' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="analytics">Thống kê hiệu quả</button>
      </div>

      <div id="agentTabContent">${renderTabBody()}</div>
    `;
    bindUploadControl();
    if (window.LuxuryMotion) window.LuxuryMotion.observe(root);
  }

  function renderUploadedList() {
    if (!uploadedFiles.length) {
      return `
        <div class="audit-file-item" style="background:var(--bg-canvas)">
          <div style="font-size:0.8rem;color:var(--text-muted)">Chưa có tệp nào được tải lên. Hãy chọn ảnh BĐS (JPG/PNG/WebP) để hệ thống kiểm tra Magic Bytes &amp; đổi tên UUID tự động.</div>
        </div>
      `;
    }
    return uploadedFiles.map((f, idx) => `
      <div class="audit-file-item">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <div>
            <strong style="font-size:0.84rem">🖼 ${esc(f.name)}</strong>
            <div class="mono muted" style="font-size:0.72rem">${(f.size / 1024).toFixed(1)} KB • URL: ${esc(f.url)}</div>
          </div>
          <button type="button" class="btn-ghost-sm" data-action="agent-remove-upload" data-idx="${idx}">✕</button>
        </div>
        <div class="audit-chips">
          <span class="chip-emerald">✓ Kiểm tra Magic Bytes (Hợp lệ)</span>
          <span class="chip-emerald">✓ Đổi tên UUID &amp; Lưu an toàn</span>
          <span class="chip-emerald">✓ Đóng watermark tự động</span>
        </div>
      </div>
    `).join('');
  }

  function renderTabBody() {
    if (activeTab === 'upload') {
      const provinces = getProvincesList();
      return `
        <form id="newListingForm">
          <div class="agent-upload-grid">
            <!-- Left: Property Information -->
            <div class="card" style="display:flex;flex-direction:column;gap:14px">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <h3 style="margin:0">Thông tin Bất động sản</h3>
                <span class="muted" style="font-size:0.76rem">* Bắt buộc nhập</span>
              </div>

              <label>Tiêu đề tin đăng *
                <input name="title" required minlength="10" placeholder="VD: Căn hộ cao cấp 2PN view sông Sài Gòn, Sổ hồng riêng chính chủ" />
              </label>

              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">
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

              <div style="display:grid;grid-template-columns:1.2fr 1fr 0.8fr 0.8fr;gap:10px">
                <label>Giá niêm yết (VNĐ) *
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

              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">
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
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
                  <span style="font-size:0.8rem;font-weight:600;color:var(--text-body)">Mô tả chi tiết *</span>
                  <span class="chip-emerald">🛡 Tự động làm sạch HTML chống XSS</span>
                </div>
                <textarea name="description" rows="4" required placeholder="Nhập thông tin chi tiết về kết cấu, tiện ích xung quanh, tình trạng pháp lý..."></textarea>
                <div class="muted" style="font-size:0.74rem;margin-top:5px">ℹ Hệ thống tự động loại bỏ các thẻ &lt;script&gt;, thuộc tính sự kiện và mã độc DOM trước khi xuất bản.</div>
              </div>
            </div>

            <!-- Right: Media Auditor Magic-Byte Upload -->
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
                <h3 style="margin:0">Tải lên Ảnh nhà &amp; Hồ sơ Sổ đỏ</h3>
                <span class="tag tag-slate mono">media-auditor.js</span>
              </div>

              <label class="dropzone" for="agentImageInput">
                <strong style="color:var(--primary)">Chọn hoặc kéo thả ảnh nhà đất vào đây</strong>
                <div class="muted" style="font-size:0.84rem;margin-top:6px">Định dạng JPG, PNG, WebP (tối đa 5MB mỗi ảnh, tự kiểm tra chữ ký tệp thực tế)</div>
                <input type="file" id="agentImageInput" accept="image/jpeg,image/png,image/webp" multiple class="hidden" />
              </label>

              <div style="display:flex;justify-content:space-between;align-items:center;margin:16px 0 6px;font-size:0.8125rem;font-weight:600;color:var(--text-muted)">
                <span>Tệp đã kiểm định (${uploadedFiles.length})</span>
                <span style="color:var(--emerald-text)">Hợp lệ</span>
              </div>
              <div id="agentUploadedList">${renderUploadedList()}</div>
            </div>
          </div>

          <div class="anti-idor-bar">
            <div style="max-width:740px">
              <strong style="font-size:0.9375rem">Khóa quyền sở hữu tin đăng theo tài khoản</strong>
              <div class="muted" style="font-size:0.875rem;margin-top:4px">Tin đăng và hồ sơ tải lên chỉ được chỉnh sửa hoặc xóa bởi chính tài khoản đã gửi. Hệ thống từ chối mọi yêu cầu thay đổi mã tin từ tài khoản khác.</div>
            </div>
            <div style="display:flex;gap:10px">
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
      return `
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Mã tin &amp; Tiêu đề</th><th>Giá / Diện tích</th><th>Gói tin</th><th>Trạng thái bán</th><th>Kiểm duyệt</th><th>Hiệu quả</th><th>Thao tác</th></tr>
            </thead>
            <tbody>
              ${cachedListings.map((p) => `
                <tr>
                  <td>
                    <strong class="mono">${esc(p.code)}</strong> ${p.is_visible ? '' : '<span class="tag tag-warn">Đang ẩn</span>'}<br/>
                    <span>${esc(p.title)}</span>
                  </td>
                  <td><strong>${esc(fmtPrice(p.price, p.transaction_type))}</strong><br/><span class="muted">${p.area} m² • ${esc(p.province)}</span></td>
                  <td><span class="tag tag-slate">${esc((p.tier || 'standard').toUpperCase())}</span></td>
                  <td>
                    <select data-action="agent-sale-status" data-id="${p.id}" style="width:auto;height:32px;font-size:0.78rem">
                      <option value="available" ${p.sale_status === 'available' ? 'selected' : ''}>Đang giao dịch</option>
                      <option value="deposited" ${p.sale_status === 'deposited' ? 'selected' : ''}>Đã cọc</option>
                      <option value="sold" ${p.sale_status === 'sold' ? 'selected' : ''}>Đã hoàn tất</option>
                    </select>
                  </td>
                  <td><span class="tag ${p.moderation_status === 'approved' ? 'tag-success' : p.moderation_status === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(p.moderation_status.toUpperCase())}</span></td>
                  <td class="mono tabular" style="font-size:0.78rem">👁 ${p.views_count || 0} · 📞 ${p.phone_clicks || 0} · ♥ ${p.saves_count || 0}</td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      <button type="button" class="btn btn-outline btn-sm" data-action="open-detail" data-id="${p.id}">Xem</button>
                      <button type="button" class="btn btn-accent btn-sm" data-action="agent-promote-modal" data-id="${p.id}">🚀 Đẩy / VIP</button>
                      <button type="button" class="btn btn-outline btn-sm" data-action="agent-toggle-vis" data-id="${p.id}" data-vis="${p.is_visible ? '0' : '1'}">${p.is_visible ? 'Ẩn' : 'Hiện'}</button>
                      <button type="button" class="btn btn-danger-soft btn-sm" data-action="agent-delete-listing" data-id="${p.id}">Xóa</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'documents') {
      const catLabels = { so_do: 'Sổ đỏ / Sổ hồng', hop_dong: 'Hợp đồng mua bán', ekyc: 'Hồ sơ eKYC' };
      return `
        <div class="card" style="margin-bottom:20px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">
            <div>
              <h3 style="margin:0">Kho hồ sơ Sổ đỏ &amp; Pháp lý bảo mật (Chống IDOR)</h3>
              <p class="muted" style="margin:4px 0 0;font-size:0.875rem">Tệp được lưu ngoài thư mục public (<code>storage/verified/documents/</code>), kiểm tra Magic Bytes, băm SHA-256 và chỉ chủ sở hữu hoặc Admin được phép tải.</p>
            </div>
            <span class="chip-emerald">🛡 Lưu ngoài public/ · Anti-IDOR</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:12px;align-items:end">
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
            <label class="btn btn-accent btn-sm" style="cursor:pointer;margin-bottom:2px">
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
                  <td><strong>${esc(d.original_name)}</strong><br/><span class="mono muted" style="font-size:0.75rem">${esc(d.uuid_name)}</span></td>
                  <td><span class="tag tag-slate">${esc(catLabels[d.doc_category] || d.doc_category)}</span></td>
                  <td class="tabular">${(Number(d.size_bytes || 0) / 1024).toFixed(1)} KB</td>
                  <td class="mono muted" style="font-size:0.75rem">${esc((d.sha256_hash || '').slice(0, 20))}…</td>
                  <td><span class="tag tag-success">${esc((d.scan_status || 'verified').toUpperCase())}</span></td>
                  <td><a class="btn btn-outline btn-sm" href="/api/documents/${d.id}/download" target="_blank" rel="noopener">Tải qua API quyền</a></td>
                </tr>
              `).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">Chưa có hồ sơ pháp lý nào được tải lên. Hãy chọn tệp PDF hoặc ảnh Sổ đỏ để kiểm chứng lưu trữ ngoài public/.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'wallet') {
      const user = window.SafeLandState.user || {};
      return `
        <div class="detail-layout" style="margin-top:0;margin-bottom:22px;align-items:start">
          <div class="card">
            <h3 style="margin-top:0">Nạp tiền vào Ví BĐS An Toàn (VietQR / MoMo / Thẻ)</h3>
            <form id="walletDepositForm" style="display:flex;flex-direction:column;gap:12px">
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
              <div style="display:flex;align-items:center;gap:14px;background:var(--bg-canvas);padding:12px;border-radius:6px;border:1px solid var(--border)">
                <div style="width:68px;height:68px;background:#fff;border:1px solid var(--accent);border-radius:4px;display:grid;place-items:center;font-weight:700;font-size:0.72rem;text-align:center;flex-shrink:0">VIETQR<br/>24/7</div>
                <div class="muted" style="font-size:0.84rem">
                  Ngân hàng: <strong>Vietcombank — BĐS An Toàn</strong><br/>
                  STK: <span class="mono">00110088996688</span><br/>
                  Nội dung: <span class="mono">NAPVI ${esc(user.email || '')}</span>
                </div>
              </div>
              <button type="submit" class="btn btn-accent">Xác nhận nạp tiền ngay</button>
            </form>
          </div>

          <div class="card">
            <h3 style="margin-top:0">Gói Hội Viên Môi Giới Pro</h3>
            <p class="muted">Giảm ngay <strong>20%</strong> chi phí nâng cấp Tin VIP / Tin Nổi Bật, ưu tiên duyệt eKYC Tích Xanh và tăng thứ hạng hiển thị.</p>
            <div style="font-family:var(--font-display);font-size:1.55rem;font-weight:500;color:var(--accent);margin:12px 0">1.500.000 VNĐ / 30 ngày</div>
            <button type="button" class="btn btn-primary" data-action="agent-buy-pro">Nâng cấp Hội viên Pro ngay</button>
            <div class="muted" style="margin-top:12px;font-size:0.82rem">Gợi ý mã khuyến mãi khi đẩy tin: <span class="mono">SAFELAND20</span> (-20%), <span class="mono">VIPNEW50</span> (-50%).</div>
          </div>
        </div>

        <h3 style="margin:0 0 12px">Lịch sử giao dịch &amp; Xuất hóa đơn</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Mã hóa đơn</th><th>Loại</th><th>Phương thức</th><th>Số tiền</th><th>Mô tả</th><th>Thời gian</th><th>Hóa đơn</th></tr></thead>
            <tbody>
              ${(cachedWallet.transactions || []).length ? (cachedWallet.transactions || []).map((t) => `
                <tr>
                  <td class="mono"><strong>${esc(t.invoice_code)}</strong></td>
                  <td><span class="tag ${t.amount >= 0 ? 'tag-success' : 'tag-slate'}">${esc(String(t.type || '').toUpperCase())}</span></td>
                  <td>${esc(t.method)}</td>
                  <td style="font-weight:700;color:${t.amount >= 0 ? 'var(--emerald-text)' : 'var(--danger)'}">${t.amount >= 0 ? '+' : ''}${esc(fmtVnd(t.amount))}</td>
                  <td>${esc(t.description)} ${t.promo_code ? `<span class="tag tag-verified">${esc(t.promo_code)}</span>` : ''}</td>
                  <td class="muted">${fmtDate(t.created_at)}</td>
                  <td><button type="button" class="btn btn-outline btn-sm" data-action="agent-print-invoice" data-inv="${esc(t.invoice_code)}">🧾 Xuất HĐ</button></td>
                </tr>
              `).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">Chưa có giao dịch ví nào.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'analytics') {
      const top = cachedAnalytics.topListings || [];
      const maxViews = Math.max(...top.map((x) => x.views_count || 0), 1);
      return `
        <div class="card">
          <h3 style="margin-top:0">Báo cáo hiệu quả từng tin đăng (Lượt xem · Bấm SĐT · Lưu tin)</h3>
          ${top.length ? top.map((item) => {
            const pct = Math.max(6, Math.round(((item.views_count || 0) / maxViews) * 100));
            return `
              <div style="margin-bottom:16px">
                <div style="display:flex;justify-content:space-between;gap:10px;font-size:0.88rem;margin-bottom:6px;flex-wrap:wrap">
                  <strong>#${esc(item.code)} — ${esc(item.title.slice(0, 66))}</strong>
                  <span class="mono">👁 ${item.views_count || 0} | 📞 ${item.phone_clicks || 0} | ♥ ${item.saves_count || 0}</span>
                </div>
                <div class="agent-bar-track">
                  <div class="agent-bar-fill" style="width:${pct}%"></div>
                </div>
              </div>
            `;
          }).join('') : '<p class="muted">Chưa có dữ liệu hiệu quả tin đăng.</p>'}
        </div>
      `;
    }

    return `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Khách hàng</th><th>BĐS quan tâm</th><th>Lịch hẹn &amp; Ghi chú</th><th>Trạng thái</th><th>Hội thoại &amp; Gọi</th></tr></thead>
          <tbody>
            ${cachedLeads.length ? cachedLeads.map((l) => `
              <tr>
                <td><strong>${esc(l.customer_name)}</strong><br/><span class="mono muted">${esc(l.customer_phone)}</span></td>
                <td><strong class="mono">${esc(l.property_code)}</strong><br/><span class="muted">${esc(l.property_title.slice(0, 48))}</span></td>
                <td>
                  ${l.appointment_date ? `<span class="tag tag-teal">📅 ${esc(l.appointment_date)} ${esc(l.appointment_time || '')}</span><br/>` : ''}
                  <span style="font-size:0.82rem">${esc(l.message || 'Yêu cầu tư vấn')}</span>
                </td>
                <td>
                  <select data-action="agent-lead-status" data-id="${l.id}" style="width:auto;height:32px;font-size:0.78rem">
                    ${['new', 'contacted', 'viewed', 'closed', 'cancelled'].map((st) => `<option value="${st}" ${l.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap">
                    <button type="button" class="btn btn-primary btn-sm" data-action="open-lead-chat" data-id="${l.id}">💬 Nhắn tin</button>
                    <button type="button" class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(l.customer_phone)}" data-name="${esc(l.customer_name)}">📞 Gọi khách</button>
                  </div>
                </td>
              </tr>
            `).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">Chưa có lịch hẹn xem nhà hay hội thoại nào.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  function openPromoteModal(id) {
    openModal(`
      <h3 style="margin-top:0">🚀 Đẩy tin &amp; Nâng cấp Gói hiển thị VIP</h3>
      <form id="promoteListingForm" data-id="${id}" style="display:flex;flex-direction:column;gap:12px">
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
      <h3 style="margin-top:0">🪪 Xác thực danh tính Môi giới (eKYC CCCD)</h3>
      <p class="muted" style="font-size:0.88rem">Sau khi được Quản trị viên duyệt CCCD, các tin đăng của bạn sẽ hiển thị dấu xác thực uy tín eKYC.</p>
      <form id="ekycSubmitForm" style="display:flex;flex-direction:column;gap:12px">
        <label>Số CCCD gắn chip (12 chữ số) *
          <input name="cccd" required pattern="[0-9]{12}" maxlength="12" placeholder="Ví dụ: 001095001234" />
        </label>
        <label>Ghi chú chứng chỉ hành nghề môi giới
          <input name="note" placeholder="Mã chứng chỉ môi giới BĐS hoặc sàn giao dịch..." />
        </label>
        <button type="submit" class="btn btn-accent btn-sm" style="align-self:flex-start">Gửi hồ sơ duyệt eKYC</button>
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
            <h3 style="margin:0;color:var(--primary)">HÓA ĐƠN ĐIỆN TỬ BĐS AN TOÀN</h3>
            <div class="muted" style="font-size:0.84rem">Mã hóa đơn: <strong class="mono">${esc(tx.invoice_code)}</strong></div>
          </div>
          <span class="tag tag-success">ĐÃ THANH TOÁN</span>
        </div>
        <p><strong>Khách hàng:</strong> ${esc(user.full_name || '')} (${esc(user.email || '')})</p>
        <p><strong>Nội dung:</strong> ${esc(tx.description)}</p>
        <p><strong>Phương thức:</strong> ${esc(tx.method)}</p>
        <p><strong>Thời gian:</strong> ${fmtDate(tx.created_at)}</p>
        ${tx.discount > 0 ? `<p><strong>Khuyến mãi (${esc(tx.promo_code)}):</strong> -${esc(fmtVnd(tx.discount))}</p>` : ''}
        <div style="font-family:var(--font-display);font-size:1.35rem;font-weight:500;color:var(--accent);margin-top:12px">Tổng tiền: ${esc(fmtVnd(Math.abs(tx.amount)))}</div>
        <div style="margin-top:16px">
          <button type="button" class="btn btn-primary btn-sm" id="btnPrintNow">🖨 In / Lưu PDF</button>
        </div>
      </div>
    `);
    const printBtn = document.getElementById('btnPrintNow');
    if (printBtn) printBtn.onclick = () => window.print();
  }

  function bindUploadControl() {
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
          showToast(`✗ Từ chối hồ sơ ${file.name}: ${err.message}`, 'error');
        } finally {
          docInp.value = '';
        }
      };
    }

    const inp = document.getElementById('agentImageInput');
    if (!inp) return;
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
          showToast(`✗ Từ chối tệp ${file.name}: ${err.message}`, 'error');
        }
      }
      const listEl = document.getElementById('agentUploadedList');
      if (listEl) listEl.innerHTML = renderUploadedList();
      inp.value = '';
    };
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
    activeTab = tab;
    const user = window.SafeLandState.user;
    if (user) paintPortal(document.getElementById('agentPortalRoot'), user);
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
