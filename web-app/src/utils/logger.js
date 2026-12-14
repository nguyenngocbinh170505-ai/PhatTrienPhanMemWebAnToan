'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { REPO_ROOT } = require('../config/env');

const LOGS_DIR = path.join(REPO_ROOT, 'logs');
const ACCESS_LOG_PATH = path.join(LOGS_DIR, 'access.log');
const AUDIT_LOG_PATH = path.join(LOGS_DIR, 'audit.log');
const ALERTS_LOG_PATH = path.join(LOGS_DIR, 'security-alerts.log');

function appendJsonLine(filePath, obj) {
  try {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    fs.appendFileSync(filePath, JSON.stringify({ timestamp: new Date().toISOString(), ...obj }) + '\n', 'utf8');
  } catch (_) {}
}

function logAccess({ method, path: reqPath, statusCode, ip, userAgent, durationMs, userEmail = 'anonymous' }) {
  appendJsonLine(ACCESS_LOG_PATH, {
    type: 'HTTP_ACCESS',
    method,
    path: reqPath,
    status: statusCode,
    ip,
    user: userEmail,
    userAgent: String(userAgent || '').slice(0, 200),
    durationMs
  });
}


const { getDb } = require('../config/db');
const { sendSecurityAlertEmail, isSmtpConfigured } = require('./mailer');

const alertCooldowns = new Map();
const recentAlertDispatches = [];

function recordDispatch(entry) {
  recentAlertDispatches.unshift(entry);
  if (recentAlertDispatches.length > 50) recentAlertDispatches.length = 50;
}

function getAlertDispatchHistory() {
  return recentAlertDispatches.slice(0, 20);
}

function getSiemAlertingStatus() {
  return {
    webhookConfigured: Boolean(process.env.SIEM_WEBHOOK_URL),
    emailAlertConfigured: Boolean(process.env.SECURITY_ALERT_EMAIL && isSmtpConfigured()),
    retentionDays: Number(process.env.SIEM_LOG_RETENTION_DAYS || 90),
    recentDispatches: getAlertDispatchHistory()
  };
}

// Proactive outbound alerting (Webhook compatible with Slack/Discord/ELK/Wazuh + optional SMTP Email)
async function dispatchSecurityAlert({ severity = 'HIGH', type = 'SECURITY_ALERT', title, message, ip = '', meta = {}, force = false }) {
  const key = `${type}:${ip}`;
  const now = Date.now();
  if (!force && alertCooldowns.has(key) && (now - alertCooldowns.get(key)) < 60 * 1000) {
    return { dispatched: false, throttled: true };
  }
  alertCooldowns.set(key, now);

  const payload = {
    source: 'HTB Land SOC SIEM',
    severity,
    type,
    title: title || `[${severity}] ${type}`,
    message: String(message || '').slice(0, 800),
    ip,
    timestamp: new Date(now).toISOString(),
    meta
  };

  const results = { webhook: 'not_configured', email: 'not_configured' };

  const webhookUrl = process.env.SIEM_WEBHOOK_URL;
  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'HTB-Land-SIEM/2.0' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timeout);
      results.webhook = resp.ok ? `ok_${resp.status}` : `http_${resp.status}`;
    } catch (err) {
      results.webhook = `error:${err.message}`;
    }
  }

  const alertEmail = process.env.SECURITY_ALERT_EMAIL;
  if (alertEmail && isSmtpConfigured()) {
    try {
      await sendSecurityAlertEmail({ to: alertEmail, severity, title: payload.title, message: payload.message, ip });
      results.email = 'sent';
    } catch (err) {
      results.email = `error:${err.message}`;
    }
  }

  const dispatchRecord = {
    ...payload,
    channels: results
  };
  recordDispatch(dispatchRecord);
  return { dispatched: true, ...dispatchRecord };
}

function logAudit({ user = null, action, resource, severity = 'INFO', ip = '127.0.0.1', userAgent = '', details = '', status = null }) {
  try {
    const db = getDb();
    const safeDetails = typeof details === 'string' ? details.slice(0, 1000) : JSON.stringify(details).slice(0, 1000);
    const derivedStatus = status || (details && typeof details === 'object' && details.status) || (severity === 'WARN' || severity === 'HIGH' || severity === 'CRITICAL' ? 'FAILED' : 'SUCCESS');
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
      safeDetails,
      Date.now()
    );
    appendJsonLine(AUDIT_LOG_PATH, {
      type: 'AUDIT',
      event: String(action).slice(0, 80),
      action: String(action).slice(0, 80),
      userId: user?.id ?? null,
      actor: user?.email || 'anonymous',
      role: user?.role || 'guest',
      ip: String(ip || '127.0.0.1').slice(0, 64),
      userAgent: String(userAgent || '').slice(0, 200),
      status: String(derivedStatus),
      resource: String(resource || '/').slice(0, 200),
      severity,
      details
    });
  } catch (err) {
    console.error('[SIEM] Audit log error:', err.message);
  }
}

