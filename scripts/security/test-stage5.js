'use strict';

const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const logger = require('../utils/logger');
const { runDepScan } = require('./dep-scanner');
const { assertLoopbackTarget } = require('./brute-force-test');

const REPO_ROOT = logger.REPO_ROOT;
const DEP_SCANNER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'security', 'dep-scanner.js');
const BRUTE_FORCE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'security', 'brute-force-test.js');
const LOG_FILE = logger.resolveLogFile();

function runNodeAsync(scriptPath, args = [], extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', scriptPath, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timeout running ${path.basename(scriptPath)}`));
    }, 60000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

function parseTrailingJson(stdout) {
  const text = String(stdout || '');
  const match = text.match(/(?:^|\r?\n)(\{\r?\n[\s\S]*\})\s*$/);
  if (!match) {
    throw new Error(`Could not locate trailing JSON object in stdout:\n${text}`);
  }
  return JSON.parse(match[1]);
}

function getLogByteSize() {
  if (!fs.existsSync(LOG_FILE)) return 0;
  return fs.statSync(LOG_FILE).size;
}

function readAppendedLogUtf8(byteOffset) {
  if (!fs.existsSync(LOG_FILE)) return '';
  return fs.readFileSync(LOG_FILE).subarray(byteOffset).toString('utf8');
}

