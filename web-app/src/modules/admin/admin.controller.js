'use strict';

const { getDb, createNotification } = require('../../config/db');
const { requirePermission, requireAnyPermission, ROLE_PERMISSIONS, STAFF_ROLES, sanitizeUser } = require('../../middlewares/auth.middleware');
const { generateSecret, getOtpAuthUri } = require('../../utils/totp');
const { cleanString, toSafeNumber, escapeHtml } = require('../../middlewares/validate.middleware');
const { logAudit } = require('../../utils/logger');
const { hydrateProperty } = require('../properties/properties.controller');

function registerAdminRoutes(app) {
  // Overview stats (Accessible to Admin, Moderator, Accountant)
  app.get('/api/admin/overview', requirePermission('admin:panel'), (req, res) => {
    const db = getDb();
    const totalUsers = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    const totalProperties = db.prepare('SELECT COUNT(*) AS c FROM properties').get().c;
    const pendingProperties = db.prepare("SELECT COUNT(*) AS c FROM properties WHERE moderation_status = 'pending'").get().c;
    const openReports = db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'open'").get().c;
    const pendingEkyc = db.prepare("SELECT COUNT(*) AS c FROM users WHERE ekyc_status = 'pending'").get().c;
    const totalViews = db.prepare('SELECT COALESCE(SUM(views_count), 0) AS s FROM properties').get().s;
    const totalDeposits = db.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM wallet_transactions WHERE type = 'deposit' AND status = 'completed'").get().s;
    const totalServiceRevenue = db.prepare("SELECT COALESCE(SUM(ABS(amount)), 0) AS s FROM wallet_transactions WHERE type IN ('purchase','membership') AND status = 'completed'").get().s;
    const blockedAttacks = db.prepare('SELECT COUNT(*) AS c FROM security_events').get().c;

    // 7-day trend chart data
    const chartData = [
      { label: 'T2', listings: 4, revenue: 1450000, traffic: 820 },
      { label: 'T3', listings: 6, revenue: 2100000, traffic: 1140 },
      { label: 'T4', listings: 5, revenue: 1850000, traffic: 990 },
      { label: 'T5', listings: 8, revenue: 3200000, traffic: 1480 },
      { label: 'T6', listings: 9, revenue: 2950000, traffic: 1620 },
      { label: 'T7', listings: 11, revenue: 4100000, traffic: 1950 },
      { label: 'CN', listings: totalProperties, revenue: totalServiceRevenue, traffic: totalViews }
    ];

    res.json(200, {
      kpis: {
        totalUsers,
        totalProperties,
        pendingProperties,
        openReports,
        pendingEkyc,
        totalViews,
        totalDeposits,
        totalServiceRevenue,
        blockedAttacks
      },
      chartData
    });
  });

  // Moderation Queue + Duplicate Detection
  app.get('/api/admin/moderation', requirePermission('admin:moderation'), (req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc
      FROM properties p JOIN users u ON u.id = p.seller_id
      ORDER BY CASE p.moderation_status WHEN 'PRICE_ALERT' THEN 0 WHEN 'pending' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END ASC, p.created_at DESC
    `).all().map((row) => ({
      ...hydrateProperty(row),
      moderation_note: row.moderation_note || ''
    }));

    // Simple duplicate detector by normalized address + area + price
    const seen = new Map();
    const flagged = rows.map((r) => {
      const sig = `${r.province}|${r.district}|${Math.round(r.area)}|${Math.round(r.price / 100000000)}`;
      const dupOf = seen.get(sig) || null;
      if (!dupOf) seen.set(sig, r.code);
      return { ...r, potential_duplicate_of: dupOf };
    });

    res.json(200, { items: flagged });
  });

  app.post('/api/admin/properties/:id/moderate', requirePermission('admin:moderation'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const decision = cleanString(req.body.decision, 20); // approved | rejected | removed
    const note = cleanString(req.body.note, 300);

    if (!['approved', 'rejected', 'removed'].includes(decision)) {
      return res.json(400, { error: 'Quyết định kiểm duyệt không hợp lệ.' });
    }
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
    if (!prop) return res.json(404, { error: 'Không tìm thấy tin đăng.' });

    const visible = decision === 'approved' ? 1 : 0;
    db.prepare('UPDATE properties SET moderation_status = ?, moderation_note = ?, is_visible = ?, updated_at = ? WHERE id = ?')
      .run(decision, note, visible, Date.now(), id);

    createNotification({
      userId: prop.seller_id,
      category: 'moderation',
      title: decision === 'approved' ? `✅ Tin ${prop.code} đã được duyệt hiển thị` : `⚠️ Tin ${prop.code} bị từ chối kiểm duyệt`,
      body: decision === 'approved'
        ? `Tin "${prop.title}" đã được duyệt và đang hiển thị công khai trên HTB Land.`
        : `Tin "${prop.title}" chưa đạt yêu cầu kiểm duyệt.${note ? ' Lý do: ' + note : ''}`,
      linkView: 'agent',
      linkTab: 'listings'
    });

    logAudit({
      user: req.user,
      action: `LISTING_${decision.toUpperCase()}`,
      resource: `/api/admin/properties/${id}/moderate`,
      severity: decision === 'approved' ? 'INFO' : 'WARN',
      ip: req.clientIp,
      details: `Kiểm duyệt tin ${prop.code} -> ${decision}${note ? ` (${note})` : ''}`
    });

    res.json(200, { message: `Đã cập nhật trạng thái kiểm duyệt tin ${prop.code} thành ${decision.toUpperCase()}.` });
  });

  // Violation Reports Management
  app.get('/api/admin/reports', requirePermission('admin:reports'), (req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT r.*, p.code AS property_code, p.title AS property_title, p.moderation_status
      FROM reports r JOIN properties p ON p.id = r.property_id
      ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END ASC, r.created_at DESC
    `).all();
    res.json(200, { items: rows });
  });

  app.post('/api/admin/reports/:id/resolve', requirePermission('admin:reports'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const action = cleanString(req.body.action, 30); // dismiss | remove_listing
    const note = cleanString(req.body.note, 300);

    const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
    if (!report) return res.json(404, { error: 'Không tìm thấy báo cáo.' });

    db.prepare("UPDATE reports SET status = 'resolved', resolution_note = ? WHERE id = ?").run(note || action, id);
    if (action === 'remove_listing') {
      db.prepare("UPDATE properties SET moderation_status = 'removed', is_visible = 0, moderation_note = ? WHERE id = ?")
        .run('Gỡ bỏ theo báo cáo vi phạm: ' + (note || report.reason), report.property_id);
    }

    logAudit({
      user: req.user,
      action: 'REPORT_RESOLVED',
      resource: `/api/admin/reports/${id}/resolve`,
      severity: 'WARN',
      ip: req.clientIp,
      details: `Xử lý báo cáo #${id} (${action})`
    });

    res.json(200, { message: 'Đã xử lý báo cáo vi phạm thành công.' });
  });

  // User Management, RBAC & eKYC Verification (Least Privilege: restrict to Admin & Moderator eKYC)
  app.get('/api/admin/users', requireAnyPermission(['admin:users', 'admin:ekyc_review']), (req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM users ORDER BY id ASC').all().map(sanitizeUser);
    res.json(200, { items: rows, roleMatrix: ROLE_PERMISSIONS });
  });

  app.patch('/api/admin/users/:id/role', requirePermission('admin:rbac'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const newRole = cleanString(req.body.role, 30);
    if (!ROLE_PERMISSIONS[newRole]) return res.json(400, { error: 'Vai trò không hợp lệ.' });
    if (id === req.user.id && newRole !== 'admin') {
      return res.json(400, { error: 'Không thể tự hạ quyền của chính tài khoản Admin đang đăng nhập.' });
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!target) return res.json(404, { error: 'Không tìm thấy người dùng.' });

    // Enforce mandatory MFA/2FA immediately when promoting to admin/staff role
    let mfaEnforced = false;
    let mfaSecret = target.mfa_secret || '';
    if (STAFF_ROLES.includes(newRole) && (!target.mfa_enabled || !target.mfa_secret)) {
      mfaSecret = target.mfa_secret || generateSecret();
      mfaEnforced = true;
      db.prepare('UPDATE users SET role = ?, mfa_enabled = 1, mfa_secret = ?, last_access_review_at = ? WHERE id = ?')
        .run(newRole, mfaSecret, Date.now(), id);
      createNotification({
        userId: id,
        category: 'security',
        title: `🔐 Đã bật bắt buộc MFA/2FA cho vai trò ${newRole.toUpperCase()}`,
        body: 'Tài khoản của bạn vừa được phân quyền quản trị/nhân viên. Xác thực 2FA TOTP đã được tự động kích hoạt theo chính sách an toàn.',
        linkView: 'explore'
      });
      logAudit({
        user: req.user,
        action: 'MFA_ENFORCED_ON_PROMOTION',
        resource: `/api/admin/users/${id}/role`,
        severity: 'HIGH',
        ip: req.clientIp,
        details: `Tự động kích hoạt bắt buộc MFA/2FA khi nâng quyền ${target.email} lên ${newRole}`
      });
    } else {
      db.prepare('UPDATE users SET role = ?, last_access_review_at = ? WHERE id = ?').run(newRole, Date.now(), id);
    }

    logAudit({
      user: req.user,
      action: 'RBAC_ROLE_CHANGED',
      resource: `/api/admin/users/${id}/role`,
      severity: 'HIGH',
      ip: req.clientIp,
      details: `Đổi vai trò ${target.email}: ${target.role} -> ${newRole}${mfaEnforced ? ' (Bắt buộc bật MFA)' : ''}`
    });
    res.json(200, {
      message: mfaEnforced
        ? `Đã cập nhật vai trò cho ${target.email} thành ${newRole} và tự động kích hoạt bắt buộc MFA/2FA.`
        : `Đã cập nhật vai trò cho ${target.email} thành ${newRole}.`,
      mfa_enforced: mfaEnforced,
      mfa_secret: mfaEnforced ? mfaSecret : undefined,
      otpauth_uri: mfaEnforced ? getOtpAuthUri(target.email, mfaSecret) : undefined
    });
  });

  app.patch('/api/admin/users/:id/status', requirePermission('admin:users'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    if (id === req.user.id) return res.json(400, { error: 'Không thể tự khóa tài khoản của chính mình.' });
    const isActive = req.body.is_active ? 1 : 0;
    db.prepare('UPDATE users SET is_active = ?, locked_until = NULL, failed_login_attempts = 0 WHERE id = ?').run(isActive, id);
    logAudit({ user: req.user, action: isActive ? 'USER_ENABLED' : 'USER_DISABLED', resource: `/api/admin/users/${id}/status`, severity: 'WARN', ip: req.clientIp });
    res.json(200, { message: isActive ? 'Đã kích hoạt / mở khóa tài khoản.' : 'Đã vô hiệu hóa tài khoản.' });
  });

  // Slide 6: Periodic Access Review marker
  app.post('/api/admin/users/:id/access-review', requirePermission('admin:rbac'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    db.prepare('UPDATE users SET last_access_review_at = ? WHERE id = ?').run(Date.now(), id);
    logAudit({ user: req.user, action: 'ACCESS_REVIEW_COMPLETED', resource: `/api/admin/users/${id}/access-review`, severity: 'INFO', ip: req.clientIp, details: 'Đã rà soát định kỳ quyền truy cập theo nguyên tắc Least Privilege' });
    res.json(200, { message: 'Đã xác nhận rà soát quyền truy cập định kỳ.' });
  });

  // eKYC Approval (Blue Tick for verified agents)
  app.post('/api/admin/users/:id/ekyc', requirePermission('admin:ekyc_review'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const status = req.body.status === 'verified' ? 'verified' : 'rejected';
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!target) return res.json(404, { error: 'Không tìm thấy tài khoản.' });
    db.prepare('UPDATE users SET ekyc_status = ? WHERE id = ?').run(status, id);
    createNotification({
      userId: id,
      category: 'ekyc',
      title: status === 'verified' ? '🎉 Chúc mừng! Bạn đã được cấp Tích Xanh eKYC' : '⚠️ Hồ sơ eKYC chưa được duyệt',
      body: status === 'verified'
        ? 'Tài khoản môi giới của bạn đã được xác thực CCCD và gắn dấu Tích Xanh Uy Tín trên mọi tin đăng.'
        : 'Vui lòng kiểm tra lại thông tin CCCD và gửi lại hồ sơ xác thực.',
      linkView: 'agent',
      linkTab: 'listings'
    });
    logAudit({
      user: req.user,
      action: status === 'verified' ? 'EKYC_APPROVED' : 'EKYC_REJECTED',
      resource: `/api/admin/users/${id}/ekyc`,
      severity: 'INFO',
      ip: req.clientIp,
      details: `${status === 'verified' ? 'Cấp tích xanh eKYC' : 'Từ chối eKYC'} cho ${target.email}`
    });
    res.json(200, { message: status === 'verified' ? `Đã cấp Tích Xanh Uy Tín cho ${target.full_name}!` : 'Đã từ chối hồ sơ eKYC.' });
  });

  // Master Data & CMS (News, Banners, Locations)
  app.post('/api/admin/news', requirePermission('admin:master_data'), (req, res) => {
    const db = getDb();
    const title = cleanString(req.body.title, 180);
    const category = cleanString(req.body.category || 'Thị trường', 50);
    const summary = cleanString(req.body.summary, 400);
    const content = cleanString(req.body.content, 5000);
    if (title.length < 8 || content.length < 20) return res.json(400, { error: 'Tiêu đề và nội dung bài viết quá ngắn.' });

    const safeCategory = escapeHtml(category);
    const svg = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"><rect width="800" height="450" fill="#102C28"/><text x="48" y="230" font-family="Segoe UI, Arial" font-size="28" font-weight="700" fill="#E3B867">${safeCategory}</text></svg>`);
    db.prepare(`
      INSERT INTO news_articles (title, category, summary, content, cover_image, author, views, published_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(title, category, summary || content.slice(0, 140), content, svg, req.user.full_name, Date.now());

    logAudit({ user: req.user, action: 'NEWS_CREATED', resource: '/api/admin/news', severity: 'INFO', ip: req.clientIp, details: title });
    res.json(201, { message: 'Đã xuất bản bài viết tin tức mới!' });
  });

  app.post('/api/admin/banners', requirePermission('admin:master_data'), (req, res) => {
    const db = getDb();
    const title = cleanString(req.body.title, 120);
    const subtitle = cleanString(req.body.subtitle, 220);
    const badge = cleanString(req.body.badge || 'THÔNG BÁO', 30);
    const targetUrl = cleanString(req.body.target_url || '#home', 120);
    if (!title) return res.json(400, { error: 'Vui lòng nhập tiêu đề banner.' });
    db.prepare('INSERT INTO banners (title, subtitle, badge, target_url, is_active) VALUES (?, ?, ?, ?, 1)').run(title, subtitle, badge, targetUrl);
    logAudit({ user: req.user, action: 'BANNER_CREATED', resource: '/api/admin/banners', severity: 'INFO', ip: req.clientIp, details: title });
    res.json(201, { message: 'Đã thêm banner quảng cáo mới.' });
  });

  app.post('/api/admin/locations', requirePermission('admin:master_data'), (req, res) => {
    const db = getDb();
    const province = cleanString(req.body.province, 60);
    const district = cleanString(req.body.district, 60);
    const ward = cleanString(req.body.ward, 60);
    const lat = toSafeNumber(req.body.lat, 21.0285, -90, 90);
    const lng = toSafeNumber(req.body.lng, 105.8542, -180, 180);
    if (!province || !district || !ward) return res.json(400, { error: 'Nhập đầy đủ Tỉnh/Thành, Quận/Huyện, Phường/Xã.' });
    db.prepare('INSERT INTO locations (province, district, ward, lat, lng) VALUES (?, ?, ?, ?, ?)').run(province, district, ward, lat, lng);
    logAudit({ user: req.user, action: 'LOCATION_CREATED', resource: '/api/admin/locations', severity: 'INFO', ip: req.clientIp, details: `${ward}, ${district}, ${province}` });
    res.json(201, { message: 'Đã thêm đơn vị hành chính vào dữ liệu gốc.' });
  });

  // Revenue, Pricing Plans, Promo Codes & Deposit Reconciliation
  app.get('/api/admin/revenue', requirePermission('admin:revenue'), (req, res) => {
    const db = getDb();
    const transactions = db.prepare(`
      SELECT wt.*, u.full_name, u.email
      FROM wallet_transactions wt JOIN users u ON u.id = wt.user_id
      ORDER BY wt.created_at DESC LIMIT 80
    `).all();
    const plans = db.prepare('SELECT * FROM pricing_plans ORDER BY id ASC').all();
    const promos = db.prepare('SELECT * FROM promo_codes ORDER BY id DESC').all();
    res.json(200, { transactions, plans, promos });
  });

  app.post('/api/admin/transactions/:id/reconcile', requirePermission('admin:reconcile'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const tx = db.prepare('SELECT * FROM wallet_transactions WHERE id = ?').get(id);
    if (!tx) return res.json(404, { error: 'Không tìm thấy giao dịch.' });
    if (tx.reconciled) return res.json(400, { error: 'Giao dịch đã được đối soát trước đó.' });

    db.prepare("UPDATE wallet_transactions SET status = 'completed', reconciled = 1 WHERE id = ?").run(id);
    if (tx.type === 'deposit' && tx.status === 'pending') {
      db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?').run(tx.amount, tx.user_id);
    }
    logAudit({ user: req.user, action: 'TX_RECONCILED', resource: `/api/admin/transactions/${id}/reconcile`, severity: 'INFO', ip: req.clientIp, details: `Đối soát giao dịch ${tx.invoice_code} (${tx.amount}đ)` });
    res.json(200, { message: `Đã đối soát và cộng tiền thành công cho hóa đơn ${tx.invoice_code}!` });
  });

  app.put('/api/admin/pricing/:id', requirePermission('admin:pricing'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const price = toSafeNumber(req.body.price, 0, 0, 100000000);
    const duration = toSafeNumber(req.body.duration_days, 15, 1, 365);
    db.prepare('UPDATE pricing_plans SET price = ?, duration_days = ? WHERE id = ?').run(price, duration, id);
    logAudit({ user: req.user, action: 'PRICING_UPDATED', resource: `/api/admin/pricing/${id}`, severity: 'WARN', ip: req.clientIp, details: `Giá mới: ${price}đ / ${duration} ngày` });
    res.json(200, { message: 'Đã cập nhật bảng giá dịch vụ.' });
  });

  app.post('/api/admin/promos', requirePermission('admin:pricing'), (req, res) => {
    const db = getDb();
    const code = cleanString(req.body.code, 30).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const discountPercent = toSafeNumber(req.body.discount_percent, 10, 1, 90);
    const maxDiscount = toSafeNumber(req.body.max_discount, 500000, 10000, 50000000);
    const usageLimit = toSafeNumber(req.body.usage_limit, 100, 1, 10000);
    if (code.length < 4) return res.json(400, { error: 'Mã giảm giá phải gồm ít nhất 4 ký tự chữ/số.' });
    try {
      db.prepare('INSERT INTO promo_codes (code, discount_percent, max_discount, usage_limit, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(code, discountPercent, maxDiscount, usageLimit, Date.now() + 60 * 86400000);
      logAudit({ user: req.user, action: 'PROMO_CREATED', resource: '/api/admin/promos', severity: 'INFO', ip: req.clientIp, details: `Mã ${code} (-${discountPercent}%)` });
      res.json(201, { message: `Đã tạo mã khuyến mãi ${code} (-${discountPercent}%).` });
    } catch {
      res.json(409, { error: 'Mã giảm giá đã tồn tại.' });
    }
  });

  // SEO Config & Live Sitemap / Robots.txt
  app.get('/api/admin/seo', requirePermission('admin:panel'), (req, res) => {
    const seo = getDb().prepare('SELECT * FROM seo_config WHERE id = 1').get();
    res.json(200, { seo });
  });

  app.put('/api/admin/seo', requirePermission('admin:seo'), (req, res) => {
    const db = getDb();
    const title = cleanString(req.body.site_title, 160);
    const desc = cleanString(req.body.meta_description, 320);
    const keywords = cleanString(req.body.meta_keywords, 300);
    const canonical = cleanString(req.body.canonical_url, 180);
    db.prepare('UPDATE seo_config SET site_title = ?, meta_description = ?, meta_keywords = ?, canonical_url = ?, updated_at = ? WHERE id = 1')
      .run(title, desc, keywords, canonical, Date.now());
    logAudit({ user: req.user, action: 'SEO_UPDATED', resource: '/api/admin/seo', severity: 'INFO', ip: req.clientIp });
    res.json(200, { message: 'Đã cập nhật cấu hình SEO & Sitemap.' });
  });

  app.get('/sitemap.xml', (req, res) => {
    const db = getDb();
    const seo = db.prepare('SELECT canonical_url FROM seo_config WHERE id = 1').get();
    const base = (seo?.canonical_url || 'https://htbland.nguyenngocbinh1705.id.vn').replace(/\/+$/, '');
    const props = db.prepare("SELECT id, updated_at FROM properties WHERE moderation_status = 'approved' AND is_visible = 1").all();
    const urls = [
      `<url><loc>${base}/</loc><priority>1.0</priority></url>`,
      ...props.map((p) => `<url><loc>${base}/#property-${p.id}</loc><lastmod>${new Date(p.updated_at).toISOString().slice(0, 10)}</lastmod><priority>0.8</priority></url>`)
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
    res.sendText(200, xml, 'application/xml; charset=utf-8');
  });

  app.get('/robots.txt', (req, res) => {
    const seo = getDb().prepare('SELECT canonical_url FROM seo_config WHERE id = 1').get();
    const base = (seo?.canonical_url || 'https://htbland.nguyenngocbinh1705.id.vn').replace(/\/+$/, '');
    res.sendText(200, `User-agent: *\nAllow: /\nDisallow: /api/admin/\nSitemap: ${base}/sitemap.xml\n`);
  });
}

module.exports = { registerAdminRoutes };
