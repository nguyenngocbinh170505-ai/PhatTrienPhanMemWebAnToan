'use strict';

const { getDb } = require('../../config/db');
const { cleanString, isValidPhone, isValidEmail } = require('../../middlewares/validate.middleware');
const { logAudit } = require('../../utils/logger');

/**
 * Appointments Module — Viewing schedule booking with anti-spam validation
 */
function registerAppointmentRoutes(app) {
  app.post('/api/appointments', (req, res) => {
    const body = req.body || {};
    const propertyId = Number(body.property_id);
    const name = cleanString(body.name, 100);
    const phone = cleanString(body.phone, 24);
    const email = cleanString(body.email || '', 120);
    const visitDate = cleanString(body.visit_date || 'Trong tuần này', 60);
    const message = cleanString(body.message || '', 500);

    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.json(400, { error: 'Mã bất động sản không hợp lệ.' });
    }
    if (!name || !isValidPhone(phone)) {
      return res.json(400, { error: 'Vui lòng cung cấp họ tên và số điện thoại hợp lệ.' });
    }
    if (email && !isValidEmail(email)) {
      return res.json(400, { error: 'Email liên hệ không hợp lệ.' });
    }

    const db = getDb();
    const prop = db.prepare('SELECT id, title, seller_id FROM properties WHERE id = ? AND moderation_status = ?').get(propertyId, 'approved');
    if (!prop) return res.json(404, { error: 'Không tìm thấy bất động sản đang mở lịch hẹn.' });

    const info = db.prepare(`
      INSERT INTO leads (property_id, seller_id, buyer_id, buyer_name, buyer_phone, buyer_email, visit_date, message, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)
    `).run(prop.id, prop.seller_id, req.user?.id || null, name, phone, email, visitDate, message, Date.now());

    db.prepare(`
      INSERT INTO notifications (user_id, category, title, message, is_read, created_at)
      VALUES (?, 'lead', ?, ?, 0, ?)
    `).run(prop.seller_id, `Lịch hẹn mới: ${prop.title}`, `${name} (${phone}) đặt lịch xem nhà (${visitDate}).`, Date.now());

    logAudit({
      user: req.user || null,
      action: 'APPOINTMENT_CREATE',
      resource: `properties:${prop.id}`,
      severity: 'INFO',
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      details: `Appointment #${info.lastInsertRowid} scheduled for ${visitDate}`
    });

    res.json(201, { id: Number(info.lastInsertRowid), status: 'pending', message: 'Đã gửi yêu cầu đặt lịch xem nhà thành công.' });
  });
}

module.exports = { registerAppointmentRoutes };
