'use strict';

const fs = require('node:fs');
const path = require('node:path');

const logger = require('../utils/logger');

const REPO_ROOT = logger.REPO_ROOT;
const DEFAULT_ACCESS_LOG = path.join(REPO_ROOT, 'logs', 'access.log');

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed when .env is absent
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatClfTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${MONTHS_EN[date.getMonth()]}/${date.getFullYear()}:${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} +0000`;
}

function buildCombinedLogLine(ip, method, url, status = 200, bytes = 512, ua = 'AttackSimulator/1.0') {
  return `${ip} - - [${formatClfTimestamp()}] "${method} ${url} HTTP/1.1" ${status} ${bytes} "-" "${ua}"`;
}

/**
 * Append 3 realistic traffic/attack scenarios to logs/access.log:
 *  1) 1 normal request from 198.51.100.10
 *  2) 1 SQLi payload on price filter (?minPrice=100' OR '1'='1) from 203.0.113.55
 *  3) 35 rapid scraping requests to property detail / reveal-phone endpoints from 203.0.113.88
 *  4) (+ optional) 6 rapid appointment form POST spam requests from 203.0.113.99
 */
function runSimulation(options = {}) {
  const rawPath = String(options.accessLogFile || process.env.LOG_MONITOR_ACCESS_FILE || '').trim();
  const targetLog = rawPath
    ? (path.isAbsolute(rawPath) ? rawPath : path.resolve(REPO_ROOT, rawPath))
    : DEFAULT_ACCESS_LOG;

  fs.mkdirSync(path.dirname(targetLog), { recursive: true });
  if (!fs.existsSync(targetLog)) {
    fs.writeFileSync(targetLog, '', 'utf8');
  }

  const lines = [];

  // Scenario 1: Clean normal browsing traffic
  lines.push(buildCombinedLogLine('198.51.100.10', 'GET', '/api/properties?province=HaNoi&page=1', 200, 4096, 'Mozilla/5.0'));

  // Scenario 2: SQL Injection probe in search price filter
  lines.push(buildCombinedLogLine('203.0.113.55', 'GET', "/api/properties?minPrice=100'%20OR%20'1'='1", 200, 1280, 'sqlmap/1.8'));

  // Scenario 3: 35 scraping requests (> 30 in 60s threshold)
  for (let i = 1; i <= 35; i++) {
    const propId = (i % 15) + 1;
    const url = i % 3 === 0 ? `/api/properties/${propId}/phone` : `/api/properties/${propId}`;
    lines.push(buildCombinedLogLine('203.0.113.88', i % 3 === 0 ? 'POST' : 'GET', url, 200, 920, 'ScraperBot/2.1'));
  }

  // Scenario 4: 6 rapid appointment spam POSTs (> 5 in 60s threshold)
  for (let i = 1; i <= 6; i++) {
    lines.push(buildCombinedLogLine('203.0.113.99', 'POST', '/api/appointments', 201, 240, 'SpamFlooder/1.0'));
  }

  fs.appendFileSync(targetLog, `${lines.join('\n')}\n`, 'utf8');

  const summary = {
    ok: true,
    targetLog: path.relative(REPO_ROOT, targetLog).replace(/\\/g, '/') || targetLog,
    appendedLines: lines.length,
    scenarios: {
      cleanIp: { ip: '198.51.100.10', requests: 1 },
      sqliIp: { ip: '203.0.113.55', payload: "/api/properties?minPrice=100'%20OR%20'1'='1" },
      scraperIp: { ip: '203.0.113.88', requests: 35 },
      spammerIp: { ip: '203.0.113.99', requests: 6 }
    }
  };

  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

if (require.main === module) {
  runSimulation();
}

module.exports = { runSimulation, buildCombinedLogLine };
