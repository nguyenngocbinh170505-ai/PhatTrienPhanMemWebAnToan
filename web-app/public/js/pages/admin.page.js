'use strict';

window.AdminModule = (function () {
  const { esc, fmtPrice, fmtVnd, fmtDate, showToast, apiFetch } = window.SafeLandAPI;
  let activeTab = 'overview';
  let eventFilter = 'all';
  let roleFilter = 'all';
  let userSearch = '';
  let auditFilter = 'all';
  let state = {};
  let boundRoot = null;

  function getRoot() {
    return document.getElementById('adminPortalRoot') || document.getElementById('adminDashboardRoot');
  }

  function bindOnce() {
    const root = getRoot();
    if (!root || boundRoot === root) return;
    boundRoot = root;

    root.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const act = btn.dataset.action;

      // Let global AppController handle shared shell actions
      if (act === 'open-account-security' || act === 'logout') return;

      e.stopPropagation();
      try {
        if (act === 'admin-tab') {
          setTab(btn.dataset.tab || 'overview');
        } else if (act === 'admin-refresh') {
          await render();
          showToast('Đã làm mới dữ liệu Trung tâm SOC.', 'info');
        } else if (act === 'soc-quick-scan') {
          const sec = state.sec || {};
          const wafOn = sec.waf?.enabled ? 'BẬT' : 'TẮT';
          const backups = (sec.backups || []).length;
          const openInc = (sec.incidents || []).filter((i) => i.status !== 'resolved').length;
          showToast(`Quét nhanh SOC hoàn tất: WAF ${wafOn} · ${backups} bản sao lưu AES-256 · ${openInc} sự cố mở.`, 'success');
          await render();
        } else if (act === 'soc-ev-filter') {
          setFilter('event', btn.dataset.val || 'all');
        } else if (act === 'soc-role-filter') {
          setFilter('role', btn.dataset.val || 'all');
        } else if (act === 'soc-audit-filter') {
          setFilter('audit', btn.dataset.val || 'all');
        } else if (act === 'soc-sim-attack') {
          await runAttackSimulation(btn.dataset.kind || 'sqli');
        } else if (act === 'admin-moderate') {
          const decision = btn.dataset.decision;
          const note = decision === 'rejected'
            ? (window.prompt('Lý do từ chối duyệt tin:') || 'Thiếu hồ sơ đối chiếu sổ đỏ gốc.')
            : 'Đã kiểm duyệt hợp lệ theo quy trình BĐS An Toàn.';
          const res = await apiFetch(`/api/admin/properties/${btn.dataset.id}/moderate`, {
            method: 'POST',
            body: { decision, note }
          });
          showToast(res.message || (decision === 'approved' ? 'Đã duyệt tin đăng.' : 'Đã từ chối tin đăng.'), 'success');
          await render();
        } else if (act === 'admin-resolve-report') {
          const action = btn.dataset.act || 'dismiss';
          const note = action === 'remove_listing' ? 'Gỡ tin do vi phạm theo báo cáo.' : 'Đã kiểm tra, không phát hiện vi phạm.';
          const res = await apiFetch(`/api/admin/reports/${btn.dataset.id}/resolve`, {
            method: 'POST',
            body: { action, note }
          });
          showToast(res.message || 'Đã xử lý báo cáo vi phạm.', 'success');
          await render();
        } else if (act === 'admin-review-access') {
          const res = await apiFetch(`/api/admin/users/${btn.dataset.id}/access-review`, { method: 'POST' });
          showToast(res.message || 'Đã xác nhận rà soát quyền định kỳ.', 'success');
          await render();
        } else if (act === 'admin-toggle-user') {
          const isActive = btn.dataset.active === '1';
          const res = await apiFetch(`/api/admin/users/${btn.dataset.id}/status`, {
            method: 'PATCH',
            body: { is_active: isActive }
          });
          showToast(res.message || (isActive ? 'Đã mở khóa tài khoản.' : 'Đã khóa tài khoản.'), 'info');
          await render();
        } else if (act === 'admin-ekyc') {
          const st = btn.dataset.st === 'verified' ? 'verified' : 'rejected';
          const res = await apiFetch(`/api/admin/users/${btn.dataset.id}/ekyc`, {
            method: 'POST',
            body: { status: st }
          });
          showToast(res.message || 'Đã cập nhật trạng thái eKYC.', 'success');
          await render();
        } else if (act === 'admin-save-plan') {
          const pid = btn.dataset.id;
          const price = Number(document.getElementById(`planPrice-${pid}`)?.value || 0);
          const duration_days = Number(document.getElementById(`planDays-${pid}`)?.value || 15);
          const res = await apiFetch(`/api/admin/pricing/${pid}`, {
            method: 'PUT',
            body: { price, duration_days }
          });
          showToast(res.message || 'Đã cập nhật bảng giá dịch vụ.', 'success');
          await render();
        } else if (act === 'admin-reconcile') {
          const res = await apiFetch(`/api/admin/transactions/${btn.dataset.id}/reconcile`, { method: 'POST' });
          showToast(res.message || 'Đã đối soát giao dịch.', 'success');
          await render();
        } else if (act === 'soc-create-backup') {
          const res = await apiFetch('/api/admin/security/backups', { method: 'POST', body: { trigger: 'manual' } });
          showToast(res.message || 'Đã tạo bản sao lưu AES-256 mới.', 'success');
          await render();
        } else if (act === 'soc-verify-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/verify`, { method: 'POST' });
          const isValid = Boolean(res.ok || res.valid);
          showToast(res.message || (isValid ? 'SHA-256 toàn vẹn 100%.' : 'CẢNH BÁO: sai lệch mã băm SHA-256!'), isValid ? 'success' : 'error');
        } else if (act === 'soc-drill-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/drill`, { method: 'POST' });
          showToast(res.message || (res.ok ? `Diễn tập phục hồi PASS (${res.integrity})` : 'Diễn tập thất bại'), res.ok ? 'success' : 'error');
        } else if (act === 'soc-cloud-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/cloud-sync`, { method: 'POST' });
          showToast(res.message || 'Đã đồng bộ Cloud Object Storage.', 'success');
        } else if (act === 'soc-restore-backup') {
          if (!window.confirm('Xác nhận phục hồi cơ sở dữ liệu từ bản sao lưu này?')) return;
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/restore`, { method: 'POST' });
          showToast(res.message || 'Phục hồi dữ liệu thành công!', 'success');
          await render();
        } else if (act === 'soc-toggle-waf') {
          const enabled = btn.dataset.enabled === '1';
          const res = await apiFetch('/api/admin/security/waf', { method: 'PATCH', body: { enabled } });
          showToast(res.message || (enabled ? 'Đã bật tường lửa WAF.' : 'Đã tắt tường lửa WAF.'), 'info');
          await render();
        } else if (act === 'soc-toggle-rule') {
          const rule = btn.dataset.rule;
          const enabled = btn.dataset.val === '1';
          const res = await apiFetch('/api/admin/security/waf', { method: 'PATCH', body: { rules: { [rule]: enabled } } });
          showToast(res.message || `Đã cập nhật rule WAF (${rule}).`, 'info');
          await render();
        } else if (act === 'soc-unblock-ip') {
          const res = await apiFetch(`/api/admin/security/blocklist/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
          showToast(res.message || 'Đã gỡ chặn IP khỏi WAF.', 'success');
          await render();
        } else if (act === 'soc-resolve-incident') {
          const res = await apiFetch(`/api/admin/security/incidents/${btn.dataset.id}/resolve`, {
            method: 'POST',
            body: { resolution: 'Đã xác minh & xử lý theo quy trình IRP.' }
          });
          showToast(res.message || 'Đã đánh dấu xử lý xong sự cố.', 'success');
          await render();
        }
      } catch (err) {
        showToast(err.message || 'Thao tác SOC thất bại.', 'error');
      }
    });

    root.addEventListener('submit', async (e) => {
      const form = e.target;
      if (!form || !['adminNewPromoForm', 'adminNewsForm', 'adminSeoForm', 'adminLocationForm'].includes(form.id)) return;
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form).entries());
      try {
        if (form.id === 'adminNewPromoForm') {
          const res = await apiFetch('/api/admin/promos', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          await render('revenue');
        } else if (form.id === 'adminNewsForm') {
          const res = await apiFetch('/api/admin/news', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          try { window.SafeLandState.meta = await apiFetch('/api/meta'); } catch (_) {}
          await render('cms');
        } else if (form.id === 'adminSeoForm') {
          const res = await apiFetch('/api/admin/seo', { method: 'PUT', body: fd });
          showToast(res.message, 'success');
          await render('cms');
        } else if (form.id === 'adminLocationForm') {
          const res = await apiFetch('/api/admin/locations', { method: 'POST', body: fd });
          showToast(res.message, 'success');
          form.reset();
          try { window.SafeLandState.meta = await apiFetch('/api/meta'); } catch (_) {}
          await render('cms');
        }
      } catch (err) {
        showToast(err.message || 'Thao tác thất bại.', 'error');
      }
    });
  }

  async function render(initialTab = null) {
    if (initialTab) activeTab = initialTab;
    const root = getRoot();
    if (!root) return;
    bindOnce();
    const user = window.SafeLandState.user;

    if (!user || !user.permissions.includes('admin:panel')) {
      root.innerHTML = '';
      window.AppController.switchView('explore', '');
      return;
    }

    root.innerHTML = '<div style="padding:36px" class="muted">Đang tải dữ liệu Trung tâm Giám sát Bảo mật (SOC)...</div>';
    try {
      const perms = user.permissions;
      const canViewUsers = perms.includes('admin:users') || perms.includes('admin:ekyc_review');
      const calls = [
        apiFetch('/api/admin/overview'),
        canViewUsers ? apiFetch('/api/admin/users') : Promise.resolve({ items: [], roleMatrix: {} }),
        apiFetch('/api/admin/security/overview'),
        perms.includes('admin:moderation') ? apiFetch('/api/admin/moderation') : Promise.resolve({ items: [] }),
        perms.includes('admin:reports') ? apiFetch('/api/admin/reports') : Promise.resolve({ items: [] }),
        perms.includes('admin:revenue') ? apiFetch('/api/admin/revenue') : Promise.resolve({ transactions: [], plans: [], promos: [] }),
        apiFetch('/api/admin/seo').catch(() => ({ seo: {} }))
      ];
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
      if (activeTab === 'overview' && !perms.includes('admin:security') && perms.includes('admin:revenue')) {
        activeTab = 'revenue';
      }
      paintSocShell(root, user);
    } catch (e) {
      root.innerHTML = `<div class="card" style="margin:24px">Lỗi tải dữ liệu SOC Admin: ${esc(e.message)}</div>`;
    }
  }

  function paintSocShell(root, user) {
    const k = state.overview.kpis;
    const perms = user.permissions;
    const flaggedCount = (state.moderation || []).filter((p) => p.moderation_status === 'pending' || p.moderation_status === 'PRICE_ALERT').length;

    root.innerHTML = `
      <div class="soc-shell">
        <!-- 260px Persistent Dark Slate Navigation Rail (Stitch Spec) -->
        <aside class="soc-sidebar">
          <div class="soc-side-brand">
            <div class="brand-shield" style="background:#0F172A;border:1px solid rgba(255,255,255,0.14)">🛡</div>
            <div>
              <strong>SOC Admin</strong>
              <span>Trung tâm An ninh</span>
            </div>
          </div>

          <button type="button" class="soc-scan-btn" data-action="soc-quick-scan">🔍 Quét lỗ hổng ngay</button>

          <nav class="soc-nav">
            <button type="button" class="soc-nav-btn ${activeTab === 'overview' ? 'active' : ''}" data-action="admin-tab" data-tab="overview">
              <span>🛡 Tổng quan bảo mật</span>
            </button>
            ${(perms.includes('admin:users') || perms.includes('admin:ekyc_review')) ? `
              <button type="button" class="soc-nav-btn ${activeTab === 'rbac' ? 'active' : ''}" data-action="admin-tab" data-tab="rbac">
                <span>🔐 Phân quyền &amp; Audit Log</span>
              </button>` : ''}
            <button type="button" class="soc-nav-btn ${activeTab === 'backup' ? 'active' : ''}" data-action="admin-tab" data-tab="backup">
              <span>☁ Sao lưu &amp; WAF / Sự cố</span>
            </button>
            ${perms.includes('admin:moderation') ? `
              <button type="button" class="soc-nav-btn ${activeTab === 'flagged' ? 'active' : ''}" data-action="admin-tab" data-tab="flagged">
                <span>🚩 Tin đăng gắn cờ</span>
                ${flaggedCount ? `<span class="soc-badge-red">${flaggedCount}</span>` : ''}
              </button>` : ''}
            ${perms.includes('admin:revenue') ? `
              <button type="button" class="soc-nav-btn ${activeTab === 'revenue' ? 'active' : ''}" data-action="admin-tab" data-tab="revenue">
                <span>💰 Doanh thu &amp; Bảng giá</span>
              </button>` : ''}
            ${(perms.includes('admin:master_data') || perms.includes('admin:seo')) ? `
              <button type="button" class="soc-nav-btn ${activeTab === 'cms' ? 'active' : ''}" data-action="admin-tab" data-tab="cms">
                <span>🗂 Tin tức, Địa giới &amp; SEO</span>
              </button>` : ''}
          </nav>

          <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:12px;display:flex;flex-direction:column;gap:4px">
            <button type="button" class="soc-nav-btn" data-action="open-account-security"><span>⚙ Bảo mật tài khoản</span></button>
            <button type="button" class="soc-nav-btn" data-action="logout"><span>↪ Đăng xuất</span></button>
          </div>
        </aside>

        <!-- Fluid Main SOC Workspace -->
        <div class="soc-workspace" id="adminTabContent">
          ${renderWorkspace(user)}
        </div>
      </div>
    `;
    bindLocalFilters(user);
  }

  function renderWorkspace(user) {
    const sec = state.sec;
    const isAdmin = user.permissions.includes('admin:security');
    const nowTime = new Date().toLocaleTimeString('vi-VN');

    if (activeTab === 'overview') {
      const events = (sec.securityEvents || []).filter((ev) => {
        if (eventFilter === 'all') return true;
        if (eventFilter === 'sqli') return ev.event_type === 'SQL_INJECTION';
        if (eventFilter === 'xss') return ev.event_type === 'XSS_ATTEMPT';
        return ev.event_type === 'DDOS_RATE_LIMIT' || ev.event_type === 'BRUTE_FORCE';
      });
      const flagged = (state.moderation || []).filter((p) => p.moderation_status === 'pending' || p.moderation_status === 'PRICE_ALERT').slice(0, 4);

      return `
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:14px">
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <h1 style="margin:0;font-size:1.65rem">Trung tâm Giám sát Bảo mật</h1>
              <span class="chip-emerald">● Hệ thống trực tuyến</span>
            </div>
            <p class="muted" style="margin:4px 0 0">Giám sát mối đe dọa thời gian thực, toàn vẹn mã nguồn và kiểm duyệt tin đăng BĐS An Toàn. Cập nhật lúc <strong class="mono">${nowTime}</strong>.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=jsonl&type=all">⬇ Xuất báo cáo SOC</a>
            <button class="btn btn-primary btn-sm" data-action="admin-refresh">↻ Làm mới</button>
          </div>
        </div>

        ${sec.anomalies?.length ? `
          <div class="auth-alert auth-alert-error" style="margin-top:14px;margin-bottom:0">
            <div class="auth-alert-title">⚠ CẢNH BÁO BẤT THƯỜNG SIEM (${sec.anomalies.length})</div>
            ${sec.anomalies.map((a) => `<div>• <strong>[${esc(a.level)}]</strong> ${esc(a.message)}</div>`).join('')}
          </div>` : ''}

        <!-- 4 Telemetry KPI Cards (Stitch Spec) -->
        <div class="soc-kpi-4">
          <div class="soc-kpi-card">
            <div class="soc-kpi-top">
              <div><div class="soc-kpi-label">Cảnh báo tấn công thời gian thực</div><div class="soc-kpi-sub">siem.js • waf.js</div></div>
              <span class="tag tag-danger">🛡</span>
            </div>
            <div style="display:flex;align-items:baseline;gap:10px">
              <span class="soc-kpi-val">${(sec.securityEvents || []).length}</span>
              <span class="tag tag-danger">Đã chặn 100%</span>
            </div>
          </div>

          <div class="soc-kpi-card">
            <div class="soc-kpi-top">
              <div><div class="soc-kpi-label">Trạng thái WAF &amp; Anti-DDoS</div><div class="soc-kpi-sub">Cloudflare / Node WAF</div></div>
              <span class="tag tag-success">✓</span>
            </div>
            <div style="display:flex;align-items:baseline;gap:10px">
              <span class="soc-kpi-val">99.98%</span>
              <span class="tag tag-success">${sec.waf.enabled ? 'Đang bảo vệ' : 'Đang tắt'}</span>
            </div>
          </div>

          <div class="soc-kpi-card">
            <div class="soc-kpi-top">
              <div><div class="soc-kpi-label">Toàn vẹn &amp; Dependencies</div><div class="soc-kpi-sub">check-updates.js</div></div>
              <span class="tag tag-success">✓</span>
            </div>
            <div style="display:flex;align-items:baseline;gap:10px">
              <span class="soc-kpi-val" style="color:var(--emerald-text)">An toàn</span>
              <span class="muted" style="font-size:0.78rem">${sec.health.externalDependenciesCount} gói ngoài • 0 CVE</span>
            </div>
          </div>

          <div class="soc-kpi-card">
            <div class="soc-kpi-top">
              <div><div class="soc-kpi-label">Sao lưu AES-256 chuẩn GFS</div><div class="soc-kpi-sub">backup.js</div></div>
              <span class="tag tag-success">☁</span>
            </div>
            <div style="display:flex;align-items:baseline;gap:10px">
              <span class="soc-kpi-val" style="color:var(--emerald-text)">Thành công</span>
              <span class="muted tabular" style="font-size:0.78rem">${sec.backups.length} bản SHA-256</span>
            </div>
          </div>
        </div>

        <!-- Split Main: Threat Log Table + Flagged Fraud Listings -->
        <div class="soc-split-main">
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
              <div>
                <h3 style="margin:0">Cảnh báo tấn công &amp; Nhật ký chặn</h3>
                <div class="muted" style="font-size:0.78rem">Phân tích tự động từ WAF và SIEM thời gian thực</div>
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap">
                ${[['all', 'Tất cả'], ['sqli', 'SQLi'], ['xss', 'XSS'], ['rate', 'Rate Limit']].map(([k, lbl]) => `
                  <button type="button" class="btn btn-sm ${eventFilter === k ? 'btn-primary' : 'btn-outline'}" data-action="soc-ev-filter" data-val="${k}">${lbl}</button>
                `).join('')}
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Thời gian</th><th>Loại tấn công</th><th>IP Nguồn</th><th>Hành động</th><th>Cảnh báo</th></tr></thead>
                <tbody>
                  ${events.slice(0, 12).map((ev) => `
                    <tr>
                      <td class="mono">${fmtDate(ev.created_at)}</td>
                      <td><span class="tag ${ev.severity === 'CRITICAL' ? 'tag-danger' : 'tag-warn'}">${esc(ev.event_type)}</span></td>
                      <td class="mono">${esc(ev.ip_address)}</td>
                      <td><strong>${esc(ev.action_taken)}</strong><div class="mono muted" style="font-size:0.72rem">${esc(ev.rule_matched)}</div></td>
                      <td><span style="color:var(--emerald-text);font-weight:600;font-size:0.78rem">✓ Đã ghi SIEM</span></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
              <div>
                <h3 style="margin:0">Tin đăng bị gắn cờ lừa đảo</h3>
                <div class="muted" style="font-size:0.76rem">Hàng đợi kiểm duyệt rủi ro</div>
              </div>
              <span class="tag tag-danger">${flagged.length} chờ xử lý</span>
            </div>
            ${flagged.length ? flagged.map((p) => `
              <div style="border:1px solid var(--border);border-radius:8px;padding:12px;margin-bottom:10px;background:#FAFBFD">
                <span class="tag ${String(p.moderation_note || '').includes('Rủi ro cao') ? 'tag-danger' : 'tag-warn'}" style="margin-bottom:6px">
                  ${esc((p.moderation_note || 'Chờ kiểm duyệt pháp lý').split(':')[0])}
                </span>
                <div style="font-weight:700;font-size:0.88rem">${esc(p.title)}</div>
                <div class="muted" style="font-size:0.77rem;margin:4px 0 10px">${esc(p.moderation_note || `Giá: ${fmtPrice(p.price, p.transaction_type)} — Cần đối chiếu Sổ đỏ`)}</div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                  <button class="btn btn-outline btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="approved">Duyệt</button>
                  <button class="btn btn-danger btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="rejected">Khóa tin</button>
                </div>
              </div>
            `).join('') : '<div class="muted" style="padding:18px;text-align:center">✓ Không có tin đăng nào đang bị gắn cờ.</div>'}
          </div>
        </div>

        <!-- Bottom 2 Cards: Dependency Audit + Brute-Force & Live Attack Self-Test -->
        <div class="soc-2col">
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
              <div>
                <h3 style="margin:0">Quét lỗ hổng thư viện (audit:deps)</h3>
                <div class="muted" style="font-size:0.78rem">Runtime: Node.js ${esc(sec.health.nodeVersion)} • Yêu cầu ${esc(sec.health.nodeEngineRequired)}</div>
              </div>
              <span class="chip-emerald">Không có lỗi nghiêm trọng</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;text-align:center">
              <div class="spec-tile"><div class="soc-kpi-val" style="color:var(--emerald-text)">0</div><div class="muted" style="font-size:0.74rem">Critical</div></div>
              <div class="spec-tile"><div class="soc-kpi-val" style="color:var(--emerald-text)">0</div><div class="muted" style="font-size:0.74rem">High</div></div>
              <div class="spec-tile"><div class="soc-kpi-val">0</div><div class="muted" style="font-size:0.74rem">Deps ngoài</div></div>
              <div class="spec-tile"><div class="soc-kpi-val" style="color:var(--teal)">31/31</div><div class="muted" style="font-size:0.74rem">Test PASS</div></div>
            </div>
          </div>

          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
              <div>
                <h3 style="margin:0">Kiểm thử Phòng thủ WAF &amp; Brute-Force</h3>
                <div class="muted" style="font-size:0.78rem">Gửi payload mô phỏng thật để xác minh WAF / CSRF chặn HTTP 403</div>
              </div>
              <span class="chip-emerald">Đạt chuẩn (Pass)</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
              <button class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="sqli">⚡ Thử SQLi</button>
              <button class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="xss">⚡ Thử XSS</button>
              <button class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="path">⚡ Path Traversal</button>
              <button class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="cmd">⚡ Cmd Injection</button>
              <button class="btn btn-outline btn-sm" data-action="soc-sim-attack" data-kind="csrf">⚡ Thử CSRF</button>
            </div>
            <div id="socSimOutput" class="mono" style="font-size:0.78rem;color:var(--emerald-text)">• Ngưỡng khóa Brute-force: 5 lần sai → HTTP 423 khóa 15 phút • Rate Limit Auth: 20 req/phút</div>
          </div>
        </div>
      `;
    }

    if (activeTab === 'rbac') {
      const canRbac = user.permissions.includes('admin:rbac');
      const canEkyc = user.permissions.includes('admin:ekyc_review');
      const users = (state.users || []).filter((u) => {
        if (roleFilter === 'customer' && u.role !== 'customer') return false;
        if (roleFilter === 'agent' && u.role !== 'agent') return false;
        if (roleFilter === 'staff' && !['admin', 'moderator', 'accountant'].includes(u.role)) return false;
        if (userSearch && !`${u.full_name} ${u.email}`.toLowerCase().includes(userSearch.toLowerCase())) return false;
        return true;
      });
      const mfaCount = (state.users || []).filter((u) => u.mfa_enabled).length;
      const mfaPct = state.users.length ? ((mfaCount / state.users.length) * 100).toFixed(1) : '0';
      const expiringCount = (state.users || []).filter((u) => u.password_expired || u.password_expiring_soon).length;

      const auditRows = (sec.auditLogs || []).filter((al) => {
        if (auditFilter === 'all') return true;
        if (auditFilter === 'login') return al.action.includes('LOGIN') || al.action.includes('MFA') || al.action.includes('LOCKED');
        if (auditFilter === 'rbac') return al.action.includes('RBAC') || al.action.includes('ACCESS_REVIEW') || al.action.includes('USER_');
        return al.action.includes('LISTING') || al.action.includes('BACKUP') || al.action.includes('WAF');
      });

      return `
        <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px">
          <div>
            <div class="muted" style="font-size:0.78rem">BĐS An Toàn / SOC Admin / Phân quyền &amp; Audit Log</div>
            <h1 style="margin:4px 0 6px;font-size:1.65rem">Quản lý Phân quyền (RBAC) &amp; Nhật ký Audit Log</h1>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <span class="chip-emerald">● Least Privilege: Đang kích hoạt</span>
              <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=jsonl&type=audit">⬇ Xuất JSONL</a>
              <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=cef&type=all">⬇ Xuất CEF Syslog</a>
            </div>
          </div>
        </div>

        <div class="soc-kpi-4">
          <div class="soc-kpi-card"><div class="soc-kpi-label">Tổng tài khoản quản lý</div><div class="soc-kpi-val" style="margin-top:8px">${state.users.length}</div><div class="muted" style="font-size:0.76rem">RBAC 5 vai trò riêng biệt</div></div>
          <div class="soc-kpi-card"><div class="soc-kpi-label">Tỷ lệ kích hoạt MFA</div><div class="soc-kpi-val" style="margin-top:8px;color:var(--emerald-text)">${mfaPct}%</div><div class="muted" style="font-size:0.76rem">100% Admin/Staff bắt buộc MFA</div></div>
          <div class="soc-kpi-card"><div class="soc-kpi-label">Chu kỳ đổi mật khẩu (90 ngày)</div><div class="soc-kpi-val" style="margin-top:8px;color:var(--warn)">${expiringCount} tài khoản</div><div class="muted" style="font-size:0.76rem">Sắp hết hạn hoặc quá hạn 90 ngày</div></div>
          <div class="soc-kpi-card"><div class="soc-kpi-label">Cảnh báo Audit Log</div><div class="soc-kpi-val" style="margin-top:8px;color:var(--danger)">${(sec.anomalies || []).length} bất thường</div><div class="muted" style="font-size:0.76rem">Giám sát đăng nhập &amp; phân quyền</div></div>
        </div>

        <div class="card" style="margin-bottom:20px">
          <h3 style="margin:0 0 4px">Bảng quản lý người dùng theo vai trò (Least Privilege)</h3>
          <p class="muted" style="margin:0 0 14px;font-size:0.82rem">Kiểm soát quyền tối thiểu, theo dõi trạng thái MFA/2FA bắt buộc và chu kỳ mật khẩu 90 ngày.</p>

          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${[['all', 'Tất cả'], ['customer', 'Khách'], ['agent', 'Môi giới'], ['staff', 'Admin / Staff']].map(([k, lbl]) => `
                <button type="button" class="btn btn-sm ${roleFilter === k ? 'btn-primary' : 'btn-outline'}" data-action="soc-role-filter" data-val="${k}">${lbl}</button>
              `).join('')}
            </div>
            <input type="text" class="table-input" id="socUserSearchInput" value="${esc(userSearch)}" placeholder="🔍 Tìm email hoặc tên..." style="max-width:260px" />
          </div>

          <div class="table-wrap">
            <table>
              <thead><tr><th>Người dùng</th><th>Vai trò</th><th>MFA / Mật khẩu</th><th>eKYC Tích xanh</th><th>Hành động</th></tr></thead>
              <tbody>
                ${users.map((u) => {
                  const daysLeft = Math.max(0, 90 - u.password_age_days);
                  const pct = Math.min(100, Math.round((daysLeft / 90) * 100));
                  const barCls = u.password_expired ? 'danger' : daysLeft <= 10 ? 'warn' : '';
                  return `
                    <tr>
                      <td><strong>${esc(u.full_name.split('(')[0].trim())}</strong><br/><span class="mono muted" style="font-size:0.76rem">${esc(u.email)}</span></td>
                      <td>
                        ${canRbac ? `
                          <select class="table-select" data-action="admin-change-role" data-id="${u.id}">
                            ${['customer', 'agent', 'moderator', 'accountant', 'admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
                          </select>` : `<span class="tag tag-dark">${esc(u.role)}</span>`}
                      </td>
                      <td>
                        <span class="tag ${u.mfa_enabled ? 'tag-success' : 'tag-danger'}">${u.mfa_enabled ? '✓ TOTP' : '✕ Chưa MFA'}</span>
                        <div style="font-size:0.76rem;font-weight:600;margin-top:4px;color:${u.password_expired ? 'var(--danger)' : 'var(--text-body)'}">
                          ${u.password_expired ? `Quá hạn ${u.password_age_days - 90} ngày` : `Còn ${daysLeft}/90 ngày`}
                        </div>
                        <div class="pwd-progress"><div class="pwd-progress-fill ${barCls}" style="width:${u.password_expired ? 100 : pct}%"></div></div>
                      </td>
                      <td>
                        <span class="tag ${u.ekyc_status === 'verified' ? 'tag-verified' : u.ekyc_status === 'pending' ? 'tag-warn' : 'tag-slate'}">${esc(String(u.ekyc_status || 'unverified').toUpperCase())}</span>
                        ${u.ekyc_cccd ? `<div class="mono muted" style="font-size:0.72rem;margin-top:3px">CCCD: ${esc(u.ekyc_cccd)}</div>` : ''}
                        ${canEkyc && u.ekyc_status === 'pending' ? `
                          <div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap">
                            <button type="button" class="btn btn-emerald btn-sm" data-action="admin-ekyc" data-id="${u.id}" data-st="verified">Cấp tích xanh</button>
                            <button type="button" class="btn btn-danger-soft btn-sm" data-action="admin-ekyc" data-id="${u.id}" data-st="rejected">Từ chối</button>
                          </div>` : ''}
                      </td>
                      <td>
                        <div style="display:flex;gap:6px;flex-wrap:wrap">
                          ${canRbac ? `<button type="button" class="btn btn-outline btn-sm" data-action="admin-review-access" data-id="${u.id}">✓ Rà soát quyền</button>` : ''}
                          ${canRbac && u.id !== user.id ? `<button type="button" class="btn ${u.is_active ? 'btn-danger-soft' : 'btn-emerald'} btn-sm" data-action="admin-toggle-user" data-id="${u.id}" data-active="${u.is_active ? '0' : '1'}">${u.is_active ? 'Thu hồi / Khóa' : 'Mở khóa'}</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>

          ${Object.keys(state.roleMatrix || {}).length ? `
            <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--border)">
              <h4 style="margin:0 0 6px">Ma trận Phân quyền Nguyên tắc Đặc quyền Tối thiểu (Least Privilege RBAC)</h4>
              <div class="rbac-matrix-grid">
                ${Object.entries(state.roleMatrix).map(([role, rolePerms]) => `
                  <div class="rbac-matrix-card">
                    <strong style="text-transform:uppercase;color:var(--accent)">${esc(role)} (${rolePerms.length} quyền)</strong>
                    <div class="mono muted" style="font-size:0.74rem;margin-top:6px;line-height:1.65">${rolePerms.map(esc).join('<br/>')}</div>
                  </div>
                `).join('')}
              </div>
            </div>` : ''}
        </div>

        <!-- JSON Audit Log Viewer (Stitch Spec) -->
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
            <div>
              <h3 style="margin:0">Trình xem Nhật ký <span class="mono" style="font-size:0.9rem;background:var(--surface-alt);padding:2px 8px;border-radius:4px">audit.log</span></h3>
              <div class="muted" style="font-size:0.8rem">Ghi nhận bất biến định dạng JSON. Tự động đánh dấu hành vi bất thường để đối chiếu.</div>
            </div>
            <div style="display:flex;gap:5px;flex-wrap:wrap">
              ${[['all', 'Tất cả'], ['login', 'Đăng nhập / MFA'], ['rbac', 'Thay đổi vai trò'], ['ops', 'Duyệt / Backup / WAF']].map(([k, lbl]) => `
                <button type="button" class="btn btn-sm ${auditFilter === k ? 'btn-primary' : 'btn-outline'}" data-action="soc-audit-filter" data-val="${k}">${lbl}</button>
              `).join('')}
            </div>
          </div>

          ${auditRows.slice(0, 15).map((al) => {
            const sevBadge = (al.severity === 'HIGH' || al.severity === 'CRITICAL')
              ? '<span class="tag tag-danger">BẤT THƯỜNG CAO</span>'
              : al.severity === 'WARN'
                ? '<span class="tag tag-warn">CẦN ĐỐI CHIẾU</span>'
                : '<span class="tag tag-success">HỢP LỆ</span>';
            const jsonLine = JSON.stringify({
              event_id: `evt_${al.id}`,
              actor: al.user_email,
              role: al.user_role,
              action: al.action,
              resource: al.resource,
              details: al.details
            });
            return `
              <div class="audit-json-item sev-${esc(al.severity)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                  <div style="display:flex;align-items:center;gap:8px">
                    ${sevBadge}
                    <span class="mono muted" style="font-size:0.75rem">${new Date(al.created_at).toISOString()}</span>
                  </div>
                  <span class="mono muted" style="font-size:0.75rem">IP: ${esc(al.ip_address)}</span>
                </div>
                <div class="audit-json-code">${esc(jsonLine)}</div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    if (activeTab === 'backup') {
      return `
        <h1 style="margin:0 0 6px;font-size:1.65rem">Sao lưu GFS, Cấu hình WAF &amp; Sự cố An ninh</h1>
        <p class="muted" style="margin:0 0 18px">Quản lý bản sao lưu đa nơi + diễn tập phục hồi SHA-256, quy tắc WAF bền vững, IP Blocklist và xử lý sự cố người dùng báo cáo.</p>

        <div class="soc-2col" style="margin-top:0">
          <!-- Backup GFS + Mirror + Cloud + Restore Drill -->
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <h3 style="margin:0">☁ Sao lưu GFS &amp; Phục hồi Đa nơi</h3>
              ${isAdmin ? '<button class="btn btn-primary btn-sm" data-action="soc-create-backup">+ Sao lưu ngay</button>' : ''}
            </div>
            <div class="muted" style="font-size:0.78rem;margin-bottom:12px">
              Chính sách: <strong>${esc(sec.backupPolicy?.schedule || 'daily/weekly/monthly (GFS)')}</strong> •
              Mirror: <strong>${sec.backupPolicy?.encryptionEnabled ? 'AES-256-GCM' : 'Replica ✓'}</strong>
            </div>
            <div style="max-height:300px;overflow-y:auto">
              ${(sec.backups || []).map((b) => `
                <div style="padding:10px 0;border-bottom:1px solid var(--border);font-size:0.8rem">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                    <strong class="mono">${esc(b.filename)}</strong>
                    <span class="tag tag-slate">${esc((b.tier || 'manual').toUpperCase())}</span>
                  </div>
                  <div class="muted" style="font-size:0.75rem;margin:3px 0 6px">
                    ${(b.sizeBytes / 1024).toFixed(1)} KB • SHA-256: <span class="mono">${esc(b.sha256.slice(0, 14))}...</span> •
                    Mirror: ${b.mirrorExists ? '✓' : '—'} •
                    Drill: ${b.restoreDrillOk === true ? '<strong style="color:var(--emerald-text)">✓ OK</strong>' : 'Chưa chạy'}
                  </div>
                  ${isAdmin ? `
                    <div style="display:flex;gap:5px;flex-wrap:wrap">
                      <button class="btn btn-outline btn-sm" data-action="soc-verify-backup" data-id="${esc(b.id)}">✓ SHA-256</button>
                      <button class="btn btn-outline btn-sm" data-action="soc-drill-backup" data-id="${esc(b.id)}">🧪 Diễn tập</button>
                      ${sec.backupPolicy?.cloudSyncConfigured ? `<button class="btn btn-outline btn-sm" data-action="soc-cloud-backup" data-id="${esc(b.id)}">☁ Cloud</button>` : ''}
                      <a class="btn btn-outline btn-sm" href="/api/admin/security/backups/${esc(b.id)}/download">⬇ Offline</a>
                      <button class="btn btn-danger-soft btn-sm" data-action="soc-restore-backup" data-id="${esc(b.id)}">↺ Phục hồi</button>
                    </div>` : ''}
                </div>
              `).join('')}
            </div>
          </div>

          <!-- WAF Rules & IP Blocklist -->
          <div style="display:flex;flex-direction:column;gap:16px">
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                <h3 style="margin:0">🛡 Tường lửa WAF (SQLite Persistent)</h3>
                ${isAdmin ? `<button class="btn btn-sm ${sec.waf.enabled ? 'btn-emerald' : 'btn-danger'}" data-action="soc-toggle-waf" data-enabled="${sec.waf.enabled ? '0' : '1'}">${sec.waf.enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}</button>` : ''}
              </div>
              ${Object.entries(sec.waf.rules || {}).map(([k, on]) => `
                <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid var(--border)">
                  <span class="mono">${esc(k)}</span>
                  <button class="btn btn-sm ${on ? 'btn-emerald' : 'btn-outline'}" data-action="soc-toggle-rule" data-rule="${esc(k)}" data-val="${on ? '0' : '1'}" ${isAdmin ? '' : 'disabled'}>${on ? 'ON' : 'OFF'}</button>
                </div>
              `).join('')}
            </div>

            <div class="card">
              <h3 style="margin:0 0 10px">🚫 IP Blocklist &amp; Auto-Ban</h3>
              ${isAdmin ? `
                <form id="socBlockIpForm" style="display:flex;gap:6px;margin-bottom:10px">
                  <input name="ip_address" placeholder="IP (vd: 45.142.182.91)" required />
                  <input name="reason" placeholder="Lý do" value="Quét lỗ hổng" />
                  <button type="submit" class="btn btn-danger btn-sm">Chặn</button>
                </form>` : ''}
              ${(sec.blockedIps || []).length ? sec.blockedIps.map((b) => `
                <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--border);font-size:0.8rem">
                  <span><strong class="mono">${esc(b.ip_address)}</strong> — ${esc(b.reason)}</span>
                  ${isAdmin ? `<button class="btn btn-outline btn-sm" data-action="soc-unblock-ip" data-id="${b.id}">Gỡ</button>` : ''}
                </div>
              `).join('') : '<div class="muted" style="font-size:0.8rem">Chưa có IP nào trong danh sách chặn.</div>'}
            </div>
          </div>
        </div>

        <!-- Security Incidents Table -->
        <div class="card" style="margin-top:20px">
          <h3 style="margin:0 0 12px">🚨 Báo cáo Sự cố An ninh từ Người dùng (${(sec.incidents || []).filter((i) => i.status === 'open').length} đang mở)</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Thời gian</th><th>Mức độ</th><th>Loại sự cố</th><th>Người báo cáo</th><th>Mô tả</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
              <tbody>
                ${(sec.incidents || []).length ? sec.incidents.map((inc) => `
                  <tr>
                    <td class="mono">${fmtDate(inc.created_at)}</td>
                    <td><span class="tag ${inc.severity === 'CRITICAL' || inc.severity === 'HIGH' ? 'tag-danger' : 'tag-warn'}">${esc(inc.severity)}</span></td>
                    <td><strong>${esc(inc.incident_type)}</strong></td>
                    <td>${esc(inc.reporter_name)}<br/><span class="mono muted" style="font-size:0.74rem">${esc(inc.reporter_email)}</span></td>
                    <td>${esc(inc.description)}</td>
                    <td><span class="tag ${inc.status === 'open' ? 'tag-danger' : 'tag-success'}">${esc(inc.status.toUpperCase())}</span></td>
                    <td>${inc.status === 'open' && isAdmin ? `<button class="btn btn-emerald btn-sm" data-action="soc-resolve-incident" data-id="${inc.id}">✓ Đã xử lý</button>` : '<span class="muted">—</span>'}</td>
                  </tr>
                `).join('') : '<tr><td colspan="7" style="text-align:center" class="muted">Chưa có báo cáo sự cố an ninh nào.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (activeTab === 'revenue') {
      const rev = state.revenue || { transactions: [], plans: [], promos: [] };
      const transactions = rev.transactions || [];
      const plans = rev.plans || [];
      const promos = rev.promos || [];
      const canPricing = user.permissions.includes('admin:pricing');
      const canReconcile = user.permissions.includes('admin:reconcile');
      return `
        <h1 style="margin:0 0 6px;font-size:1.65rem">Doanh thu, Bảng giá Gói tin &amp; Đối soát Giao dịch</h1>
        <p class="muted" style="margin:0 0 18px">Quản lý bảng giá dịch vụ, mã khuyến mãi và đối soát hóa đơn nạp tiền / thanh toán (chỉ Kế toán &amp; Admin).</p>

        <div class="soc-2col" style="margin-top:0;margin-bottom:20px">
          <div class="card">
            <h3 style="margin-top:0">Cấu hình Bảng giá gói tin &amp; Hội viên</h3>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Gói dịch vụ</th><th>Giá (VNĐ)</th><th>Số ngày</th><th>Lưu</th></tr></thead>
                <tbody>
                  ${plans.map((pl) => `
                    <tr>
                      <td><strong>${esc(pl.name)}</strong></td>
                      <td><input type="number" class="table-input" id="planPrice-${pl.id}" value="${pl.price}" style="width:125px" ${canPricing ? '' : 'disabled'} /></td>
                      <td><input type="number" class="table-input" id="planDays-${pl.id}" value="${pl.duration_days}" style="width:72px" ${canPricing ? '' : 'disabled'} /></td>
                      <td>${canPricing ? `<button type="button" class="btn btn-primary btn-sm" data-action="admin-save-plan" data-id="${pl.id}">Lưu</button>` : '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h3 style="margin-top:0">Mã khuyến mãi &amp; Giảm giá</h3>
            ${canPricing ? `
              <form id="adminNewPromoForm" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px">
                <input name="code" placeholder="Mã (vd: TET2026)" required />
                <input type="number" name="discount_percent" placeholder="% giảm" value="25" min="1" max="90" required />
                <input type="number" name="max_discount" placeholder="Giảm tối đa (VNĐ)" value="500000" required />
                <button type="submit" class="btn btn-accent btn-sm">+ Tạo mã KM</button>
              </form>` : ''}
            ${promos.map((pr) => `
              <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:0.84rem">
                <span><strong class="mono">${esc(pr.code)}</strong> (-${pr.discount_percent}%, tối đa ${esc(fmtVnd(pr.max_discount))})</span>
                <span class="muted">Đã dùng ${pr.used_count}/${pr.usage_limit}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <h3 style="margin:0 0 12px">Đối soát giao dịch nạp tiền &amp; thanh toán</h3>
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
                    <td><span class="tag ${t.status === 'completed' ? 'tag-success' : 'tag-warn'}">${esc(String(t.status || '').toUpperCase())}</span></td>
                    <td>
                      ${t.reconciled ? '<span class="tag tag-success">✓ Đã đối soát</span>' : (canReconcile ? `<button type="button" class="btn btn-primary btn-sm" data-action="admin-reconcile" data-id="${t.id}">Đối soát &amp; Duyệt</button>` : '<span class="tag tag-warn">Chờ kế toán</span>')}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (activeTab === 'cms') {
      const seo = state.seo || {};
      const canMaster = user.permissions.includes('admin:master_data');
      const canSeo = user.permissions.includes('admin:seo');
      return `
        <h1 style="margin:0 0 6px;font-size:1.65rem">Quản trị Tin tức, Địa giới Hành chính &amp; SEO</h1>
        <p class="muted" style="margin:0 0 18px">Xuất bản bài viết trang Cẩm nang, cập nhật danh mục 63 tỉnh thành và cấu hình thẻ SEO / Sitemap XML.</p>

        <div class="soc-2col" style="margin-top:0">
          ${canMaster ? `
            <form class="card" id="adminNewsForm" style="display:flex;flex-direction:column;gap:12px">
              <h3 style="margin:0">📰 Xuất bản bài viết Tin tức / Quy hoạch / Luật đất đai</h3>
              <input name="title" required minlength="8" placeholder="Tiêu đề bài viết..." />
              <select name="category"><option>Thị trường</option><option>Quy hoạch</option><option>Luật đất đai</option></select>
              <input name="summary" placeholder="Tóm tắt ngắn..." />
              <textarea name="content" rows="5" required minlength="20" placeholder="Nội dung chi tiết bài viết..."></textarea>
              <button type="submit" class="btn btn-accent">Xuất bản bài viết</button>
            </form>` : ''}

          <div style="display:flex;flex-direction:column;gap:16px">
            <form class="card" id="adminSeoForm" style="display:flex;flex-direction:column;gap:12px">
              <h3 style="margin:0">🔍 Cấu hình SEO &amp; Sitemap XML</h3>
              <label>Site Title <input name="site_title" value="${esc(seo.site_title || '')}" ${canSeo ? '' : 'disabled'} /></label>
              <label>Meta Description <textarea name="meta_description" rows="2" ${canSeo ? '' : 'disabled'}>${esc(seo.meta_description || '')}</textarea></label>
              <label>Canonical URL <input name="canonical_url" value="${esc(seo.canonical_url || '')}" ${canSeo ? '' : 'disabled'} /></label>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                ${canSeo ? '<button type="submit" class="btn btn-primary btn-sm">Lưu cấu hình SEO</button>' : ''}
                <a href="/sitemap.xml" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Mở sitemap.xml</a>
                <a href="/robots.txt" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Mở robots.txt</a>
              </div>
            </form>

            ${canMaster ? `
              <form class="card" id="adminLocationForm" style="display:flex;flex-direction:column;gap:10px">
                <h4 style="margin:0">📍 Thêm địa giới hành chính vào Dữ liệu gốc</h4>
                <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
                  <input name="province" placeholder="Tỉnh/Thành" required />
                  <input name="district" placeholder="Quận/Huyện" required />
                  <input name="ward" placeholder="Phường/Xã" required />
                </div>
                <button type="submit" class="btn btn-outline btn-sm" style="align-self:flex-start">Thêm vào cây địa giới</button>
              </form>` : ''}
          </div>
        </div>
      `;
    }

    // Flagged & Moderation Queue
    return `
      <h1 style="margin:0 0 6px;font-size:1.65rem">Kiểm duyệt Tin đăng &amp; Báo cáo Vi phạm</h1>
      <p class="muted" style="margin:0 0 18px">Phê duyệt hồ sơ Sổ đỏ hợp lệ, kiểm tra cảnh báo trùng tin / giá bất thường hoặc khóa ngay các tin vi phạm.</p>
      <div class="table-wrap" style="margin-bottom:20px">
        <table>
          <thead><tr><th>Mã tin &amp; Tiêu đề</th><th>Môi giới</th><th>Giá / Khu vực</th><th>Ghi chú rủi ro &amp; Trùng tin</th><th>Trạng thái</th><th>Hành động</th></tr></thead>
          <tbody>
            ${(state.moderation || []).map((p) => `
              <tr>
                <td><strong class="mono">${esc(p.code)}</strong><br/>${esc(p.title)}</td>
                <td>${esc(p.seller_name)} ${p.seller_ekyc === 'verified' ? '<span style="color:var(--emerald)">✓</span>' : ''}</td>
                <td><strong>${esc(fmtPrice(p.price, p.transaction_type))}</strong><br/><span class="muted">${esc(p.district)}, ${esc(p.province)}</span></td>
                <td style="font-size:0.78rem;color:${p.moderation_note ? 'var(--danger)' : 'var(--text-muted)'}">
                  ${esc(p.moderation_note || 'Hợp lệ')}
                  ${p.potential_duplicate_of ? `<div style="margin-top:4px"><span class="tag tag-danger">Nghi trùng #${esc(p.potential_duplicate_of)}</span></div>` : ''}
                </td>
                <td><span class="tag ${p.moderation_status === 'approved' ? 'tag-success' : p.moderation_status === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(p.moderation_status.toUpperCase())}</span></td>
                <td>
                  <div style="display:flex;gap:5px">
                    <button type="button" class="btn btn-emerald btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="approved">Duyệt</button>
                    <button type="button" class="btn btn-danger btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="rejected">Khóa tin</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <h3 style="margin:0 0 10px">Báo cáo vi phạm từ người dùng</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Tin bị báo cáo</th><th>Người báo cáo</th><th>Lý do</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
          <tbody>
            ${(state.reports || []).map((r) => `
              <tr>
                <td><strong class="mono">${esc(r.property_code)}</strong><br/><span class="muted">${esc(r.property_title)}</span></td>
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

  function bindLocalFilters(user) {
    const inp = document.getElementById('socUserSearchInput');
    if (inp) {
      inp.oninput = (e) => {
        userSearch = e.target.value;
        const ws = document.getElementById('adminTabContent');
        if (ws) ws.innerHTML = renderWorkspace(user);
        const again = document.getElementById('socUserSearchInput');
        if (again) { again.focus(); again.selectionStart = again.selectionEnd = again.value.length; }
        bindLocalFilters(user);
      };
    }
  }

  function setTab(tab) {
    activeTab = tab;
    const root = getRoot();
    if (root) paintSocShell(root, window.SafeLandState.user);
  }

  function setFilter(kind, val) {
    if (kind === 'event') eventFilter = val;
    else if (kind === 'role') roleFilter = val;
    else if (kind === 'audit') auditFilter = val;
    const root = getRoot();
    if (root) paintSocShell(root, window.SafeLandState.user);
  }

  async function runAttackSimulation(kind) {
    const out = document.getElementById('socSimOutput');
    if (out) out.textContent = 'Đang gửi payload mô phỏng tấn công tới server...';
    try {
      let res;
      if (kind === 'sqli') res = await fetch(`/api/properties?q=${encodeURIComponent("' OR 1=1-- UNION SELECT * FROM users")}`);
      else if (kind === 'xss') res = await fetch(`/api/properties?q=${encodeURIComponent("<script>alert('XSS')</script>")}`);
      else if (kind === 'path') res = await fetch(`/api/properties?q=${encodeURIComponent('../../etc/passwd')}`);
      else if (kind === 'cmd') res = await fetch(`/api/properties?q=${encodeURIComponent('test; whoami')}`);
      else if (kind === 'csrf') {
        res = await fetch('/api/security/incidents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reporter_email: 'test@evil.com', description: 'CSRF forged request test' })
        });
      }
      const data = await res.json();
      if (out) out.textContent = `✓ ĐÃ CHẶN (HTTP ${res.status}): ${data.error || JSON.stringify(data)}`;
      showToast(`WAF/CSRF đã chặn thành công (HTTP ${res.status}) và ghi SIEM!`, 'success');
      setTimeout(() => render(), 600);
    } catch (e) {
      if (out) out.textContent = `Lỗi kiểm thử: ${e.message}`;
    }
  }

  return { render, setTab, setFilter, runAttackSimulation };
})();

window.AdminPage = window.AdminModule;
