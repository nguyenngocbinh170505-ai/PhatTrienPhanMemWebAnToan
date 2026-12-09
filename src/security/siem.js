'use strict';

const { getDb } = require('../db/database');

function logAudit({ user = null, action, resource, severity = 'INFO', ip = '127.0.0.1', userAgent = '', details = '' }) {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO audit_logs (user_id, user_email, user_role, action, resource, severity, ip_address, user_agent, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      user?.id || null,
      user?.email || 'anonymous',
      user?.role || 'guest',
      String(action).slice(0, 80),
      String(resource).slice(0, 200),
      severity,
      String(ip).slice(0, 64),
      String(userAgent || '').slice(0, 200),
      typeof details === 'string' ? details.slice(0, 1000) : JSON.stringify(details).slice(0, 1000),
      Date.now()
    );
  } catch (err) {
    console.error('[SIEM] Audit log error:', err.message);
  }
}

function logSecurityEvent({ eventType, severity = 'HIGH', ip = '127.0.0.1', method = 'GET', path = '/', ruleMatched = '', payloadSample = '', actionTaken = 'BLOCKED' }) {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO security_events (event_type, severity, ip_address, method, path, rule_matched, payload_sample, action_taken, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      eventType,
      severity,
      String(ip).slice(0, 64),
      String(method).slice(0, 10),
      String(path).slice(0, 240),
      String(ruleMatched).slice(0, 100),
      String(payloadSample || '').slice(0, 300),
      String(actionTaken).slice(0, 60),
      Date.now()
    );
  } catch (err) {
    console.error('[SIEM] Security event error:', err.message);
  }
}

function detectAnomalies() {
  const db = getDb();
  const windowMs = Date.now() - 15 * 60 * 1000;
  const alerts = [];

  const wafSpikes = db.prepare(`
    SELECT ip_address, COUNT(*) AS cnt
    FROM security_events
    WHERE created_at >= ?
    GROUP BY ip_address
    HAVING cnt >= 3
    ORDER BY cnt DESC
    LIMIT 10
  `).all(windowMs);

  for (const row of wafSpikes) {
    alerts.push({
      level: row.cnt >= 10 ? 'CRITICAL' : 'HIGH',
      type: 'ATTACK_BURST',
      message: `IP ${row.ip_address} kích hoạt ${row.cnt} cảnh báo WAF/Rate-Limit trong 15 phút qua.`,
      ip: row.ip_address,
      count: row.cnt
    });
  }

  const failedLogins = db.prepare(`
    SELECT ip_address, COUNT(*) AS cnt
    FROM audit_logs
    WHERE action = 'LOGIN_FAILED' AND created_at >= ?
    GROUP BY ip_address
    HAVING cnt >= 3
    ORDER BY cnt DESC
  `).all(windowMs);

  for (const row of failedLogins) {
    alerts.push({
      level: 'HIGH',
      type: 'BRUTE_FORCE_SUSPECT',
      message: `Phát hiện ${row.cnt} lần đăng nhập thất bại từ IP ${row.ip_address} trong 15 phút qua.`,
      ip: row.ip_address,
      count: row.cnt
    });
  }

  const openIncidents = db.prepare(`SELECT COUNT(*) AS cnt FROM security_incidents WHERE status = 'open'`).get().cnt;
  if (openIncidents > 0) {
    alerts.push({
      level: 'WARN',
      type: 'OPEN_INCIDENTS',
      message: `Có ${openIncidents} báo cáo sự cố an ninh do người dùng gửi đang chờ xử lý.`
    });
  }

  const ninetyDaysAgo = Date.now() - 90 * 86400000;
  const overdueReviews = db.prepare(`
    SELECT COUNT(*) AS cnt FROM users
    WHERE role IN ('admin', 'moderator', 'accountant') AND is_active = 1
      AND (last_access_review_at IS NULL OR last_access_review_at < ?)
  `).get(ninetyDaysAgo).cnt;
  if (overdueReviews > 0) {
    alerts.push({
      level: 'WARN',
      type: 'ACCESS_REVIEW_OVERDUE',
      message: `Có ${overdueReviews} tài khoản quản trị/nhân viên đã quá hạn rà soát quyền định kỳ (90 ngày).`
    });
  }

  const expiredStaffPwds = db.prepare(`
    SELECT COUNT(*) AS cnt FROM users
    WHERE role IN ('admin', 'moderator', 'accountant') AND is_active = 1
      AND password_changed_at < ?
  `).get(ninetyDaysAgo).cnt;
  if (expiredStaffPwds > 0) {
    alerts.push({
      level: 'HIGH',
      type: 'PASSWORD_ROTATION_OVERDUE',
      message: `Có ${expiredStaffPwds} tài khoản quản trị/nhân viên quá hạn đổi mật khẩu 90 ngày.`
    });
  }

  return alerts;
}

module.exports = { logAudit, logSecurityEvent, detectAnomalies };
