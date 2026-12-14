'use strict';

const { getDb, createNotification } = require('../../config/db');
const { requireAuth } = require('../../middlewares/auth.middleware');
const { cleanString, toSafeNumber, isValidPhone } = require('../../middlewares/validate.middleware');
const { logAudit } = require('../../utils/logger');

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function hydrateProperty(row) {
  if (!row) return null;
  let images = [];
  let amenities = [];
  let nearby = [];
  try { images = JSON.parse(row.images_json || '[]'); } catch {}
  try { amenities = JSON.parse(row.amenities_json || '[]'); } catch {}
  try { nearby = JSON.parse(row.nearby_json || '[]'); } catch {}
  return {
    id: row.id,
    code: row.code,
    seller_id: row.seller_id,
    seller_name: row.seller_name,
    seller_ekyc: row.seller_ekyc,
    seller_phone_masked: row.seller_phone ? row.seller_phone.slice(0, 4) + ' *** ' + row.seller_phone.slice(-3) : '',
    title: row.title,
    transaction_type: row.transaction_type,
    property_type: row.property_type,
    province: row.province,
    district: row.district,
    ward: row.ward,
    address: row.address,
    price: row.price,
    price_per_m2: row.area > 0 ? Math.round(row.price / row.area) : 0,
    area: row.area,
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms,
    floors: row.floors,
    direction: row.direction,
    legal_status: row.legal_status,
    description: row.description,
    images,
    video_url: row.video_url,
    vr360_theme: row.vr360_theme,
    lat: row.lat,
    lng: row.lng,
    amenities,
    nearby,
    tier: row.tier,
    sale_status: row.sale_status,
    moderation_status: row.moderation_status,
    is_visible: Boolean(row.is_visible),
    views_count: row.views_count,
    phone_clicks: row.phone_clicks,
    saves_count: row.saves_count,
    pushed_at: row.pushed_at,
    scheduled_push_at: row.scheduled_push_at,
    expires_at: row.expires_at,
    created_at: row.created_at
  };
}

