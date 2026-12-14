'use strict';

window.AgentModule = (function () {
  const { esc, fmtPrice, fmtDate, showToast, apiFetch } = window.SafeLandAPI;
  let activeTab = 'upload';
  let cachedListings = [];
  let cachedLeads = [];
  let cachedDocs = [];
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

    root.innerHTML = '<div class="card"><div class="ui-loading-row"><span class="ui-loader" aria-hidden="true"></span><span>Đang tải kênh đăng tin và hồ sơ sổ đỏ...</span></div></div>';
    try {
      const [lRes, ldRes, docRes] = await Promise.all([
        apiFetch('/api/agent/listings'),
        apiFetch('/api/agent/leads'),
        apiFetch('/api/documents/my').catch(() => ({ items: [] }))
      ]);
      cachedListings = lRes.items || [];
      cachedLeads = ldRes.items || [];
      cachedDocs = docRes.items || [];
      paintPortal(root, user);
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải dữ liệu môi giới: ${esc(e.message)}</div>`;
    }
  }

  function paintPortal(root, user) {
    const brokerCode = `BRK-${88400 + Number(user.id || 1)}-VN`;
    root.innerHTML = `
      <header class="agent-masthead" data-lux="rise">
        <div>
          <div class="catalog-kicker">Kênh đối tác xác thực eKYC</div>
          <h1>Kênh đăng tin và hồ sơ sổ đỏ</h1>
          <p class="muted" style="margin:0">Mọi tệp ảnh tải lên đều được kiểm tra Magic Bytes, xóa EXIF GPS và gắn quyền sở hữu chống IDOR.</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="tag tag-slate mono">Mã môi giới: ${esc(brokerCode)}</span>
          <span class="tag ${user.ekyc_status === 'verified' ? 'tag-verified' : 'tag-warn'}">
            ${user.ekyc_status === 'verified' ? 'eKYC đã xác thực' : 'eKYC: ' + esc(user.ekyc_status)}
          </span>
        </div>
      </header>

      <div class="agent-steps-rail" data-lux="rise">
        <div class="agent-step-item"><span class="agent-step-num">01</span><div><strong>Thông tin nhà đất</strong><span>Loại hình, địa chỉ 63 tỉnh thành &amp; giá minh bạch</span></div></div>
        <div class="agent-step-item"><span class="agent-step-num">02</span><div><strong>Ảnh thực tế &amp; Sổ đỏ</strong><span>Quét Magic Bytes, xóa EXIF &amp; đổi tên UUID</span></div></div>
        <div class="agent-step-item"><span class="agent-step-num">03</span><div><strong>Kiểm duyệt &amp; Mở lịch hẹn</strong><span>Chuyển kiểm duyệt viên đối chiếu trước khi đăng</span></div></div>
      </div>

      <div class="agent-tabs-bar">
        <button type="button" class="btn ${activeTab === 'upload' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="upload">Đăng tin mới</button>
        <button type="button" class="btn ${activeTab === 'listings' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="listings">Tin đăng của tôi (${cachedListings.length})</button>
        <button type="button" class="btn ${activeTab === 'leads' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="leads">Lịch hẹn xem nhà (${cachedLeads.length})</button>
        <button type="button" class="btn ${activeTab === 'documents' ? 'btn-primary' : 'btn-outline'} btn-sm" data-action="agent-tab" data-tab="documents">Hồ sơ Sổ đỏ bảo mật (${cachedDocs.length})</button>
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
              <tr><th>Mã tin &amp; Tiêu đề</th><th>Giá / Diện tích</th><th>Trạng thái bán</th><th>Kiểm duyệt</th><th>Lượt xem</th><th>Thao tác</th></tr>
            </thead>
            <tbody>
              ${cachedListings.map((p) => `
                <tr>
                  <td>
                    <strong class="mono">${esc(p.code)}</strong><br/>
                    <span>${esc(p.title)}</span>
                  </td>
                  <td><strong>${esc(fmtPrice(p.price, p.transaction_type))}</strong><br/><span class="muted">${p.area} m² • ${esc(p.province)}</span></td>
                  <td>
                    <select data-action="agent-sale-status" data-id="${p.id}" style="width:auto;height:32px;font-size:0.78rem">
                      <option value="available" ${p.sale_status === 'available' ? 'selected' : ''}>Đang giao dịch</option>
                      <option value="deposited" ${p.sale_status === 'deposited' ? 'selected' : ''}>Đã cọc</option>
                      <option value="sold" ${p.sale_status === 'sold' ? 'selected' : ''}>Đã hoàn tất</option>
                    </select>
                  </td>
                  <td><span class="tag ${p.moderation_status === 'approved' ? 'tag-success' : p.moderation_status === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(p.moderation_status.toUpperCase())}</span></td>
                  <td class="tabular">${p.views_count}</td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      <button class="btn btn-outline btn-sm" data-action="open-detail" data-id="${p.id}">Xem</button>
                      <button class="btn btn-outline btn-sm" data-action="agent-push-listing" data-id="${p.id}">Đẩy tin</button>
                      <button class="btn btn-danger-soft btn-sm" data-action="agent-delete-listing" data-id="${p.id}">Xóa</button>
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

    return `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Khách hàng</th><th>BĐS quan tâm</th><th>Lịch hẹn &amp; Ghi chú</th><th>Trạng thái</th><th>Hội thoại</th></tr></thead>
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
                    ${['new', 'contacted', 'viewed', 'closed', 'cancelled'].map((s) => `<option value="${s}" ${l.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </td>
                <td><button class="btn btn-outline btn-sm" data-action="open-lead-chat" data-id="${l.id}">💬 Nhắn tin</button></td>
              </tr>
            `).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">Chưa có lịch hẹn xem nhà nào.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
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

  return { render, setTab, removeUploaded, removeUpload: removeUploaded, getUploadedUrls, clearUploads };
})();

window.AgentPage = window.AgentModule;
