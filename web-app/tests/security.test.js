'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

process.env.PORT = '3199';
process.env.HTTPS_PORT = '3543';
process.env.DISABLE_SMTP = '1';

const { startServers } = require('../src/server');
const { generateTOTP } = require('../src/utils/totp');
const { getDb } = require('../src/config/db');
const { WAF_CONFIG, loadWafConfigFromDb } = require('../src/middlewares/waf.middleware');
const { dispatchSecurityAlert } = require('../src/utils/logger');
const { isValidSafeUrl } = require('../src/middlewares/validate.middleware');
const { createBackup, decryptBackupAes256Gcm, syncBackupToCloud, BACKUP_DIR } = require('../src/utils/backup');
const { runPhase1Audit } = require('../../security-scripts/jobs/dep-scanner');

function request({ protocol = 'http', port = 3199, method = 'GET', path = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const client = protocol === 'https' ? https : http;
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = client.request({
      hostname: '127.0.0.1',
      port,
      method,
      path,
      headers: reqHeaders,
      rejectUnauthorized: false
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function mergeCookies(jar, setCookieHeaders) {
  if (!setCookieHeaders) return jar;
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const c of list) {
    const [pair] = c.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function runTests() {
  const { httpServer, httpsServer } = startServers();
  await new Promise((r) => setTimeout(r, 400));

  const results = [];
  const check = async (name, fn) => {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      results.push({ name, ok: false, err: err.message });
      console.error(`  [FAIL] ${name}: ${err.message}`);
    }
  };

  console.log('\n=== SafeLand Pro Automated Security & Functional Test Suite ===\n');

  let jar = {};
  let csrf = '';

  await check('1. Security Headers + CSRF Cookie issued on /api/auth/me', async () => {
    const res = await request({ path: '/api/auth/me' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.ok(res.headers['content-security-policy'].includes("default-src 'self'"));
    assert.ok(res.headers['x-ratelimit-limit']);
    mergeCookies(jar, res.headers['set-cookie']);
    csrf = res.json.csrfToken;
    assert.ok(csrf && csrf.length >= 32);
  });

  await check('2. HTTPS/TLS 1.2+ Server & HSTS Header active (Slide 2 & BT 2.1)', async () => {
    assert.ok(httpsServer, 'HTTPS server must be listening');
    const res = await request({ protocol: 'https', port: 3543, path: '/api/security/policy' });
    assert.equal(res.status, 200);
    assert.ok(res.headers['strict-transport-security'].includes('max-age=31536000'));
    assert.ok(res.headers['content-security-policy'].includes('upgrade-insecure-requests'));
    assert.equal(res.json.pillars.length, 10);
  });

  await check('3. WAF blocks SQL Injection payload (Slide 7)', async () => {
    const res = await request({ path: '/api/properties?q=' + encodeURIComponent("' OR 1=1-- UNION SELECT * FROM users") });
    assert.equal(res.status, 403);
    assert.equal(res.json.waf_blocked, true);
    assert.equal(res.json.event_type, 'SQL_INJECTION');
  });

  await check('4. WAF blocks XSS payload (Slide 3 & 7)', async () => {
    const res = await request({ path: '/api/properties?q=' + encodeURIComponent('<script>alert(1)</script>') });
    assert.equal(res.status, 403);
    assert.equal(res.json.event_type, 'XSS_ATTEMPT');
  });

  await check('5. WAF blocks Path Traversal & Command Injection (Slide 7)', async () => {
    const r1 = await request({ path: '/api/properties?q=../../etc/passwd' });
    assert.equal(r1.status, 403);
    assert.equal(r1.json.event_type, 'PATH_TRAVERSAL');
    const r2 = await request({ path: '/api/properties?q=' + encodeURIComponent('test; whoami') });
    assert.equal(r2.status, 403);
    assert.equal(r2.json.event_type, 'COMMAND_INJECTION');
  });

  await check('6. CSRF Protection blocks state-changing request without X-CSRF-Token', async () => {
    const res = await request({
      method: 'POST',
      path: '/api/security/incidents',
      headers: { Cookie: cookieHeader(jar) },
      body: { reporter_email: 'a@b.vn', description: 'Forged CSRF request test' }
    });
    assert.equal(res.status, 403);
    assert.equal(res.json.csrf_error, true);
  });

  await check('7. Strong Password Policy rejects weak passwords (Slide 4)', async () => {
    const res = await request({
      method: 'POST',
      path: '/api/auth/register',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { email: 'weak@test.vn', full_name: 'Weak User', phone: '0912345678', password: 'password123' }
    });
    assert.equal(res.status, 400);
    assert.ok(Array.isArray(res.json.details) && res.json.details.length >= 2);
  });

  await check('8. Customer Portal Search, Map Radius, Detail, Compare & SEO Sitemap', async () => {
    const list = await request({ path: '/api/properties?transaction_type=buy&province=' + encodeURIComponent('Hà Nội') });
    assert.equal(list.status, 200);
    assert.ok(list.json.items.length >= 2);

    const mapRes = await request({ path: '/api/properties?lat=21.045&lng=105.805&radius_km=20' });
    assert.equal(mapRes.status, 200);
    assert.ok(mapRes.json.items.length >= 1);

    const detail = await request({ path: `/api/properties/${list.json.items[0].id}` });
    assert.equal(detail.status, 200);
    assert.ok(detail.json.item.title);

    const cmp = await request({ path: '/api/compare?ids=1,2' });
    assert.equal(cmp.status, 200);
    assert.equal(cmp.json.items.length, 2);

    const sitemap = await request({ path: '/sitemap.xml' });
    assert.equal(sitemap.status, 200);
    assert.ok(sitemap.text.includes('<urlset'));
  });

  await check('9. Admin Login requires MFA/2FA TOTP & succeeds with valid RFC 6238 OTP (Slide 4)', async () => {
    const step1 = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { email: 'admin@safeland.vn', password: 'Admin@SafeLand2026!' }
    });
    assert.equal(step1.status, 200);
    assert.equal(step1.json.mfa_required, true);
    assert.ok(step1.json.challenge_token);

    const otp = generateTOTP('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
    const step2 = await request({
      method: 'POST',
      path: '/api/auth/verify-mfa',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { challenge_token: step1.json.challenge_token, otp_code: otp }
    });
    assert.equal(step2.status, 200);
    assert.equal(step2.json.user.role, 'admin');
    mergeCookies(jar, step2.headers['set-cookie']);
  });

  await check('10. Admin SOC SIEM Logs, Backup Creation & SHA-256 Integrity Verify (Slide 9 & 10)', async () => {
    const soc = await request({ path: '/api/admin/security/overview', headers: { Cookie: cookieHeader(jar) } });
    assert.equal(soc.status, 200);
    assert.ok(soc.json.securityEvents.length >= 4);
    assert.ok(soc.json.auditLogs.length >= 3);

    const bk = await request({
      method: 'POST',
      path: '/api/admin/security/backups',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf }
    });
    assert.equal(bk.status, 201);
    assert.ok(bk.json.backup.sha256.length === 64);

    const ver = await request({
      method: 'POST',
      path: `/api/admin/security/backups/${bk.json.backup.id}/verify`,
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf }
    });
    assert.equal(ver.status, 200);
    assert.equal(ver.json.ok, true);
  });

  await check('11. RBAC Least Privilege blocks Accountant from Admin Security & Moderation (Slide 6)', async () => {
    const accJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(accJar, init.headers['set-cookie']);
    const accCsrf = init.json.csrfToken;

    const l1 = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(accJar), 'X-CSRF-Token': accCsrf },
      body: { email: 'ketoan@safeland.vn', password: 'Ketoan@SafeLand2026!' }
    });
    const otp = generateTOTP('MFRGGZDFMZTWQ2LKMFRGGZDFMZTWQ2LK');
    const l2 = await request({
      method: 'POST',
      path: '/api/auth/verify-mfa',
      headers: { Cookie: cookieHeader(accJar), 'X-CSRF-Token': accCsrf },
      body: { challenge_token: l1.json.challenge_token, otp_code: otp }
    });
    mergeCookies(accJar, l2.headers['set-cookie']);

    // Accountant CAN access revenue
    const rev = await request({ path: '/api/admin/revenue', headers: { Cookie: cookieHeader(accJar) } });
    assert.equal(rev.status, 200);

    // Accountant CANNOT toggle WAF (admin:security) or moderate listings (admin:moderation)
    const deniedWaf = await request({
      method: 'PATCH',
      path: '/api/admin/security/waf',
      headers: { Cookie: cookieHeader(accJar), 'X-CSRF-Token': accCsrf },
      body: { enabled: false }
    });
    assert.equal(deniedWaf.status, 403);
  });

  await check('12. Agent Portal Listing CRUD, Wallet Deposit & Analytics', async () => {
    const agJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(agJar, init.headers['set-cookie']);
    const agCsrf = init.json.csrfToken;

    const login = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf },
      body: { email: 'moigioi@safeland.vn', password: 'Agent@SafeLand2026!' }
    });
    assert.equal(login.status, 200);
    mergeCookies(agJar, login.headers['set-cookie']);

    const created = await request({
      method: 'POST',
      path: '/api/agent/listings',
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf },
      body: {
        title: 'Căn hộ kiểm thử an toàn Cầu Giấy 2PN sổ hồng',
        transaction_type: 'buy',
        property_type: 'Căn hộ',
        province: 'Hà Nội',
        district: 'Cầu Giấy',
        ward: 'Dịch Vọng Hậu',
        price: 5200000000,
        area: 76,
        description: 'Mô tả căn hộ sạch sẽ đầy đủ tiện ích.'
      }
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.moderation_status, 'pending');

    const del = await request({
      method: 'DELETE',
      path: `/api/agent/listings/${created.json.id}`,
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf }
    });
    assert.equal(del.status, 200);

    const analytics = await request({ path: '/api/agent/analytics', headers: { Cookie: cookieHeader(agJar) } });
    assert.equal(analytics.status, 200);
    assert.ok(analytics.json.summary.total_views > 0);
  });

  await check('13. Real Estate HD MP4 Video Streaming (HTTP 206 Range + CSP media-src)', async () => {
    const detail = await request({ path: '/api/properties/1' });
    assert.equal(detail.status, 200);
    assert.ok(detail.json.item.video_url.startsWith('/videos/') && detail.json.item.video_url.endsWith('.mp4'));
    const stream = await request({ path: detail.json.item.video_url, headers: { Range: 'bytes=0-1023' } });
    assert.equal(stream.status, 206);
    assert.equal(stream.headers['content-type'], 'video/mp4');
    assert.ok(stream.headers['content-range'].startsWith('bytes 0-1023/'));
    assert.ok(stream.headers['content-security-policy'].includes("media-src 'self'"));
  });

  await check('14. Customer Appointment/Inquiry triggers real Notification for Agent Bell', async () => {
    // Customer submits appointment on Property #1 (owned by Agent id=4)
    const cJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(cJar, init.headers['set-cookie']);
    const cCsrf = init.json.csrfToken;

    const leadRes = await request({
      method: 'POST',
      path: '/api/properties/1/leads',
      headers: { Cookie: cookieHeader(cJar), 'X-CSRF-Token': cCsrf },
      body: {
        lead_type: 'appointment',
        customer_name: 'Nguyễn Kiểm Thử',
        customer_phone: '0912345678',
        appointment_date: '2026-12-20',
        appointment_time: '10:00',
        message: 'Hẹn xem căn Duplex Hồ Tây'
      }
    });
    assert.equal(leadRes.status, 201);

    // Agent logs in and checks /api/notifications
    const aJar = {};
    const aInit = await request({ path: '/api/auth/me' });
    mergeCookies(aJar, aInit.headers['set-cookie']);
    const aCsrf = aInit.json.csrfToken;
    const aLogin = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(aJar), 'X-CSRF-Token': aCsrf },
      body: { email: 'moigioi@safeland.vn', password: 'Agent@SafeLand2026!' }
    });
    assert.equal(aLogin.status, 200);
    mergeCookies(aJar, aLogin.headers['set-cookie']);

    const notifRes = await request({ path: '/api/notifications', headers: { Cookie: cookieHeader(aJar) } });
    assert.equal(notifRes.status, 200);
    assert.ok(notifRes.json.unread_count >= 1);
    assert.ok(notifRes.json.items.some((n) => n.body.includes('Nguyễn Kiểm Thử')));

    // Agent sends a 2-way chat reply on that lead
    const chatReply = await request({
      method: 'POST',
      path: `/api/leads/${leadRes.json.id}/messages`,
      headers: { Cookie: cookieHeader(aJar), 'X-CSRF-Token': aCsrf },
      body: { content: 'Chào anh/chị, em xác nhận lịch hẹn xem nhà nhé!' }
    });
    assert.equal(chatReply.status, 201);

    const history = await request({ path: `/api/leads/${leadRes.json.id}/messages`, headers: { Cookie: cookieHeader(aJar) } });
    assert.equal(history.status, 200);
    assert.ok(history.json.messages.some((m) => m.content.includes('xác nhận lịch hẹn')));
  });

  await check('15. 2-Step Email OTP Registration (HMAC-hashed OTP, rejects wrong OTP, succeeds with valid OTP)', async () => {
    const rJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(rJar, init.headers['set-cookie']);
    const rCsrf = init.json.csrfToken;
    const testEmail = `otp-test-${Date.now()}@safeland.vn`;
    const payload = {
      email: testEmail,
      full_name: 'Người Dùng OTP',
      phone: '0912345678',
      role: 'customer',
      password: 'SafeLand@Otp2026!'
    };

    // Cannot register without OTP
    const noOtp = await request({
      method: 'POST',
      path: '/api/auth/register',
      headers: { Cookie: cookieHeader(rJar), 'X-CSRF-Token': rCsrf },
      body: payload
    });
    assert.equal(noOtp.status, 400);

    // Send OTP
    const sent = await request({
      method: 'POST',
      path: '/api/auth/register/send-otp',
      headers: { Cookie: cookieHeader(rJar), 'X-CSRF-Token': rCsrf },
      body: payload
    });
    assert.equal(sent.status, 200);
    assert.equal(sent.json.sent, true);

    // Wrong OTP must fail
    const wrong = await request({
      method: 'POST',
      path: '/api/auth/register',
      headers: { Cookie: cookieHeader(rJar), 'X-CSRF-Token': rCsrf },
      body: { ...payload, otp_code: '000000' }
    });
    assert.equal(wrong.status, 400);

    // Valid OTP succeeds (in dev/no-SMTP test mode demo_email_otp is returned)
    if (sent.json.demo_email_otp) {
      const ok = await request({
        method: 'POST',
        path: '/api/auth/register',
        headers: { Cookie: cookieHeader(rJar), 'X-CSRF-Token': rCsrf },
        body: { ...payload, otp_code: sent.json.demo_email_otp }
      });
      assert.equal(ok.status, 201);
      assert.equal(ok.json.user.email, testEmail);
    }
  });

  await check('16. AI Advisory Assistant RAG Chat & Direct Agent Handover', async () => {
    const aJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(aJar, init.headers['set-cookie']);
    const aCsrf = init.json.csrfToken;

    const statusRes = await request({ path: '/api/assistant/status' });
    assert.equal(statusRes.status, 200);
    assert.ok(Array.isArray(statusRes.json.agents) && statusRes.json.agents.length >= 1);

    // Natural language property query
    const chatRes = await request({
      method: 'POST',
      path: '/api/assistant/chat',
      headers: { Cookie: cookieHeader(aJar), 'X-CSRF-Token': aCsrf },
      body: { message: 'Tìm căn hộ tại Hà Nội dưới 15 tỷ sổ đỏ', history: [] }
    });
    assert.equal(chatRes.status, 200);
    assert.ok(chatRes.json.reply && chatRes.json.reply.length > 20);
    assert.ok(Array.isArray(chatRes.json.recommendations) && chatRes.json.recommendations.length >= 1);

    // Feng Shui query
    const fsRes = await request({
      method: 'POST',
      path: '/api/assistant/chat',
      headers: { Cookie: cookieHeader(aJar), 'X-CSRF-Token': aCsrf },
      body: { message: 'Nam sinh năm 1995 hợp hướng nhà nào?', history: [] }
    });
    assert.equal(fsRes.status, 200);
    assert.ok(fsRes.json.reply.includes('1995'));

    // Connect directly to Seller/Agent from Assistant
    const connectRes = await request({
      method: 'POST',
      path: '/api/assistant/connect-agent',
      headers: { Cookie: cookieHeader(aJar), 'X-CSRF-Token': aCsrf },
      body: {
        property_id: chatRes.json.recommendations[0].id,
        customer_name: 'Khách Từ Trợ Lý AI',
        customer_phone: '0987654321',
        note: 'Tôi muốn xem thực tế căn hộ này'
      }
    });
    assert.equal(connectRes.status, 201);
    assert.ok(connectRes.json.lead_id > 0);
    assert.ok(connectRes.json.seller_name);
  });

  await check('17. Slowloris Timeouts & TRUST_PROXY Anti-IP-Spoofing active', async () => {
    assert.ok(httpServer.headersTimeout > 0 && httpServer.headersTimeout <= 15000);
    assert.ok(httpServer.requestTimeout > 0 && httpServer.requestTimeout <= 30000);
    assert.ok(httpsServer && httpsServer.headersTimeout <= 15000);

    const prevTrust = process.env.TRUST_PROXY;
    process.env.TRUST_PROXY = 'false';
    const spoofIp = '198.51.100.99';
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO blocked_ips (ip_address, reason, created_by, created_at) VALUES (?, 'test-spoof', 'test', ?)")
      .run(spoofIp, Date.now());
    const r = await request({ path: '/api/auth/me', headers: { 'X-Forwarded-For': spoofIp } });
    assert.equal(r.status, 200);
    db.prepare('DELETE FROM blocked_ips WHERE ip_address = ?').run(spoofIp);
    if (prevTrust === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prevTrust;
  });

  await check('18. 90-Day Password Expiration enforced (403 until password changed)', async () => {
    const db = getDb();
    const cust = db.prepare("SELECT * FROM users WHERE email = 'khachhang@safeland.vn'").get();
    const origPwdChangedAt = cust.password_changed_at;
    const origPwdHash = cust.password_hash;
    db.prepare('UPDATE users SET password_changed_at = ? WHERE id = ?').run(Date.now() - 95 * 86400000, cust.id);

    const eJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(eJar, init.headers['set-cookie']);
    const eCsrf = init.json.csrfToken;

    const login = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(eJar), 'X-CSRF-Token': eCsrf },
      body: { email: 'khachhang@safeland.vn', password: 'Khach@SafeLand2026!' }
    });
    assert.equal(login.status, 200);
    assert.equal(login.json.password_expired, true);
    mergeCookies(eJar, login.headers['set-cookie']);

    const blocked = await request({ path: '/api/wishlist', headers: { Cookie: cookieHeader(eJar) } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.password_expired, true);

    const newPwd = `KhachNew@${Date.now()}!`;
    const chg = await request({
      method: 'POST',
      path: '/api/auth/change-password',
      headers: { Cookie: cookieHeader(eJar), 'X-CSRF-Token': eCsrf },
      body: { current_password: 'Khach@SafeLand2026!', new_password: newPwd }
    });
    assert.equal(chg.status, 200);

    const ok = await request({ path: '/api/wishlist', headers: { Cookie: cookieHeader(eJar) } });
    assert.equal(ok.status, 200);

    db.prepare('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?').run(origPwdHash, origPwdChangedAt, cust.id);
    db.prepare('DELETE FROM password_history WHERE user_id = ? AND password_hash != ?').run(cust.id, origPwdHash);
  });

  await check('19. Promoting User to Staff Role automatically enforces MFA/2FA', async () => {
    const db = getDb();
    const target = db.prepare("SELECT * FROM users WHERE email = 'moigioi2@safeland.vn'").get();
    const origRole = target.role;
    const origMfa = target.mfa_enabled;
    const origSecret = target.mfa_secret;

    const promo = await request({
      method: 'PATCH',
      path: `/api/admin/users/${target.id}/role`,
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { role: 'moderator' }
    });
    assert.equal(promo.status, 200);
    assert.equal(promo.json.mfa_enforced, true);
    assert.ok(promo.json.mfa_secret && promo.json.mfa_secret.length >= 16);

    const mJar = {};
    const mInit = await request({ path: '/api/auth/me' });
    mergeCookies(mJar, mInit.headers['set-cookie']);
    const mLogin = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(mJar), 'X-CSRF-Token': mInit.json.csrfToken },
      body: { email: 'moigioi2@safeland.vn', password: 'Agent2@SafeLand2026!' }
    });
    assert.equal(mLogin.status, 200);
    assert.equal(mLogin.json.mfa_required, true);

    db.prepare('UPDATE users SET role = ?, mfa_enabled = ?, mfa_secret = ? WHERE id = ?').run(origRole, origMfa, origSecret, target.id);
  });

  await check('20. RBAC Least Privilege restricts /api/admin/users from Accountant', async () => {
    const accJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(accJar, init.headers['set-cookie']);
    const accCsrf = init.json.csrfToken;
    const l1 = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(accJar), 'X-CSRF-Token': accCsrf },
      body: { email: 'ketoan@safeland.vn', password: 'Ketoan@SafeLand2026!' }
    });
    const l2 = await request({
      method: 'POST',
      path: '/api/auth/verify-mfa',
      headers: { Cookie: cookieHeader(accJar), 'X-CSRF-Token': accCsrf },
      body: { challenge_token: l1.json.challenge_token, otp_code: generateTOTP('MFRGGZDFMZTWQ2LKMFRGGZDFMZTWQ2LK') }
    });
    mergeCookies(accJar, l2.headers['set-cookie']);

    const deniedUsers = await request({ path: '/api/admin/users', headers: { Cookie: cookieHeader(accJar) } });
    assert.equal(deniedUsers.status, 403);

    const allowedAdmin = await request({ path: '/api/admin/users', headers: { Cookie: cookieHeader(jar) } });
    assert.equal(allowedAdmin.status, 200);
  });

  await check('21. WAF Configuration persists across reloads in SQLite (waf_settings)', async () => {
    const off = await request({
      method: 'PATCH',
      path: '/api/admin/security/waf',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { rules: { ssrf: false } }
    });
    assert.equal(off.status, 200);
    WAF_CONFIG.rules.ssrf = true;
    loadWafConfigFromDb();
    assert.equal(WAF_CONFIG.rules.ssrf, false);

    const on = await request({
      method: 'PATCH',
      path: '/api/admin/security/waf',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { rules: { ssrf: true } }
    });
    assert.equal(on.status, 200);
    assert.equal(WAF_CONFIG.rules.ssrf, true);
  });

  await check('22. WAF Auto-Ban blocks repeat attacker IP automatically', async () => {
    const prevTrust = process.env.TRUST_PROXY;
    const prevThresh = process.env.WAF_AUTOBAN_THRESHOLD;
    process.env.TRUST_PROXY = 'true';
    process.env.WAF_AUTOBAN_THRESHOLD = '3';
    const attackerIp = '203.0.113.77';
    const db = getDb();
    db.prepare('DELETE FROM blocked_ips WHERE ip_address = ?').run(attackerIp);
    db.prepare('DELETE FROM security_events WHERE ip_address = ?').run(attackerIp);

    for (let i = 0; i < 3; i++) {
      const r = await request({
        path: '/api/properties?q=' + encodeURIComponent("' OR 1=1--"),
        headers: { 'X-Forwarded-For': attackerIp }
      });
      assert.equal(r.status, 403);
    }

    const blocked = await request({
      path: '/api/properties',
      headers: { 'X-Forwarded-For': attackerIp }
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.waf_rule, 'WAF-IP-BLOCKLIST');

    db.prepare('DELETE FROM blocked_ips WHERE ip_address = ?').run(attackerIp);
    if (prevTrust === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prevTrust;
    if (prevThresh === undefined) delete process.env.WAF_AUTOBAN_THRESHOLD; else process.env.WAF_AUTOBAN_THRESHOLD = prevThresh;
  });

  await check('23. Security Incident SOC Resolve, Leaflet SRI & Production render.yaml', async () => {
    const rep = await request({
      method: 'POST',
      path: '/api/security/incidents',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { reporter_name: 'Tester', reporter_email: 'tester@safeland.vn', incident_type: 'Phát hiện lỗ hổng bảo mật', severity: 'HIGH', description: 'Kiểm thử luồng tiếp nhận và xử lý sự cố SOC' }
    });
    assert.equal(rep.status, 201);

    const soc = await request({ path: '/api/admin/security/overview', headers: { Cookie: cookieHeader(jar) } });
    assert.equal(soc.status, 200);
    const inc = soc.json.incidents.find((i) => i.reporter_email === 'tester@safeland.vn' && i.status === 'open');
    assert.ok(inc, 'Incident must appear in SOC overview');

    const resolved = await request({
      method: 'POST',
      path: `/api/admin/security/incidents/${inc.id}/resolve`,
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf }
    });
    assert.equal(resolved.status, 200);

    const html = fs.readFileSync(path.join(__dirname, '..', 'views', 'layouts', 'main.html'), 'utf8');
    assert.ok(html.includes('BĐS An Toàn'));
    assert.ok(html.includes('integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY="'), 'Leaflet CSS must enforce SHA-256 SRI');
    assert.ok(html.includes('integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo="'), 'Leaflet JS must enforce SHA-256 SRI');
    const renderYaml = fs.readFileSync(path.join(__dirname, '..', '..', 'render.yaml'), 'utf8');
    assert.ok(renderYaml.includes('NODE_ENV') && renderYaml.includes('production'));
  });

  await check('24. Phase 4 Governance Docs, IRP SLA, Audit/Pentest & Training Program', async () => {
    const pol = await request({ path: '/api/security/policy' });
    assert.equal(pol.status, 200);
    assert.equal(pol.json.incident_sla.length, 4);
    assert.ok(pol.json.audit_schedule.length >= 3);
    assert.ok(pol.json.training_program.length >= 3);
    assert.equal(pol.json.governance_docs.length, 4);
    assert.ok(pol.json.governance_docs.every((d) => d.available === true));

    // Verify key required governance content exists in docs/
    const rootDir = path.join(__dirname, '..', '..');
    const secPolicy = fs.readFileSync(path.join(rootDir, 'docs', 'security-policy.md'), 'utf8');
    assert.ok(secPolicy.includes('13/2023/NĐ-CP') && secPolicy.includes('Least Privilege'));
    const irp = fs.readFileSync(path.join(rootDir, 'docs', 'incident-response.md'), 'utf8');
    assert.ok(irp.includes('SLA') && irp.includes('CRITICAL') && irp.includes('Playbooks'));
    const ddos = fs.readFileSync(path.join(rootDir, 'docs', 'cdn-waf-ddos-guide.md'), 'utf8');
    assert.ok(ddos.includes('Cloudflare') && ddos.includes('limit_req_zone') && ddos.includes('Vietnix'));
    const audit = fs.readFileSync(path.join(rootDir, 'docs', 'audit-pentest-training-plan.md'), 'utf8');
    assert.ok(audit.includes('OWASP Top 10') && audit.includes('Pentest') && audit.includes('Phishing'));
  });

  await check('25. Backup GFS Retention, Multi-Location Mirror & Automated Restore Drill (PRAGMA integrity_check)', async () => {
    const bk = await request({
      method: 'POST',
      path: '/api/admin/security/backups',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf }
    });
    assert.equal(bk.status, 201);
    assert.ok(bk.json.backup.tier);
    assert.ok(bk.json.backup.mirrorFilename);

    const ver = await request({
      method: 'POST',
      path: `/api/admin/security/backups/${bk.json.backup.id}/verify`,
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf }
    });
    assert.equal(ver.status, 200);
    assert.equal(ver.json.ok, true);
    assert.equal(ver.json.mirrorIntact, true);

    const drill = await request({
      method: 'POST',
      path: `/api/admin/security/backups/${bk.json.backup.id}/drill`,
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf }
    });
    assert.equal(drill.status, 200);
    assert.equal(drill.json.ok, true);
    assert.equal(drill.json.integrity, 'ok');
    assert.ok(drill.json.tableStats.users >= 6 && drill.json.tableStats.properties >= 10);
  });

  await check('26. SIEM Log Export (JSONL & CEF) & Outbound Webhook Alert Dispatch', async () => {
    const jsonlRes = await request({
      path: '/api/admin/security/logs/export?format=jsonl&type=all&limit=20',
      headers: { Cookie: cookieHeader(jar) }
    });
    assert.equal(jsonlRes.status, 200);
    const firstJsonLine = jsonlRes.text.trim().split('\n')[0];
    const parsed = JSON.parse(firstJsonLine);
    assert.ok(parsed.log_stream && parsed.timestamp && parsed.event_type);

    const cefRes = await request({
      path: '/api/admin/security/logs/export?format=cef&type=security&limit=20',
      headers: { Cookie: cookieHeader(jar) }
    });
    assert.equal(cefRes.status, 200);
    assert.ok(cefRes.text.startsWith('CEF:0|HTB Land|SafeLandPro|2.0|'));

    // Spin up ephemeral local webhook receiver to verify real outbound SIEM alert dispatch
    let receivedPayload = null;
    const webhookSrv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        receivedPayload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"received":true}');
      });
    });
    await new Promise((resolve) => webhookSrv.listen(0, '127.0.0.1', resolve));
    const whPort = webhookSrv.address().port;
    const prevWh = process.env.SIEM_WEBHOOK_URL;
    process.env.SIEM_WEBHOOK_URL = `http://127.0.0.1:${whPort}/siem-hook`;
    try {
      const alertRes = await dispatchSecurityAlert({
        severity: 'CRITICAL',
        type: 'TEST_SIEM_ALERT',
        title: 'Kiểm thử cảnh báo SIEM ra ngoài',
        message: 'Xác minh đẩy cảnh báo Webhook thành công',
        ip: '203.0.113.88',
        force: true
      });
      assert.equal(alertRes.dispatched, true);
      assert.equal(alertRes.channels.webhook, 'ok_200');
      assert.equal(receivedPayload?.type, 'TEST_SIEM_ALERT');
    } finally {
      webhookSrv.close();
      if (prevWh === undefined) delete process.env.SIEM_WEBHOOK_URL;
      else process.env.SIEM_WEBHOOK_URL = prevWh;
    }
  });

  await check('27. Reverse Proxy Anti-DDoS Directives (Nginx/Apache) & Weekly CI Security Audit', async () => {
    const rootDir = path.join(__dirname, '..', '..');
    const nginx = fs.readFileSync(path.join(rootDir, 'nginx', 'nginx.conf'), 'utf8');
    assert.ok(nginx.includes('limit_req_zone') && nginx.includes('limit_conn_zone') && nginx.includes('client_body_timeout'));
    const compose = fs.readFileSync(path.join(rootDir, 'docker-compose.yml'), 'utf8');
    assert.ok(nginx.includes('server_tokens off') && nginx.includes('ssl_protocols TLSv1.2 TLSv1.3'));
    assert.ok(compose.includes('nginx:') && compose.includes('web-app:') && compose.includes('security-scripts:'));
    const ci = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'security-audit.yml'), 'utf8');
    assert.ok(ci.includes('schedule:') && ci.includes('cron:') && ci.includes('npm run test:security'));
  });

  await check('28. Phase 1.1 & 1.2: Strict CSP Level 3, WAF images XSS check & Zero Mixed Content', async () => {
    const res = await request({ path: '/api/auth/me' });
    const csp = res.headers['content-security-policy'] || '';
    assert.ok(csp.includes("script-src-attr 'none'"));
    assert.ok(csp.includes("style-src-elem 'self' https://fonts.googleapis.com https://unpkg.com"));
    assert.ok(!csp.includes("style-src-elem 'self' 'unsafe-inline'"));

    // WAF must catch javascript: XSS smuggled inside images/cover_image body fields
    const xssImg = await request({
      method: 'POST',
      path: '/api/agent/listings',
      headers: { Cookie: cookieHeader(jar), 'X-CSRF-Token': csrf },
      body: { title: 'Test XSS image payload', images: ['javascript:alert(1)'] }
    });
    assert.equal(xssImg.status, 403);
    assert.equal(xssImg.json.waf_blocked, true);

    // Mixed content & dangerous protocol validator
    assert.equal(isValidSafeUrl('http://insecure.example.com/img.png'), false);
    assert.equal(isValidSafeUrl('javascript:alert(1)'), false);
    assert.equal(isValidSafeUrl('https://cdn.example.com/photo.jpg'), true);
    assert.equal(isValidSafeUrl('/images/properties/duplex-hotay.jpg'), true);
  });

  await check('29. Phase 1.3: Automated Update, Zero-Dependency, SRI & Mixed-Content Audit (npm run audit:deps)', async () => {
    const report = runPhase1Audit();
    assert.equal(report.ok, true);
    assert.equal(report.checks.nodeEngineCompliant, true);
    assert.equal(report.checks.zeroExternalDependencies, true);
    assert.equal(report.checks.zeroInlineHtmlScripts, true);
    assert.equal(report.checks.zeroInlineHtmlStyles, true);
    assert.equal(report.checks.externalCdnSriVerified, true);
    assert.equal(report.checks.zeroMixedContent, true);
  });

  await check('30. Phase 1.4: AES-256-GCM Backup Encrypt/Decrypt Round-Trip & Off-Site Cloud Sync', async () => {
    const prevKey = process.env.BACKUP_ENCRYPTION_KEY;
    const prevUrl = process.env.BACKUP_CLOUD_UPLOAD_URL;
    const prevTok = process.env.BACKUP_CLOUD_AUTH_TOKEN;

    let uploaded = null;
    const cloudSrv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        uploaded = {
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          sha256: req.headers['x-backup-sha256'],
          encrypted: req.headers['x-backup-encrypted'],
          size: Buffer.concat(chunks).length
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"stored":true}');
      });
    });
    await new Promise((resolve) => cloudSrv.listen(0, '127.0.0.1', resolve));
    const port = cloudSrv.address().port;

    process.env.BACKUP_ENCRYPTION_KEY = 'TestSuperSecretBackupKey@2026!';
    process.env.BACKUP_CLOUD_UPLOAD_URL = `http://127.0.0.1:${port}/bucket`;
    process.env.BACKUP_CLOUD_AUTH_TOKEN = 'cloud-bearer-token-2026';

    const tmpDec = path.join(BACKUP_DIR, `.test-dec-${Date.now()}.db`);
    try {
      const entry = createBackup('daily');
      assert.equal(entry.encryptedMirror, true);
      assert.ok(entry.mirrorFilename.endsWith('.enc'));

      // Verify AES-256-GCM decryption recovers exact SHA-256 of original backup
      const encPath = path.join(BACKUP_DIR, 'replica', entry.mirrorFilename);
      const decSha = decryptBackupAes256Gcm(encPath, tmpDec, process.env.BACKUP_ENCRYPTION_KEY);
      assert.equal(decSha, entry.sha256);

      // Verify explicit off-site Cloud Sync via HTTP PUT with Bearer auth + SHA-256 header
      const syncRes = await syncBackupToCloud(entry.id, null, '127.0.0.1');
      assert.equal(syncRes.ok, true);
      assert.equal(syncRes.encrypted, true);
      assert.equal(uploaded?.method, 'PUT');
      assert.equal(uploaded?.auth, 'Bearer cloud-bearer-token-2026');
      assert.equal(uploaded?.encrypted, 'aes-256-gcm');
      assert.equal(uploaded?.sha256, entry.mirrorSha256);
      assert.ok(uploaded.size > 1000);
    } finally {
      cloudSrv.close();
      try { if (fs.existsSync(tmpDec)) fs.unlinkSync(tmpDec); } catch (_) {}
      if (prevKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY; else process.env.BACKUP_ENCRYPTION_KEY = prevKey;
      if (prevUrl === undefined) delete process.env.BACKUP_CLOUD_UPLOAD_URL; else process.env.BACKUP_CLOUD_UPLOAD_URL = prevUrl;
      if (prevTok === undefined) delete process.env.BACKUP_CLOUD_AUTH_TOKEN; else process.env.BACKUP_CLOUD_AUTH_TOKEN = prevTok;
    }
  });

  await check('31. Full 63 Provinces, Magic-Byte Image Upload & Real-Time Moderator Notification', async () => {
    // 1. Verify all 63 Vietnam provinces exist in /api/meta
    const meta = await request({ path: '/api/meta' });
    assert.equal(meta.status, 200);
    const provs = [...new Set((meta.json.locations || []).map((l) => l.province))];
    assert.equal(provs.length, 63, `Expected 63 provinces, got ${provs.length}`);
    assert.ok(provs.includes('Hải Dương') && provs.includes('TP. Huế') && provs.includes('Yên Bái'));

    // 2. Login as Agent
    const agJar = {};
    const agInit = await request({ path: '/api/auth/me' });
    mergeCookies(agJar, agInit.headers['set-cookie']);
    const agCsrf = agInit.json.csrfToken;
    const agLogin = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf },
      body: { email: 'moigioi@safeland.vn', password: 'Agent@SafeLand2026!' }
    });
    assert.equal(agLogin.status, 200);
    mergeCookies(agJar, agLogin.headers['set-cookie']);

    // 3. Reject fake file disguised as JPEG (magic-byte security check)
    const fakeDataUrl = 'data:image/jpeg;base64,' + Buffer.from('<?php echo "evil"; ?>'.repeat(10)).toString('base64');
    const badUpload = await request({
      method: 'POST',
      path: '/api/agent/upload-image',
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf },
      body: { data_url: fakeDataUrl }
    });
    assert.equal(badUpload.status, 400);

    // 4. Accept real JPEG binary magic bytes & serve with nosniff
    const validJpegBuf = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(160, 0x42), Buffer.from([0xFF, 0xD9])]);
    const okUpload = await request({
      method: 'POST',
      path: '/api/agent/upload-image',
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf },
      body: { data_url: 'data:image/jpeg;base64,' + validJpegBuf.toString('base64') }
    });
    assert.equal(okUpload.status, 201);
    assert.ok(okUpload.json.url.startsWith('/uploads/'));
    const imgFetch = await request({ path: okUpload.json.url });
    assert.equal(imgFetch.status, 200);
    assert.equal(imgFetch.headers['x-content-type-options'], 'nosniff');

    // 5. Agent posts listing in Hải Dương with uploaded photo -> Moderator receives notification
    const created = await request({
      method: 'POST',
      path: '/api/agent/listings',
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf },
      body: {
        title: 'Biệt thự sân vườn BìnhGold TP. Hải Dương chính chủ',
        transaction_type: 'buy',
        property_type: 'Biệt thự',
        province: 'Hải Dương',
        district: 'TP. Hải Dương',
        ward: 'Trần Hưng Đạo',
        address: '88 Trần Hưng Đạo, TP. Hải Dương',
        price: 8500000000,
        area: 180,
        bedrooms: 4,
        images: [okUpload.json.url],
        description: 'Biệt thự trung tâm TP. Hải Dương sổ đỏ lâu dài.'
      }
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.moderation_status, 'pending');

    // 6. Moderator logs in (2FA), sees live notification, and approves listing
    const modJar = {};
    const modInit = await request({ path: '/api/auth/me' });
    mergeCookies(modJar, modInit.headers['set-cookie']);
    const modCsrf = modInit.json.csrfToken;
    const modStep1 = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(modJar), 'X-CSRF-Token': modCsrf },
      body: { email: 'mod@safeland.vn', password: 'Mod@SafeLand2026!' }
    });
    assert.equal(modStep1.json.mfa_required, true);
    const modStep2 = await request({
      method: 'POST',
      path: '/api/auth/verify-mfa',
      headers: { Cookie: cookieHeader(modJar), 'X-CSRF-Token': modCsrf },
      body: { challenge_token: modStep1.json.challenge_token, otp_code: generateTOTP('KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU') }
    });
    assert.equal(modStep2.status, 200);
    mergeCookies(modJar, modStep2.headers['set-cookie']);

    const modNotifs = await request({ path: '/api/notifications', headers: { Cookie: cookieHeader(modJar) } });
    assert.equal(modNotifs.status, 200);
    assert.ok(modNotifs.json.items.some((n) => n.category === 'moderation' && n.title.includes(created.json.code)));

    const approve = await request({
      method: 'POST',
      path: `/api/admin/properties/${created.json.id}/moderate`,
      headers: { Cookie: cookieHeader(modJar), 'X-CSRF-Token': modCsrf },
      body: { decision: 'approved' }
    });
    assert.equal(approve.status, 200);

    // 7. Verify listing is now public under Hải Dương filter with uploaded image
    const pub = await request({ path: `/api/properties?province=${encodeURIComponent('Hải Dương')}` });
    assert.equal(pub.status, 200);
    assert.ok(pub.json.items.some((p) => p.code === created.json.code && p.images[0] === okUpload.json.url));

    // 8. Clean up synthetic test listing so storefront stays clean with real photos
    const del = await request({
      method: 'DELETE',
      path: `/api/agent/listings/${created.json.id}`,
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agCsrf }
    });
    assert.equal(del.status, 200);
  });

  await check('32. Login Success/Failure Notifications (login_notice + in-app Bell) & Recovery Request', async () => {
    const nJar = {};
    const init = await request({ path: '/api/auth/me' });
    mergeCookies(nJar, init.headers['set-cookie']);
    const nCsrf = init.json.csrfToken;

    // 1. Failed login must return structured error login_notice + remaining_attempts
    const bad = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(nJar), 'X-CSRF-Token': nCsrf },
      body: { email: 'khachhang@safeland.vn', password: 'WrongPassword@12345!' }
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.login_notice?.type, 'error');
    assert.equal(bad.json.login_notice?.code, 'INVALID_CREDENTIALS');
    assert.equal(typeof bad.json.login_notice?.remaining_attempts, 'number');

    // 2. Successful login must return structured success login_notice + persist notifications in Bell
    const good = await request({
      method: 'POST',
      path: '/api/auth/login',
      headers: { Cookie: cookieHeader(nJar), 'X-CSRF-Token': nCsrf },
      body: { email: 'khachhang@safeland.vn', password: 'Khach@SafeLand2026!' }
    });
    assert.equal(good.status, 200);
    assert.equal(good.json.login_notice?.type, 'success');
    assert.ok(good.json.login_notice?.title.includes('thành công'));
    mergeCookies(nJar, good.headers['set-cookie']);

    const bell = await request({ path: '/api/notifications', headers: { Cookie: cookieHeader(nJar) } });
    assert.equal(bell.status, 200);
    assert.ok(bell.json.items.some((n) => n.category === 'security_alert'), 'Failed login warning must be in notifications');
    assert.ok(bell.json.items.some((n) => n.category === 'security_login'), 'Login success notice must be in notifications');

    // 3. Recovery request endpoint
    const rec = await request({
      method: 'POST',
      path: '/api/auth/recovery-request',
      headers: { Cookie: cookieHeader(nJar), 'X-CSRF-Token': nCsrf },
      body: { email: 'khachhang@safeland.vn', recovery_type: 'password_reset' }
    });
    assert.equal(rec.status, 200);
    assert.equal(rec.json.ok, true);
  });

  await check('33. Protected Legal Documents (Anti-IDOR + Storage Outside Public) & Security-Scripts FIM', async () => {
    const { signToken } = require('../src/middlewares/auth.middleware');
    const { checkIntegrity, initBaseline } = require('../../security-scripts/jobs/fim-watcher');
    const { runListingScan } = require('../../security-scripts/jobs/listing-scanner');
    const { runMediaAudit } = require('../../security-scripts/jobs/media-auditor');

    const db = getDb();
    const agent = db.prepare('SELECT id, email, role FROM users WHERE email = ?').get('moigioi@safeland.vn');
    const customer = db.prepare('SELECT id, email, role FROM users WHERE email = ?').get('khachhang@safeland.vn');
    assert.ok(agent && customer);

    const agMe = await request({ path: '/api/auth/me' });
    const agJar = {};
    mergeCookies(agJar, agMe.headers['set-cookie']);
    agJar.safeland_session = signToken({ uid: agent.id, role: agent.role, email: agent.email, typ: 'session', exp: Date.now() + 600000 });

    const fakePdfBase64 = Buffer.from('%PDF-1.4\n%SafeLand Protected So Do Test Document\n%%EOF').toString('base64');
    const up = await request({
      method: 'POST', path: '/api/documents/upload',
      headers: { Cookie: cookieHeader(agJar), 'X-CSRF-Token': agJar.safeland_csrf },
      body: { doc_category: 'so_do', original_name: 'so-do-test.pdf', data_url: 'data:application/pdf;base64,' + fakePdfBase64 }
    });
    assert.equal(up.status, 201);
    assert.ok(up.json.download_url.startsWith('/api/documents/'));

    // Verify stored physically in storage/verified/documents (OUTSIDE web-app/public)
    const rootDir = path.join(__dirname, '..', '..');
    const storedPdf = path.join(rootDir, 'storage', 'verified', 'documents', up.json.uuid_name);
    assert.equal(fs.existsSync(storedPdf), true);

    // Owner can download protected PDF
    const ownDl = await request({ path: up.json.download_url, headers: { Cookie: cookieHeader(agJar) } });
    assert.equal(ownDl.status, 200);

    // Another customer MUST be blocked with 403 (Anti-IDOR!)
    const custJar = {
      safeland_session: signToken({ uid: customer.id, role: customer.role, email: customer.email, typ: 'session', exp: Date.now() + 600000 })
    };
    const idorTry = await request({ path: up.json.download_url, headers: { Cookie: cookieHeader(custJar) } });
    assert.equal(idorTry.status, 403);

    // Verify security-scripts FIM, listing scanner, and media auditor execute cleanly
    initBaseline();
    const fim = await checkIntegrity();
    assert.equal(fim.ok, true);
    const scan = await runListingScan();
    assert.equal(scan.ok, true);
    const media = await runMediaAudit();
    assert.equal(media.watermarkReady, true);
  });

  await check('34. Clean URL Multi-Page SPA Fallback & Per-Page Assets Isolation', async () => {
    const cleanRoutes = ['/', '/mua-ban', '/cho-thue', '/danh-muc', '/bat-dong-san/1', '/dang-tin', '/phap-ly', '/dang-nhap', '/dang-ky', '/admin'];
    for (const p of cleanRoutes) {
      const r = await request({ path: p });
      assert.equal(r.status, 200, `Expected 200 for clean URL ${p}`);
      assert.ok(r.text.includes('id="page-home"') && r.text.includes('id="page-catalog"'), `Expected App Shell HTML on ${p}`);
      assert.ok(!r.text.includes('id="page-admin"'), `Admin DOM must NOT be statically mounted in customer HTML on ${p}`);
    }
    const missingJs = await request({ path: '/js/does-not-exist.js' });
    assert.equal(missingJs.status, 404, 'Missing static asset extension must return 404, not SPA HTML');
  });

  httpServer.close();
  if (httpsServer) httpsServer.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== Summary: ${results.length - failed.length}/${results.length} tests passed ===\n`);
  if (failed.length > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
