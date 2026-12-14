'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const logger = require('../utils/logger');
const { createIpBlocker } = require('../../middlewares/ipBlocker');

const REPO_ROOT = logger.REPO_ROOT;

function sendHttpRequest(port, forwardedIp, reqPath = '/') {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      method: 'GET',
      path: reqPath,
      headers: { 'X-Forwarded-For': forwardedIp }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bds-logmon-'));
  const tmpAccessLog = path.join(tmpDir, 'access.log');
  const tmpBlockedJson = path.join(tmpDir, 'blocked-ips.json');
  fs.writeFileSync(tmpAccessLog, '', 'utf8');
  fs.writeFileSync(tmpBlockedJson, '[]\n', 'utf8');

  const logFile = logger.resolveLogFile();
  const initialLogSize = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;

  let monitorProc = null;
  let server = null;
  let blocker = null;

  try {
    console.log('\n=== [TEST 1/3] Khởi chạy song song log-monitor.js + simulate-attacks-log.js ===');
    monitorProc = spawn(
      process.execPath,
      ['--no-warnings', path.join('scripts', 'security', 'log-monitor.js')],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          LOG_MONITOR_ACCESS_FILE: tmpAccessLog,
          LOG_MONITOR_BLOCKED_IPS_FILE: tmpBlockedJson,
          LOG_MONITOR_WINDOW_SECONDS: '60',
          LOG_MONITOR_SCRAPE_THRESHOLD: '30',
          LOG_MONITOR_SPAM_THRESHOLD: '5'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );

    let monitorLogs = '';
    monitorProc.stdout.on('data', (chunk) => { monitorLogs += chunk.toString('utf8'); });
    monitorProc.stderr.on('data', (chunk) => { monitorLogs += chunk.toString('utf8'); });

    // Wait until monitor reports watching ready
    const readyDeadline = Date.now() + 6000;
    while (Date.now() < readyDeadline && !monitorLogs.includes('Đang giám sát luồng truy cập')) {
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.ok(monitorLogs.includes('Đang giám sát luồng truy cập'), `Monitor did not report ready:\n${monitorLogs}`);

    // Run simulator script while monitor is tailing in parallel
    const simOut = execFileSync(
      process.execPath,
      ['--no-warnings', path.join('scripts', 'security', 'simulate-attacks-log.js')],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { ...process.env, LOG_MONITOR_ACCESS_FILE: tmpAccessLog }
      }
    );
    console.log(simOut);

    // Wait for all 3 attacker IPs to be flushed into blocked-ips.json
    let blocked = [];
    const detectDeadline = Date.now() + 6000;
    while (Date.now() < detectDeadline) {
      try {
        blocked = JSON.parse(fs.readFileSync(tmpBlockedJson, 'utf8'));
        if (blocked.length >= 3) break;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 100));
    }

    assert.equal(blocked.length, 3, `Expected 3 unique blocked IPs, got ${blocked.length}: ${JSON.stringify(blocked)}`);
    const blockedIpSet = new Set(blocked.map((b) => b.ip));
    assert.equal(blockedIpSet.has('203.0.113.55'), true, 'SQLi IP must be blocked');
    assert.equal(blockedIpSet.has('203.0.113.88'), true, 'Scraper IP must be blocked');
    assert.equal(blockedIpSet.has('203.0.113.99'), true, 'Form spammer IP must be blocked');
    assert.equal(blockedIpSet.has('198.51.100.10'), false, 'Clean IP must NOT be blocked');

    for (const entry of blocked) {
      assert.ok(entry.reason && entry.rule && entry.blockedAt && entry.expiresAt, 'Blocked IP record missing required fields');
    }

    // Verify CRITICAL logs in logs/security.log
    const appendedLog = fs.readFileSync(logFile).subarray(initialLogSize).toString('utf8');
    assert.ok(appendedLog.includes('[CRITICAL]') && appendedLog.includes('203.0.113.55'));
    assert.ok(appendedLog.includes('[CRITICAL]') && appendedLog.includes('203.0.113.88'));
    assert.ok(appendedLog.includes('[CRITICAL]') && appendedLog.includes('203.0.113.99'));

    console.log('\n=== [TEST 2/3] Kiểm thử Express middleware middlewares/ipBlocker.js (HTTP 403 + auto-reload) ===');
    blocker = createIpBlocker({ filePath: tmpBlockedJson, trustProxy: true });
    server = http.createServer((req, res) => {
      blocker(req, res, () => {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    const cleanRes = await sendHttpRequest(port, '198.51.100.10', '/api/properties');
    assert.equal(cleanRes.status, 200);
    assert.equal(cleanRes.json?.ok, true);

    const sqliBlockedRes = await sendHttpRequest(port, '203.0.113.55', '/api/properties');
    assert.equal(sqliBlockedRes.status, 403);
    assert.equal(sqliBlockedRes.json?.code, 'IP_BLOCKED');

    const scrapeBlockedRes = await sendHttpRequest(port, '203.0.113.88', '/api/properties/1');
    assert.equal(scrapeBlockedRes.status, 403);

    // Dynamically add another IP and verify immediate auto-reload without restart
    const updatedList = JSON.parse(fs.readFileSync(tmpBlockedJson, 'utf8'));
    updatedList.push({
      ip: '198.51.100.77',
      reason: 'Dynamic reload test',
      rule: 'MANUAL_TEST',
      blockedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 600000).toISOString()
    });
    fs.writeFileSync(tmpBlockedJson, JSON.stringify(updatedList, null, 2), 'utf8');
    await new Promise((r) => setTimeout(r, 150));

    const dynamicBlockedRes = await sendHttpRequest(port, '198.51.100.77', '/');
    assert.equal(dynamicBlockedRes.status, 403);
    assert.equal(dynamicBlockedRes.json?.ip, '198.51.100.77');

    console.log('\n=== [TEST 3/3] Dừng log-monitor an toàn với SIGTERM ===');
    const exitPromise = new Promise((resolve) => monitorProc.once('exit', (code) => resolve(code)));
    monitorProc.kill('SIGTERM');
    await exitPromise;
    monitorProc = null;

    console.log('\n=== TÓM TẮT NGHIỆM THU MODULE 3 (log-monitor.js + ipBlocker.js) ===');
    console.log(JSON.stringify({
      ok: true,
      cleanIpAllowed: '198.51.100.10 (HTTP 200)',
      blockedIps: blocked.map((b) => ({ ip: b.ip, rule: b.rule, reason: b.reason })),
      middleware403Verified: ['203.0.113.55', '203.0.113.88', '198.51.100.77 (auto-reload)'],
      securityLogFile: path.relative(REPO_ROOT, logFile).replace(/\\/g, '/')
    }, null, 2));
  } finally {
    if (monitorProc) {
      try { monitorProc.kill('SIGKILL'); } catch (_) {}
    }
    if (blocker) blocker.close();
    if (server) server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('\n[FAIL] Test Log Monitor thất bại:', err);
  process.exit(1);
});
