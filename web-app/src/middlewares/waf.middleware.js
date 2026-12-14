'use strict';

const { getDb } = require('../config/db');
const { logSecurityEvent } = require('../utils/logger');

const DEFAULT_RULES_STATE = {
  sqli: true,
  xss: true,
  pathTraversal: true,
  cmdInjection: true,
  ssrf: true
};

const WAF_CONFIG = {
  enabled: true,
  rules: { ...DEFAULT_RULES_STATE },
  mode: 'cloud-hybrid',
  autoBanThreshold: Number(process.env.WAF_AUTOBAN_THRESHOLD || 10),
  autoBanWindowMs: 10 * 60 * 1000,
  autoBanDurationMs: 60 * 60 * 1000
};

let wafLoadedFromDb = false;

function loadWafConfigFromDb() {
  try {
    const db = getDb();
    const row = db.prepare('SELECT enabled, rules_json FROM waf_settings WHERE id = 1').get();
    if (row) {
      WAF_CONFIG.enabled = Boolean(row.enabled);
      const parsed = JSON.parse(row.rules_json || '{}');
      for (const k of Object.keys(DEFAULT_RULES_STATE)) {
        if (typeof parsed[k] === 'boolean') WAF_CONFIG.rules[k] = parsed[k];
      }
    } else {
      db.prepare('INSERT OR IGNORE INTO waf_settings (id, enabled, rules_json, updated_at) VALUES (1, ?, ?, ?)')
        .run(WAF_CONFIG.enabled ? 1 : 0, JSON.stringify(WAF_CONFIG.rules), Date.now());
    }
    wafLoadedFromDb = true;
  } catch (_) {
    // Fallback to in-memory defaults if DB not initialized yet
  }
  return WAF_CONFIG;
}

function saveWafConfigToDb() {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO waf_settings (id, enabled, rules_json, updated_at)
      VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, rules_json = excluded.rules_json, updated_at = excluded.updated_at
    `).run(WAF_CONFIG.enabled ? 1 : 0, JSON.stringify(WAF_CONFIG.rules), Date.now());
    wafLoadedFromDb = true;
  } catch (err) {
    console.error('[WAF] Failed to persist WAF config:', err.message);
  }
}

function maybeAutoBanIp(ip, triggerEvent = 'WAF_VIOLATION') {
  if (!ip) return false;
  // Never auto-ban loopback localhost (prevents self-lockout during local Admin SOC self-tests)
  if ((ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') && process.env.WAF_AUTOBAN_LOOPBACK !== 'true') {
    return false;
  }
  const threshold = Number(process.env.WAF_AUTOBAN_THRESHOLD || WAF_CONFIG.autoBanThreshold || 10);
  if (threshold <= 0) return false;
  try {
    const db = getDb();
    const since = Date.now() - WAF_CONFIG.autoBanWindowMs;
    const row = db.prepare(`
      SELECT COUNT(*) AS cnt FROM security_events
      WHERE ip_address = ? AND created_at >= ? AND event_type != 'IP_BLOCKED' AND event_type != 'IP_AUTO_BANNED'
    `).get(ip, since);

    if (row && row.cnt >= threshold) {
      const expiresAt = Date.now() + WAF_CONFIG.autoBanDurationMs;
      const reason = `Tự động chặn (Auto-Ban): ${row.cnt} vi phạm bảo mật (${triggerEvent}) trong 10 phút`;
      db.prepare(`
        INSERT INTO blocked_ips (ip_address, reason, expires_at, created_by, created_at)
        VALUES (?, ?, ?, 'waf-autoban', ?)
        ON CONFLICT(ip_address) DO UPDATE SET reason = excluded.reason, expires_at = excluded.expires_at, created_by = 'waf-autoban'
      `).run(ip, reason, expiresAt, Date.now());
      logSecurityEvent({
        eventType: 'IP_AUTO_BANNED',
        severity: 'CRITICAL',
        ip,
        method: 'SYSTEM',
        path: '/waf/autoban',
        ruleMatched: 'WAF-AUTOBAN-001',
        payloadSample: reason,
        actionTaken: 'AUTO_BANNED_1H'
      });
      return true;
    }
  } catch (err) {
    console.error('[WAF] Auto-ban check error:', err.message);
  }
  return false;
}

const RULES = [
  {
    id: 'WAF-SQLI-001',
    category: 'sqli',
    eventType: 'SQL_INJECTION',
    severity: 'CRITICAL',
    regex: /(\bunion\b[\s/+*]+\bselect\b|\bselect\b[\s\S]{1,40}\bfrom\b|\bdrop\s+table\b|\bdelete\s+from\b|\binsert\s+into\b|'\s*or\s*['"]?\d+['"]?\s*=\s*['"]?\d+|'\s*or\s*'[^']*'\s*=\s*'[^']*'|;\s*--\s*$|\bsleep\s*\(\s*\d+\s*\)|\bwaitfor\s+delay\b)/i
  },
  {
    id: 'WAF-XSS-002',
    category: 'xss',
    eventType: 'XSS_ATTEMPT',
    severity: 'HIGH',
    regex: /(<\s*script\b|<\s*iframe\b|<\s*object\b|<\s*embed\b|javascript\s*:|on(error|load|click|mouseover|focus|blur)\s*=|<\s*img\b[^>]*onerror\s*=|<\s*svg\b[^>]*onload\s*=)/i
  },
  {
    id: 'WAF-PATH-003',
    category: 'pathTraversal',
    eventType: 'PATH_TRAVERSAL',
    severity: 'HIGH',
    regex: /(\.\.[\\/]|%2e%2e[%2f%5c]|\/etc\/passwd|c:\\windows\\win\.ini)/i
  },
  {
    id: 'WAF-CMD-004',
    category: 'cmdInjection',
    eventType: 'COMMAND_INJECTION',
    severity: 'CRITICAL',
    regex: /((?:;|\|\||&&)\s*(?:cat|ls|whoami|id|curl|wget|bash|sh|powershell|cmd\.exe)\b|\$\([^)]+\)|`[^`]+`)/i
  },
  {
    id: 'WAF-SSRF-005',
    category: 'ssrf',
    eventType: 'SSRF_ATTEMPT',
    severity: 'HIGH',
    regex: /(http:\/\/169\.254\.169\.254|http:\/\/metadata\.google\.internal|file:\/\/\/etc)/i
  }
];