function registerPropertyRoutes(app) {
  // Public metadata: locations, projects, news, banners, pricing, seo
  app.get('/api/meta', (req, res) => {
    const db = getDb();
    const locations = db.prepare('SELECT * FROM locations ORDER BY province, district, ward').all();
    const projects = db.prepare('SELECT * FROM projects ORDER BY rating DESC').all();
    const news = db.prepare('SELECT id, title, category, summary, content, cover_image, author, views, published_at FROM news_articles ORDER BY published_at DESC').all();
    const banners = db.prepare('SELECT * FROM banners WHERE is_active = 1').all();
    const pricing = db.prepare('SELECT * FROM pricing_plans WHERE is_active = 1').all();
    const seo = db.prepare('SELECT * FROM seo_config WHERE id = 1').get();
    res.json(200, { locations, projects, news, banners, pricing, seo });
  });

  // Multi-criteria search & filter + Map Radius Search (Parameterized SQL!)
  app.get('/api/properties', (req, res) => {
    const db = getDb();
    const q = cleanString(req.query.q, 120);
    const txType = cleanString(req.query.transaction_type, 20);
    const propType = cleanString(req.query.property_type, 40);
    const province = cleanString(req.query.province, 60);
    const district = cleanString(req.query.district, 60);
    const ward = cleanString(req.query.ward, 60);
    const direction = cleanString(req.query.direction, 30);
    const legal = cleanString(req.query.legal_status, 60);
    const minPrice = req.query.min_price ? toSafeNumber(req.query.min_price, 0, 0) : null;
    const maxPrice = req.query.max_price ? toSafeNumber(req.query.max_price, 0, 0) : null;
    const minArea = req.query.min_area ? toSafeNumber(req.query.min_area, 0, 0) : null;
    const maxArea = req.query.max_area ? toSafeNumber(req.query.max_area, 0, 0) : null;
    const bedrooms = req.query.bedrooms ? toSafeNumber(req.query.bedrooms, 0, 0) : null;
    const sort = cleanString(req.query.sort, 30);

    const where = ["p.moderation_status = 'approved'", 'p.is_visible = 1'];
    const params = [];

    if (q) {
      where.push('(p.title LIKE ? OR p.address LIKE ? OR p.district LIKE ? OR p.province LIKE ? OR p.code LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like, like);
    }
    if (txType) { where.push('p.transaction_type = ?'); params.push(txType); }
    if (propType) { where.push('p.property_type = ?'); params.push(propType); }
    if (province) { where.push('p.province = ?'); params.push(province); }
    if (district) { where.push('p.district = ?'); params.push(district); }
    if (ward) { where.push('p.ward = ?'); params.push(ward); }
    if (direction) { where.push('p.direction = ?'); params.push(direction); }
    if (legal) { where.push('p.legal_status = ?'); params.push(legal); }
    if (minPrice !== null) { where.push('p.price >= ?'); params.push(minPrice); }
    if (maxPrice !== null) { where.push('p.price <= ?'); params.push(maxPrice); }
    if (minArea !== null) { where.push('p.area >= ?'); params.push(minArea); }
    if (maxArea !== null) { where.push('p.area <= ?'); params.push(maxArea); }
    if (bedrooms !== null && bedrooms > 0) { where.push('p.bedrooms >= ?'); params.push(bedrooms); }

    let orderBy = `CASE p.tier WHEN 'featured' THEN 3 WHEN 'vip' THEN 2 ELSE 1 END DESC, p.pushed_at DESC`;
    if (sort === 'price_asc') orderBy = 'p.price ASC';
    else if (sort === 'price_desc') orderBy = 'p.price DESC';
    else if (sort === 'area_desc') orderBy = 'p.area DESC';
    else if (sort === 'newest') orderBy = 'p.created_at DESC';
    else if (sort === 'views') orderBy = 'p.views_count DESC';

    const sql = `
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc
      FROM properties p
      JOIN users u ON u.id = p.seller_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT 100
    `;

    let rows = db.prepare(sql).all(...params).map(hydrateProperty);

    // Map radius search filter (lat, lng, radius_km)
    if (req.query.lat && req.query.lng && req.query.radius_km) {
      const centerLat = toSafeNumber(req.query.lat, 0, -90, 90);
      const centerLng = toSafeNumber(req.query.lng, 0, -180, 180);
      const radiusKm = toSafeNumber(req.query.radius_km, 10, 0.5, 500);
      rows = rows
        .map((r) => ({ ...r, distance_km: Number(haversineKm(centerLat, centerLng, r.lat, r.lng).toFixed(2)) }))
        .filter((r) => r.distance_km <= radiusKm)
        .sort((a, b) => a.distance_km - b.distance_km);
    }

    res.json(200, { total: rows.length, items: rows });
  });

  // Property Detail + Similar Properties + Increment View Count
  app.get('/api/properties/:id', (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const row = db.prepare(`
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc, u.email AS seller_email
      FROM properties p
      JOIN users u ON u.id = p.seller_id
      WHERE p.id = ?
    `).get(id);

    if (!row) return res.json(404, { error: 'Không tìm thấy bất động sản.' });
    if (row.moderation_status !== 'approved' && (!req.user || (req.user.id !== row.seller_id && !['admin', 'moderator'].includes(req.user.role)))) {
      return res.json(403, { error: 'Tin đăng này đang chờ kiểm duyệt.' });
    }

    db.prepare('UPDATE properties SET views_count = views_count + 1 WHERE id = ?').run(id);
    const item = hydrateProperty({ ...row, views_count: row.views_count + 1 });

    // Similar properties (same province or price within +/- 45%)
    const similar = db.prepare(`
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc
      FROM properties p
      JOIN users u ON u.id = p.seller_id
      WHERE p.id != ? AND p.moderation_status = 'approved' AND p.is_visible = 1
        AND p.transaction_type = ?
        AND (p.province = ? OR (p.price BETWEEN ? AND ?))
      ORDER BY CASE WHEN p.province = ? THEN 1 ELSE 0 END DESC, ABS(p.price - ?) ASC
      LIMIT 3
    `).all(id, row.transaction_type, row.province, Math.floor(row.price * 0.55), Math.ceil(row.price * 1.45), row.province, row.price)
      .map(hydrateProperty);

    res.json(200, { item, similar });
  });

  // Reveal Agent Phone Number & Track Click Metric
  app.post('/api/properties/:id/phone', (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const row = db.prepare(`
      SELECT p.id, u.phone, u.full_name
      FROM properties p JOIN users u ON u.id = p.seller_id
      WHERE p.id = ?
    `).get(id);
    if (!row) return res.json(404, { error: 'Không tìm thấy tin đăng.' });
    db.prepare('UPDATE properties SET phone_clicks = phone_clicks + 1 WHERE id = ?').run(id);
    res.json(200, { phone: row.phone, seller_name: row.full_name });
  });

  // Create Lead (Direct Inquiry or Schedule Viewing Appointment)
  app.post('/api/properties/:id/leads', (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const prop = db.prepare('SELECT id, code, seller_id, title FROM properties WHERE id = ?').get(id);
    if (!prop) return res.json(404, { error: 'Không tìm thấy tin đăng.' });

    const leadType = req.body.lead_type === 'appointment' ? 'appointment' : 'inquiry';
    const name = cleanString(req.body.customer_name || req.user?.full_name, 100);
    const phone = cleanString(req.body.customer_phone || req.user?.phone, 20);
    const email = cleanString(req.body.customer_email || req.user?.email, 120);
    const message = cleanString(req.body.message, 800);
    const apptDate = cleanString(req.body.appointment_date, 20);
    const apptTime = cleanString(req.body.appointment_time, 10);

    if (name.length < 2) return res.json(400, { error: 'Vui lòng nhập họ tên.' });
    if (!isValidPhone(phone)) return res.json(400, { error: 'Số điện thoại không hợp lệ.' });
    if (leadType === 'appointment' && !apptDate) return res.json(400, { error: 'Vui lòng chọn ngày hẹn xem nhà.' });

    const info = db.prepare(`
      INSERT INTO leads (property_id, seller_id, customer_id, lead_type, customer_name, customer_phone, customer_email, message, appointment_date, appointment_time, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)
    `).run(prop.id, prop.seller_id, req.user?.id || null, leadType, name, phone, email, message, apptDate, apptTime, Date.now());

    // Push instant notification to the property owner / agent
    const isAppt = leadType === 'appointment';
    createNotification({
      userId: prop.seller_id,
      category: isAppt ? 'appointment' : 'inquiry',
      title: isAppt ? `📅 Lịch hẹn xem nhà mới — ${prop.code}` : `💬 Tin nhắn tư vấn mới — ${prop.code}`,
      body: `${name} (${phone})${isAppt ? ` đặt lịch xem nhà ngày ${apptDate} lúc ${apptTime || '09:00'}` : ' gửi yêu cầu tư vấn'}. ${message ? `Lời nhắn: "${message}"` : `BĐS: ${prop.title}`}`,
      linkView: 'agent',
      linkTab: 'leads'
    });

    // Confirmation notification for logged-in customer
    if (req.user && req.user.id !== prop.seller_id) {
      createNotification({
        userId: req.user.id,
        category: 'confirmation',
        title: isAppt ? `✓ Đã gửi lịch hẹn xem ${prop.code}` : `✓ Đã gửi tin nhắn tư vấn ${prop.code}`,
        body: isAppt
          ? `Lịch hẹn xem "${prop.title}" ngày ${apptDate} lúc ${apptTime || '09:00'} đã được chuyển tới môi giới. Bấm "Xem ngay" để nhắn tin trực tiếp!`
          : `Yêu cầu tư vấn cho "${prop.title}" đã được gửi tới môi giới phụ trách. Bấm "Xem ngay" để chat trực tiếp!`,
        linkView: 'chat',
        linkTab: String(info.lastInsertRowid)
      });
    }

    res.json(201, {
      id: info.lastInsertRowid,
      message: isAppt
        ? 'Đặt lịch hẹn xem nhà thành công! Môi giới đã nhận được thông báo ngay lập tức.'
        : 'Đã gửi tin nhắn tư vấn và thông báo tới người đăng thành công!'
    });
  });

  // Report Violation
  app.post('/api/properties/:id/report', (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const prop = db.prepare('SELECT id, code FROM properties WHERE id = ?').get(id);
    if (!prop) return res.json(404, { error: 'Tin đăng không tồn tại.' });

    const reason = cleanString(req.body.reason, 120);
    const details = cleanString(req.body.details, 600);
    const name = cleanString(req.body.reporter_name || req.user?.full_name || 'Khách ẩn danh', 80);
    const email = cleanString(req.body.reporter_email || req.user?.email || '', 120);

    if (!reason) return res.json(400, { error: 'Vui lòng chọn lý do báo cáo vi phạm.' });

    db.prepare(`
      INSERT INTO reports (property_id, reporter_name, reporter_email, reason, details, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'open', ?)
    `).run(prop.id, name, email, reason, details, Date.now());

    logAudit({
      user: req.user,
      action: 'PROPERTY_REPORTED',
      resource: `/api/properties/${prop.id}/report`,
      severity: 'WARN',
      ip: req.clientIp,
      details: `Báo cáo tin ${prop.code}: ${reason}`
    });

    res.json(201, { message: 'Cảm ơn bạn đã báo cáo. Đội ngũ kiểm duyệt sẽ xác minh và xử lý sớm nhất.' });
  });

  // Compare 2-3 properties side-by-side
  app.get('/api/compare', (req, res) => {
    const db = getDb();
    const ids = String(req.query.ids || '')
      .split(',')
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 3);

    if (ids.length === 0) return res.json(200, { items: [] });
    const placeholders = ids.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc
      FROM properties p JOIN users u ON u.id = p.seller_id
      WHERE p.id IN (${placeholders}) AND p.moderation_status = 'approved'
    `).all(...ids).map(hydrateProperty);

    res.json(200, { items: rows });
  });

  // Wishlist (requires auth)
  app.get('/api/wishlist', requireAuth, (req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc, w.created_at AS saved_at
      FROM wishlists w
      JOIN properties p ON p.id = w.property_id
      JOIN users u ON u.id = p.seller_id
      WHERE w.user_id = ?
      ORDER BY w.created_at DESC
    `).all(req.user.id).map(hydrateProperty);
    res.json(200, { items: rows });
  });

  app.post('/api/wishlist/:id', requireAuth, (req, res) => {
    const db = getDb();
    const propId = toSafeNumber(req.params.id, 0, 1);
    const exists = db.prepare('SELECT id FROM wishlists WHERE user_id = ? AND property_id = ?').get(req.user.id, propId);
    if (exists) {
      db.prepare('DELETE FROM wishlists WHERE id = ?').run(exists.id);
      db.prepare('UPDATE properties SET saves_count = MAX(0, saves_count - 1) WHERE id = ?').run(propId);
      return res.json(200, { saved: false, message: 'Đã bỏ khỏi danh sách yêu thích.' });
    }
    db.prepare('INSERT INTO wishlists (user_id, property_id, created_at) VALUES (?, ?, ?)').run(req.user.id, propId, Date.now());
    db.prepare('UPDATE properties SET saves_count = saves_count + 1 WHERE id = ?').run(propId);
    res.json(201, { saved: true, message: 'Đã lưu vào danh sách yêu thích (Wishlist).' });
  });

  // Saved Searches & Alerts
  app.get('/api/saved-searches', requireAuth, (req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM saved_searches WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
    const enriched = rows.map((r) => {
      let filters = {};
      try { filters = JSON.parse(r.filters_json); } catch {}
      // Calculate live matching listings count
      const conds = ["moderation_status = 'approved'", 'is_visible = 1'];
      const vals = [];
      if (filters.transaction_type) { conds.push('transaction_type = ?'); vals.push(filters.transaction_type); }
      if (filters.property_type) { conds.push('property_type = ?'); vals.push(filters.property_type); }
      if (filters.province) { conds.push('province = ?'); vals.push(filters.province); }
      if (filters.max_price) { conds.push('price <= ?'); vals.push(Number(filters.max_price)); }
      const matchCount = db.prepare(`SELECT COUNT(*) AS c FROM properties WHERE ${conds.join(' AND ')}`).get(...vals).c;
      return {
        ...r,
        filters,
        current_matches: matchCount,
        new_matches: Math.max(0, matchCount - r.last_matched_count)
      };
    });
    res.json(200, { items: enriched });
  });

  app.post('/api/saved-searches', requireAuth, (req, res) => {
    const db = getDb();
    const name = cleanString(req.body.name, 100);
    const filters = req.body.filters && typeof req.body.filters === 'object' ? req.body.filters : {};
    const notifyEmail = req.body.notify_email ? 1 : 0;
    const notifyWeb = req.body.notify_web !== false ? 1 : 0;
    if (!name) return res.json(400, { error: 'Vui lòng đặt tên bộ lọc tìm kiếm.' });

    const info = db.prepare(`
      INSERT INTO saved_searches (user_id, name, filters_json, notify_email, notify_web, last_matched_count, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?)
    `).run(req.user.id, name, JSON.stringify(filters), notifyEmail, notifyWeb, Date.now());
    res.json(201, { id: info.lastInsertRowid, message: 'Đã lưu bộ lọc và kích hoạt thông báo khi có tin mới!' });
  });

  app.delete('/api/saved-searches/:id', requireAuth, (req, res) => {
    const db = getDb();
    db.prepare('DELETE FROM saved_searches WHERE id = ? AND user_id = ?').run(toSafeNumber(req.params.id, 0, 1), req.user.id);
    res.json(200, { message: 'Đã xóa bộ lọc đã lưu.' });
  });

  // Customer's own leads / appointments / consultations
  app.get('/api/my-leads', requireAuth, (req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT l.*, p.code AS property_code, p.title AS property_title, u.full_name AS seller_name, u.phone AS seller_phone
      FROM leads l
      JOIN properties p ON p.id = l.property_id
      JOIN users u ON u.id = l.seller_id
      WHERE l.customer_id = ? OR l.seller_id = ?
      ORDER BY l.created_at DESC LIMIT 40
    `).all(req.user.id, req.user.id);
    res.json(200, { items: rows });
  });

  // 2-Way Consultation Chat (Strict IDOR check: only lead's customer, seller, or admin)
  app.get('/api/leads/:id/messages', requireAuth, (req, res) => {
    const db = getDb();
    const leadId = toSafeNumber(req.params.id, 0, 1);
    const lead = db.prepare(`
      SELECT l.*, p.code AS property_code, p.title AS property_title, p.price, p.transaction_type,
             u.full_name AS seller_name, u.phone AS seller_phone
      FROM leads l
      JOIN properties p ON p.id = l.property_id
      JOIN users u ON u.id = l.seller_id
      WHERE l.id = ?
    `).get(leadId);
    if (!lead) return res.json(404, { error: 'Không tìm thấy yêu cầu tư vấn.' });

    const isOwner = req.user.id === lead.seller_id || (lead.customer_id && req.user.id === lead.customer_id) || req.user.role === 'admin';
    if (!isOwner) {
      return res.json(403, { error: 'Từ chối truy cập (Chống IDOR): Bạn không có quyền xem hội thoại này.' });
    }

    const messages = db.prepare('SELECT * FROM lead_messages WHERE lead_id = ? ORDER BY created_at ASC LIMIT 200').all(leadId);
    res.json(200, { lead, messages });
  });

  app.post('/api/leads/:id/messages', requireAuth, (req, res) => {
    const db = getDb();
    const leadId = toSafeNumber(req.params.id, 0, 1);
    const content = cleanString(req.body.content, 1200);
    if (!content) return res.json(400, { error: 'Vui lòng nhập nội dung tin nhắn.' });

    const lead = db.prepare(`
      SELECT l.*, p.code AS property_code, p.title AS property_title
      FROM leads l JOIN properties p ON p.id = l.property_id
      WHERE l.id = ?
    `).get(leadId);
    if (!lead) return res.json(404, { error: 'Không tìm thấy yêu cầu tư vấn.' });

    const isOwner = req.user.id === lead.seller_id || (lead.customer_id && req.user.id === lead.customer_id) || req.user.role === 'admin';
    if (!isOwner) {
      return res.json(403, { error: 'Từ chối truy cập (Chống IDOR): Bạn không có quyền nhắn tin trong hội thoại này.' });
    }

    const now = Date.now();
    const info = db.prepare(`
      INSERT INTO lead_messages (lead_id, sender_id, sender_name, sender_role, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(leadId, req.user.id, req.user.full_name, req.user.role, content, now);

    // If agent sends first reply on a 'new' lead, auto-mark as 'contacted'
    if (req.user.id === lead.seller_id && lead.status === 'new') {
      db.prepare("UPDATE leads SET status = 'contacted' WHERE id = ?").run(leadId);
    }

    // Push live notification to the other participant with direct chat link
    const recipientId = req.user.id === lead.seller_id ? lead.customer_id : lead.seller_id;
    if (recipientId) {
      createNotification({
        userId: recipientId,
        category: 'chat',
        title: `💬 Tin nhắn mới từ ${req.user.full_name} — ${lead.property_code}`,
        body: content,
        linkView: 'chat',
        linkTab: String(leadId)
      });
    }

    res.json(201, {
      message: {
        id: info.lastInsertRowid,
        lead_id: leadId,
        sender_id: req.user.id,
        sender_name: req.user.full_name,
        sender_role: req.user.role,
        content,
        created_at: now
      }
    });
  });

  // Notifications API (Leads, Appointments, Moderation, eKYC alerts)
  app.get('/api/notifications', requireAuth, (req, res) => {
    const db = getDb();
    const items = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40').all(req.user.id);
    const unreadCount = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).c;
    res.json(200, { unread_count: unreadCount, items });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, req.user.id);
    res.json(200, { ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req, res) => {
    const db = getDb();
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    res.json(200, { ok: true, message: 'Đã đánh dấu tất cả thông báo là đã đọc.' });
  });

  // News view increment
  app.get('/api/news/:id', (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const art = db.prepare('SELECT * FROM news_articles WHERE id = ?').get(id);
    if (!art) return res.json(404, { error: 'Không tìm thấy bài viết.' });
    db.prepare('UPDATE news_articles SET views = views + 1 WHERE id = ?').run(id);
    res.json(200, { item: { ...art, views: art.views + 1 } });
  });
}

module.exports = { registerPropertyRoutes, hydrateProperty };
