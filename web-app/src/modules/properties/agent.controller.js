'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getDb, createNotification } = require('../../config/db');
const { requirePermission, sanitizeUser } = require('../../middlewares/auth.middleware');
const { cleanString, toSafeNumber, isValidSafeUrl } = require('../../middlewares/validate.middleware');
const { logAudit, logSecurityEvent } = require('../../utils/logger');
const { analyzeListing } = require('../../utils/listing-fraud-detector');
const { evaluateRealtimeListingPrice } = require('../../utils/price-anomaly');
const { hydrateProperty } = require('./properties.controller');

const { VERIFIED_IMAGES_DIR: UPLOADS_DIR, stripJpegExif, QUARANTINE_DIR } = require('../../middlewares/upload.middleware');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function detectImageTypeByMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return { ext: '.jpg', mime: 'image/jpeg' };
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return { ext: '.png', mime: 'image/png' };
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return { ext: '.webp', mime: 'image/webp' };
  return null;
}

function defaultRealPhotoForType(propType) {
  const map = {
    'Biệt thự': '/images/properties/villa-thaodien.jpg',
    'Nhà phố': '/images/properties/townhouse-caugiay.jpg',
    'Đất nền': '/images/properties/land-green.jpg',
    'Shophouse': '/images/properties/shophouse-q1.jpg',
    'Văn phòng': '/images/properties/office-grade-a.jpg',
    'Kho xưởng': '/images/properties/warehouse-industrial.jpg',
    'Condotel / Nghỉ dưỡng': '/images/properties/condotel-halong.jpg',
    'Phòng trọ / CCMN': '/images/properties/mini-apartment-rental.jpg'
  };
  return map[propType] || '/images/properties/duplex-hotay.jpg';
}

function defaultVideoForType(propType) {
  if (propType === 'Biệt thự') return '/videos/villa-garden-pool.mp4';
  if (propType === 'Condotel / Nghỉ dưỡng') return '/videos/coastal-resort.mp4';
  if (propType === 'Shophouse' || propType === 'Văn phòng' || propType === 'Kho xưởng') return '/videos/city-shophouse.mp4';
  if (propType === 'Nhà phố' || propType === 'Đất nền') return '/videos/modern-townhouse.mp4';
  return '/videos/apartment-interior.mp4';
}

function genInvoiceCode() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `INV-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/**
 * Evaluate listing content in real time against fraud rules (keywords, blacklisted phones, disallowed URLs).
 * Logs a SIEM security event & audit record when violated.
 */
function evaluateListingFraud({ req, code, method, path: reqPath, title, description, address = '' }) {
  const check = analyzeListing({
    title,
    description: address ? `${description}\n${address}` : description,
    contactPhone: req.user?.phone || ''
  });
  const moderationNote = check.violated
    ? `[listing-scanner] PENDING_REVIEW: ${check.flagReasons.join('; ')}`.slice(0, 500)
    : '';
  if (check.violated) {
    logSecurityEvent({
      eventType: 'SCAM_LISTING_DETECTED',
      severity: 'HIGH',
      ip: req.clientIp,
      method,
      path: reqPath,
      ruleMatched: 'LISTING-FRAUD-SCANNER',
      payloadSample: `${code}: ${check.flagReasons.join('; ')}`,
      actionTaken: 'PENDING_REVIEW'
    });
  }
  return { violated: check.violated, flagReasons: check.flagReasons, moderationNote };
}

function defaultListingSvg(title, sub) {
  const safeT = String(title || 'Bất động sản').replace(/[<>&"']/g, '').slice(0, 38);
  const safeS = String(sub || 'SafeLand Pro').replace(/[<>&"']/g, '').slice(0, 44);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0D2B27"/><stop offset="100%" stop-color="#1E574E"/></linearGradient></defs><rect width="800" height="500" fill="url(#g)"/><rect x="42" y="385" width="716" height="78" rx="12" fill="#071513" opacity="0.72"/><text x="66" y="420" font-family="Segoe UI, Arial" font-size="22" font-weight="700" fill="#fff">${safeT}</text><text x="66" y="446" font-family="Segoe UI, Arial" font-size="14" fill="#d9e4e0">${safeS}</text></svg>`;
  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