function isIpBlocked(ip) {
  try {
    const db = getDb();
    const row = db.prepare('SELECT * FROM blocked_ips WHERE ip_address = ?').get(ip);
    if (!row) return null;
    if (row.expires_at && row.expires_at < Date.now()) {
      db.prepare('DELETE FROM blocked_ips WHERE id = ?').run(row.id);
      return null;
    }
    return row;
  } catch {
    return null;
  }
}

function inspectValues(obj, depth = 0, out = []) {
  if (depth > 6 || obj === null || obj === undefined) return out;
  if (typeof obj === 'string') {
    // Skip base64 data:image payloads from false positives
    if (!obj.startsWith('data:image/')) out.push(obj);
    return out;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) inspectValues(item, depth + 1, out);
    return out;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      out.push(k);
      inspectValues(v, depth + 1, out);
    }
  }
  return out;
}

function wafMiddleware(req, res, next) {
  if (!wafLoadedFromDb) loadWafConfigFromDb();

  // 1. Check IP Blocklist (Slide 7: Kiểm soát IP đáng nghi)
  const blocked = isIpBlocked(req.clientIp);
  if (blocked) {
    logSecurityEvent({
      eventType: 'IP_BLOCKED',
      severity: 'HIGH',
      ip: req.clientIp,
      method: req.method,
      path: req.pathname,
      ruleMatched: 'WAF-IP-BLOCKLIST',
      payloadSample: blocked.reason,
      actionTaken: 'BLOCKED_403'
    });
    return res.json(403, {
      error: 'Truy cập bị từ chối bởi Tường lửa Ứng dụng Web (WAF): Địa chỉ IP nằm trong danh sách chặn.',
      waf_rule: 'WAF-IP-BLOCKLIST',
      reason: blocked.reason
    });
  }

  if (!WAF_CONFIG.enabled) return next();

  // Do not false-positive on the WAF self-test endpoint itself unless simulating
  const targets = [];
  try {
    targets.push(decodeURIComponent(req.url));
  } catch {
    targets.push(req.url);
  }
  inspectValues(req.query, 0, targets);
  inspectValues(req.body, 0, targets);

  // Inspect suspicious custom headers
  for (const h of ['user-agent', 'referer']) {
    if (req.headers[h]) targets.push(String(req.headers[h]));
  }

  for (const sample of targets) {
    if (!sample || sample.length < 3) continue;
    for (const rule of RULES) {
      if (!WAF_CONFIG.rules[rule.category]) continue;
      if (rule.regex.test(sample)) {
        logSecurityEvent({
          eventType: rule.eventType,
          severity: rule.severity,
          ip: req.clientIp,
          method: req.method,
          path: req.pathname,
          ruleMatched: rule.id,
          payloadSample: sample.slice(0, 220),
          actionTaken: 'BLOCKED_403'
        });
        const autoBanned = maybeAutoBanIp(req.clientIp, rule.eventType);
        return res.json(403, {
          error: `Yêu cầu bị chặn bởi WAF (${rule.id} - ${rule.eventType}): Phát hiện mẫu tấn công nguy hiểm.`,
          waf_blocked: true,
          waf_rule: rule.id,
          event_type: rule.eventType,
          auto_banned: autoBanned
        });
      }
    }
  }

  next();
}

module.exports = { wafMiddleware, WAF_CONFIG, RULES, isIpBlocked, loadWafConfigFromDb, saveWafConfigToDb, maybeAutoBanIp };
