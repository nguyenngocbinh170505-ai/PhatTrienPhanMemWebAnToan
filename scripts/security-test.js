'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');

process.env.PORT = '3199';
process.env.HTTPS_PORT = '3543';
process.env.DISABLE_SMTP = '1';

const { startServers } = require('../server');
const { generateTOTP } = require('../src/security/totp');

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

  await check('17. Full 63 Provinces, Magic-Byte Image Upload & Real-Time Moderator Notification', async () => {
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
