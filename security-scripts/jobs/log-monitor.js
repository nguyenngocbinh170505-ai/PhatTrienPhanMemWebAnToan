'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rules = require('../config/regex-rules');
const blacklist = require('../config/blacklist.json');
const { notifyAlert, REPO_ROOT } = require('../utils/notifier');

const ACCESS_LOG = path.join(REPO_ROOT, 'logs', 'access.log');

/**
 * Access Log Monitor Job
 * Scans logs/access.log for SQLi, XSS, Path Traversal, blacklisted IPs, and scraping bursts.
 */
async function runLogMonitor() {
  if (!fs.existsSync(ACCESS_LOG)) {
    return { ok: true, linesRead: 0, alerts: [], note: 'logs/access.log has no entries yet.' };
  }

  const lines = fs.readFileSync(ACCESS_LOG, 'utf8').split(/\r?\n/).filter(Boolean);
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

  if (alerts.length > 0) {
    await notifyAlert({
      job: 'log-monitor',
      severity: 'HIGH',
      title: `Log monitor detected ${alerts.length} suspicious event(s)`,
      message: alerts.slice(0, 3).map((a) => `${a.kind}@${a.ip}`).join(', '),
      details: { sample: alerts.slice(0, 5) }
    });
  }

  return { ok: alerts.length === 0, linesRead: lines.length, alertCount: alerts.length, alerts: alerts.slice(0, 20) };
}

if (require.main === module) {
  runLogMonitor().then((res) => console.log(JSON.stringify(res, null, 2)));
}

module.exports = { runLogMonitor };
