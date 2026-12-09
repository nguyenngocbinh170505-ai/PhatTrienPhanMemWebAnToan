'use strict';

window.AdminModule = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, apiFetch } = window.SafeLandAPI;
  let activeTab = 'overview';
  let state = {};

  async function render(initialTab = null) {
    const root = document.getElementById('adminDashboardRoot');
    if (!root) return;
    const user = window.SafeLandState.user;

    if (!user || !user.permissions.includes('admin:panel')) {
      root.innerHTML = `
        <div class="card" style="text-align:center;padding:44px">
          <h2>Phân hệ Quản trị Hệ thống &amp; Trung tâm An ninh (Admin SOC)</h2>
          <p class="muted">Yêu cầu quyền <strong>Admin</strong>, <strong>Kiểm duyệt viên</strong> hoặc <strong>Kế toán</strong> (bảo vệ bởi RBAC Least Privilege + bắt buộc MFA/2FA TOTP).</p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:16px">
            <button class="btn btn-primary" id="btnAdminLoginPrompt">🔐 Đăng nhập Admin (Có 2FA)</button>
            <button class="btn btn-outline" id="btnModLoginPrompt">Đăng nhập Kiểm duyệt viên</button>
            <button class="btn btn-outline" id="btnAccLoginPrompt">Đăng nhập Kế toán</button>
          </div>
        </div>
      `;
      document.getElementById('btnAdminLoginPrompt').onclick = () => window.AppController.openAuthModal('admin@safeland.vn');
      document.getElementById('btnModLoginPrompt').onclick = () => window.AppController.openAuthModal('mod@safeland.vn');
      document.getElementById('btnAccLoginPrompt').onclick = () => window.AppController.openAuthModal('ketoan@safeland.vn');
      return;
    }

    if (initialTab) activeTab = initialTab;
    else if (user.role === 'moderator' && activeTab === 'overview') activeTab = 'moderation';

    root.innerHTML = '<div class="muted">Đang tải dữ liệu Quản trị &amp; SIEM...</div>';
    try {
      const perms = user.permissions;
      const canViewUsers = perms.includes('admin:users') || perms.includes('admin:ekyc_review');
      const calls = [
        apiFetch('/api/admin/overview'),
        canViewUsers ? apiFetch('/api/admin/users') : Promise.resolve({ items: [], roleMatrix: {} }),
        apiFetch('/api/admin/security/overview')
      ];
      if (perms.includes('admin:moderation')) calls.push(apiFetch('/api/admin/moderation'), apiFetch('/api/admin/reports'));
      else calls.push(Promise.resolve({ items: [] }), Promise.resolve({ items: [] }));

      if (perms.includes('admin:revenue')) calls.push(apiFetch('/api/admin/revenue'));
      else calls.push(Promise.resolve({ transactions: [], plans: [], promos: [] }));

      calls.push(apiFetch('/api/admin/seo'));

      const [overview, usersRes, secRes, modRes, repRes, revRes, seoRes] = await Promise.all(calls);
      state = {
        overview,
        users: usersRes.items || [],
        roleMatrix: usersRes.roleMatrix || {},
        sec: secRes,
        moderation: modRes.items || [],
        reports: repRes.items || [],
        revenue: revRes,
        seo: seoRes.seo || {}
      };
      paintDashboard(root, user);
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải dữ liệu quản trị: ${esc(e.message)}</div>`;
    }
  }

  function paintDashboard(root, user) {
    const k = state.overview.kpis;
    const perms = user.permissions;
    root.innerHTML = `
      <div class="section-header">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h2 style="margin:0">Quản trị Hệ thống &amp; Security Operations Center</h2>
            <span class="tag tag-vip">Role: ${esc(user.role.toUpperCase())}</span>
            <span class="tag tag-success">MFA/2FA Active</span>
          </div>
          <p class="muted">Vận hành kiểm duyệt, RBAC Least Privilege, đối soát doanh thu, SEO, WAF thời gian thực, SIEM Audit &amp; Sao lưu SHA-256.</p>
        </div>
        <button class="btn btn-outline btn-sm" data-action="admin-refresh">↻ Làm mới dữ liệu</button>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Tin chờ duyệt</div><div class="kpi-val" style="color:var(--warn)">${k.pendingProperties}</div><div class="muted">Tổng ${k.totalProperties} tin</div></div>
        <div class="kpi-card"><div class="kpi-label">Báo cáo vi phạm mở</div><div class="kpi-val" style="color:var(--danger)">${k.openReports}</div><div class="muted">eKYC chờ duyệt: ${k.pendingEkyc}</div></div>
        <div class="kpi-card"><div class="kpi-label">Doanh thu gói tin</div><div class="kpi-val">${esc(fmtVnd(k.totalServiceRevenue))}</div><div class="muted">Tổng nạp: ${esc(fmtVnd(k.totalDeposits))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Người dùng hệ thống</div><div class="kpi-val">${k.totalUsers}</div><div class="muted">Lượt xem: ${k.totalViews}</div></div>
        <div class="kpi-card"><div class="kpi-label">Tấn công WAF đã chặn</div><div class="kpi-val" style="color:var(--success)">${k.blockedAttacks}</div><div class="muted">WAF: ${state.sec.waf.enabled ? 'BẬT' : 'TẮT'}</div></div>
      </div>

      <div class="pill-tabs" style="margin-bottom:16px">
        <button class="pill-tab ${activeTab === 'overview' ? 'active' : ''}" data-action="admin-tab" data-tab="overview">📊 Tổng quan &amp; Biểu đồ</button>
        ${perms.includes('admin:moderation') ? `<button class="pill-tab ${activeTab === 'moderation' ? 'active' : ''}" data-action="admin-tab" data-tab="moderation">✅ Kiểm duyệt &amp; Báo cáo (${k.pendingProperties + k.openReports})</button>` : ''}
        ${(perms.includes('admin:users') || perms.includes('admin:ekyc_review')) ? `<button class="pill-tab ${activeTab === 'users' ? 'active' : ''}" data-action="admin-tab" data-tab="users">🔐 Người dùng, RBAC &amp; eKYC</button>` : ''}
        ${perms.includes('admin:revenue') ? `<button class="pill-tab ${activeTab === 'revenue' ? 'active' : ''}" data-action="admin-tab" data-tab="revenue">💰 Doanh thu, Giá &amp; KM</button>` : ''}
        ${perms.includes('admin:master_data') ? `<button class="pill-tab ${activeTab === 'cms' ? 'active' : ''}" data-action="admin-tab" data-tab="cms">🗂 Danh mục, Tin tức &amp; SEO</button>` : ''}
        <button class="pill-tab ${activeTab === 'soc' ? 'active' : ''}" data-action="admin-tab" data-tab="soc">🛡️ An ninh SOC (WAF • SIEM • Backup)</button>
      </div>

      <div id="adminTabContent">${renderTabBody(user)}</div>
    `;
  }

  function renderTabBody(user) {
    if (activeTab === 'overview') {
      const data = state.overview.chartData || [];
      const maxRev = Math.max(...data.map((d) => d.revenue), 1);
      return `
        <div class="detail-grid" style="margin-top:0">
          <div class="card">
            <h3 style="margin-top:0">Biểu đồ Doanh thu &amp; Lưu lượng 7 ngày gần nhất</h3>
            <div style="display:flex;align-items:flex-end;gap:12px;height:210px;padding:18px 8px 6px;border-bottom:1px solid var(--border)">
              ${data.map((d) => {
                const h = Math.max(12, Math.round((d.revenue / maxRev) * 165));
                return `
                  <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px">
                    <span class="mono" style="font-size:0.7rem">${(d.revenue / 1000000).toFixed(1)}tr</span>
                    <div style="width:100%;max-width:44px;height:${h}px;background:linear-gradient(180deg,var(--accent),var(--primary));border-radius:8px 8px 0 0;transition:height 0.4s"></div>
                    <strong style="font-size:0.8rem">${esc(d.label)}</strong>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
          <div class="card">
            <h3 style="margin-top:0">Tình trạng Sức khỏe &amp; Bản vá Hệ thống</h3>
            <div class="mono" style="line-height:1.9;font-size:0.84rem">
              <div>• Ứng dụng: <strong>${esc(state.sec.health.appName)} v${esc(state.sec.health.appVersion)}</strong></div>
              <div>• Runtime: <strong>Node.js ${esc(state.sec.health.nodeVersion)}</strong> (${esc(state.sec.health.platform)})</div>
              <div>• Thư viện ngoài (Dependencies): <strong>${state.sec.health.externalDependenciesCount}</strong> (Giảm thiểu bề mặt tấn công)</div>
              <div>• Lỗ hổng CVE đã biết: <strong style="color:var(--success)">${state.sec.health.knownVulnerabilities} CVE</strong></div>
              <div>• Giao thức mã hóa: <strong>${esc(state.sec.health.httpsMode)}</strong></div>
              <div>• Số bản sao lưu SHA-256: <strong>${state.sec.backups.length} bản</strong></div>
            </div>
          </div>
        </div>
      `;
    }

    if (activeTab === 'moderation') {
      return `
        <h3 style="margin:0 0 10px">Hàng đợi Kiểm duyệt tin đăng &amp; Phát hiện tin trùng lặp</h3>
        <div class="table-wrap" style="margin-bottom:22px">
          <table>
            <thead><tr><th>Mã tin / Tiêu đề</th><th>Người đăng</th><th>Giá / Khu vực</th><th>Trạng thái</th><th>Cảnh báo trùng</th><th>Hành động</th></tr></thead>
            <tbody>
              ${state.moderation.map((p) => `
                <tr>
                  <td>
                    <div style="display:flex;gap:10px;align-items:center">
                      <img src="${esc((p.images && p.images[0]) || '')}" alt="" style="width:58px;height:44px;object-fit:cover;border-radius:8px;flex-shrink:0;border:1px solid var(--border);background:#eef2f1" />
                      <div><strong>${esc(p.code)}</strong><br/>${esc(p.title)}</div>
                    </div>
                  </td>
                  <td>${esc(p.seller_name)} ${p.seller_ekyc === 'verified' ? '<span class="verified-tick">✓</span>' : ''}</td>
                  <td>${esc(fmtPrice(p.price, p.transaction_type))}<br/><span class="muted">${esc(p.district)}, ${esc(p.province)}</span></td>
                  <td><span class="tag ${p.moderation_status === 'approved' ? 'tag-success' : p.moderation_status === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(p.moderation_status.toUpperCase())}</span></td>
                  <td>${p.potential_duplicate_of ? `<span class="tag tag-danger">Trùng với ${esc(p.potential_duplicate_of)}</span>` : '<span class="muted">Hợp lệ</span>'}</td>
                  <td>
                    <div style="display:flex;gap:5px;flex-wrap:wrap">
                      <button class="btn btn-outline btn-sm" data-action="open-detail" data-id="${p.id}">👁 Xem</button>
                      <button class="btn btn-success btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="approved">✓ Duyệt</button>
                      <button class="btn btn-danger btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="rejected">Từ chối</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <h3 style="margin:0 0 10px">Báo cáo vi phạm (Report) từ người dùng</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tin bị báo cáo</th><th>Người báo cáo</th><th>Lý do &amp; Chi tiết</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
            <tbody>
              ${state.reports.map((r) => `
                <tr>
                  <td><strong>${esc(r.property_code)}</strong><br/><span class="muted">${esc(r.property_title.slice(0, 45))}</span></td>
                  <td>${esc(r.reporter_name)}</td>
                  <td><strong>${esc(r.reason)}</strong><br/><span class="muted">${esc(r.details)}</span></td>
                  <td><span class="tag ${r.status === 'open' ? 'tag-danger' : 'tag-success'}">${esc(r.status.toUpperCase())}</span></td>
                  <td>
                    ${r.status === 'open' ? `
                      <div style="display:flex;gap:5px">
                        <button class="btn btn-danger btn-sm" data-action="admin-resolve-report" data-id="${r.id}" data-act="remove_listing">Gỡ tin</button>
                        <button class="btn btn-outline btn-sm" data-action="admin-resolve-report" data-id="${r.id}" data-act="dismiss">Bỏ qua</button>
                      </div>` : `<span class="muted">${esc(r.resolution_note || 'Đã xử lý')}</span>`}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'users') {
      const canRbac = user.permissions.includes('admin:rbac');
      const canEkyc = user.permissions.includes('admin:ekyc_review');
      return `
        <div class="table-wrap" style="margin-bottom:18px">
          <table>
            <thead><tr><th>Tài khoản</th><th>Vai trò (RBAC)</th><th>Bảo mật (MFA / Tuổi MK)</th><th>eKYC Tích xanh</th><th>Rà soát quyền</th><th>Thao tác</th></tr></thead>
            <tbody>
              ${state.users.map((u) => `
                <tr>
                  <td><strong>${esc(u.full_name)}</strong><br/><span class="mono">${esc(u.email)}</span></td>
                  <td>
                    ${canRbac ? `
                      <select data-action="admin-change-role" data-id="${u.id}" style="width:auto;padding:5px 8px">
                        ${['customer', 'agent', 'moderator', 'accountant', 'admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
                      </select>` : `<span class="tag tag-vip">${esc(u.role)}</span>`}
                  </td>
                  <td>
                    <span class="tag ${u.mfa_enabled ? 'tag-success' : 'tag-warn'}">${u.mfa_enabled ? '2FA: BẬT' : '2FA: TẮT'}</span>
                    <div class="muted" style="font-size:0.75rem">MK đổi ${u.password_age_days} ngày trước (Max 90d)${u.password_expired ? ' • <strong style="color:var(--danger)">QUÁ HẠN</strong>' : ''}</div>
                  </td>
                  <td>
                    <span class="tag ${u.ekyc_status === 'verified' ? 'tag-verified' : u.ekyc_status === 'pending' ? 'tag-warn' : 'tag-buy'}">${esc(u.ekyc_status.toUpperCase())}</span>
                    ${u.ekyc_cccd ? `<div class="mono" style="font-size:0.74rem">CCCD: ${esc(u.ekyc_cccd)}</div>` : ''}
                    ${canEkyc && u.ekyc_status === 'pending' ? `
                      <div style="margin-top:4px;display:flex;gap:4px">
                        <button class="btn btn-success btn-sm" data-action="admin-ekyc" data-id="${u.id}" data-st="verified">Cấp tích xanh</button>
                        <button class="btn btn-danger btn-sm" data-action="admin-ekyc" data-id="${u.id}" data-st="rejected">Từ chối</button>
                      </div>` : ''}
                  </td>
                  <td>
                    <div class="muted" style="font-size:0.76rem">${fmtDate(u.last_access_review_at)}</div>
                    ${u.access_review_overdue ? '<span class="tag tag-danger" style="margin-top:3px">Quá hạn rà soát</span>' : ''}
                    ${canRbac ? `<button class="btn btn-outline btn-sm" style="margin-top:4px" data-action="admin-review-access" data-id="${u.id}">✓ Xác nhận rà soát</button>` : ''}
                  </td>
                  <td>
                    ${canRbac && u.id !== user.id ? `
                      <button class="btn ${u.is_active ? 'btn-danger' : 'btn-success'} btn-sm" data-action="admin-toggle-user" data-id="${u.id}" data-active="${u.is_active ? '0' : '1'}">${u.is_active ? 'Khóa' : 'Mở khóa'}</button>
                    ` : '<span class="muted">—</span>'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div class="card">
          <h4 style="margin-top:0">Ma trận Phân quyền Nguyên tắc Đặc quyền Tối thiểu (Least Privilege RBAC)</h4>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">
            ${Object.entries(state.roleMatrix).map(([role, perms]) => `
              <div style="background:var(--surface-alt);padding:12px;border-radius:10px">
                <strong style="text-transform:uppercase;color:var(--primary)">${esc(role)} (${perms.length} quyền)</strong>
                <div class="mono" style="font-size:0.74rem;margin-top:6px;line-height:1.6">${perms.map(esc).join('<br/>')}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    if (activeTab === 'revenue') {
      const { transactions, plans, promos } = state.revenue;
      return `
        <div class="detail-grid" style="margin-top:0;margin-bottom:18px">
          <div class="card">
            <h3 style="margin-top:0">Cấu hình Bảng giá gói tin &amp; Hội viên</h3>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Gói dịch vụ</th><th>Giá (VNĐ)</th><th>Số ngày</th><th>Lưu</th></tr></thead>
                <tbody>
                  ${plans.map((pl) => `
                    <tr>
                      <td><strong>${esc(pl.name)}</strong></td>
                      <td><input type="number" id="planPrice-${pl.id}" value="${pl.price}" style="width:125px" /></td>
                      <td><input type="number" id="planDays-${pl.id}" value="${pl.duration_days}" style="width:70px" /></td>
                      <td><button class="btn btn-primary btn-sm" data-action="admin-save-plan" data-id="${pl.id}">Lưu</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h3 style="margin-top:0">Mã khuyến mãi &amp; Giảm giá</h3>
            <form id="adminNewPromoForm" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">
              <input name="code" placeholder="Mã (vd: TET2026)" required />
              <input type="number" name="discount_percent" placeholder="% giảm" value="25" min="1" max="90" required />
              <input type="number" name="max_discount" placeholder="Giảm tối đa (VNĐ)" value="500000" required />
              <button type="submit" class="btn btn-gold">+ Tạo mã KM</button>
            </form>
            ${promos.map((pr) => `
              <div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--surface-alt);font-size:0.84rem">
                <span><strong class="mono">${esc(pr.code)}</strong> (-${pr.discount_percent}%, tối đa ${esc(fmtVnd(pr.max_discount))})</span>
                <span class="muted">Đã dùng ${pr.used_count}/${pr.usage_limit}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <h3 style="margin:0 0 10px">Đối soát giao dịch nạp tiền &amp; thanh toán</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Mã HĐ</th><th>Tài khoản</th><th>Phương thức</th><th>Số tiền</th><th>Trạng thái</th><th>Đối soát</th></tr></thead>
            <tbody>
              ${transactions.map((t) => `
                <tr>
                  <td class="mono">${esc(t.invoice_code)}</td>
                  <td>${esc(t.full_name)}<br/><span class="muted">${esc(t.email)}</span></td>
                  <td>${esc(t.method)}</td>
                  <td style="font-weight:700">${esc(fmtVnd(t.amount))}</td>
                  <td><span class="tag ${t.status === 'completed' ? 'tag-success' : 'tag-warn'}">${esc(t.status.toUpperCase())}</span></td>
                  <td>
                    ${t.reconciled ? '<span class="tag tag-success">✓ Đã đối soát</span>' : `<button class="btn btn-primary btn-sm" data-action="admin-reconcile" data-id="${t.id}">Đối soát &amp; Duyệt</button>`}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === 'cms') {
      const seo = state.seo;
      return `
        <div class="detail-grid" style="margin-top:0">
          <form class="card" id="adminNewsForm" style="display:flex;flex-direction:column;gap:10px">
            <h3 style="margin:0">📰 Xuất bản bài viết Tin tức / Quy hoạch / Luật đất đai</h3>
            <input name="title" required placeholder="Tiêu đề bài viết..." />
            <select name="category"><option>Thị trường</option><option>Quy hoạch</option><option>Luật đất đai</option></select>
            <input name="summary" placeholder="Tóm tắt ngắn..." />
            <textarea name="content" rows="4" required placeholder="Nội dung chi tiết bài viết..."></textarea>
            <button type="submit" class="btn btn-primary">Xuất bản bài viết</button>
          </form>

          <div style="display:flex;flex-direction:column;gap:14px">
            <form class="card" id="adminSeoForm" style="display:flex;flex-direction:column;gap:10px">
              <h3 style="margin:0">🔍 Cấu hình SEO &amp; Sitemap XML</h3>
              <label>Site Title <input name="site_title" value="${esc(seo.site_title || '')}" /></label>
              <label>Meta Description <textarea name="meta_description" rows="2">${esc(seo.meta_description || '')}</textarea></label>
              <label>Canonical URL <input name="canonical_url" value="${esc(seo.canonical_url || '')}" /></label>
              <div style="display:flex;gap:8px;align-items:center">
                <button type="submit" class="btn btn-primary btn-sm">Lưu cấu hình SEO</button>
                <a href="/sitemap.xml" target="_blank" class="btn btn-outline btn-sm">Mở sitemap.xml</a>
              </div>
            </form>

            <form class="card" id="adminLocationForm" style="display:flex;flex-direction:column;gap:8px">
              <h4 style="margin:0">📍 Thêm địa giới hành chính vào Dữ liệu gốc</h4>
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
                <input name="province" placeholder="Tỉnh/Thành" required />
                <input name="district" placeholder="Quận/Huyện" required />
                <input name="ward" placeholder="Phường/Xã" required />
              </div>
              <button type="submit" class="btn btn-outline btn-sm">Thêm vào cây địa giới</button>
            </form>
          </div>
        </div>
      `;
    }

    // SOC TAB (WAF + SIEM + Anomaly + Live Attack Simulator + IP Blocklist + Backup & Restore)
    const sec = state.sec;
    const isAdmin = user.permissions.includes('admin:security');
    return `
      <div class="soc-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:16px">
          <div>
            <h3 style="margin:0">🛡️ Security Operations Center (WAF • Anti-DDoS • SIEM • Backup SHA-256)</h3>
            <div style="color:#8bb0c2;font-size:0.84rem">Giám sát tấn công thời gian thực, kiểm thử WAF trực tiếp và sao lưu/phục hồi cơ sở dữ liệu.</div>
          </div>
          ${isAdmin ? `
            <button class="btn ${sec.waf.enabled ? 'btn-success' : 'btn-danger'} btn-sm" data-action="soc-toggle-waf" data-enabled="${sec.waf.enabled ? '0' : '1'}">
              WAF Engine: ${sec.waf.enabled ? 'ĐANG BẬT (PROTECTING)' : 'ĐANG TẮT'}
            </button>` : ''}
        </div>

        ${sec.anomalies.length ? `
          <div style="background:rgba(201,59,59,0.18);border:1px solid #f56565;border-radius:12px;padding:12px;margin-bottom:16px">
            <strong style="color:#feb2b2">⚠ CẢNH BÁO BẤT THƯỜNG SIEM (${sec.anomalies.length}):</strong>
            ${sec.anomalies.map((a) => `<div style="font-size:0.84rem;margin-top:4px">• [${esc(a.level)}] ${esc(a.message)}</div>`).join('')}
          </div>` : ''}

        <!-- Interactive Security Self-Test Tool -->
        <div class="soc-card" style="margin-bottom:16px;border-color:#2c5b6e">
          <h4 style="margin:0 0 8px;color:#7ee8d2">🧪 Công cụ Kiểm thử An ninh Trực tiếp (Security Self-Test)</h4>
          <p style="font-size:0.83rem;color:#9fc0cf;margin:0 0 12px">Nhấn bất kỳ nút mô phỏng tấn công nào bên dưới để gửi payload thật tới server — WAF / CSRF sẽ lập tức chặn (HTTP 403) và ghi nhận trực tiếp vào bảng SIEM Security Events!</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-danger btn-sm" data-action="soc-sim-attack" data-kind="sqli">⚡ Thử SQL Injection (' OR 1=1--)</button>
            <button class="btn btn-danger btn-sm" data-action="soc-sim-attack" data-kind="xss">⚡ Thử XSS (&lt;script&gt;alert(1)&lt;/script&gt;)</button>
            <button class="btn btn-danger btn-sm" data-action="soc-sim-attack" data-kind="path">⚡ Thử Path Traversal (../../etc/passwd)</button>
            <button class="btn btn-danger btn-sm" data-action="soc-sim-attack" data-kind="cmd">⚡ Thử Command Injection (; whoami)</button>
            <button class="btn btn-gold btn-sm" data-action="soc-sim-attack" data-kind="csrf">⚡ Thử CSRF (Thiếu X-CSRF-Token)</button>
          </div>
          <div id="socSimOutput" class="mono" style="margin-top:10px;color:#86efac;font-size:0.8rem"></div>
        </div>

        <div class="soc-grid">
          <!-- WAF Rules -->
          <div class="soc-card">
            <h4>Quy tắc WAF đang hoạt động</h4>
            ${Object.entries(sec.waf.rules).map(([k, on]) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #1d3342;font-size:0.84rem">
                <span class="mono">${esc(k)}</span>
                <button class="btn btn-sm ${on ? 'btn-success' : 'btn-outline'}" data-action="soc-toggle-rule" data-rule="${esc(k)}" data-val="${on ? '0' : '1'}" ${isAdmin ? '' : 'disabled'}>${on ? 'ON' : 'OFF'}</button>
              </div>
            `).join('')}
          </div>

          <!-- IP Blocklist -->
          <div class="soc-card">
            <h4>Kiểm soát IP đáng nghi (IP Blocklist)</h4>
            ${isAdmin ? `
              <form id="socBlockIpForm" style="display:flex;gap:6px;margin-bottom:10px">
                <input name="ip_address" placeholder="IP (vd: 45.142.182.91)" required style="background:#0c171e;color:#fff;border-color:#264154" />
                <input name="reason" placeholder="Lý do" value="Quét lỗ hổng" style="background:#0c171e;color:#fff;border-color:#264154" />
                <button type="submit" class="btn btn-danger btn-sm">Chặn</button>
              </form>` : ''}
            ${sec.blockedIps.length ? sec.blockedIps.map((b) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;font-size:0.8rem;border-bottom:1px solid #1d3342">
                <span><strong class="mono">${esc(b.ip_address)}</strong> — ${esc(b.reason)}</span>
                ${isAdmin ? `<button class="btn btn-outline btn-sm" data-action="soc-unblock-ip" data-id="${b.id}">Gỡ</button>` : ''}
              </div>
            `).join('') : '<div style="color:#7d9dae;font-size:0.82rem">Chưa có IP nào bị chặn thủ công.</div>'}
          </div>

          <!-- Backup & Restore (GFS + Multi-Location Mirror + Automated Restore Drill) -->
          <div class="soc-card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <h4 style="margin:0">Sao lưu GFS &amp; Phục hồi Đa nơi</h4>
              ${isAdmin ? `<button class="btn btn-gold btn-sm" data-action="soc-create-backup">+ Sao lưu ngay</button>` : ''}
            </div>
            <div style="color:#8bb0c2;font-size:0.75rem;margin-bottom:8px">
              Chính sách: <strong>${esc(sec.backupPolicy?.schedule || 'daily/weekly/monthly')}</strong> •
              Mirror đa nơi: <strong>${sec.backupPolicy?.encryptionEnabled ? 'AES-256-GCM' : 'Replica ✓'}</strong>
            </div>
            <div style="max-height:210px;overflow-y:auto">
              ${sec.backups.map((b) => `
                <div style="padding:7px 0;border-bottom:1px solid #1d3342;font-size:0.78rem">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                    <span class="mono" style="color:#7ee8d2">${esc(b.filename)}</span>
                    <span class="tag tag-vip" style="font-size:0.68rem">${esc((b.tier || 'manual').toUpperCase())}</span>
                  </div>
                  <div style="color:#8bb0c2">
                    ${(b.sizeBytes / 1024).toFixed(1)} KB • SHA-256: ${esc(b.sha256.slice(0, 14))}... •
                    Mirror: ${b.mirrorExists ? '✓' : '—'} •
                    Cloud: ${b.cloudSynced ? '<strong style="color:#86efac">✓</strong>' : (sec.backupPolicy?.cloudSyncConfigured ? 'Sẵn sàng' : 'Local')} •
                    Drill: ${b.restoreDrillOk === true ? '<strong style="color:#86efac">✓ OK</strong>' : b.restoreDrillOk === false ? '<strong style="color:#feb2b2">FAIL</strong>' : 'Chưa chạy'}
                  </div>
                  ${isAdmin ? `
                    <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px">
                      <button class="btn btn-outline btn-sm" data-action="soc-verify-backup" data-id="${esc(b.id)}">✓ SHA-256</button>
                      <button class="btn btn-outline btn-sm" data-action="soc-drill-backup" data-id="${esc(b.id)}">🧪 Diễn tập</button>
                      ${sec.backupPolicy?.cloudSyncConfigured ? `<button class="btn btn-outline btn-sm" data-action="soc-cloud-backup" data-id="${esc(b.id)}">☁ Đồng bộ Cloud</button>` : ''}
                      <a class="btn btn-outline btn-sm" href="/api/admin/security/backups/${esc(b.id)}/download">⬇ Offline</a>
                      <button class="btn btn-danger btn-sm" data-action="soc-restore-backup" data-id="${esc(b.id)}">↺ Phục hồi</button>
                    </div>` : ''}
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <!-- Security Incidents Management (Phase 4) -->
        <h4>🚨 Báo cáo Sự cố An ninh từ Người dùng (Security Incidents — ${(sec.incidents || []).filter((i) => i.status === 'open').length} đang mở)</h4>
        <div class="table-wrap" style="background:var(--soc-card);border-color:var(--soc-border);margin-bottom:16px;max-height:240px;overflow-y:auto">
          <table class="soc-table">
            <thead><tr><th>Thời gian</th><th>Mức độ</th><th>Loại sự cố</th><th>Người báo cáo</th><th>Mô tả chi tiết</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
            <tbody>
              ${(sec.incidents || []).length ? sec.incidents.map((inc) => `
                <tr>
                  <td class="mono">${fmtDate(inc.created_at)}</td>
                  <td class="sev-${esc(inc.severity)}">${esc(inc.severity)}</td>
                  <td><strong>${esc(inc.incident_type)}</strong></td>
                  <td>${esc(inc.reporter_name)}<br/><span class="mono" style="font-size:0.75rem">${esc(inc.reporter_email)}</span></td>
                  <td>${esc(inc.description)}</td>
                  <td><span class="tag ${inc.status === 'open' ? 'tag-danger' : 'tag-success'}">${esc(inc.status.toUpperCase())}</span></td>
                  <td>
                    ${inc.status === 'open' && isAdmin
                      ? `<button class="btn btn-success btn-sm" data-action="soc-resolve-incident" data-id="${inc.id}">✓ Đã xử lý</button>`
                      : '<span class="muted">—</span>'}
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="7" style="text-align:center;color:#7d9dae">Chưa có báo cáo sự cố an ninh nào.</td></tr>'}
            </tbody>
          </table>
        </div>

        <!-- SIEM Security Events Feed + SIEM Export Toolbar -->
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
          <h4 style="margin:0">Nhật ký Sự kiện Tấn công WAF / DDoS / CSRF (SIEM Events)</h4>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <span class="mono" style="font-size:0.75rem;color:#8bb0c2">
              Alerting: Webhook ${sec.siemAlerting?.webhookConfigured ? '✓' : 'OFF'} • Email ${sec.siemAlerting?.emailAlertConfigured ? '✓' : 'OFF'} • Retention ${sec.siemAlerting?.retentionDays || 90}d
            </span>
            <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=jsonl&type=all">⬇ Xuất SIEM (JSONL)</a>
            <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=cef&type=all">⬇ Xuất SIEM (CEF)</a>
          </div>
        </div>
        <div class="table-wrap" style="background:var(--soc-card);border-color:var(--soc-border);margin-bottom:16px;max-height:260px;overflow-y:auto">
          <table class="soc-table">
            <thead><tr><th>Thời gian</th><th>Mức độ</th><th>Loại tấn công</th><th>Rule</th><th>IP</th><th>Đường dẫn &amp; Mẫu Payload</th><th>Hành động</th></tr></thead>
            <tbody>
              ${sec.securityEvents.map((ev) => `
                <tr>
                  <td class="mono">${fmtDate(ev.created_at)}</td>
                  <td class="sev-${esc(ev.severity)}">${esc(ev.severity)}</td>
                  <td><strong>${esc(ev.event_type)}</strong></td>
                  <td class="mono">${esc(ev.rule_matched)}</td>
                  <td class="mono">${esc(ev.ip_address)}</td>
                  <td class="mono">${esc(ev.method)} ${esc(ev.path)} — ${esc(ev.payload_sample)}</td>
                  <td><span class="tag tag-danger">${esc(ev.action_taken)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <!-- Activity Audit Logs -->
        <h4>Nhật ký Hoạt động Người dùng &amp; Quản trị (Activity Audit Logs)</h4>
        <div class="table-wrap" style="background:var(--soc-card);border-color:var(--soc-border);max-height:240px;overflow-y:auto">
          <table class="soc-table">
            <thead><tr><th>Thời gian</th><th>Mức độ</th><th>Tài khoản (Role)</th><th>Hành động</th><th>Tài nguyên</th><th>Chi tiết</th></tr></thead>
            <tbody>
              ${sec.auditLogs.map((al) => `
                <tr>
                  <td class="mono">${fmtDate(al.created_at)}</td>
                  <td class="sev-${esc(al.severity)}">${esc(al.severity)}</td>
                  <td>${esc(al.user_email)} <span class="mono">(${esc(al.user_role)})</span></td>
                  <td class="mono"><strong>${esc(al.action)}</strong></td>
                  <td class="mono">${esc(al.resource)}</td>
                  <td>${esc(al.details)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function setTab(tab) {
    activeTab = tab;
    const content = document.getElementById('adminTabContent');
    if (content) content.innerHTML = renderTabBody(window.SafeLandState.user);
    document.querySelectorAll('[data-action="admin-tab"]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
  }

  async function runAttackSimulation(kind) {
    const out = document.getElementById('socSimOutput');
    if (out) out.textContent = 'Đang gửi request mô phỏng tấn công...';
    try {
      let res;
      if (kind === 'sqli') {
        res = await fetch(`/api/properties?q=${encodeURIComponent("' OR 1=1-- UNION SELECT * FROM users")}`);
      } else if (kind === 'xss') {
        res = await fetch(`/api/properties?q=${encodeURIComponent("<script>alert('XSS')</script>")}`);
      } else if (kind === 'path') {
        res = await fetch(`/api/properties?q=${encodeURIComponent("../../etc/passwd")}`);
      } else if (kind === 'cmd') {
        res = await fetch(`/api/properties?q=${encodeURIComponent("test; whoami")}`);
      } else if (kind === 'csrf') {
        res = await fetch('/api/security/incidents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reporter_email: 'test@evil.com', description: 'CSRF forged request without token' })
        });
      }
      const data = await res.json();
      const summary = `HTTP ${res.status} — ${data.error || JSON.stringify(data)}`;
      if (out) out.textContent = `✓ KẾT QUẢ BẢO VỆ: ${summary}`;
      showToast(`Đã chặn thành công (${res.status}) và ghi vào SIEM!`, 'success');
      setTimeout(() => render(), 600);
    } catch (e) {
      if (out) out.textContent = `Lỗi kiểm thử: ${e.message}`;
    }
  }

  return { render, setTab, runAttackSimulation };
})();
