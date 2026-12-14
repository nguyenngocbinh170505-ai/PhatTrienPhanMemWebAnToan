'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'development';
process.env.DISABLE_SMTP = '1';
process.env.APP_URL = 'https://app.htbland.vn';
process.env.RESET_TOKEN_TTL_MINUTES = '15';
process.env.RECAPTCHA_SECRET_KEY = '';
process.env.FORGOT_PWD_RATE_MAX = '3';
process.env.FORGOT_PWD_RATE_WINDOW_MS = '900000';

const { getDb } = require('../../web-app/src/config/db');
const { buildApp } = require('../../web-app/src/app');
const { hashPassword, sha256Hex } = require('../../web-app/src/utils/hash');
const { generateSecret, generateTOTP } = require('../../web-app/src/utils/totp');
const { getLastDryRunEmail, clearDryRunOutbox } = require('../../web-app/src/utils/mailer');
const { resetRateBuckets } = require('../../web-app/src/middlewares/rateLimit.middleware');
const { scanAuditLogOnce } = require('./log-monitor');
const logger = require('../utils/logger');

const REPO_ROOT = logger.REPO_ROOT;
const AUDIT_LOG_PATH = path.join(REPO_ROOT, 'logs', 'audit.log');

function mergeCookies(jar, setCookieHeaders) {
  if (!setCookieHeaders) return jar;
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const c of list) {
    const pair = c.split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) jar[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

function httpRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = null, jar = null }) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (jar && Object.keys(jar).length > 0) {
      reqHeaders.Cookie = cookieHeader(jar);
      if (jar.safeland_csrf && !reqHeaders['X-CSRF-Token']) {
        reqHeaders['X-CSRF-Token'] = decodeURIComponent(jar.safeland_csrf);
      }
    }
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request({
      hostname: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers: reqHeaders
    }, (res) => {
      if (jar) mergeCookies(jar, res.headers['set-cookie']);
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function fetchCsrfJar(port) {
  const jar = {};
  const res = await httpRequest({ port, reqPath: '/api/auth/me', jar });
  assert.equal(res.status, 200);
  if (res.json?.csrfToken) {
    jar.safeland_csrf = encodeURIComponent(res.json.csrfToken);
  }
  return jar;
}

async function waitForDryRunEmail(email, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const mail = getLastDryRunEmail(email);
    if (mail) return mail;
    await new Promise((r) => setTimeout(r, 30));
  }
  return null;
}

function extractTokenFromMail(mail) {
  assert.ok(mail && mail.preview, 'Expected dry-run password reset email to be queued');
  const m = /token=([a-f0-9]{64})/i.exec(mail.preview);
  assert.ok(m, `Could not extract 64-hex token from preview: ${mail.preview}`);
  return m[1];
}

async function runTests() {
  const app = buildApp();
  const db = getDb();
  const server = http.createServer((req, res) => app.handle(req, res));

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const stamp = Date.now();
  const customerEmail = `reset-cust-${stamp}@htbland-test.local`;
  const customerOldPwd = 'CustOld@SafeLand2026!';
  const customerNewPwd = 'CustNew@SafeLand2026!';

  const adminEmail = `reset-admin-${stamp}@htbland-test.local`;
  const adminOldPwd = 'AdminOld@SafeLand2026!';
  const adminNewPwd = 'AdminNew@SafeLand2026!';
  const adminMfaSecret = generateSecret();

  let customerId = null;
  let adminId = null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'htb-pwd-reset-'));
  const results = [];

  async function check(name, fn) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      results.push({ name, ok: false, err: err.message });
      console.error(`  [FAIL] ${name}: ${err.message}`);
    }
  }

  try {
    const now = Date.now();
    const insCust = db.prepare(`
      INSERT INTO users (email, full_name, phone, password_hash, role, mfa_enabled, mfa_secret, password_changed_at, last_access_review_at, token_version, is_active, created_at)
      VALUES (?, ?, ?, ?, 'customer', 0, '', ?, ?, 0, 1, ?)
    `).run(customerEmail, 'Khách Hàng Kiểm Thử Reset', '0911000111', hashPassword(customerOldPwd), now, now, now);
    customerId = Number(insCust.lastInsertRowid);
    db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)').run(customerId, db.prepare('SELECT password_hash FROM users WHERE id = ?').get(customerId).password_hash, now);

    const insAdmin = db.prepare(`
      INSERT INTO users (email, full_name, phone, password_hash, role, mfa_enabled, mfa_secret, password_changed_at, last_access_review_at, token_version, is_active, created_at)
      VALUES (?, ?, ?, ?, 'admin', 1, ?, ?, ?, 0, 1, ?)
    `).run(adminEmail, 'Admin Kiểm Thử 2FA Reset', '0911000222', hashPassword(adminOldPwd), adminMfaSecret, now, now, now);
    adminId = Number(insAdmin.lastInsertRowid);
    db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)').run(adminId, db.prepare('SELECT password_hash FROM users WHERE id = ?').get(adminId).password_hash, now);

    console.log('\n=== KIỂM THỬ NGHIỆM THU GIAI ĐOẠN 9 (OWASP PASSWORD RESET) ===');

    await check('Header Referrer-Policy: no-referrer trên trang /reset-password', async () => {
      const res = await httpRequest({ port, reqPath: '/reset-password?token=' + 'a'.repeat(64) });
      assert.equal(res.status, 200);
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
    });

    await check('reCAPTCHA middleware chặn yêu cầu không có token hợp lệ (400)', async () => {
      resetRateBuckets('forgot_');
      const jar = await fetchCsrfJar(port);
      const res = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/forgot-password',
        body: { email: customerEmail, recaptcha_token: 'bot' },
        jar
      });
      assert.equal(res.status, 400);
    });

    await check('Kịch bản 1 — Chống User Enumeration (email tồn tại vs không tồn tại trả 200 giống hệt)', async () => {
      resetRateBuckets('forgot_');
      clearDryRunOutbox();
      const jar = await fetchCsrfJar(port);
      const r1 = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/forgot-password',
        body: { email: customerEmail, recaptcha_token: 'dev-recaptcha-verified' },
        jar
      });
      const r2 = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/forgot-password',
        body: { email: `nonexistent-${stamp}@unknown-domain.local`, recaptcha_token: 'dev-recaptcha-verified' },
        jar
      });
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r1.json?.message, r2.json?.message);
      assert.ok(r1.json?.message && r1.json.message.length > 10);
    });

    let token1 = '';
    let token2 = '';

    await check('Kịch bản 2 — Chống Host Header Injection (bắt buộc dùng APP_URL)', async () => {
      resetRateBuckets('forgot_');
      clearDryRunOutbox();
      const jar = await fetchCsrfJar(port);
      const res = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/forgot-password',
        headers: { Host: 'evil-attacker.com' },
        body: { email: customerEmail, recaptcha_token: 'dev-recaptcha-verified' },
        jar
      });
      assert.equal(res.status, 200);
      const mail = await waitForDryRunEmail(customerEmail);
      assert.ok(mail, 'Expected async dry-run email for customer');
      assert.ok(!mail.html.includes('evil-attacker.com'), 'Spoofed Host leaked into reset email!');
      assert.ok(mail.preview.includes('https://app.htbland.vn/reset-password?token='), `Expected APP_URL in link, got: ${mail.preview}`);
      token1 = extractTokenFromMail(mail);
    });

    await check('Kịch bản 3 — Bảo mật Token (chỉ lưu SHA-256 hash, vô hiệu hóa token cũ khi xin mới)', async () => {
      const rowsBefore = db.prepare('SELECT token_hash, used_at FROM password_reset_tokens WHERE user_id = ?').all(customerId);
      const expectedHash1 = sha256Hex(token1);
      const match1 = rowsBefore.find((r) => r.token_hash === expectedHash1);
      assert.ok(match1, 'Expected SHA-256 hash stored in DB');
      assert.equal(match1.used_at, null);
      const rawMatch = db.prepare('SELECT id FROM password_reset_tokens WHERE token_hash = ?').get(token1);
      assert.equal(rawMatch, undefined, 'Raw plaintext token must never be stored in DB');

      resetRateBuckets('forgot_');
      clearDryRunOutbox();
      const jar = await fetchCsrfJar(port);
      const res2 = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/forgot-password',
        body: { email: customerEmail, recaptcha_token: 'dev-recaptcha-verified' },
        jar
      });
      assert.equal(res2.status, 200);
      const mail2 = await waitForDryRunEmail(customerEmail);
      token2 = extractTokenFromMail(mail2);
      assert.notEqual(token2, token1);

      // Token 1 must now be invalidated in DB and rejected when submitted
      const row1After = db.prepare('SELECT used_at FROM password_reset_tokens WHERE token_hash = ?').get(expectedHash1);
      assert.ok(row1After && row1After.used_at !== null, 'Old token must be invalidated when new token requested');

      const useOldRes = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: token1, newPassword: customerNewPwd },
        jar
      });
      assert.equal(useOldRes.status, 400);
    });

    await check('Kịch bản 4a — Từ chối mật khẩu <= 12 ký tự hoặc trùng mật khẩu cũ', async () => {
      resetRateBuckets('reset_');
      const jar = await fetchCsrfJar(port);
      const rWeak = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: token2, newPassword: 'Short@Pwd12!' }, // 12 chars
        jar
      });
      assert.equal(rWeak.status, 400);

      const rReuse = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: token2, newPassword: customerOldPwd },
        jar
      });
      assert.equal(rReuse.status, 400);
    });

    await check('Kịch bản 5 & 3b — Hủy toàn bộ session cũ (401) + Token chỉ dùng đúng 1 lần + Argon2id', async () => {
      resetRateBuckets('reset_');
      // Log in BEFORE reset
      const oldCustJar = await fetchCsrfJar(port);
      const loginBefore = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/login',
        body: { email: customerEmail, password: customerOldPwd },
        jar: oldCustJar
      });
      assert.equal(loginBefore.status, 200);

      const checkActiveBefore = await httpRequest({ port, reqPath: '/api/wishlist', jar: oldCustJar });
      assert.equal(checkActiveBefore.status, 200);

      // Execute password reset with token2
      const anonJar = await fetchCsrfJar(port);
      const resetOk = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: token2, newPassword: customerNewPwd },
        jar: anonJar
      });
      assert.equal(resetOk.status, 200);

      // Replay token2 a 2nd time -> must fail 400
      const replayRes = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: token2, newPassword: 'AnotherStrong@Pwd2026!' },
        jar: anonJar
      });
      assert.equal(replayRes.status, 400);

      // Old session cookie MUST now receive 401 Unauthorized on protected endpoint
      const checkOldSessionAfter = await httpRequest({ port, reqPath: '/api/wishlist', jar: oldCustJar });
      assert.equal(checkOldSessionAfter.status, 401);

      // Verify password stored as Argon2id hash & login with new password works
      const updatedUser = db.prepare('SELECT password_hash, token_version FROM users WHERE id = ?').get(customerId);
      assert.ok(updatedUser.password_hash.startsWith('$argon2id$'), `Expected $argon2id$ hash, got: ${updatedUser.password_hash.slice(0, 20)}`);
      assert.equal(Number(updatedUser.token_version), 1);

      const newCustJar = await fetchCsrfJar(port);
      const loginNew = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/login',
        body: { email: customerEmail, password: customerNewPwd },
        jar: newCustJar
      });
      assert.equal(loginNew.status, 200);
    });

    await check('Kịch bản 4b — Admin bật 2FA bị chặn nếu thiếu/sai TOTP (403) và bảo toàn 2FA sau khi đổi mật khẩu', async () => {
      resetRateBuckets('forgot_');
      resetRateBuckets('reset_');
      clearDryRunOutbox();
      const jar = await fetchCsrfJar(port);

      const reqAdmin = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/forgot-password',
        body: { email: adminEmail, recaptcha_token: 'dev-recaptcha-verified' },
        jar
      });
      assert.equal(reqAdmin.status, 200);
      const adminMail = await waitForDryRunEmail(adminEmail);
      const adminToken = extractTokenFromMail(adminMail);

      // Missing TOTP -> 403
      const rMissingTotp = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: adminToken, newPassword: adminNewPwd },
        jar
      });
      assert.equal(rMissingTotp.status, 403);
      assert.equal(rMissingTotp.json?.mfa_required, true);

      // Wrong TOTP -> 403
      const realCode = generateTOTP(adminMfaSecret);
      const wrongCode = realCode === '000000' ? '111111' : '000000';
      const rWrongTotp = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: adminToken, newPassword: adminNewPwd, totpCode: wrongCode },
        jar
      });
      assert.equal(rWrongTotp.status, 403);

      // Valid TOTP -> 200 + preserve mfa_enabled=1 & mfa_secret
      const rValid = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/reset-password',
        body: { token: adminToken, newPassword: adminNewPwd, totpCode: generateTOTP(adminMfaSecret) },
        jar
      });
      assert.equal(rValid.status, 200);

      const adminAfter = db.prepare('SELECT mfa_enabled, mfa_secret, password_hash, token_version FROM users WHERE id = ?').get(adminId);
      assert.equal(Number(adminAfter.mfa_enabled), 1, 'Admin MFA must stay enabled');
      assert.equal(adminAfter.mfa_secret, adminMfaSecret, 'Admin MFA secret must remain untouched');
      assert.ok(adminAfter.password_hash.startsWith('$argon2id$'));
      assert.equal(Number(adminAfter.token_version), 1);
    });

    await check('Rate Limit forgot-password trả 429 khi vượt 3 lần / 15 phút', async () => {
      resetRateBuckets('forgot_');
      const jar = await fetchCsrfJar(port);
      for (let i = 0; i < 3; i++) {
        const okRes = await httpRequest({
          port,
          method: 'POST',
          reqPath: '/api/auth/forgot-password',
          body: { email: `rl-${i}@test.local`, recaptcha_token: 'dev-recaptcha-verified' },
          jar
        });
        assert.equal(okRes.status, 200);
      }
      const blockedRes = await httpRequest({
        port,
        method: 'POST',
        reqPath: '/api/auth/forgot-password',
        body: { email: 'rl-4@test.local', recaptcha_token: 'dev-recaptcha-verified' },
        jar
      });
      assert.equal(blockedRes.status, 429);
      assert.ok(blockedRes.headers['retry-after']);
    });

    await check('Kịch bản 6 — Audit Log JSONL & log-monitor.js phát hiện spam khôi phục mật khẩu', async () => {
      assert.ok(fs.existsSync(AUDIT_LOG_PATH), 'logs/audit.log should exist');
      const auditLines = fs.readFileSync(AUDIT_LOG_PATH, 'utf8').trim().split(/\r?\n/).slice(-50);
      const parsed = auditLines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const evNames = new Set(parsed.map((r) => r.event));
      assert.ok(evNames.has('PASSWORD_RESET_REQUESTED'), 'Missing PASSWORD_RESET_REQUESTED in audit.log');
      assert.ok(evNames.has('PASSWORD_RESET_FAILED'), 'Missing PASSWORD_RESET_FAILED in audit.log');
      assert.ok(evNames.has('PASSWORD_RESET_SUCCESS'), 'Missing PASSWORD_RESET_SUCCESS in audit.log');
      const sampleSuccess = [...parsed].reverse().find((r) => r.event === 'PASSWORD_RESET_SUCCESS');
      assert.ok(sampleSuccess.timestamp && sampleSuccess.ip && sampleSuccess.status === 'SUCCESS');

      const tmpAuditLog = path.join(tmpDir, 'audit.log');
      const tmpBlocked = path.join(tmpDir, 'blocked-ips.json');
      fs.writeFileSync(tmpBlocked, '[]\n', 'utf8');
      const spamLines = [];
      const tNow = new Date().toISOString();
      for (let i = 0; i < 4; i++) {
        spamLines.push(JSON.stringify({
          timestamp: tNow,
          event: 'PASSWORD_RESET_REQUESTED',
          action: 'PASSWORD_RESET_REQUESTED',
          ip: '203.0.113.250',
          actor: `probe-${i}@evil.local`,
          status: 'ISSUED'
        }));
      }
      for (let i = 0; i < 5; i++) {
        spamLines.push(JSON.stringify({
          timestamp: tNow,
          event: 'PASSWORD_RESET_FAILED',
          action: 'PASSWORD_RESET_FAILED',
          ip: '203.0.113.251',
          actor: 'admin@safeland.vn',
          status: 'ADMIN_2FA_INVALID'
        }));
      }
      fs.writeFileSync(tmpAuditLog, spamLines.join('\n') + '\n', 'utf8');

      const monitorResult = await scanAuditLogOnce({
        auditLogFile: tmpAuditLog,
        blockedIpsFile: tmpBlocked,
        resetReqThreshold: 3,
        resetFailThreshold: 5
      });

      assert.ok(monitorResult.violations >= 2, `Expected >=2 violations, got ${monitorResult.violations}`);
      const blockedIps = monitorResult.blockedIps.map((b) => b.ip);
      assert.ok(blockedIps.includes('203.0.113.250'), 'Expected PASSWORD_RESET_SPAM IP blocked');
      assert.ok(blockedIps.includes('203.0.113.251'), 'Expected PASSWORD_RESET_BRUTEFORCE IP blocked');
    });

    const failed = results.filter((r) => !r.ok);
    console.log(`\nKết quả Stage 9 Test Suite: ${results.length - failed.length}/${results.length} PASSED`);
    if (failed.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    try {
      if (customerId) db.prepare('DELETE FROM users WHERE id = ?').run(customerId);
      if (adminId) db.prepare('DELETE FROM users WHERE id = ?').run(adminId);
    } catch (_) {}
    resetRateBuckets();
    clearDryRunOutbox();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