function registerAgentRoutes(app) {
  // Securely serve uploaded property images (strict filename regex, zero path traversal, nosniff)
  app.get('/uploads/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-f0-9]{24}\.(jpg|png|webp)$/.test(filename)) {
      return res.json(400, { error: 'Tên tệp ảnh không hợp lệ.' });
    }
    const fullPath = path.join(UPLOADS_DIR, filename);
    if (!fs.existsSync(fullPath)) {
      return res.json(404, { error: 'Không tìm thấy ảnh.' });
    }
    const ext = path.extname(filename).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const data = fs.readFileSync(fullPath);
    res.statusCode = 200;
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', data.length);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(data);
  });

  // Secure Image Upload Endpoint (Magic-byte signature check, max 3.5MB, randomized filename)
  app.post('/api/agent/upload-image', requirePermission('agent:listings'), (req, res) => {
    const dataUrl = String(req.body?.data_url || '');
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
    if (!m) {
      return res.json(400, { error: 'Định dạng ảnh không hợp lệ (chỉ chấp nhận JPG, PNG, WebP).' });
    }
    const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (buf.length < 100 || buf.length > 3.5 * 1024 * 1024) {
      return res.json(400, { error: 'Kích thước ảnh phải từ 100B đến tối đa 3.5MB.' });
    }
    const detected = detectImageTypeByMagicBytes(buf);
    if (!detected) {
      logAudit({
        user: req.user,
        action: 'UPLOAD_REJECTED_MAGIC_BYTES',
        resource: '/api/agent/upload-image',
        severity: 'HIGH',
        ip: req.clientIp,
        details: 'Từ chối tệp tải lên có chữ ký nhị phân không phải JPG/PNG/WebP'
      });
      return res.json(400, { error: 'Tệp không đạt kiểm tra chữ ký nhị phân ảnh (JPG/PNG/WebP).' });
    }

    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const filename = `${crypto.randomBytes(12).toString('hex')}${detected.ext}`;
    fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
    const cleanBuf = detected.mime === 'image/jpeg' ? stripJpegExif(buf) : buf;
    const qPath = path.join(QUARANTINE_DIR, filename);
    fs.writeFileSync(qPath, cleanBuf);
    fs.renameSync(qPath, path.join(UPLOADS_DIR, filename));

    logAudit({
      user: req.user,
      action: 'IMAGE_UPLOADED',
      resource: `/uploads/${filename}`,
      severity: 'INFO',
      ip: req.clientIp,
      details: `Tải lên ảnh tin đăng ${filename} (${Math.round(buf.length / 1024)} KB)`
    });

    res.json(201, { url: `/uploads/${filename}`, size: buf.length, mime: detected.mime });
  });

  // List own properties
  app.get('/api/agent/listings', requirePermission('agent:listings'), (req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc
      FROM properties p JOIN users u ON u.id = p.seller_id
      WHERE p.seller_id = ?
      ORDER BY p.updated_at DESC
    `).all(req.user.id).map(hydrateProperty);
    res.json(200, { items: rows });
  });

  // Create new property listing
  app.post('/api/agent/listings', requirePermission('agent:listings'), (req, res) => {
    const db = getDb();
    const b = req.body || {};
    const title = cleanString(b.title, 180);
    const txType = b.transaction_type === 'rent' ? 'rent' : 'buy';
    const propType = cleanString(b.property_type || 'Căn hộ', 40);
    const province = cleanString(b.province, 60);
    const district = cleanString(b.district, 60);
    const ward = cleanString(b.ward, 60);
    const address = cleanString(b.address, 200);
    const price = toSafeNumber(b.price, 0, 1000000);
    const area = toSafeNumber(b.area, 0, 5, 100000);
    const bedrooms = toSafeNumber(b.bedrooms, 0, 0, 50);
    const bathrooms = toSafeNumber(b.bathrooms, 0, 0, 50);
    const floors = toSafeNumber(b.floors, 1, 0, 100);
    const direction = cleanString(b.direction || 'Đông Nam', 30);
    const legalStatus = cleanString(b.legal_status || 'Sổ đỏ / Sổ hồng', 60);
    const description = cleanString(b.description, 3000);
    const videoUrl = cleanString(b.video_url, 260);
    const vr360Theme = cleanString(b.vr360_theme || 'luxury-living', 40);
    // Auto-lookup GPS coordinates for selected province/district when not explicitly provided
    let lat = b.lat !== undefined && b.lat !== '' ? toSafeNumber(b.lat, 21.0285, -90, 90) : null;
    let lng = b.lng !== undefined && b.lng !== '' ? toSafeNumber(b.lng, 105.8542, -180, 180) : null;
    if (lat === null || lng === null) {
      const loc = db.prepare('SELECT lat, lng FROM locations WHERE province = ? AND district = ? LIMIT 1').get(province, district)
        || db.prepare('SELECT lat, lng FROM locations WHERE province = ? LIMIT 1').get(province);
      lat = loc ? loc.lat : 21.0285;
      lng = loc ? loc.lng : 105.8542;
    }
    const tier = ['standard', 'vip', 'featured'].includes(b.tier) ? b.tier : 'standard';

    if (title.length < 10) return res.json(400, { error: 'Tiêu đề tin đăng phải dài tối thiểu 10 ký tự.' });
    if (!province || !district) return res.json(400, { error: 'Vui lòng chọn Tỉnh/Thành và Quận/Huyện.' });
    if (price <= 0 || area <= 0) return res.json(400, { error: 'Giá và diện tích phải lớn hơn 0.' });
    if (videoUrl && !isValidSafeUrl(videoUrl)) return res.json(400, { error: 'Link video phải dùng giao thức HTTPS an toàn (tránh Mixed Content).' });

    // Check tier cost if VIP or Featured
    let cost = 0;
    if (tier !== 'standard') {
      const plan = db.prepare('SELECT * FROM pricing_plans WHERE code = ?').get(`tier_${tier}`);
      cost = plan ? plan.price : 0;
      if (req.user.membership_plan === 'pro_agent') cost = Math.round(cost * 0.8);
      if (req.user.wallet_balance < cost) {
        return res.json(402, { error: `Số dư ví không đủ (${req.user.wallet_balance.toLocaleString('vi-VN')}đ). Cần ${cost.toLocaleString('vi-VN')}đ cho gói ${tier.toUpperCase()}.` });
      }
    }

    const images = Array.isArray(b.images) && b.images.length > 0
      ? b.images.filter(isValidSafeUrl).slice(0, 8)
      : [defaultRealPhotoForType(propType)];
    const finalVideoUrl = videoUrl || defaultVideoForType(propType);
    const amenities = Array.isArray(b.amenities)
      ? b.amenities.map((a) => cleanString(a, 50)).filter(Boolean).slice(0, 12)
      : ['An ninh 24/7', 'Pháp lý rõ ràng'];

    const now = Date.now();
    const code = 'SL-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const fraud = evaluateListingFraud({
      req,
      code,
      method: 'POST',
      path: '/api/agent/listings',
      title,
      description,
      address
    });
    const priceCheck = evaluateRealtimeListingPrice(db, {
      title,
      district,
      province,
      propertyType: propType,
      transactionType: txType,
      price,
      area
    });

    if (priceCheck.flagged) {
      logSecurityEvent({
        eventType: 'PRICE_ANOMALY_DETECTED',
        severity: 'HIGH',
        ip: req.clientIp,
        method: 'POST',
        path: '/api/agent/listings',
        ruleMatched: `PRICE-ANOMALY-${priceCheck.category}`,
        payloadSample: `${code}: ${priceCheck.reason} (${priceCheck.unitPriceMillionM2} vs ${priceCheck.benchmarkMillionM2} tr/m²)`,
        actionTaken: 'PRICE_ALERT'
      });
    }

    const combinedNote = [fraud.moderationNote, priceCheck.flagged ? priceCheck.moderationNote : '']
      .filter(Boolean)
      .join(' ; ')
      .slice(0, 500);
    const anyFlagged = Boolean(fraud.violated || priceCheck.flagged);

    // Auto-quarantine suspicious or price-anomalous listings immediately (hidden from public)
    const modStatus = priceCheck.flagged
      ? 'PRICE_ALERT'
      : (fraud.violated ? 'pending' : (req.user.role === 'admin' ? 'approved' : 'pending'));
    const isVisible = anyFlagged ? 0 : (modStatus === 'approved' ? 1 : 0);

    const info = db.prepare(`
      INSERT INTO properties (
        code, seller_id, title, transaction_type, property_type, province, district, ward, address,
        price, area, bedrooms, bathrooms, floors, direction, legal_status, description,
        images_json, video_url, vr360_theme, lat, lng, amenities_json, nearby_json,
        tier, sale_status, moderation_status, moderation_note, is_visible, pushed_at, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'available', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      code, req.user.id, title, txType, propType, province, district, ward, address || `${ward}, ${district}, ${province}`,
      price, area, bedrooms, bathrooms, floors, direction, legalStatus, description,
      JSON.stringify(images), finalVideoUrl, vr360Theme, lat, lng, JSON.stringify(amenities),
      tier, modStatus, combinedNote, isVisible, now, now + 30 * 86400000, now, now
    );

    // Notify seller to confirm abnormal price in real time
    if (priceCheck.flagged) {
      createNotification({
        userId: req.user.id,
        category: 'price_alert',
        title: `⚠ Xác nhận lại giá tin ${code}: ${priceCheck.reason}`,
        body: `Đơn giá ${priceCheck.unitPriceMillionM2} tr/m² (lệch -${priceCheck.dropPercent}% so với mặt bằng ${priceCheck.benchmarkMillionM2} tr/m²). ${priceCheck.ownerSuggestion}`,
        linkView: 'agent',
        linkTab: 'listings'
      });
    }

    // Notify all active Moderators & Admins in real-time when a new listing awaits moderation or triggers PRICE_ALERT
    if (modStatus === 'pending' || modStatus === 'PRICE_ALERT') {
      const reviewers = db.prepare("SELECT id FROM users WHERE role IN ('admin', 'moderator') AND is_active = 1").all();
      for (const rv of reviewers) {
        const isAlert = anyFlagged;
        createNotification({
          userId: rv.id,
          category: isAlert ? 'security_alert' : 'moderation',
          title: priceCheck.flagged
            ? `💰 Cảnh báo bất thường giá (${code}): ${priceCheck.reason}`
            : (fraud.violated ? `🚩 Cảnh báo tin nghi lừa đảo: ${code}` : `📋 Tin mới chờ duyệt: ${code}`),
          body: priceCheck.flagged
            ? `${req.user.full_name} đăng tin "${title}" (${district}, ${province}) đơn giá ${priceCheck.unitPriceMillionM2} tr/m² vs TB ${priceCheck.benchmarkMillionM2} tr/m² (lệch -${priceCheck.dropPercent}%).`
            : (fraud.violated
              ? `${req.user.full_name} đăng tin "${title}" có dấu hiệu vi phạm: ${fraud.flagReasons.join('; ')}`
              : `${req.user.full_name} vừa đăng tin "${title}" (${district}, ${province}) — bấm để xem ảnh và duyệt ngay.`),
          linkView: 'admin',
          linkTab: isAlert ? 'flagged' : 'moderation'
        });
      }
    }

    if (cost > 0) {
      db.prepare('UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?').run(cost, req.user.id);
      db.prepare(`
        INSERT INTO wallet_transactions (invoice_code, user_id, type, method, amount, discount, description, status, reconciled, created_at)
        VALUES (?, ?, 'purchase', 'Ví điện tử SafeLand', ?, 0, ?, 'completed', 1, ?)
      `).run(genInvoiceCode(), req.user.id, -cost, `Đăng tin gói ${tier.toUpperCase()} mã ${code}`, now);
    }

    const allFlagReasons = [...(fraud.flagReasons || [])];
    if (priceCheck.flagged) {
      allFlagReasons.push(`${priceCheck.reason} (${priceCheck.unitPriceMillionM2} vs ${priceCheck.benchmarkMillionM2} tr/m², -${priceCheck.dropPercent}%)`);
    }

    logAudit({
      user: req.user,
      action: priceCheck.flagged ? 'PRICE_ANOMALY_FLAGGED' : (fraud.violated ? 'LISTING_AUTO_FLAGGED' : 'LISTING_CREATED'),
      resource: `/api/agent/listings/${info.lastInsertRowid}`,
      severity: anyFlagged ? 'WARN' : 'INFO',
      ip: req.clientIp,
      details: anyFlagged
        ? `Tự động gắn cờ ${code}: ${allFlagReasons.join('; ')}`
        : `Tạo tin ${code} (${tier}, trạng thái duyệt: ${modStatus})`
    });

    const responseMsg = priceCheck.flagged
      ? `⚠️ Cảnh báo PRICE_ALERT: ${priceCheck.reason} (đơn giá ${priceCheck.unitPriceMillionM2} tr/m² thấp hơn ${priceCheck.dropPercent}% so với mặt bằng ${priceCheck.benchmarkMillionM2} tr/m²). Tin tạm ẩn chờ xác nhận giá!`
      : (fraud.violated
        ? '⚠️ Tin đăng bị phát hiện dấu hiệu nghi vấn lừa đảo (từ khóa/SĐT đen/link cấm) và đã tự động gắn cờ PENDING_REVIEW chờ kiểm duyệt!'
        : (modStatus === 'approved' ? 'Đã đăng tin thành công!' : 'Đăng tin thành công! Tin đang chờ kiểm duyệt viên phê duyệt hiển thị.'));

    res.json(201, {
      id: info.lastInsertRowid,
      code,
      moderation_status: modStatus,
      flagged: anyFlagged,
      price_alert: Boolean(priceCheck.flagged),
      price_anomaly: priceCheck.flagged ? priceCheck : null,
      flag_reasons: allFlagReasons,
      message: responseMsg
    });
  });

  // Update listing (edit details, hide/show, sale_status)
  app.put('/api/agent/listings/:id', requirePermission('agent:listings'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const existing = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
    if (!existing) return res.json(404, { error: 'Tin đăng không tồn tại.' });
    if (existing.seller_id !== req.user.id && req.user.role !== 'admin') {
      return res.json(403, { error: 'Bạn không có quyền chỉnh sửa tin của người khác.' });
    }

    const b = req.body || {};
    const title = b.title ? cleanString(b.title, 180) : existing.title;
    const price = b.price !== undefined ? toSafeNumber(b.price, existing.price, 1000000) : existing.price;
    const area = b.area !== undefined ? toSafeNumber(b.area, existing.area, 5) : existing.area;
    const description = b.description !== undefined ? cleanString(b.description, 3000) : existing.description;
    const saleStatus = ['available', 'deposited', 'sold'].includes(b.sale_status) ? b.sale_status : existing.sale_status;
    const isVisible = b.is_visible !== undefined ? (b.is_visible ? 1 : 0) : existing.is_visible;
    const legalStatus = b.legal_status ? cleanString(b.legal_status, 60) : existing.legal_status;
    const direction = b.direction ? cleanString(b.direction, 30) : existing.direction;

    const textModified = b.title !== undefined || b.description !== undefined;
    const priceOrAreaChanged = (b.price !== undefined && Number(b.price) !== Number(existing.price))
      || (b.area !== undefined && Number(b.area) !== Number(existing.area));
    const fraud = textModified
      ? evaluateListingFraud({ req, code: existing.code, method: 'PUT', path: `/api/agent/listings/${id}`, title, description })
      : { violated: false, flagReasons: [], moderationNote: '' };
    const priceCheck = priceOrAreaChanged
      ? evaluateRealtimeListingPrice(db, {
          id,
          title,
          district: existing.district,
          province: existing.province,
          propertyType: existing.property_type,
          transactionType: existing.transaction_type,
          price,
          area
        })
      : { flagged: false };

    if (priceCheck.flagged) {
      logSecurityEvent({
        eventType: 'PRICE_ANOMALY_DETECTED',
        severity: 'HIGH',
        ip: req.clientIp,
        method: 'PUT',
        path: `/api/agent/listings/${id}`,
        ruleMatched: `PRICE-ANOMALY-${priceCheck.category}`,
        payloadSample: `${existing.code}: ${priceCheck.reason} (${priceCheck.unitPriceMillionM2} vs ${priceCheck.benchmarkMillionM2} tr/m²)`,
        actionTaken: 'PRICE_ALERT'
      });
      createNotification({
        userId: existing.seller_id,
        category: 'price_alert',
        title: `⚠ Xác nhận lại giá tin ${existing.code}: ${priceCheck.reason}`,
        body: `Đơn giá ${priceCheck.unitPriceMillionM2} tr/m² (lệch -${priceCheck.dropPercent}% so với mặt bằng ${priceCheck.benchmarkMillionM2} tr/m²). ${priceCheck.ownerSuggestion}`,
        linkView: 'agent',
        linkTab: 'listings'
      });
    }

    const anyFlagged = Boolean(fraud.violated || priceCheck.flagged);
    const finalModStatus = priceCheck.flagged
      ? 'PRICE_ALERT'
      : (fraud.violated ? 'pending' : (priceOrAreaChanged && existing.moderation_status === 'PRICE_ALERT' ? 'pending' : existing.moderation_status));
    const finalVisible = anyFlagged ? 0 : isVisible;
    const finalModNote = anyFlagged
      ? [fraud.violated ? fraud.moderationNote : '', priceCheck.flagged ? priceCheck.moderationNote : ''].filter(Boolean).join(' ; ').slice(0, 500)
      : (priceOrAreaChanged && existing.moderation_status === 'PRICE_ALERT' ? '' : (existing.moderation_note || ''));

    db.prepare(`
      UPDATE properties
      SET title = ?, price = ?, area = ?, description = ?, sale_status = ?, is_visible = ?, moderation_status = ?, moderation_note = ?, legal_status = ?, direction = ?, updated_at = ?
      WHERE id = ?
    `).run(title, price, area, description, saleStatus, finalVisible, finalModStatus, finalModNote, legalStatus, direction, Date.now(), id);

    const allFlagReasons = [...(fraud.flagReasons || [])];
    if (priceCheck.flagged) {
      allFlagReasons.push(`${priceCheck.reason} (${priceCheck.unitPriceMillionM2} vs ${priceCheck.benchmarkMillionM2} tr/m², -${priceCheck.dropPercent}%)`);
    }

    logAudit({
      user: req.user,
      action: priceCheck.flagged ? 'PRICE_ANOMALY_FLAGGED' : (fraud.violated ? 'LISTING_AUTO_FLAGGED' : 'LISTING_UPDATED'),
      resource: `/api/agent/listings/${id}`,
      severity: anyFlagged ? 'WARN' : 'INFO',
      ip: req.clientIp,
      details: anyFlagged
        ? `Cập nhật bất thường (${existing.code}): ${allFlagReasons.join('; ')}`
        : `Cập nhật tin ${existing.code} (status=${saleStatus}, visible=${finalVisible})`
    });

    res.json(200, {
      flagged: anyFlagged,
      price_alert: Boolean(priceCheck.flagged),
      moderation_status: finalModStatus,
      flag_reasons: allFlagReasons,
      message: priceCheck.flagged
        ? `⚠️ Cảnh báo PRICE_ALERT: ${priceCheck.reason} (đơn giá ${priceCheck.unitPriceMillionM2} tr/m², thấp hơn ${priceCheck.dropPercent}% so với mặt bằng ${priceCheck.benchmarkMillionM2} tr/m²).`
        : (fraud.violated
          ? '⚠️ Nội dung cập nhật chứa dấu hiệu nghi vấn lừa đảo và đã tự động gắn cờ PENDING_REVIEW!'
          : 'Cập nhật tin đăng thành công!')
    });
  });

  // Delete listing
  app.delete('/api/agent/listings/:id', requirePermission('agent:listings'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const existing = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
    if (!existing) return res.json(404, { error: 'Tin đăng không tồn tại.' });
    if (existing.seller_id !== req.user.id && req.user.role !== 'admin') {
      return res.json(403, { error: 'Không có quyền xóa tin này.' });
    }
    db.prepare('DELETE FROM properties WHERE id = ?').run(id);
    logAudit({ user: req.user, action: 'LISTING_DELETED', resource: `/api/agent/listings/${id}`, severity: 'WARN', ip: req.clientIp, details: `Xóa tin ${existing.code}` });
    res.json(200, { message: 'Đã xóa tin đăng.' });
  });

  // Boost / Upgrade Tier / Schedule Push / Renew Listing
  app.post('/api/agent/listings/:id/promote', requirePermission('agent:listings'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
    if (!prop) return res.json(404, { error: 'Tin đăng không tồn tại.' });
    if (prop.seller_id !== req.user.id && req.user.role !== 'admin') {
      return res.json(403, { error: 'Không có quyền thao tác tin này.' });
    }

    const action = cleanString(req.body.action, 30); // push | schedule_push | upgrade_vip | upgrade_featured | renew
    const promoInput = cleanString(req.body.promo_code, 30).toUpperCase();
    const now = Date.now();

    let planCode = 'push_once';
    let desc = '';
    if (action === 'upgrade_vip') { planCode = 'tier_vip'; desc = `Nâng cấp Tin VIP cho ${prop.code}`; }
    else if (action === 'upgrade_featured') { planCode = 'tier_featured'; desc = `Nâng cấp Tin Nổi Bật cho ${prop.code}`; }
    else if (action === 'renew') { planCode = 'tier_vip'; desc = `Gia hạn thêm 30 ngày cho ${prop.code}`; }
    else if (action === 'schedule_push') { planCode = 'push_once'; desc = `Hẹn giờ đẩy tin lên đầu cho ${prop.code}`; }
    else { planCode = 'push_once'; desc = `Đẩy tin lên đầu trang cho ${prop.code}`; }

    const plan = db.prepare('SELECT * FROM pricing_plans WHERE code = ?').get(planCode);
    let basePrice = action === 'renew' ? 100000 : (plan ? plan.price : 50000);
    if (req.user.membership_plan === 'pro_agent') basePrice = Math.round(basePrice * 0.8);

    let discount = 0;
    let appliedPromo = '';
    if (promoInput) {
      const promo = db.prepare('SELECT * FROM promo_codes WHERE UPPER(code) = ? AND is_active = 1 AND expires_at > ? AND used_count < usage_limit').get(promoInput, now);
      if (promo) {
        discount = Math.min(promo.max_discount, Math.round((basePrice * promo.discount_percent) / 100));
        appliedPromo = promo.code;
        db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE id = ?').run(promo.id);
      }
    }

    const finalCost = Math.max(0, basePrice - discount);
    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (freshUser.wallet_balance < finalCost) {
      return res.json(402, { error: `Số dư ví không đủ (hiện có ${freshUser.wallet_balance.toLocaleString('vi-VN')}đ, cần ${finalCost.toLocaleString('vi-VN')}đ).` });
    }

    if (action === 'upgrade_vip') {
      db.prepare('UPDATE properties SET tier = ?, pushed_at = ?, expires_at = ? WHERE id = ?').run('vip', now, now + 15 * 86400000, id);
    } else if (action === 'upgrade_featured') {
      db.prepare('UPDATE properties SET tier = ?, pushed_at = ?, expires_at = ? WHERE id = ?').run('featured', now, now + 15 * 86400000, id);
    } else if (action === 'renew') {
      db.prepare('UPDATE properties SET expires_at = MAX(expires_at, ?) + ? WHERE id = ?').run(now, 30 * 86400000, id);
    } else if (action === 'schedule_push') {
      const schedMs = req.body.scheduled_at ? new Date(req.body.scheduled_at).getTime() : now + 3600000;
      db.prepare('UPDATE properties SET scheduled_push_at = ? WHERE id = ?').run(Number.isFinite(schedMs) ? schedMs : now + 3600000, id);
    } else {
      db.prepare('UPDATE properties SET pushed_at = ? WHERE id = ?').run(now, id);
    }

    db.prepare('UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?').run(finalCost, req.user.id);
    const inv = genInvoiceCode();
    db.prepare(`
      INSERT INTO wallet_transactions (invoice_code, user_id, type, method, amount, discount, promo_code, description, status, reconciled, created_at)
      VALUES (?, ?, 'purchase', 'Ví điện tử SafeLand', ?, ?, ?, ?, 'completed', 1, ?)
    `).run(inv, req.user.id, -finalCost, discount, appliedPromo, desc, now);

    const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(200, {
      message: `${desc} thành công! (Thanh toán ${finalCost.toLocaleString('vi-VN')}đ${discount > 0 ? `, giảm ${discount.toLocaleString('vi-VN')}đ` : ''})`,
      invoice_code: inv,
      user: sanitizeUser(updatedUser)
    });
  });

  // Lead & Appointment Management
  app.get('/api/agent/leads', requirePermission('agent:leads'), (req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT l.*, p.title AS property_title, p.code AS property_code
      FROM leads l
      JOIN properties p ON p.id = l.property_id
      WHERE l.seller_id = ?
      ORDER BY l.created_at DESC
    `).all(req.user.id);
    res.json(200, { items: rows });
  });

  app.patch('/api/agent/leads/:id', requirePermission('agent:leads'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    const status = cleanString(req.body.status, 20);
    if (!['new', 'contacted', 'viewed', 'closed', 'cancelled'].includes(status)) {
      return res.json(400, { error: 'Trạng thái khách hàng không hợp lệ.' });
    }
    const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!lead || (lead.seller_id !== req.user.id && req.user.role !== 'admin')) {
      return res.json(404, { error: 'Không tìm thấy yêu cầu khách hàng.' });
    }
    db.prepare('UPDATE leads SET status = ? WHERE id = ?').run(status, id);
    logAudit({
      user: req.user,
      action: 'LEAD_STATUS_UPDATED',
      resource: `/api/agent/leads/${id}`,
      severity: 'INFO',
      ip: req.clientIp,
      details: `Cập nhật trạng thái lead #${id}: ${lead.status} -> ${status}`
    });
    if (lead.customer_id) {
      const labelMap = {
        contacted: 'đã tiếp nhận và sẽ liên hệ tư vấn',
        viewed: 'đã xác nhận hoàn tất lịch xem nhà',
        closed: 'đã xác nhận chốt cọc thành công',
        cancelled: 'đã cập nhật hủy lịch hẹn'
      };
      if (labelMap[status]) {
        const prop = db.prepare('SELECT code, title FROM properties WHERE id = ?').get(lead.property_id);
        createNotification({
          userId: lead.customer_id,
          category: 'lead_update',
          title: `🔔 Cập nhật lịch hẹn / tư vấn (${prop?.code || '#' + lead.property_id})`,
          body: `Môi giới ${req.user.full_name} ${labelMap[status]} cho BĐS "${prop?.title || ''}".`,
          linkView: 'explore'
        });
      }
    }
    res.json(200, { message: 'Đã cập nhật trạng thái chăm sóc khách hàng.' });
  });

  // Wallet summary, deposit, membership purchase, invoice
  app.get('/api/agent/wallet', requirePermission('agent:wallet'), (req, res) => {
    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const transactions = db.prepare('SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user.id);
    const plans = db.prepare('SELECT * FROM pricing_plans WHERE is_active = 1').all();
    res.json(200, {
      balance: user.wallet_balance,
      membership_plan: user.membership_plan,
      transactions,
      plans
    });
  });

  app.post('/api/agent/wallet/deposit', requirePermission('agent:wallet'), (req, res) => {
    const db = getDb();
    const amount = toSafeNumber(req.body.amount, 0, 50000, 500000000);
    const method = cleanString(req.body.method || 'VietQR Ngân hàng', 50);
    if (amount < 50000) return res.json(400, { error: 'Số tiền nạp tối thiểu 50.000 VNĐ.' });

    const now = Date.now();
    const inv = genInvoiceCode();
    db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?').run(amount, req.user.id);
    db.prepare(`
      INSERT INTO wallet_transactions (invoice_code, user_id, type, method, amount, discount, description, status, reconciled, created_at)
      VALUES (?, ?, 'deposit', ?, ?, 0, ?, 'completed', 1, ?)
    `).run(inv, req.user.id, method, amount, `Nạp tiền vào ví SafeLand qua ${method}`, now);

    logAudit({
      user: req.user,
      action: 'WALLET_DEPOSIT',
      resource: '/api/agent/wallet/deposit',
      severity: 'INFO',
      ip: req.clientIp,
      details: `Nạp ${amount.toLocaleString('vi-VN')}đ qua ${method} (${inv})`
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(201, {
      invoice_code: inv,
      user: sanitizeUser(updated),
      message: `Nạp thành công ${amount.toLocaleString('vi-VN')} VNĐ qua ${method}!`
    });
  });

  app.post('/api/agent/wallet/membership', requirePermission('agent:wallet'), (req, res) => {
    const db = getDb();
    const plan = db.prepare("SELECT * FROM pricing_plans WHERE code = 'member_pro'").get();
    const price = plan ? plan.price : 1500000;
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (fresh.wallet_balance < price) {
      return res.json(402, { error: `Số dư ví không đủ (cần ${price.toLocaleString('vi-VN')} VNĐ).` });
    }
    const now = Date.now();
    const inv = genInvoiceCode();
    db.prepare("UPDATE users SET wallet_balance = wallet_balance - ?, membership_plan = 'pro_agent' WHERE id = ?").run(price, req.user.id);
    db.prepare(`
      INSERT INTO wallet_transactions (invoice_code, user_id, type, method, amount, discount, description, status, reconciled, created_at)
      VALUES (?, ?, 'membership', 'Ví điện tử SafeLand', ?, 0, 'Đăng ký Gói Hội Viên Môi Giới Pro (30 ngày)', 'completed', 1, ?)
    `).run(inv, req.user.id, -price, now);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(200, { invoice_code: inv, user: sanitizeUser(updated), message: 'Kích hoạt Gói Hội Viên Môi Giới Pro thành công!' });
  });

  // Agent Listing Performance Analytics
  app.get('/api/agent/analytics', requirePermission('agent:analytics'), (req, res) => {
    const db = getDb();
    const summary = db.prepare(`
      SELECT
        COUNT(*) AS total_listings,
        SUM(CASE WHEN moderation_status = 'approved' THEN 1 ELSE 0 END) AS approved_listings,
        COALESCE(SUM(views_count), 0) AS total_views,
        COALESCE(SUM(phone_clicks), 0) AS total_phone_clicks,
        COALESCE(SUM(saves_count), 0) AS total_saves
      FROM properties
      WHERE seller_id = ?
    `).get(req.user.id);

    const leadCount = db.prepare('SELECT COUNT(*) AS c FROM leads WHERE seller_id = ?').get(req.user.id).c;
    const topListings = db.prepare(`
      SELECT id, code, title, tier, views_count, phone_clicks, saves_count, sale_status
      FROM properties WHERE seller_id = ?
      ORDER BY views_count DESC LIMIT 10
    `).all(req.user.id);

    res.json(200, {
      summary: {
        ...summary,
        total_leads: leadCount,
        conversion_rate: summary.total_views > 0 ? Number((((summary.total_phone_clicks + leadCount) / summary.total_views) * 100).toFixed(2)) : 0
      },
      topListings
    });
  });
}

module.exports = { registerAgentRoutes };
