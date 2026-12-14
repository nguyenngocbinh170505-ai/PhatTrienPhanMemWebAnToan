'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rules = require('../config/regex-rules');
const blacklist = require('../config/blacklist.json');
const { notifyAlert, REPO_ROOT } = require('../utils/notifier');

const ACCESS_LOG = path.join(REPO_ROOT, 'logs', 'access.log');
const AUDIT_LOG = path.join(REPO_ROOT, 'logs', 'audit.log');
const BLOCKED_IPS_FILE = path.join(REPO_ROOT, 'config', 'blocked-ips.json');

function blockAbusiveResetIp(ip, rule, reason) {
  try {
    const cleanIp = String(ip || '').replace(/^::ffff:/, '').trim();
    if (!cleanIp || cleanIp === 'unknown') return false;
    let list = [];
    if (fs.existsSync(BLOCKED_IPS_FILE)) {
      const raw = fs.readFileSync(BLOCKED_IPS_FILE, 'utf8').trim();
      list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) list = [];
    }
    const alreadyActive = list.some((e) => String(e.ip || '').replace(/^::ffff:/, '') === cleanIp && (!e.expiresAt || Date.parse(e.expiresAt) > Date.now()));
    if (alreadyActive) return false;
    const now = Date.now();
    list.push({
      ip: cleanIp,
      rule,
      reason,
      blockedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 60 * 60 * 1000).toISOString()
    });
    fs.mkdirSync(path.dirname(BLOCKED_IPS_FILE), { recursive: true });
    fs.writeFileSync(BLOCKED_IPS_FILE, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Access & Audit Log Monitor Job
 * Scans logs/access.log (SQLi, XSS, Path Traversal, scraping) and logs/audit.log (password reset spam/bruteforce).
 */
async function runLogMonitor() {
  const lines = fs.existsSync(ACCESS_LOG) ? fs.readFileSync(ACCESS_LOG, 'utf8').split(/\r?\n/).filter(Boolean) : [];
  const auditLines = fs.existsSync(AUDIT_LOG) ? fs.readFileSync(AUDIT_LOG, 'utf8').split(/\r?\n/).filter(Boolean) : [];
  const ipHits = new Map();
  const alerts = [];

  for (const line of lines.slice(-2000)) {
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    const target = `${rec.path || ''} ${rec.userAgent || ''}`;
    const ip = rec.ip || 'unknown';
    ipHits.set(ip, (ipHits.get(ip) || 0) + 1);

    if ((blacklist.blockedIps || []).includes(ip)) {
      alerts.push({ kind: 'BLACKLISTED_IP', ip, path: rec.path });
    }
    for (const cat of ['sqli', 'xss', 'pathTraversal']) {
      for (const rx of rules[cat]) {
        if (rx.test(target)) {
          alerts.push({ kind: cat.toUpperCase(), ip, path: rec.path, rule: rx.source });
          break;
        }
      }
    }
  }

  for (const [ip, count] of ipHits.entries()) {
    if (count > 500) {
      alerts.push({ kind: 'SCRAPING_BURST', ip, count });
    }
  }

  // Scan logs/audit.log for OWASP password reset abuse
  const resetReqWindowMs = 15 * 60 * 1000;
  const resetReqThreshold = Math.max(1, Number(process.env.LOG_MONITOR_RESET_REQ_THRESHOLD || 3));
  const resetFailThreshold = Math.max(1, Number(process.env.LOG_MONITOR_RESET_FAIL_THRESHOLD || 5));
  const reqBuckets = new Map();
  const failBuckets = new Map();
  for (const line of auditLines.slice(-2000)) {
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    const ev = String(rec.event || rec.action || '').toUpperCase();
    const ip = String(rec.ip || 'unknown').replace(/^::ffff:/, '').trim();
    const ts = Date.parse(rec.timestamp) || Date.now();
    if (!ip || ip === 'unknown') continue;

    if (ev === 'PASSWORD_RESET_REQUESTED') {
      const list = (reqBuckets.get(ip) || []).filter((t) => ts - t <= resetReqWindowMs);
      list.push(ts);
      reqBuckets.set(ip, list);
      if (list.length === resetReqThreshold + 1) {
        const reason = `Spam quên mật khẩu (${list.length} yêu cầu/15p)`;
        alerts.push({ kind: 'PASSWORD_RESET_SPAM', ip, count: list.length });
        blockAbusiveResetIp(ip, 'PASSWORD_RESET_SPAM', reason);
      }
    } else if (ev === 'PASSWORD_RESET_FAILED') {
      const list = (failBuckets.get(ip) || []).filter((t) => ts - t <= resetReqWindowMs);
      list.push(ts);
      failBuckets.set(ip, list);
      if (list.length === resetFailThreshold) {
        const reason = `Thử sai token/2FA đặt lại mật khẩu liên tiếp (${list.length} lần/15p)`;
        alerts.push({ kind: 'PASSWORD_RESET_BRUTEFORCE', ip, count: list.length });
        blockAbusiveResetIp(ip, 'PASSWORD_RESET_BRUTEFORCE', reason);
      }
    }
  }

  if (alerts.length > 0) {
    await notifyAlert({
      job: 'log-monitor',
      severity: 'HIGH',
      title: `Log monitor detected ${alerts.length} suspicious event(s)`,
      message: alerts.slice(0, 3).map((a) => `${a.kind}@${a.ip}`).join(', '),
      details: { sample: alerts.slice(0, 5) }
    });
  }

  return {
    ok: alerts.length === 0,
    linesRead: lines.length,
    auditLinesRead: auditLines.length,
    alertCount: alerts.length,
    alerts: alerts.slice(0, 20)
  };
}

if (require.main === module) {
  runLogMonitor().then((res) => console.log(JSON.stringify(res, null, 2)));
}

module.exports = { runLogMonitor };