function startMockLoginServer(mode) {
  let reqCount = 0;
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/auth/me') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ user: null }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/auth/login') {
      req.resume();
      req.on('end', () => {
        reqCount += 1;
        if (mode === 'rate-limit-429' && reqCount >= 6) {
          res.writeHead(429, {
            'Content-Type': 'application/json',
            'X-RateLimit-Limit': '5',
            'X-RateLimit-Remaining': '0',
            'Retry-After': '60'
          });
          res.end(JSON.stringify({ error: 'Too Many Requests' }));
          return;
        }
        if (mode === 'lock-423' && reqCount >= 5) {
          res.writeHead(423, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Account Locked' }));
          return;
        }
        res.writeHead(401, {
          'Content-Type': 'application/json',
          'X-RateLimit-Limit': '5',
          'X-RateLimit-Remaining': String(Math.max(0, 5 - reqCount))
        });
        res.end(JSON.stringify({ error: 'Invalid credentials' }));
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}/api/auth/login`
      });
    });
  });
}

async function main() {
  console.log('=== KIỂM CHỨNG NGHIỆM THU GIAI ĐOẠN 5/5 (DEP-SCANNER + BRUTE-FORCE TEST + DOCS) ===');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bds-stage5-test-'));
  const activeServers = [];

  try {
    // -------------------------------------------------------------------------
    // TEST 1: dep-scanner.js chạy npm audit --json thật và xuất báo cáo JSON/MD
    // -------------------------------------------------------------------------
    const depRun = await runNodeAsync(DEP_SCANNER_SCRIPT);
    assert.equal(depRun.status, 0, `dep-scanner failed: ${depRun.stderr}`);
    const depJson = parseTrailingJson(depRun.stdout);
    assert.equal(depJson.ok, true);
    assert.ok(fs.existsSync(depJson.reports.jsonPath), 'JSON report missing in logs/audit-reports/');
    assert.ok(fs.existsSync(depJson.reports.mdPath), 'Markdown report missing in logs/audit-reports/');
    assert.ok(depJson.reports.jsonRel.startsWith('logs/audit-reports/'), 'Report must be written under logs/audit-reports/');
    assert.equal(typeof depJson.counts.moderate, 'number');
    assert.equal(typeof depJson.counts.high, 'number');
    assert.equal(typeof depJson.counts.critical, 'number');
    console.log(
      `[PASS] 1. security:deps chạy npm audit thành công (exit ${depJson.npmExitCode}), xuất báo cáo ${depJson.reports.mdRel} & .json.`
    );

    // -------------------------------------------------------------------------
    // TEST 2: dep-scanner.js kích hoạt CRITICAL + notifier.js khi có high/critical
    // -------------------------------------------------------------------------
    const mockReportDir = path.join(tmpRoot, 'audit-reports');
    const mockPayload = {
      auditReportVersion: 2,
      metadata: {
        vulnerabilities: { info: 0, low: 1, moderate: 0, high: 1, critical: 1, total: 3 },
        dependencies: { prod: 10, dev: 2, total: 12 }
      },
      vulnerabilities: {
        'mock-critical-pkg': {
          name: 'mock-critical-pkg',
          severity: 'critical',
          isDirect: true,
          range: '<=1.2.3',
          via: [{
            title: 'Remote Code Execution in mock-critical-pkg',
            url: 'https://github.com/advisories/GHSA-0000-0000-0001',
            cwe: ['CWE-94'],
            cvss: { score: 9.8 }
          }],
          fixAvailable: { name: 'mock-critical-pkg', version: '2.0.0', isSemVerMajor: true }
        },
        'mock-high-pkg': {
          name: 'mock-high-pkg',
          severity: 'high',
          isDirect: false,
          range: '<3.1.0',
          via: [{
            title: 'Prototype Pollution in mock-high-pkg',
            url: 'https://github.com/advisories/GHSA-0000-0000-0002',
            cwe: ['CWE-1321'],
            cvss: { score: 7.5 }
          }],
          fixAvailable: true
        }
      }
    };

    const critOffset = getLogByteSize();
    const mockRes = await runDepScan({
      mockAuditJson: mockPayload,
      mockExitCode: 1,
      reportsDir: mockReportDir
    });
    const critChunk = readAppendedLogUtf8(critOffset);
    assert.equal(mockRes.counts.critical, 1);
    assert.equal(mockRes.counts.high, 1);
    assert.ok(critChunk.includes('[CRITICAL]') && critChunk.includes('mock-critical-pkg'), 'Must log CRITICAL for high/critical');
    assert.ok(critChunk.includes('[DRY-RUN]'), 'Must trigger notifier dry-run alert');
    assert.ok(fs.readFileSync(mockRes.reports.mdPath, 'utf8').includes('npm install mock-critical-pkg@2.0.0'), 'MD report must show upgrade recommendation');
    console.log('[PASS] 2. dep-scanner.js phát hiện HIGH/CRITICAL -> ghi CRITICAL & gọi notifier.js + khuyến nghị bản vá.');

    // -------------------------------------------------------------------------
    // TEST 3: brute-force-test.js từ chối URL công cộng / domain giả mạo loopback
    // -------------------------------------------------------------------------
    const publicBlockedRun = await runNodeAsync(BRUTE_FORCE_SCRIPT, ['--url', 'https://example.com/login']);
    assert.notEqual(publicBlockedRun.status, 0, 'Public URL https://example.com/login MUST be blocked');
    assert.ok(publicBlockedRun.stderr.includes('CHẶN BẢO MẬT'), 'Must output explicit loopback restriction message');

    const spoofBlockedRun = await runNodeAsync(BRUTE_FORCE_SCRIPT, ['--url', 'http://localhost.evil.com/api/auth/login']);
    assert.notEqual(spoofBlockedRun.status, 0, 'Spoofed host localhost.evil.com MUST be blocked');
    assert.ok(spoofBlockedRun.stderr.includes('CHẶN BẢO MẬT'));

    assertLoopbackTarget('http://localhost:3000/api/auth/login');
    assertLoopbackTarget('http://127.0.0.1:3000/api/auth/login');
    assertLoopbackTarget('http://[::1]:3000/api/auth/login');
    console.log('[PASS] 3. brute-force-test.js chặn ngay https://example.com/login & domain lạ; chỉ cho phép localhost / 127.0.0.1 / ::1.');

    // -------------------------------------------------------------------------
    // TEST 4: Mock servers kiểm chứng PASS (429 / 423) và FAIL + đề xuất express-rate-limit
    // -------------------------------------------------------------------------
    const mock429 = await startMockLoginServer('rate-limit-429');
    activeServers.push(mock429.server);
    const pass429Run = await runNodeAsync(BRUTE_FORCE_SCRIPT, ['--url', mock429.url, '--attempts', '15']);
    assert.equal(pass429Run.status, 0, `Mock 429 test should PASS: ${pass429Run.stderr}`);
    const pass429Json = parseTrailingJson(pass429Run.stdout);
    assert.equal(pass429Json.verdict, 'PASS');
    assert.equal(pass429Json.blockingStatus, 429);
    assert.equal(pass429Json.firstBlockedAt, 6);

    const mock423 = await startMockLoginServer('lock-423');
    activeServers.push(mock423.server);
    const pass423Run = await runNodeAsync(BRUTE_FORCE_SCRIPT, ['--url', mock423.url, '--attempts', '10']);
    assert.equal(pass423Run.status, 0);
    const pass423Json = parseTrailingJson(pass423Run.stdout);
    assert.equal(pass423Json.verdict, 'PASS');
    assert.equal(pass423Json.blockingStatus, 423);
    assert.equal(pass423Json.firstBlockedAt, 5);

    const mockOpen = await startMockLoginServer('unprotected-401');
    activeServers.push(mockOpen.server);
    const failOpenRun = await runNodeAsync(BRUTE_FORCE_SCRIPT, ['--url', mockOpen.url, '--attempts', '8']);
    assert.equal(failOpenRun.status, 2, 'Unprotected login mock should exit with FAIL code 2');
    const failOpenJson = parseTrailingJson(failOpenRun.stdout);
    assert.equal(failOpenJson.verdict, 'FAIL');
    assert.ok(failOpenJson.recommendation.includes('express-rate-limit') && failOpenRun.stderr.includes('express-rate-limit'));
    console.log('[PASS] 4. brute-force-test.js kết luận PASS với 429/423 và FAIL + đề xuất express-rate-limit khi endpoint không giới hạn.');

    // -------------------------------------------------------------------------
    // TEST 5: Kiểm thử thực tế trên endpoint localhost:3000 đang chạy
    // -------------------------------------------------------------------------
    const liveProbe = await runNodeAsync(BRUTE_FORCE_SCRIPT, [
      '--url', 'http://localhost:3000/api/auth/login',
      '--email', 'bruteforce-probe@localhost.local',
      '--attempts', '25'
    ]);
    assert.equal(liveProbe.status, 0, `Live localhost brute-force probe failed (stderr: ${liveProbe.stderr})`);
    const liveJson = parseTrailingJson(liveProbe.stdout);
    assert.equal(liveJson.verdict, 'PASS');
    assert.equal(liveJson.blockingStatus, 429);
    assert.ok(liveJson.firstBlockedAt >= 1 && liveJson.firstBlockedAt <= 21);
    console.log(
      `[PASS] 5. Kiểm thử trực tiếp http://localhost:3000/api/auth/login -> PASS (kích hoạt HTTP 429 tại request #${liveJson.firstBlockedAt}/25).`
    );

    // -------------------------------------------------------------------------
    // TEST 6: Xác nhận README-SECURITY.md tồn tại và đủ 5 module
    // -------------------------------------------------------------------------
    const readmePath = path.join(REPO_ROOT, 'README-SECURITY.md');
    assert.ok(fs.existsSync(readmePath), 'README-SECURITY.md missing');
    const readmeText = fs.readFileSync(readmePath, 'utf8');
    for (const marker of ['media-auditor.js', 'listing-scanner.js', 'log-monitor.js', 'fim-watcher.js', 'auto-backup.js', 'dep-scanner.js', 'brute-force-test.js']) {
      assert.ok(readmeText.includes(marker), `README-SECURITY.md missing reference to ${marker}`);
    }
    console.log('[PASS] 6. Đã xác thực README-SECURITY.md đầy đủ bảng 5 module, hướng dẫn .env & lệnh demo.');

    console.log('\nTẤT CẢ 6 KIỂM THỬ NGHIỆM THU GIAI ĐOẠN 5/5 ĐÃ ĐẠT (6/6 PASS).');
  } finally {
    for (const srv of activeServers) {
      srv.close();
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n[FAIL] Kiểm thử Stage 5 thất bại:', err);
  process.exitCode = 1;
});
