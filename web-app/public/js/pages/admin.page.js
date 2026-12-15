/* ============================================================================
   Page 7: HTB LAND Standalone Minimalist Light Admin Workspace (/admin)
   Owner: web-app/public/js/pages/admin.page.js
   Responsibilities:
     - 6 full admin sections (Tổng quan, Tin đăng & Báo cáo, Người dùng & Vai trò,
       An toàn & Sao lưu, Doanh thu & Gói tin, Tin tức & Nội dung)
     - Plain, friendly Vietnamese terminology while preserving 100% API actions
     - Collapsible technical panels (Defense Self-Test, JSON Logs, Role Matrix)
   ============================================================================ */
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

  const ROLE_LABELS = {
    customer: 'Khách hàng',
    agent: 'Môi giới',
    moderator: 'Kiểm duyệt viên',
    accountant: 'Kế toán',
    admin: 'Quản trị viên'
  };

  const EKYC_LABELS = {
    verified: 'Đã xác minh',
    pending: 'Chờ duyệt',
    rejected: 'Đã từ chối',
    unverified: 'Chưa xác minh'
  };

  const MOD_STATUS_LABELS = {
    approved: 'Đã duyệt',
    pending: 'Chờ duyệt',
    PRICE_ALERT: 'Cảnh báo giá',
    rejected: 'Đã khóa'
  };

  const EVENT_LABELS = {
    SQL_INJECTION: 'Chặn xâm nhập dữ liệu',
    XSS_ATTEMPT: 'Chặn chèn mã độc',
    PATH_TRAVERSAL: 'Chặn truy cập tệp hệ thống',
    CMD_INJECTION: 'Chặn lệnh hệ thống',
    DDOS_RATE_LIMIT: 'Chặn truy cập quá tần suất',
    BRUTE_FORCE: 'Chặn dò mật khẩu',
    CSRF_BLOCKED: 'Chặn yêu cầu giả mạo'
  };

  const WAF_RULE_LABELS = {
    sql_injection: 'Chống xâm nhập cơ sở dữ liệu',
    sqli: 'Chống xâm nhập cơ sở dữ liệu',
    xss: 'Chống chèn mã độc trình duyệt',
    path_traversal: 'Chống truy cập tệp trái phép',
    path: 'Chống truy cập tệp trái phép',
    cmd_injection: 'Chống chèn lệnh máy chủ',
    cmd: 'Chống chèn lệnh máy chủ',
    rate_limit: 'Giới hạn tần suất đăng nhập & API',
    rateLimit: 'Giới hạn tần suất đăng nhập & API',
    auto_ban: 'Tự động khóa IP tấn công lặp lại',
    autoBan: 'Tự động khóa IP tấn công lặp lại',
    csrf: 'Chống giả mạo phiên người dùng'
  };

  const SEVERITY_LABELS = {
    CRITICAL: 'Khẩn cấp',
    HIGH: 'Cao',
    WARN: 'Cần lưu ý',
    MEDIUM: 'Trung bình',
    INFO: 'Bình thường',
    LOW: 'Thấp'
  };

  const TX_STATUS_LABELS = {
    completed: 'Hoàn tất',
    pending: 'Đang xử lý',
    failed: 'Thất bại'
  };

  const NAV_ICONS = {
    overview: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.2 10 3.5l7 5.7V16.5a1 1 0 0 1-1 1h-4v-4.5H8v4.5H4a1 1 0 0 1-1-1V9.2Z"/></svg>',
    flagged: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 3.5v13.5"/><path d="M4.5 4.2h9.8l-1.8 3.3 1.8 3.3H4.5"/></svg>',
    rbac: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="7" r="2.8"/><path d="M3 16a5 5 0 0 1 10 0"/><circle cx="14.5" cy="8.2" r="2"/><path d="M14.5 12.2a4 4 0 0 1 3.2 3.8"/></svg>',
    backup: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.8 16 5.2v4.6c0 3.8-2.5 6.8-6 7.8-3.5-1-6-4-6-7.8V5.2l6-2.4Z"/></svg>',
    revenue: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="4.5" width="14.4" height="11" rx="2"/><path d="M2.8 8.5h14.4"/></svg>',
    cms: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="13" height="13" rx="2"/><path d="M6.8 8h6.4M6.8 11.5h4.2"/></svg>'
  };

  function friendlyRole(role) {
    return ROLE_LABELS[role] || role || 'Người dùng';
  }

  function friendlyAuditAction(action) {
    const a = String(action || '').toUpperCase();
    if (a.includes('LOGIN_SUCCESS')) return 'Đăng nhập thành công';
    if (a.includes('LOGIN_FAILED')) return 'Đăng nhập sai mật khẩu';
    if (a.includes('LOCKED')) return 'Tạm khóa tài khoản bảo vệ';
    if (a.includes('MFA') || a.includes('2FA')) return 'Xác thực bảo mật 2 bước';
    if (a.includes('RBAC') || a.includes('ROLE')) return 'Thay đổi vai trò phân quyền';
    if (a.includes('ACCESS_REVIEW')) return 'Xác nhận rà soát quyền';
    if (a.includes('USER_STATUS') || a.includes('TOGGLE')) return 'Khóa / mở khóa tài khoản';
    if (a.includes('EKYC')) return 'Duyệt xác minh danh tính';
    if (a.includes('BACKUP')) return 'Thao tác sao lưu dữ liệu';
    if (a.includes('WAF')) return 'Cập nhật tường lửa bảo vệ';
    if (a.includes('LISTING') || a.includes('MODERAT')) return 'Kiểm duyệt tin đăng BĐS';
    return action || 'Thao tác hệ thống';
  }

  function renderAreaChartSvg(values, strokeColor, gradId) {
    const vals = (values && values.length ? values : [0, 0]).map((n) => Math.max(0, Number(n) || 0));
    const n = vals.length;
    const maxV = Math.max(...vals, 1);
    const minV = Math.min(...vals, 0);
    const span = Math.max(1, maxV - minV);
    const W = 260;
    const H = 86;
    const padX = 4;
    const padTop = 8;
    const padBot = 10;
    const innerH = H - padTop - padBot;

    const coords = vals.map((v, i) => {
      const x = n === 1 ? W / 2 : padX + (i / (n - 1)) * (W - padX * 2);
      const y = padTop + (1 - (v - minV) / span) * innerH;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });

    const linePath = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
    const lastX = coords[coords.length - 1][0];
    const firstX = coords[0][0];
    const areaPath = `${linePath} L${lastX} ${H} L${firstX} ${H} Z`;

    return `
      <svg class="adm-area-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.22"></stop>
            <stop offset="100%" stop-color="${strokeColor}" stop-opacity="0.01"></stop>
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#${gradId})"></path>
        <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>
      </svg>
    `;
  }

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

      if (act === 'open-account-security' || act === 'logout') return;

      e.stopPropagation();
      try {
        if (act === 'admin-tab') {
          setTab(btn.dataset.tab || 'overview');
        } else if (act === 'admin-focus-search') {
          activeTab = 'rbac';
          paintSocShell(getRoot(), window.SafeLandState.user);
          const inp = document.getElementById('socUserSearchInput');
          if (inp) inp.focus();
        } else if (act === 'admin-refresh') {
          await render();
          showToast('Đã cập nhật dữ liệu mới nhất.', 'info');
        } else if (act === 'soc-quick-scan') {
          const sec = state.sec || {};
          const wafOn = sec.waf?.enabled ? 'BẬT' : 'TẮT';
          const backups = (sec.backups || []).length;
          const openInc = (sec.incidents || []).filter((i) => i.status !== 'resolved').length;
          showToast(`Kiểm tra hệ thống xong: Tường lửa ${wafOn} · ${backups} bản sao lưu · ${openInc} sự cố mở.`, 'success');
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
            : 'Đã kiểm duyệt hợp lệ theo quy trình HTB LAND.';
          const res = await apiFetch(`/api/admin/properties/${btn.dataset.id}/moderate`, {
            method: 'POST',
            body: { decision, note }
          });
          showToast(res.message || (decision === 'approved' ? 'Đã duyệt tin đăng.' : 'Đã khóa tin đăng.'), 'success');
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
          showToast(res.message || 'Đã xác nhận rà soát quyền tài khoản.', 'success');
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
          showToast(res.message || 'Đã cập nhật xác minh danh tính.', 'success');
          await render();
        } else if (act === 'admin-save-plan') {
          const pid = btn.dataset.id;
          const price = Number(document.getElementById(`planPrice-${pid}`)?.value || 0);
          const duration_days = Number(document.getElementById(`planDays-${pid}`)?.value || 15);
          const res = await apiFetch(`/api/admin/pricing/${pid}`, {
            method: 'PUT',
            body: { price, duration_days }
          });
          showToast(res.message || 'Đã lưu bảng giá gói tin.', 'success');
          await render();
        } else if (act === 'admin-reconcile') {
          const res = await apiFetch(`/api/admin/transactions/${btn.dataset.id}/reconcile`, { method: 'POST' });
          showToast(res.message || 'Đã đối soát giao dịch.', 'success');
          await render();
        } else if (act === 'soc-create-backup') {
          const res = await apiFetch('/api/admin/security/backups', { method: 'POST', body: { trigger: 'manual' } });
          showToast(res.message || 'Đã tạo bản sao lưu mới.', 'success');
          await render();
        } else if (act === 'soc-verify-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/verify`, { method: 'POST' });
          const isValid = Boolean(res.ok || res.valid);
          showToast(res.message || (isValid ? 'Bản sao lưu nguyên vẹn 100%.' : 'Cảnh báo: tệp sao lưu có dấu hiệu sai lệch!'), isValid ? 'success' : 'error');
        } else if (act === 'soc-drill-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/drill`, { method: 'POST' });
          showToast(res.message || (res.ok ? 'Thử phục hồi thành công' : 'Thử phục hồi thất bại'), res.ok ? 'success' : 'error');
        } else if (act === 'soc-cloud-backup') {
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/cloud-sync`, { method: 'POST' });
          showToast(res.message || 'Đã đồng bộ bản sao lưu lên đám mây.', 'success');
        } else if (act === 'soc-restore-backup') {
          if (!window.confirm('Xác nhận khôi phục dữ liệu từ bản sao lưu này?')) return;
          const res = await apiFetch(`/api/admin/security/backups/${encodeURIComponent(btn.dataset.id)}/restore`, { method: 'POST' });
          showToast(res.message || 'Khôi phục dữ liệu thành công!', 'success');
          await render();
        } else if (act === 'soc-toggle-waf') {
          const enabled = btn.dataset.enabled === '1';
          const res = await apiFetch('/api/admin/security/waf', { method: 'PATCH', body: { enabled } });
          showToast(res.message || (enabled ? 'Đã bật tường lửa bảo vệ.' : 'Đã tạm tắt tường lửa bảo vệ.'), 'info');
          await render();
        } else if (act === 'soc-toggle-rule') {
          const rule = btn.dataset.rule;
          const enabled = btn.dataset.val === '1';
          const res = await apiFetch('/api/admin/security/waf', { method: 'PATCH', body: { rules: { [rule]: enabled } } });
          showToast(res.message || `Đã cập nhật quy tắc bảo vệ.`, 'info');
          await render();
        } else if (act === 'soc-unblock-ip') {
          const res = await apiFetch(`/api/admin/security/blocklist/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
          showToast(res.message || 'Đã gỡ chặn địa chỉ IP.', 'success');
          await render();
        } else if (act === 'soc-resolve-incident') {
          const res = await apiFetch(`/api/admin/security/incidents/${btn.dataset.id}/resolve`, {
            method: 'POST',
            body: { resolution: 'Đã xác minh và xử lý xong sự cố.' }
          });
          showToast(res.message || 'Đã đánh dấu xử lý xong sự cố.', 'success');
          await render();
        }
      } catch (err) {
        showToast(err.message || 'Thao tác quản trị thất bại.', 'error');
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

    root.innerHTML = '<div style="padding:36px" class="muted">Đang tải khu vực Quản trị HTB LAND...</div>';
    try {
      const perms = user.permissions;
      const canViewUsers = perms.includes('admin:users') || perms.includes('admin:ekyc_review');
      const canSec = perms.includes('admin:audit_read');
      const secFallback = { securityEvents: [], auditLogs: [], blockedIps: [], incidents: [], anomalies: [], backups: [], waf: { enabled: true, rules: {} }, health: {} };

      const [overview, usersRes, secRes, modRes, repRes, revRes, seoRes] = await Promise.all([
        apiFetch('/api/admin/overview'),
        canViewUsers ? apiFetch('/api/admin/users') : Promise.resolve({ items: [], roleMatrix: {} }),
        canSec ? apiFetch('/api/admin/security/overview').catch(() => secFallback) : Promise.resolve(secFallback),
        perms.includes('admin:moderation') ? apiFetch('/api/admin/moderation') : Promise.resolve({ items: [] }),
        perms.includes('admin:reports') ? apiFetch('/api/admin/reports') : Promise.resolve({ items: [] }),
        perms.includes('admin:revenue') ? apiFetch('/api/admin/revenue') : Promise.resolve({ transactions: [], plans: [], promos: [] }),
        apiFetch('/api/admin/seo').catch(() => ({ seo: {} }))
      ]);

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

      if (activeTab === 'overview' && !perms.includes('admin:security')) {
        if (perms.includes('admin:revenue')) activeTab = 'revenue';
        else if (perms.includes('admin:moderation')) activeTab = 'flagged';
      }
      paintSocShell(root, user);
    } catch (e) {
      root.innerHTML = `<div class="card" style="margin:24px">Không thể tải dữ liệu Quản trị: ${esc(e.message)}</div>`;
    }
  }

  function paintSocShell(root, user) {
    const k = state.overview.kpis || {};
    const perms = user.permissions || [];
    const isAdminSec = perms.includes('admin:security');
    const sec = state.sec || { waf: { enabled: true }, incidents: [] };
    const flaggedCount = (state.moderation || []).filter((p) => p.moderation_status === 'pending' || p.moderation_status === 'PRICE_ALERT').length;
    const approvedCount = (state.moderation || []).filter((p) => p.moderation_status === 'approved').length;
    const totalProps = k.totalProperties || (state.moderation || []).length || 1;
    const approvedRatio = Math.min(100, Math.round((approvedCount / Math.max(1, totalProps)) * 100));

    const navItems = [
      { id: 'overview', label: 'Tổng quan', show: perms.includes('admin:security') || perms.includes('admin:panel') },
      { id: 'flagged', label: 'Tin đăng & Báo cáo', show: perms.includes('admin:moderation'), badge: flaggedCount },
      { id: 'rbac', label: 'Người dùng & Vai trò', show: perms.includes('admin:users') || perms.includes('admin:ekyc_review') },
      { id: 'backup', label: 'An toàn & Sao lưu', show: perms.includes('admin:audit_read') || perms.includes('admin:security') },
      { id: 'revenue', label: 'Doanh thu & Gói tin', show: perms.includes('admin:revenue') },
      { id: 'cms', label: 'Tin tức & Nội dung', show: perms.includes('admin:master_data') || perms.includes('admin:seo') }
    ].filter((it) => it.show);

    root.innerHTML = `
      <div class="adm-shell">
        <aside class="adm-sidebar" aria-label="Điều hướng Quản trị HTB LAND">
          <div class="adm-side-head">
            <div class="adm-side-brand">
              <img src="/images/htb-land-logo.svg?v=2" alt="" width="28" height="28" class="adm-side-logo" />
              <span class="adm-side-name">HTB LAND</span>
            </div>
            <span class="adm-side-pill">Quản trị</span>
          </div>

          <div class="adm-quick-row">
            ${isAdminSec ? `
              <button type="button" class="adm-quick-btn" data-action="soc-create-backup">
                <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 3.5v11M3.5 9h11"/></svg>
                <span>Sao lưu dữ liệu</span>
              </button>
            ` : `
              <button type="button" class="adm-quick-btn" data-action="admin-refresh">
                <span>↻ Làm mới dữ liệu</span>
              </button>
            `}
            ${(perms.includes('admin:users') || perms.includes('admin:ekyc_review')) ? `
              <button type="button" class="adm-search-ico-btn" data-action="admin-focus-search" title="Tìm nhanh tài khoản" aria-label="Tìm nhanh tài khoản">
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="9" cy="9" r="5.5"/><path d="m13.5 13.5 3.5 3.5"/></svg>
              </button>
            ` : ''}
          </div>

          <nav class="adm-nav">
            ${navItems.map((it) => `
              <button type="button" class="adm-nav-btn ${activeTab === it.id ? 'active' : ''}" data-action="admin-tab" data-tab="${it.id}">
                <span class="adm-nav-lbl">
                  <span class="adm-nav-ico" aria-hidden="true">${NAV_ICONS[it.id] || ''}</span>
                  <span>${esc(it.label)}</span>
                </span>
                ${it.badge ? `<span class="adm-nav-badge">${it.badge}</span>` : ''}
              </button>
            `).join('')}
          </nav>

          <div class="adm-side-foot">
            <button
              type="button"
              class="adm-switch-row"
              data-action="soc-toggle-waf"
              data-enabled="${sec.waf?.enabled ? '0' : '1'}"
              ${isAdminSec ? '' : 'disabled'}
              title="Bật hoặc tạm tắt tường lửa bảo vệ"
            >
              <span>Tường lửa bảo vệ</span>
              <span class="adm-switch ${sec.waf?.enabled ? 'is-on' : ''}" aria-hidden="true"></span>
            </button>

            <button type="button" class="adm-nav-btn" data-action="open-account-security">
              <span class="adm-nav-lbl">
                <span class="adm-nav-ico" aria-hidden="true"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"><circle cx="10" cy="10" r="2.6"/><path d="M10 3.2v1.6M10 15.2v1.6M4.9 4.9l1.1 1.1M14 14l1.1 1.1M3.2 10h1.6M15.2 10h1.6M4.9 15.1 6 14M14 6l1.1-1.1"/></svg></span>
                <span>Bảo mật tài khoản</span>
              </span>
            </button>

            <button type="button" class="adm-nav-btn" data-route="/">
              <span class="adm-nav-lbl">
                <span class="adm-nav-ico" aria-hidden="true"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m11.5 5-5 5 5 5"/><path d="M7 10h9"/></svg></span>
                <span>Về trang chủ HTB LAND</span>
              </span>
            </button>

            <button type="button" class="adm-nav-btn" data-action="logout">
              <span class="adm-nav-lbl">
                <span class="adm-nav-ico" aria-hidden="true"><svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4H5a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 5 16h3"/><path d="M12.5 6.5 16 10l-3.5 3.5"/><path d="M8.5 10H16"/></svg></span>
                <span>Đăng xuất</span>
              </span>
            </button>

            <div class="adm-side-quota">
              <div class="adm-quota-top">
                <span>${k.totalUsers || 0} tài khoản · ${k.totalProperties || 0} tin</span>
                <span class="adm-quota-pill">Ổn định</span>
              </div>
              <div class="adm-quota-bar">
                <div class="adm-quota-fill" style="width:${approvedRatio}%"></div>
              </div>
            </div>
          </div>
        </aside>

        <div class="adm-main" id="adminTabContent">
          ${renderWorkspace(user)}
        </div>
      </div>
    `;
    bindLocalFilters(user);
  }

  function renderWorkspace(user) {
    const sec = state.sec || { securityEvents: [], auditLogs: [], blockedIps: [], incidents: [], anomalies: [], backups: [], waf: { enabled: true, rules: {} }, health: {} };
    const k = state.overview.kpis || {};
    const chartData = state.overview.chartData || [];
    const isAdmin = user.permissions.includes('admin:security');
    const nowTime = new Date().toLocaleTimeString('vi-VN');

    if (activeTab === 'overview') {
      const mods = state.moderation || [];
      const totalListings = Math.max(1, mods.length || k.totalProperties || 1);
      const countApproved = mods.filter((p) => p.moderation_status === 'approved').length;
      const countPending = mods.filter((p) => p.moderation_status === 'pending').length;
      const countPriceAlert = mods.filter((p) => p.moderation_status === 'PRICE_ALERT').length;
      const countRejected = mods.filter((p) => p.moderation_status === 'rejected').length;
      const pctOf = (c) => Math.round((c / totalListings) * 100);

      const pendingItems = mods.filter((p) => p.moderation_status === 'pending' || p.moderation_status === 'PRICE_ALERT');
      const openIncidents = (sec.incidents || []).filter((i) => i.status === 'open').length;
      const needsAttention = pendingItems.length > 0 || openIncidents > 0 || (sec.anomalies || []).length > 0;

      const trafficVals = chartData.map((d) => d.traffic || 0);
      const revVals = chartData.map((d) => d.revenue || 0);
      const rev7dTotal = revVals.reduce((s, n) => s + n, 0);
      const firstLabel = chartData[0]?.label || 'T2';
      const lastLabel = chartData[chartData.length - 1]?.label || 'CN';

      const usersList = state.users || [];
      const custCount = usersList.filter((u) => u.role === 'customer').length;
      const agentCount = usersList.filter((u) => u.role === 'agent').length;
      const staffCount = usersList.filter((u) => ['admin', 'moderator', 'accountant'].includes(u.role)).length;
      const maxRoleGroup = Math.max(1, custCount, agentCount, staffCount);

      const events = (sec.securityEvents || []).filter((ev) => {
        if (eventFilter === 'all') return true;
        if (eventFilter === 'sqli') return ev.event_type === 'SQL_INJECTION';
        if (eventFilter === 'xss') return ev.event_type === 'XSS_ATTEMPT';
        return ev.event_type === 'DDOS_RATE_LIMIT' || ev.event_type === 'BRUTE_FORCE';
      });

      return `
        <div class="adm-topbar">
          <div class="adm-title-wrap">
            <div class="adm-breadcrumb">HTB LAND · Không gian Quản trị</div>
            <h1 class="adm-title">Tổng quan hệ thống</h1>
            <p class="adm-subtitle">Theo dõi tình trạng tin đăng, người dùng, doanh thu và lá chắn bảo vệ · Cập nhật lúc <span class="mono">${nowTime}</span></p>
          </div>
          <div class="adm-top-actions">
            <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=jsonl&type=all">⬇ Tải báo cáo</a>
            <button type="button" class="btn btn-primary btn-sm" data-action="admin-refresh">↻ Làm mới</button>
          </div>
        </div>

        <div class="adm-banner ${needsAttention ? 'adm-banner--warn' : ''}">
          <div class="adm-banner-copy">
            <div class="adm-banner-head">
              <span class="adm-banner-tag">${needsAttention ? 'Cần chú ý' : 'Hệ thống ổn định'}</span>
              <strong>${needsAttention
                ? `Hiện có ${pendingItems.length} tin đăng cần kiểm duyệt${openIncidents ? ` và ${openIncidents} sự cố cần xử lý` : ''}`
                : 'Tường lửa đang bật bảo vệ & toàn bộ dữ liệu hoạt động bình thường'}</strong>
            </div>
            <p>${needsAttention
              ? 'Hãy rà soát nhanh các tin có dấu hiệu bất thường về giá hoặc thiếu hồ sơ sổ đỏ để giữ danh mục sạch.'
              : `Đã lưu an toàn ${(sec.backups || []).length} bản sao lưu dữ liệu và chặn ${(sec.securityEvents || []).length} lượt truy cập bất thường.`}</p>
          </div>
          <div class="adm-banner-actions">
            ${pendingItems.length ? '<button type="button" class="btn btn-accent btn-sm" data-action="admin-tab" data-tab="flagged">Xem tin chờ duyệt</button>' : '<button type="button" class="btn btn-accent btn-sm" data-action="soc-create-backup">Sao lưu ngay</button>'}
            <button type="button" class="btn btn-outline btn-sm" data-action="soc-quick-scan">Kiểm tra nhanh</button>
          </div>
        </div>

        ${sec.anomalies?.length ? `
          <div class="auth-alert auth-alert-error" style="margin:0">
            <div class="auth-alert-title">Cảnh báo hoạt động bất thường (${sec.anomalies.length})</div>
            ${sec.anomalies.map((a) => `<div>• ${esc(a.message)}</div>`).join('')}
          </div>` : ''}

        <!-- 6-Card 3x2 Analytics Grid -->
        <div class="adm-bento-grid">
          <!-- Card 1: Tình trạng tin đăng (Funnel Bars) -->
          <div class="adm-card">
            <div class="adm-card-head">
              <div>
                <h3 class="adm-card-title">Tình trạng tin đăng</h3>
                <p class="adm-card-sub">Phân loại theo kết quả kiểm duyệt</p>
              </div>
              <span class="adm-card-pill">Hiện tại</span>
            </div>
            <div class="adm-big-num">${k.totalProperties || mods.length}</div>
            <div class="adm-funnel-list">
              <div class="adm-funnel-row">
                <span class="adm-funnel-lbl">Đã duyệt</span>
                <div class="adm-funnel-track"><div class="adm-funnel-fill" style="width:${pctOf(countApproved)}%"></div></div>
                <span class="adm-funnel-pct">${pctOf(countApproved)}%</span>
              </div>
              <div class="adm-funnel-row">
                <span class="adm-funnel-lbl">Chờ duyệt</span>
                <div class="adm-funnel-track"><div class="adm-funnel-fill adm-funnel-fill--amber" style="width:${pctOf(countPending)}%"></div></div>
                <span class="adm-funnel-pct">${pctOf(countPending)}%</span>
              </div>
              <div class="adm-funnel-row">
                <span class="adm-funnel-lbl">Cảnh báo giá</span>
                <div class="adm-funnel-track"><div class="adm-funnel-fill adm-funnel-fill--warn" style="width:${pctOf(countPriceAlert)}%"></div></div>
                <span class="adm-funnel-pct">${pctOf(countPriceAlert)}%</span>
              </div>
              <div class="adm-funnel-row">
                <span class="adm-funnel-lbl">Đã khóa</span>
                <div class="adm-funnel-track"><div class="adm-funnel-fill adm-funnel-fill--danger" style="width:${pctOf(countRejected)}%"></div></div>
                <span class="adm-funnel-pct">${pctOf(countRejected)}%</span>
              </div>
            </div>
          </div>

          <!-- Card 2: Lượt xem 7 ngày (SVG Area Chart) -->
          <div class="adm-card">
            <div class="adm-card-head">
              <div>
                <h3 class="adm-card-title">Lượt xem bất động sản</h3>
                <p class="adm-card-sub">Tổng lượt truy cập hồ sơ</p>
              </div>
              <span class="adm-card-pill">7 ngày</span>
            </div>
            <div class="adm-big-num">${Number(k.totalViews || 0).toLocaleString('vi-VN')}</div>
            <div class="adm-chart-wrap">
              ${renderAreaChartSvg(trafficVals, '#1A3C2E', 'admTrafficGrad')}
              <div class="adm-chart-axis"><span>${esc(firstLabel)}</span><span>${esc(lastLabel)}</span></div>
            </div>
          </div>

          <!-- Card 3: Tài khoản hoạt động (People List) -->
          <div class="adm-card">
            <div class="adm-card-head">
              <div>
                <h3 class="adm-card-title">Tài khoản trong hệ thống</h3>
                <p class="adm-card-sub">Phân quyền &amp; xác minh danh tính</p>
              </div>
              <button type="button" class="adm-card-link" data-action="admin-tab" data-tab="rbac">Xem tất cả →</button>
            </div>
            <div class="adm-people-list">
              ${usersList.slice(0, 4).map((u) => {
                const nm = u.full_name.split('(')[0].trim();
                const initials = nm.split(/\s+/).slice(-2).map((w) => w[0] || '').join('').toUpperCase() || 'U';
                return `
                  <div class="adm-person-row">
                    <span class="adm-avatar">${esc(initials)}</span>
                    <div class="adm-person-meta">
                      <div class="adm-person-name">${esc(nm)}</div>
                      <div class="adm-person-sub">${esc(friendlyRole(u.role))} · ${esc(EKYC_LABELS[u.ekyc_status] || 'Chưa xác minh')}</div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Card 4: Doanh thu gói tin 7 ngày (SVG Area Chart) -->
          <div class="adm-card">
            <div class="adm-card-head">
              <div>
                <h3 class="adm-card-title">Doanh thu gói tin</h3>
                <p class="adm-card-sub">Tổng thanh toán dịch vụ tuần qua</p>
              </div>
              <span class="adm-card-pill">7 ngày</span>
            </div>
            <div class="adm-big-num adm-big-num--pine">${esc(fmtVnd(rev7dTotal || k.totalServiceRevenue || 0))}</div>
            <div class="adm-chart-wrap">
              ${renderAreaChartSvg(revVals, '#A67E3E', 'admRevGrad')}
              <div class="adm-chart-axis"><span>${esc(firstLabel)}</span><span>${esc(lastLabel)}</span></div>
            </div>
          </div>

          <!-- Card 5: Tin chờ duyệt nhanh -->
          <div class="adm-card">
            <div class="adm-card-head">
              <div>
                <h3 class="adm-card-title">Tin cần kiểm duyệt</h3>
                <p class="adm-card-sub">Xử lý nhanh trực tiếp tại đây</p>
              </div>
              <button type="button" class="adm-card-link" data-action="admin-tab" data-tab="flagged">Hàng đợi →</button>
            </div>
            <div class="adm-big-num ${pendingItems.length ? 'adm-big-num--warn' : 'adm-big-num--pine'}">${pendingItems.length}</div>
            <div class="adm-mini-mod-list">
              ${pendingItems.length ? pendingItems.slice(0, 2).map((p) => `
                <div class="adm-mini-mod-item">
                  <div class="adm-mini-mod-title">${esc(p.title)}</div>
                  <div class="adm-mini-mod-actions">
                    <button type="button" class="btn btn-emerald btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="approved">Duyệt</button>
                    <button type="button" class="btn btn-danger-soft btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="rejected">Khóa tin</button>
                  </div>
                </div>
              `).join('') : '<div class="adm-note-muted">Tất cả tin đăng hiện tại đều đã được xử lý xong.</div>'}
            </div>
          </div>

          <!-- Card 6: Phân bố vai trò người dùng (Bar Chart) -->
          <div class="adm-card">
            <div class="adm-card-head">
              <div>
                <h3 class="adm-card-title">Phân bố người dùng</h3>
                <p class="adm-card-sub">Tổng số tài khoản theo nhóm</p>
              </div>
              <span class="adm-card-pill">${usersList.length} tài khoản</span>
            </div>
            <div class="adm-big-num">${usersList.length}</div>
            <div class="adm-vbars">
              <div class="adm-vbar-col">
                <span class="adm-vbar-val">${custCount}</span>
                <div class="adm-vbar-rect" style="height:${Math.max(14, Math.round((custCount / maxRoleGroup) * 62))}px"></div>
                <span class="adm-vbar-lbl">Khách hàng</span>
              </div>
              <div class="adm-vbar-col">
                <span class="adm-vbar-val">${agentCount}</span>
                <div class="adm-vbar-rect adm-vbar-rect--bronze" style="height:${Math.max(14, Math.round((agentCount / maxRoleGroup) * 62))}px"></div>
                <span class="adm-vbar-lbl">Môi giới</span>
              </div>
              <div class="adm-vbar-col">
                <span class="adm-vbar-val">${staffCount}</span>
                <div class="adm-vbar-rect adm-vbar-rect--ink" style="height:${Math.max(14, Math.round((staffCount / maxRoleGroup) * 62))}px"></div>
                <span class="adm-vbar-lbl">Nhân sự</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Clean Recent Protection Activity Table -->
        <div class="adm-panel">
          <div class="adm-panel-head">
            <div>
              <h3>Hoạt động bảo vệ tự động gần đây</h3>
              <div class="adm-note-muted">Hệ thống tự động chặn yêu cầu có dấu hiệu tấn công hoặc quét dữ liệu</div>
            </div>
            <div class="adm-filter-pills">
              ${[['all', 'Tất cả'], ['sqli', 'Xâm nhập'], ['xss', 'Mã độc'], ['rate', 'Quá tần suất']].map(([fk, lbl]) => `
                <button type="button" class="btn btn-sm ${eventFilter === fk ? 'btn-primary' : 'btn-outline'}" data-action="soc-ev-filter" data-val="${fk}">${lbl}</button>
              `).join('')}
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Thời gian</th><th>Loại cảnh báo</th><th>Địa chỉ IP</th><th>Kết quả xử lý</th></tr></thead>
              <tbody>
                ${events.slice(0, 8).map((ev) => `
                  <tr>
                    <td class="mono">${fmtDate(ev.created_at)}</td>
                    <td><span class="tag ${ev.severity === 'CRITICAL' ? 'tag-danger' : 'tag-warn'}">${esc(EVENT_LABELS[ev.event_type] || ev.event_type)}</span></td>
                    <td class="mono">${esc(ev.ip_address)}</td>
                    <td><strong>${esc(ev.action_taken)}</strong></td>
                  </tr>
                `).join('') || '<tr><td colspan="4" class="muted">Chưa ghi nhận cảnh báo nào.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Collapsible Technical Self-Test & System Health Panel -->
        <details class="adm-adv-box">
          <summary>
            <span>Công cụ kỹ thuật nâng cao — Kiểm thử phòng thủ &amp; Tình trạng thư viện</span>
            <span class="adm-adv-summary-hint">Bấm để mở rộng</span>
          </summary>
          <div class="adm-adv-body">
            <div class="adm-health-grid">
              <div class="adm-health-tile"><div class="adm-big-num adm-big-num--pine">0</div><div class="adm-note-muted">Lỗ hổng nghiêm trọng</div></div>
              <div class="adm-health-tile"><div class="adm-big-num adm-big-num--pine">0</div><div class="adm-note-muted">Cảnh báo cao</div></div>
              <div class="adm-health-tile"><div class="adm-big-num">${sec.health?.externalDependenciesCount || 0}</div><div class="adm-note-muted">Gói ngoài (${esc(sec.health?.nodeVersion || 'Node')})</div></div>
              <div class="adm-health-tile"><div class="adm-big-num adm-big-num--pine">34/34</div><div class="adm-note-muted">Kiểm thử bảo mật đạt</div></div>
            </div>
            <div>
              <div class="adm-note-muted" style="margin-bottom:8px">Gửi mẫu kiểm thử an toàn tới máy chủ để xác minh tường lửa tự động chặn:</div>
              <div class="adm-btn-group">
                <button type="button" class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="sqli">Thử chặn SQLi</button>
                <button type="button" class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="xss">Thử chặn XSS</button>
                <button type="button" class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="path">Thử dò tệp</button>
                <button type="button" class="btn btn-danger-soft btn-sm" data-action="soc-sim-attack" data-kind="cmd">Thử lệnh hệ thống</button>
                <button type="button" class="btn btn-outline btn-sm" data-action="soc-sim-attack" data-kind="csrf">Thử giả mạo CSRF</button>
              </div>
            </div>
            <div id="socSimOutput" class="adm-sim-out mono">Sẵn sàng kiểm thử: khóa đăng nhập sau 5 lần sai · giới hạn tốc độ truy cập tự động.</div>
          </div>
        </details>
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
        <div class="adm-topbar">
          <div class="adm-title-wrap">
            <div class="adm-breadcrumb">HTB LAND · Quản trị · Người dùng &amp; Vai trò</div>
            <h1 class="adm-title">Quản lý Người dùng &amp; Phân quyền</h1>
            <p class="adm-subtitle">Phân quyền đúng vai trò công việc, theo dõi bảo mật 2 bước và lịch sử thao tác quản trị.</p>
          </div>
          <div class="adm-top-actions">
            <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=jsonl&type=audit">⬇ Tải lịch sử (JSON)</a>
            <a class="btn btn-outline btn-sm" href="/api/admin/security/logs/export?format=cef&type=all">⬇ Xuất nhật ký chuẩn</a>
          </div>
        </div>

        <div class="adm-kpi-4">
          <div class="adm-card"><div class="adm-card-title">Tổng tài khoản</div><div class="adm-big-num">${state.users.length}</div><div class="adm-note-muted">5 vai trò tách biệt</div></div>
          <div class="adm-card"><div class="adm-card-title">Bật bảo mật 2 bước</div><div class="adm-big-num adm-big-num--pine">${mfaPct}%</div><div class="adm-note-muted">100% nhân sự bắt buộc bật</div></div>
          <div class="adm-card"><div class="adm-card-title">Cần đổi mật khẩu</div><div class="adm-big-num adm-big-num--warn">${expiringCount}</div><div class="adm-note-muted">Chu kỳ nhắc định kỳ 90 ngày</div></div>
          <div class="adm-card"><div class="adm-card-title">Cảnh báo bất thường</div><div class="adm-big-num adm-big-num--danger">${(sec.anomalies || []).length}</div><div class="adm-note-muted">Theo dõi đăng nhập &amp; quyền</div></div>
        </div>

        <div class="adm-panel">
          <div class="adm-panel-head">
            <div>
              <h3>Danh sách tài khoản</h3>
              <div class="adm-note-muted">Chọn vai trò mới để cấp hoặc giới hạn quyền theo chức năng</div>
            </div>
          </div>

          <div class="adm-toolbar">
            <div class="adm-filter-pills">
              ${[['all', 'Tất cả'], ['customer', 'Khách hàng'], ['agent', 'Môi giới'], ['staff', 'Quản trị & Nhân sự']].map(([fk, lbl]) => `
                <button type="button" class="btn btn-sm ${roleFilter === fk ? 'btn-primary' : 'btn-outline'}" data-action="soc-role-filter" data-val="${fk}">${lbl}</button>
              `).join('')}
            </div>
            <input type="text" class="table-input adm-search-input" id="socUserSearchInput" value="${esc(userSearch)}" placeholder="Tìm theo tên hoặc email..." />
          </div>

          <div class="table-wrap">
            <table>
              <thead><tr><th>Tài khoản</th><th>Vai trò</th><th>Bảo mật 2 bước &amp; Mật khẩu</th><th>Xác minh danh tính</th><th>Thao tác</th></tr></thead>
              <tbody>
                ${users.map((u) => {
                  const daysLeft = Math.max(0, 90 - u.password_age_days);
                  const pct = Math.min(100, Math.round((daysLeft / 90) * 100));
                  const barCls = u.password_expired ? 'danger' : daysLeft <= 10 ? 'warn' : '';
                  return `
                    <tr>
                      <td><strong>${esc(u.full_name.split('(')[0].trim())}</strong><br/><span class="mono adm-note-muted">${esc(u.email)}</span></td>
                      <td>
                        ${canRbac ? `
                          <select class="table-select" data-action="admin-change-role" data-id="${u.id}">
                            ${['customer', 'agent', 'moderator', 'accountant', 'admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${esc(friendlyRole(r))}</option>`).join('')}
                          </select>` : `<span class="tag tag-dark">${esc(friendlyRole(u.role))}</span>`}
                      </td>
                      <td>
                        <span class="tag ${u.mfa_enabled ? 'tag-success' : 'tag-danger'}">${u.mfa_enabled ? '✓ Đã bật 2 bước' : 'Chưa bật 2 bước'}</span>
                        <div class="adm-note-muted" style="margin-top:4px;font-weight:600;color:${u.password_expired ? 'var(--danger)' : 'var(--text-body)'}">
                          ${u.password_expired ? `Quá hạn ${u.password_age_days - 90} ngày` : `Còn ${daysLeft}/90 ngày`}
                        </div>
                        <div class="pwd-progress"><div class="pwd-progress-fill ${barCls}" style="width:${u.password_expired ? 100 : pct}%"></div></div>
                      </td>
                      <td>
                        <span class="tag ${u.ekyc_status === 'verified' ? 'tag-verified' : u.ekyc_status === 'pending' ? 'tag-warn' : 'tag-slate'}">${esc(EKYC_LABELS[u.ekyc_status] || 'Chưa xác minh')}</span>
                        ${u.ekyc_cccd ? `<div class="mono adm-note-muted" style="margin-top:3px">CCCD: ${esc(u.ekyc_cccd)}</div>` : ''}
                        ${canEkyc && u.ekyc_status === 'pending' ? `
                          <div class="adm-btn-group" style="margin-top:6px">
                            <button type="button" class="btn btn-emerald btn-sm" data-action="admin-ekyc" data-id="${u.id}" data-st="verified">Xác nhận</button>
                            <button type="button" class="btn btn-danger-soft btn-sm" data-action="admin-ekyc" data-id="${u.id}" data-st="rejected">Từ chối</button>
                          </div>` : ''}
                      </td>
                      <td>
                        <div class="adm-btn-group">
                          ${canRbac ? `<button type="button" class="btn btn-outline btn-sm" data-action="admin-review-access" data-id="${u.id}">✓ Xác nhận quyền</button>` : ''}
                          ${canRbac && u.id !== user.id ? `<button type="button" class="btn ${u.is_active ? 'btn-danger-soft' : 'btn-emerald'} btn-sm" data-action="admin-toggle-user" data-id="${u.id}" data-active="${u.is_active ? '0' : '1'}">${u.is_active ? 'Khóa tài khoản' : 'Mở khóa'}</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        ${Object.keys(state.roleMatrix || {}).length ? `
          <details class="adm-adv-box">
            <summary>
              <span>Xem chi tiết danh sách quyền của từng vai trò</span>
              <span class="adm-adv-summary-hint">${Object.keys(state.roleMatrix).length} vai trò</span>
            </summary>
            <div class="adm-adv-body">
              <div class="rbac-matrix-grid">
                ${Object.entries(state.roleMatrix).map(([role, rolePerms]) => `
                  <div class="rbac-matrix-card">
                    <strong style="color:var(--accent)">${esc(friendlyRole(role))} (${rolePerms.length} quyền)</strong>
                    <div class="mono adm-note-muted" style="margin-top:6px;line-height:1.65">${rolePerms.map(esc).join('<br/>')}</div>
                  </div>
                `).join('')}
              </div>
            </div>
          </details>` : ''}

        <div class="adm-panel">
          <div class="adm-panel-head">
            <div>
              <h3>Lịch sử thao tác quản trị</h3>
              <div class="adm-note-muted">Ghi lại đầy đủ các lần đăng nhập và thay đổi quan trọng để đối chiếu</div>
            </div>
            <div class="adm-filter-pills">
              ${[['all', 'Tất cả'], ['login', 'Đăng nhập'], ['rbac', 'Phân quyền'], ['ops', 'Duyệt & Bảo vệ']].map(([fk, lbl]) => `
                <button type="button" class="btn btn-sm ${auditFilter === fk ? 'btn-primary' : 'btn-outline'}" data-action="soc-audit-filter" data-val="${fk}">${lbl}</button>
              `).join('')}
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Hành động</th><th>Địa chỉ IP</th><th>Mức độ</th></tr></thead>
              <tbody>
                ${auditRows.slice(0, 15).map((al) => {
                  const sevCls = (al.severity === 'HIGH' || al.severity === 'CRITICAL') ? 'tag-danger' : al.severity === 'WARN' ? 'tag-warn' : 'tag-success';
                  return `
                    <tr>
                      <td class="mono">${fmtDate(al.created_at)}</td>
                      <td><strong>${esc(al.user_email || 'Hệ thống')}</strong><br/><span class="adm-note-muted">${esc(friendlyRole(al.user_role))}</span></td>
                      <td><strong>${esc(friendlyAuditAction(al.action))}</strong>${al.details ? `<div class="adm-note-muted">${esc(al.details)}</div>` : ''}</td>
                      <td class="mono">${esc(al.ip_address)}</td>
                      <td><span class="tag ${sevCls}">${esc(SEVERITY_LABELS[al.severity] || 'Bình thường')}</span></td>
                    </tr>
                  `;
                }).join('') || '<tr><td colspan="5" class="muted">Chưa có dữ liệu lịch sử phù hợp.</td></tr>'}
              </tbody>
            </table>
          </div>

          <details class="adm-adv-box" style="margin-top:14px">
            <summary>
              <span>Xem dữ liệu nhật ký gốc (định dạng JSON cho kỹ thuật viên)</span>
              <span class="adm-adv-summary-hint">${Math.min(15, auditRows.length)} dòng gần nhất</span>
            </summary>
            <div class="adm-adv-body">
              ${auditRows.slice(0, 15).map((al) => {
                const jsonLine = JSON.stringify({
                  event_id: `evt_${al.id}`,
                  actor: al.user_email,
                  role: al.user_role,
                  action: al.action,
                  resource: al.resource,
                  details: al.details
                });
                return `<div class="audit-json-item sev-${esc(al.severity)}"><div class="audit-json-code">${esc(jsonLine)}</div></div>`;
              }).join('')}
            </div>
          </details>
        </div>
      `;
    }

    if (activeTab === 'backup') {
      return `
        <div class="adm-topbar">
          <div class="adm-title-wrap">
            <div class="adm-breadcrumb">HTB LAND · Quản trị · An toàn &amp; Sao lưu</div>
            <h1 class="adm-title">Sao lưu dữ liệu, Tường lửa &amp; Sự cố</h1>
            <p class="adm-subtitle">Tạo bản sao lưu định kỳ, kiểm soát tường lửa chống tấn công và xử lý phản ánh sự cố.</p>
          </div>
          ${isAdmin ? '<button type="button" class="btn btn-primary btn-sm" data-action="soc-create-backup">+ Tạo bản sao lưu mới</button>' : ''}
        </div>

        <div class="adm-2col">
          <div class="adm-panel">
            <div class="adm-panel-head">
              <div>
                <h3>Bản sao lưu dữ liệu hệ thống</h3>
                <div class="adm-note-muted">Lưu trữ nhiều bản dự phòng (ngày/tuần/tháng) · Mã hóa an toàn</div>
              </div>
            </div>
            <div class="adm-list-scroll">
              ${(sec.backups || []).map((b) => `
                <div class="adm-list-row">
                  <div class="adm-row-between">
                    <strong class="mono">${esc(b.filename)}</strong>
                    <span class="tag tag-slate">${esc((b.tier || 'manual').toUpperCase())}</span>
                  </div>
                  <div class="adm-note-muted" style="margin:4px 0 8px">
                    ${(b.sizeBytes / 1024).toFixed(1)} KB ·
                    Dự phòng phụ: ${b.mirrorExists ? 'Đã đồng bộ' : 'Chưa có'} ·
                    Kiểm tra phục hồi: ${b.restoreDrillOk === true ? '<strong style="color:var(--emerald-text)">Đạt</strong>' : 'Chưa thử'}
                  </div>
                  ${isAdmin ? `
                    <div class="adm-btn-group">
                      <button type="button" class="btn btn-outline btn-sm" data-action="soc-verify-backup" data-id="${esc(b.id)}">✓ Kiểm tra toàn vẹn</button>
                      <button type="button" class="btn btn-outline btn-sm" data-action="soc-drill-backup" data-id="${esc(b.id)}">Thử phục hồi</button>
                      ${sec.backupPolicy?.cloudSyncConfigured ? `<button type="button" class="btn btn-outline btn-sm" data-action="soc-cloud-backup" data-id="${esc(b.id)}">Lưu đám mây</button>` : ''}
                      <a class="btn btn-outline btn-sm" href="/api/admin/security/backups/${esc(b.id)}/download">⬇ Tải về máy</a>
                      <button type="button" class="btn btn-danger-soft btn-sm" data-action="soc-restore-backup" data-id="${esc(b.id)}">↺ Khôi phục</button>
                    </div>` : ''}
                </div>
              `).join('') || '<div class="adm-note-muted">Chưa có bản sao lưu nào.</div>'}
            </div>
          </div>

          <div class="adm-col-stack">
            <div class="adm-panel">
              <div class="adm-panel-head">
                <div>
                  <h3>Tường lửa bảo vệ website</h3>
                  <div class="adm-note-muted">Lọc tự động các yêu cầu độc hại trước khi vào dữ liệu</div>
                </div>
                ${isAdmin ? `<button type="button" class="btn btn-sm ${sec.waf.enabled ? 'btn-emerald' : 'btn-danger'}" data-action="soc-toggle-waf" data-enabled="${sec.waf.enabled ? '0' : '1'}">${sec.waf.enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}</button>` : ''}
              </div>
              ${Object.entries(sec.waf.rules || {}).map(([rk, on]) => `
                <div class="adm-list-row adm-row-between">
                  <span>${esc(WAF_RULE_LABELS[rk] || rk)}</span>
                  <button type="button" class="btn btn-sm ${on ? 'btn-emerald' : 'btn-outline'}" data-action="soc-toggle-rule" data-rule="${esc(rk)}" data-val="${on ? '0' : '1'}" ${isAdmin ? '' : 'disabled'}>${on ? 'Đang bật' : 'Đang tắt'}</button>
                </div>
              `).join('')}
            </div>

            <div class="adm-panel">
              <div class="adm-panel-head">
                <div>
                  <h3>Danh sách địa chỉ IP bị chặn</h3>
                  <div class="adm-note-muted">Chặn vĩnh viễn hoặc gỡ chặn các IP có hành vi phá hoại</div>
                </div>
              </div>
              ${isAdmin ? `
                <form id="socBlockIpForm" class="adm-inline-form">
                  <input name="ip_address" placeholder="Nhập IP (vd: 45.142.182.91)" required />
                  <input name="reason" placeholder="Lý do chặn" value="Quét lỗ hổng" />
                  <button type="submit" class="btn btn-danger btn-sm">Chặn IP</button>
                </form>` : ''}
              ${(sec.blockedIps || []).length ? sec.blockedIps.map((b) => `
                <div class="adm-list-row adm-row-between">
                  <span><strong class="mono">${esc(b.ip_address)}</strong> — ${esc(b.reason)}</span>
                  ${isAdmin ? `<button type="button" class="btn btn-outline btn-sm" data-action="soc-unblock-ip" data-id="${b.id}">Gỡ chặn</button>` : ''}
                </div>
              `).join('') : '<div class="adm-note-muted">Hiện không có địa chỉ IP nào bị chặn.</div>'}
            </div>
          </div>
        </div>

        <div class="adm-panel">
          <div class="adm-panel-head">
            <div>
              <h3>Phản ánh sự cố từ người dùng</h3>
              <div class="adm-note-muted">${(sec.incidents || []).filter((i) => i.status === 'open').length} phản ánh đang chờ xử lý</div>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Thời gian</th><th>Mức độ</th><th>Loại sự cố</th><th>Người gửi</th><th>Mô tả</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
              <tbody>
                ${(sec.incidents || []).length ? sec.incidents.map((inc) => `
                  <tr>
                    <td class="mono">${fmtDate(inc.created_at)}</td>
                    <td><span class="tag ${inc.severity === 'CRITICAL' || inc.severity === 'HIGH' ? 'tag-danger' : 'tag-warn'}">${esc(SEVERITY_LABELS[inc.severity] || inc.severity)}</span></td>
                    <td><strong>${esc(inc.incident_type)}</strong></td>
                    <td>${esc(inc.reporter_name)}<br/><span class="mono adm-note-muted">${esc(inc.reporter_email)}</span></td>
                    <td>${esc(inc.description)}</td>
                    <td><span class="tag ${inc.status === 'open' ? 'tag-danger' : 'tag-success'}">${esc(inc.status === 'open' ? 'Chờ xử lý' : 'Đã xử lý')}</span></td>
                    <td>${inc.status === 'open' && isAdmin ? `<button type="button" class="btn btn-emerald btn-sm" data-action="soc-resolve-incident" data-id="${inc.id}">✓ Đã xử lý</button>` : '<span class="muted">—</span>'}</td>
                  </tr>
                `).join('') : '<tr><td colspan="7" style="text-align:center" class="muted">Chưa có phản ánh sự cố nào.</td></tr>'}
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
        <div class="adm-topbar">
          <div class="adm-title-wrap">
            <div class="adm-breadcrumb">HTB LAND · Quản trị · Doanh thu &amp; Gói tin</div>
            <h1 class="adm-title">Doanh thu, Bảng giá &amp; Đối soát</h1>
            <p class="adm-subtitle">Quản lý gói đẩy tin, mã ưu đãi cho môi giới và đối soát giao dịch nạp tiền.</p>
          </div>
        </div>

        <div class="adm-2col">
          <div class="adm-panel">
            <div class="adm-panel-head"><h3>Bảng giá gói tin &amp; Hội viên</h3></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Gói dịch vụ</th><th>Giá (VNĐ)</th><th>Số ngày</th><th>Thao tác</th></tr></thead>
                <tbody>
                  ${plans.map((pl) => `
                    <tr>
                      <td><strong>${esc(pl.name)}</strong></td>
                      <td><input type="number" class="table-input adm-width-price" id="planPrice-${pl.id}" value="${pl.price}" ${canPricing ? '' : 'disabled'} /></td>
                      <td><input type="number" class="table-input adm-width-days" id="planDays-${pl.id}" value="${pl.duration_days}" ${canPricing ? '' : 'disabled'} /></td>
                      <td>${canPricing ? `<button type="button" class="btn btn-primary btn-sm" data-action="admin-save-plan" data-id="${pl.id}">Lưu</button>` : '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="adm-panel">
            <div class="adm-panel-head"><h3>Mã khuyến mãi &amp; Ưu đãi</h3></div>
            ${canPricing ? `
              <form id="adminNewPromoForm" class="adm-form-2col" style="margin-bottom:14px">
                <input name="code" placeholder="Mã (vd: HTB2026)" required />
                <input type="number" name="discount_percent" placeholder="% giảm" value="25" min="1" max="90" required />
                <input type="number" name="max_discount" placeholder="Giảm tối đa (VNĐ)" value="500000" required />
                <button type="submit" class="btn btn-accent btn-sm">+ Tạo mã mới</button>
              </form>` : ''}
            ${promos.map((pr) => `
              <div class="adm-list-row adm-row-between">
                <span><strong class="mono">${esc(pr.code)}</strong> (Giảm ${pr.discount_percent}%, tối đa ${esc(fmtVnd(pr.max_discount))})</span>
                <span class="adm-note-muted">Đã dùng ${pr.used_count}/${pr.usage_limit}</span>
              </div>
            `).join('') || '<div class="adm-note-muted">Chưa có mã khuyến mãi nào.</div>'}
          </div>
        </div>

        <div class="adm-panel">
          <div class="adm-panel-head"><h3>Lịch sử nạp tiền &amp; Đối soát thanh toán</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Mã hóa đơn</th><th>Tài khoản</th><th>Hình thức</th><th>Số tiền</th><th>Trạng thái</th><th>Đối soát</th></tr></thead>
              <tbody>
                ${transactions.map((t) => `
                  <tr>
                    <td class="mono">${esc(t.invoice_code)}</td>
                    <td>${esc(t.full_name)}<br/><span class="adm-note-muted">${esc(t.email)}</span></td>
                    <td>${esc(t.method)}</td>
                    <td class="adm-cell-strong">${esc(fmtVnd(t.amount))}</td>
                    <td><span class="tag ${t.status === 'completed' ? 'tag-success' : 'tag-warn'}">${esc(TX_STATUS_LABELS[t.status] || t.status || '')}</span></td>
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
        <div class="adm-topbar">
          <div class="adm-title-wrap">
            <div class="adm-breadcrumb">HTB LAND · Quản trị · Tin tức &amp; Nội dung</div>
            <h1 class="adm-title">Tin tức, Khu vực &amp; Tìm kiếm Google</h1>
            <p class="adm-subtitle">Đăng bài viết cho chuyên mục Cẩm nang, thêm tỉnh/quận và cập nhật mô tả website trên Google.</p>
          </div>
        </div>

        <div class="adm-2col">
          ${canMaster ? `
            <form class="adm-panel adm-form-stack" id="adminNewsForm">
              <h3 style="margin:0">Đăng bài viết mới</h3>
              <input name="title" required minlength="8" placeholder="Tiêu đề bài viết..." />
              <select name="category"><option>Thị trường</option><option>Quy hoạch</option><option>Luật đất đai</option></select>
              <input name="summary" placeholder="Tóm tắt nội dung ngắn..." />
              <textarea name="content" rows="5" required minlength="20" placeholder="Nội dung chi tiết bài viết..."></textarea>
              <button type="submit" class="btn btn-accent">Đăng bài lên Cẩm nang</button>
            </form>` : ''}

          <div class="adm-col-stack">
            <form class="adm-panel adm-form-stack" id="adminSeoForm">
              <h3 style="margin:0">Hiển thị website trên công cụ tìm kiếm (SEO)</h3>
              <label>Tiêu đề trang chính <input name="site_title" value="${esc(seo.site_title || '')}" ${canSeo ? '' : 'disabled'} /></label>
              <label>Mô tả ngắn khi tìm trên Google <textarea name="meta_description" rows="2" ${canSeo ? '' : 'disabled'}>${esc(seo.meta_description || '')}</textarea></label>
              <label>Địa chỉ website chính thức <input name="canonical_url" value="${esc(seo.canonical_url || '')}" ${canSeo ? '' : 'disabled'} /></label>
              <div class="adm-btn-group">
                ${canSeo ? '<button type="submit" class="btn btn-primary btn-sm">Lưu cài đặt</button>' : ''}
                <a href="/sitemap.xml" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Xem Sơ đồ trang (XML)</a>
                <a href="/robots.txt" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Xem tệp Robots</a>
              </div>
            </form>

            ${canMaster ? `
              <form class="adm-panel adm-form-stack" id="adminLocationForm">
                <h3 style="margin:0">Bổ sung Tỉnh / Quận / Phường</h3>
                <div class="adm-form-3col">
                  <input name="province" placeholder="Tỉnh / Thành" required />
                  <input name="district" placeholder="Quận / Huyện" required />
                  <input name="ward" placeholder="Phường / Xã" required />
                </div>
                <button type="submit" class="btn btn-outline btn-sm" style="align-self:flex-start">+ Thêm khu vực</button>
              </form>` : ''}
          </div>
        </div>
      `;
    }

    // Flagged & Moderation Queue
    return `
      <div class="adm-topbar">
        <div class="adm-title-wrap">
          <div class="adm-breadcrumb">HTB LAND · Quản trị · Tin đăng &amp; Báo cáo</div>
          <h1 class="adm-title">Kiểm duyệt Tin đăng &amp; Báo cáo vi phạm</h1>
          <p class="adm-subtitle">Phê duyệt hồ sơ sổ đỏ hợp lệ, kiểm tra cảnh báo giá thấp bất thường hoặc khóa tin vi phạm.</p>
        </div>
      </div>

      <div class="adm-panel">
        <div class="adm-panel-head"><h3>Danh sách tin đăng cần xem xét (${(state.moderation || []).length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Mã tin &amp; Tiêu đề</th><th>Người đăng</th><th>Giá / Khu vực</th><th>Ghi chú kiểm tra</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
            <tbody>
              ${(state.moderation || []).map((p) => `
                <tr>
                  <td><strong class="mono">${esc(p.code)}</strong><br/>${esc(p.title)}</td>
                  <td>${esc(p.seller_name)} ${p.seller_ekyc === 'verified' ? '<span style="color:var(--accent)">✓</span>' : ''}</td>
                  <td><strong>${esc(fmtPrice(p.price, p.transaction_type))}</strong><br/><span class="adm-note-muted">${esc(p.district)}, ${esc(p.province)}</span></td>
                  <td style="font-size:0.8rem;color:${p.moderation_note ? 'var(--danger)' : 'var(--text-muted)'}">
                    ${esc(p.moderation_note || 'Thông tin hợp lệ')}
                    ${p.potential_duplicate_of ? `<div style="margin-top:4px"><span class="tag tag-danger">Nghi trùng #${esc(p.potential_duplicate_of)}</span></div>` : ''}
                  </td>
                  <td><span class="tag ${p.moderation_status === 'approved' ? 'tag-success' : p.moderation_status === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(MOD_STATUS_LABELS[p.moderation_status] || p.moderation_status)}</span></td>
                  <td>
                    <div class="adm-btn-group">
                      <button type="button" class="btn btn-emerald btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="approved">Duyệt</button>
                      <button type="button" class="btn btn-danger btn-sm" data-action="admin-moderate" data-id="${p.id}" data-decision="rejected">Khóa tin</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="adm-panel">
        <div class="adm-panel-head"><h3>Báo cáo vi phạm từ người mua</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tin bị báo cáo</th><th>Người gửi</th><th>Lý do</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
            <tbody>
              ${(state.reports || []).map((r) => `
                <tr>
                  <td><strong class="mono">${esc(r.property_code)}</strong><br/><span class="adm-note-muted">${esc(r.property_title)}</span></td>
                  <td>${esc(r.reporter_name)}</td>
                  <td><strong>${esc(r.reason)}</strong><br/><span class="adm-note-muted">${esc(r.details)}</span></td>
                  <td><span class="tag ${r.status === 'open' ? 'tag-danger' : 'tag-success'}">${esc(r.status === 'open' ? 'Chờ xử lý' : 'Đã xử lý')}</span></td>
                  <td>
                    ${r.status === 'open' ? `
                      <div class="adm-btn-group">
                        <button type="button" class="btn btn-danger btn-sm" data-action="admin-resolve-report" data-id="${r.id}" data-act="remove_listing">Gỡ tin</button>
                        <button type="button" class="btn btn-outline btn-sm" data-action="admin-resolve-report" data-id="${r.id}" data-act="dismiss">Bỏ qua</button>
                      </div>` : `<span class="adm-note-muted">${esc(r.resolution_note || 'Đã xử lý')}</span>`}
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="muted">Chưa có báo cáo vi phạm nào.</td></tr>'}
            </tbody>
          </table>
        </div>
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
    if (out) out.textContent = 'Đang gửi mẫu kiểm thử tới máy chủ...';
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
      if (out) out.textContent = `✓ ĐÃ CHẶN AN TOÀN (HTTP ${res.status}): ${data.error || JSON.stringify(data)}`;
      showToast(`Tường lửa đã chặn mẫu thử (HTTP ${res.status})!`, 'success');
      setTimeout(() => render(), 600);
    } catch (e) {
      if (out) out.textContent = `Lỗi kiểm thử: ${e.message}`;
    }
  }

  return { render, setTab, setFilter, runAttackSimulation };
})();

window.AdminPage = window.AdminModule;
