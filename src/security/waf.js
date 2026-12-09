'use strict';

const { getDb } = require('../db/database');
const { logSecurityEvent } = require('./siem');

const WAF_CONFIG = {
  enabled: true,
  rules: {
    sqli: true,
    xss: true,
    pathTraversal: true,
    cmdInjection: true,
    ssrf: true
  },
  mode: 'cloud-hybrid'
};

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
      if (k === 'images' || k === 'cover_image') continue;
      out.push(k);
      inspectValues(v, depth + 1, out);
    }
  }
  return out;
}

function wafMiddleware(req, res, next) {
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
        return res.json(403, {
          error: `Yêu cầu bị chặn bởi WAF (${rule.id} - ${rule.eventType}): Phát hiện mẫu tấn công nguy hiểm.`,
          waf_blocked: true,
          waf_rule: rule.id,
          event_type: rule.eventType
        });
      }
    }
  }

  next();
}

module.exports = { wafMiddleware, WAF_CONFIG, RULES, isIpBlocked };