function writeAuditEvent({ event, user = null, userId = null, actor = 'anonymous', role = 'guest', ip = '127.0.0.1', userAgent = '', status = 'SUCCESS', resource = '/api/auth', severity = 'INFO', details = '' }) {
  const effectiveUser = user || (userId || actor !== 'anonymous' ? { id: userId, email: actor, role } : null);
  return logAudit({
    user: effectiveUser,
    action: event,
    resource,
    severity,
    ip,
    userAgent,
    details,
    status
  });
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

    // Fire outbound SIEM alert asynchronously for CRITICAL events
    if (severity === 'CRITICAL' && (process.env.SIEM_WEBHOOK_URL || process.env.SECURITY_ALERT_EMAIL)) {
      dispatchSecurityAlert({
        severity,
        type: eventType,
        title: `Sự kiện tấn công nghiêm trọng: ${eventType}`,
        message: `${method} ${path} bị chặn bởi ${ruleMatched} (${actionTaken}). Mẫu: ${String(payloadSample || '').slice(0, 120)}`,
        ip,
        meta: { ruleMatched, actionTaken, path }
      }).catch(() => {});
    }
    appendJsonLine(ALERTS_LOG_PATH, { type: eventType, severity, ip, method, path, ruleMatched, actionTaken, payloadSample: String(payloadSample || '').slice(0, 240) });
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

function cefEscapeHeader(val) {
  return String(val ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
}

function cefEscapeExt(val) {
  return String(val ?? '').replace(/\\/g, '\\\\').replace(/=/g, '\\=').replace(/[\r\n]/g, ' ');
}

function severityToCefNum(sev) {
  const map = { CRITICAL: 10, HIGH: 8, WARN: 5, MEDIUM: 5, INFO: 2, LOW: 2 };
  return map[String(sev || 'INFO').toUpperCase()] ?? 3;
}

// Export SIEM logs in standard JSONL (ELK/Splunk/Wazuh) or CEF (ArcSight/QRadar/Syslog) format
function exportLogs({ format = 'jsonl', type = 'all', limit = 500 } = {}) {
  const db = getDb();
  const safeLimit = Math.min(2000, Math.max(1, Number(limit) || 500));
  const records = [];

  if (type === 'all' || type === 'security') {
    const secRows = db.prepare('SELECT * FROM security_events ORDER BY created_at DESC LIMIT ?').all(safeLimit);
    for (const r of secRows) {
      records.push({
        log_stream: 'security_events',
        timestamp: new Date(r.created_at).toISOString(),
        created_at: r.created_at,
        severity: r.severity,
        event_type: r.event_type,
        rule_matched: r.rule_matched,
        ip_address: r.ip_address,
        method: r.method,
        path: r.path,
        action_taken: r.action_taken,
        payload_sample: r.payload_sample
      });
    }
  }

  if (type === 'all' || type === 'audit') {
    const auditRows = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?').all(safeLimit);
    for (const r of auditRows) {
      records.push({
        log_stream: 'audit_logs',
        timestamp: new Date(r.created_at).toISOString(),
        created_at: r.created_at,
        severity: r.severity,
        event_type: r.action,
        user_email: r.user_email,
        user_role: r.user_role,
        ip_address: r.ip_address,
        path: r.resource,
        details: r.details
      });
    }
  }

  records.sort((a, b) => b.created_at - a.created_at);

  if (format === 'cef') {
    const lines = records.map((rec) => {
      const sigId = cefEscapeHeader(rec.rule_matched || rec.event_type);
      const name = cefEscapeHeader(rec.event_type);
      const sev = severityToCefNum(rec.severity);
      const extParts = [
        `rt=${rec.created_at}`,
        `src=${cefEscapeExt(rec.ip_address)}`,
        `request=${cefEscapeExt(rec.path || '/')}`,
        `cat=${cefEscapeExt(rec.log_stream)}`
      ];
      if (rec.method) extParts.push(`requestMethod=${cefEscapeExt(rec.method)}`);
      if (rec.action_taken) extParts.push(`act=${cefEscapeExt(rec.action_taken)}`);
      if (rec.user_email) extParts.push(`suser=${cefEscapeExt(rec.user_email)}`);
      if (rec.details || rec.payload_sample) extParts.push(`msg=${cefEscapeExt(rec.details || rec.payload_sample)}`);
      return `CEF:0|HTB Land|SafeLandPro|2.0|${sigId}|${name}|${sev}|${extParts.join(' ')}`;
    });
    return {
      contentType: 'text/plain; charset=utf-8',
      extension: 'cef',
      count: lines.length,
      body: lines.join('\n') + (lines.length ? '\n' : '')
    };
  }

  const lines = records.map((rec) => JSON.stringify(rec));
  return {
    contentType: 'application/x-ndjson; charset=utf-8',
    extension: 'jsonl',
    count: lines.length,
    body: lines.join('\n') + (lines.length ? '\n' : '')
  };
}

function pruneOldLogs(retentionDays = Number(process.env.SIEM_LOG_RETENTION_DAYS || 90)) {
  const safeDays = Math.min(3650, Math.max(1, Number(retentionDays) || 90));
  const cutoff = Date.now() - safeDays * 86400000;
  const db = getDb();
  const auditDel = db.prepare('DELETE FROM audit_logs WHERE created_at < ?').run(cutoff).changes;
  const secDel = db.prepare('DELETE FROM security_events WHERE created_at < ?').run(cutoff).changes;
  return { retentionDays: safeDays, deletedAuditLogs: auditDel, deletedSecurityEvents: secDel };
}

function startLogRetentionScheduler() {
  const timer = setInterval(() => {
    try {
      pruneOldLogs();
    } catch (e) {
      console.error('[SIEM] Log retention prune failed:', e.message);
    }
  }, 24 * 60 * 60 * 1000);
  timer.unref();
}

module.exports = {
  LOGS_DIR,
  ACCESS_LOG_PATH,
  AUDIT_LOG_PATH,
  ALERTS_LOG_PATH,
  appendJsonLine,
  logAccess,
  logAudit,
  writeAuditEvent,
  logSecurityEvent,
  detectAnomalies,
  dispatchSecurityAlert,
  getAlertDispatchHistory,
  getSiemAlertingStatus,
  exportLogs,
  pruneOldLogs,
  startLogRetentionScheduler
};
