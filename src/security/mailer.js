'use strict';

const https = require('node:https');
const tls = require('node:tls');
const { URL } = require('node:url');
const { loadEnv } = require('./env');

loadEnv();

function isSmtpConfigured() {
  if (process.env.DISABLE_SMTP === '1') return false;
  return Boolean(
    (process.env.MAIL_WEBHOOK_URL && process.env.MAIL_WEBHOOK_URL.trim()) ||
    (process.env.BREVO_API_KEY && process.env.BREVO_API_KEY.trim()) ||
    (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim()) ||
    (process.env.SMTP_USER && process.env.SMTP_PASS)
  );
}

function encodeMimeWord(text) {
  return `=?UTF-8?B?${Buffer.from(String(text), 'utf8').toString('base64')}?=`;
}

// Pure Node.js HTTPS JSON client (port 443, IPv4-first, follows 302 redirects for Google Apps Script)
function httpsJsonRequest(urlString, { method = 'POST', headers = {}, body = null, timeoutMs = 15000, maxRedirects = 4 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlString);
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json; charset=utf-8';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = https.request({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method,
      family: 4,
      headers: reqHeaders,
      timeout: timeoutMs
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
        res.resume();
        const nextUrl = new URL(res.headers.location, urlString).toString();
        const nextMethod = [301, 302, 303].includes(res.statusCode) ? 'GET' : method;
        httpsJsonRequest(nextUrl, {
          method: nextMethod,
          headers: nextMethod === 'GET' ? {} : headers,
          body: nextMethod === 'GET' ? null : body,
          timeoutMs,
          maxRedirects: maxRedirects - 1
        }).then(resolve, reject);
        return;
      }

      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, finalUrl: urlString, text, json });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Hết thời gian kết nối tới máy chủ gửi Email HTTPS.'));
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

// Option 1 (HTTPS 443 - Free via Google Apps Script Web App using user's own Gmail)
async function sendViaWebhook({ webhookUrl, secret, to, subject, html, otp }) {
  const cleanUrl = webhookUrl.trim();
  const res = await httpsJsonRequest(cleanUrl, {
    method: 'POST',
    body: {
      secret: secret || '',
      to,
      subject,
      html,
      otp,
      senderName: 'HTB Land Security'
    }
  });
  if (res.status >= 200 && res.status < 300) {
    if (res.json && res.json.ok === true) {
      return { sent: true, mode: 'https_webhook' };
    }
    if (res.json && res.json.ok === false) {
      throw new Error(res.json.error || 'Webhook gửi email trả về lỗi.');
    }
    const finalUrl = String(res.finalUrl || '');
    const snippet = String(res.text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (finalUrl.includes('accounts.google.com') || /ServiceLogin|Sign in/i.test(snippet)) {
      throw new Error('Google Apps Script đang yêu cầu đăng nhập — hãy vào Deploy -> Manage deployments đặt "Người có quyền truy cập = Bất kỳ ai (Anyone)" và chắc chắn dán đúng link kết thúc bằng /exec.');
    }
    if (/Script function not found:\s*doPost/i.test(snippet)) {
      throw new Error('Google Apps Script chưa có hàm doPost — hãy bấm Ctrl+S lưu code rồi bấm Triển khai -> Tùy chọn triển khai mới và cập nhật lại MAIL_WEBHOOK_URL.');
    }
    throw new Error(`Webhook không trả về xác nhận JSON hợp lệ (${snippet.slice(0, 140) || 'empty response'}).`);
  }
  throw new Error(`HTTPS Mail Webhook lỗi HTTP ${res.status}: ${(res.text || '').slice(0, 140)}`);
}

// Option 2 (HTTPS 443 - Brevo Transactional Email API, 300 free emails/day)
async function sendViaBrevo({ apiKey, fromEmail, to, subject, html }) {
  const res = await httpsJsonRequest('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey.trim(),
      'Accept': 'application/json'
    },
    body: {
      sender: { name: 'HTB Land Security', email: fromEmail },
      to: [{ email: to }],
      subject,
      htmlContent: html
    }
  });
  if (res.status >= 200 && res.status < 300) {
    return { sent: true, mode: 'https_brevo' };
  }
  const errMsg = res.json?.message || res.text.slice(0, 140);
  throw new Error(`Brevo API lỗi (${res.status}): ${errMsg}`);
}

// Option 3 (HTTPS 443 - Resend API)
async function sendViaResend({ apiKey, fromEmail, to, subject, html }) {
  const res = await httpsJsonRequest('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey.trim()}`,
      'Accept': 'application/json'
    },
    body: {
      from: `HTB Land Security <${fromEmail}>`,
      to: [to],
      subject,
      html
    }
  });
  if (res.status >= 200 && res.status < 300) {
    return { sent: true, mode: 'https_resend' };
  }
  const errMsg = res.json?.message || res.text.slice(0, 140);
  throw new Error(`Resend API lỗi (${res.status}): ${errMsg}`);
}

// Option 4: Pure Node.js SMTPS (TLS 1.2+ Implicit TLS on port 465) — works on local/VPS/paid cloud
function sendViaSmtps({ host, port, user, pass, from, to, subject, html }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port: Number(port) || 465,
      family: 4,
      minVersion: 'TLSv1.2',
      servername: host
    });

    socket.setTimeout(15000, () => {
      socket.destroy();
      reject(new Error('Hết thời gian kết nối tới máy chủ SMTP (một số gói Cloud miễn phí chặn cổng 465/587, hãy dùng MAIL_WEBHOOK_URL hoặc BREVO_API_KEY qua HTTPS 443).'));
    });

    let buffer = '';
    const queue = [];
    let currentResolve = null;
    let currentReject = null;

    function readResponse() {
      return new Promise((res, rej) => {
        if (queue.length > 0) return res(queue.shift());
        currentResolve = res;
        currentReject = rej;
      });
    }

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (/^\d{3} /.test(line)) {
          const code = parseInt(line.slice(0, 3), 10);
          const resp = { code, line };
          if (currentResolve) {
            const fn = currentResolve;
            currentResolve = null;
            currentReject = null;
            fn(resp);
          } else {
            queue.push(resp);
          }
        }
      }
    });

    socket.on('error', (err) => {
      if (currentReject) currentReject(err);
      else reject(err);
    });

    async function sendCmd(cmd, expectedCodes) {
      if (cmd !== null) socket.write(cmd + '\r\n');
      const resp = await readResponse();
      if (!expectedCodes.includes(resp.code)) {
        throw new Error(`SMTP lỗi (${resp.code}): ${resp.line}`);
      }
      return resp;
    }

    socket.once('secureConnect', async () => {
      try {
        await sendCmd(null, [220]);
        await sendCmd('EHLO htbland.local', [250]);
        await sendCmd('AUTH LOGIN', [334]);
        await sendCmd(Buffer.from(String(user).trim(), 'utf8').toString('base64'), [334]);
        await sendCmd(Buffer.from(String(pass).replace(/\s+/g, ''), 'utf8').toString('base64'), [235]);
        await sendCmd(`MAIL FROM:<${user}>`, [250]);
        await sendCmd(`RCPT TO:<${to}>`, [250, 251]);
        await sendCmd('DATA', [354]);

        const bodyB64 = Buffer.from(html, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
        const mime = [
          `From: ${encodeMimeWord('HTB Land Security')} <${from || user}>`,
          `To: <${to}>`,
          `Subject: ${encodeMimeWord(subject)}`,
          'MIME-Version: 1.0',
          'Content-Type: text/html; charset=UTF-8',
          'Content-Transfer-Encoding: base64',
          '',
          bodyB64,
          '.'
        ].join('\r\n');

        await sendCmd(mime, [250]);
        try { await sendCmd('QUIT', [221]); } catch {}
        socket.end();
        resolve({ sent: true, mode: 'smtp_tls' });
      } catch (err) {
        socket.destroy();
        reject(err);
      }
    });
  });
}

async function deliverOtpEmail({ to, subject, html, otp }) {
  loadEnv();
  if (!isSmtpConfigured()) {
    console.log(`[HTB Land Mailer - LOCAL] OTP for ${to}: ${otp}`);
    return { sent: false, mode: 'demo_preview', demoOtp: otp };
  }

  // Prefer HTTPS (port 443) email channels first so Render Free tier works reliably
  if (process.env.MAIL_WEBHOOK_URL && process.env.MAIL_WEBHOOK_URL.trim()) {
    return await sendViaWebhook({
      webhookUrl: process.env.MAIL_WEBHOOK_URL,
      secret: process.env.MAIL_WEBHOOK_SECRET || '',
      to,
      subject,
      html,
      otp
    });
  }

  if (process.env.BREVO_API_KEY && process.env.BREVO_API_KEY.trim()) {
    const fromEmail = (process.env.SMTP_FROM || process.env.SMTP_USER || '').trim();
    return await sendViaBrevo({
      apiKey: process.env.BREVO_API_KEY,
      fromEmail,
      to,
      subject,
      html
    });
  }

  if (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim()) {
    const fromEmail = (process.env.RESEND_FROM || process.env.SMTP_FROM || 'onboarding@resend.dev').trim();
    return await sendViaResend({
      apiKey: process.env.RESEND_API_KEY,
      fromEmail,
      to,
      subject,
      html
    });
  }

  return await sendViaSmtps({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: process.env.SMTP_PORT || 465,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to,
    subject,
    html
  });
}

async function sendRegistrationOtpEmail({ to, fullName, otp }) {
  const safeName = String(fullName || 'Quý khách').replace(/[<>&"']/g, '');
  const subject = `[HTB Land] Mã OTP xác thực đăng ký: ${otp}`;
  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e8e0da;border-radius:16px;overflow:hidden;background:#ffffff">
      <div style="background:linear-gradient(135deg,#420819,#5c0e24);padding:24px 28px;color:#ffffff">
        <div style="font-size:12px;letter-spacing:1.5px;color:#f3d7a8;font-weight:700">HTB LAND • XÁC THỰC BẢO MẬT</div>
        <h2 style="margin:6px 0 0;font-size:20px">Mã OTP xác nhận đăng ký tài khoản</h2>
      </div>
      <div style="padding:26px 28px;color:#1e171a;line-height:1.6">
        <p style="margin-top:0">Xin chào <strong>${safeName}</strong>,</p>
        <p>Cảm ơn bạn đã đăng ký tài khoản tại <strong>HTB Land</strong>. Vui lòng nhập mã OTP 6 chữ số dưới đây để hoàn tất xác thực email:</p>
        <div style="margin:22px 0;padding:18px;text-align:center;background:#faf8f5;border:2px dashed #a6763c;border-radius:12px">
          <div style="font-size:34px;font-weight:800;letter-spacing:10px;color:#5c0e24;font-family:Consolas,monospace">${otp}</div>
          <div style="font-size:12px;color:#6e6267;margin-top:6px">Mã có hiệu lực trong <strong>5 phút</strong> và chỉ sử dụng 1 lần.</div>
        </div>
        <p style="font-size:13px;color:#6e6267;background:#faf2e6;padding:10px 14px;border-radius:8px;border-left:3px solid #a6763c">
          <strong>Lưu ý an toàn:</strong> Tuyệt đối không chia sẻ mã OTP này cho bất kỳ ai. Nếu bạn không thực hiện yêu cầu đăng ký, hãy bỏ qua email này.
        </p>
      </div>
    </div>
  `;
  return await deliverOtpEmail({ to, subject, html, otp });
}

async function sendPasswordResetOtpEmail({ to, fullName, otp }) {
  const safeName = String(fullName || 'Quý khách').replace(/[<>&"']/g, '');
  const subject = `[HTB Land] Mã OTP khôi phục mật khẩu: ${otp}`;
  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e8e0da;border-radius:16px;overflow:hidden;background:#ffffff">
      <div style="background:linear-gradient(135deg,#420819,#5c0e24);padding:24px 28px;color:#ffffff">
        <div style="font-size:12px;letter-spacing:1.5px;color:#f3d7a8;font-weight:700">HTB LAND • KHÔI PHỤC MẬT KHẨU</div>
        <h2 style="margin:6px 0 0;font-size:20px">Mã OTP đặt lại mật khẩu tài khoản</h2>
      </div>
      <div style="padding:26px 28px;color:#1e171a;line-height:1.6">
        <p style="margin-top:0">Xin chào <strong>${safeName}</strong>,</p>
        <p>Chúng tôi nhận được yêu cầu <strong>đặt lại mật khẩu</strong> cho tài khoản <strong>HTB Land</strong> của bạn. Vui lòng nhập mã OTP 6 chữ số bên dưới để tạo mật khẩu mới:</p>
        <div style="margin:22px 0;padding:18px;text-align:center;background:#faf8f5;border:2px dashed #a6763c;border-radius:12px">
          <div style="font-size:34px;font-weight:800;letter-spacing:10px;color:#5c0e24;font-family:Consolas,monospace">${otp}</div>
          <div style="font-size:12px;color:#6e6267;margin-top:6px">Mã có hiệu lực trong <strong>5 phút</strong> và chỉ sử dụng 1 lần.</div>
        </div>
        <p style="font-size:13px;color:#6e6267;background:#fef3f2;padding:10px 14px;border-radius:8px;border-left:3px solid #b42318">
          <strong>Cảnh báo bảo mật:</strong> Tuyệt đối không cung cấp mã OTP này cho bất kỳ ai. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này — mật khẩu cũ của bạn vẫn an toàn.
        </p>
      </div>
    </div>
  `;
  return await deliverOtpEmail({ to, subject, html, otp });
}

async function sendSecurityAlertEmail({ to, severity = 'HIGH', title, message, ip = '' }) {
  loadEnv();
  if (!isSmtpConfigured() || !to) {
    return { sent: false, mode: 'skipped_no_smtp' };
  }
  const safeTitle = String(title || 'Cảnh báo An ninh SIEM').replace(/[<>&"']/g, '');
  const safeMsg = String(message || '').replace(/[<>&"']/g, '');
  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:580px;margin:0 auto;border:1px solid #f5c2c7;border-radius:12px;overflow:hidden;background:#ffffff">
      <div style="background:#842029;padding:18px 24px;color:#ffffff">
        <div style="font-size:12px;letter-spacing:1.2px;font-weight:700">HTB LAND SOC • SIEM ALERT [${severity}]</div>
        <h2 style="margin:6px 0 0;font-size:18px">${safeTitle}</h2>
      </div>
      <div style="padding:20px 24px;color:#1b2624;line-height:1.6">
        <p style="margin-top:0">${safeMsg}</p>
        ${ip ? `<p><strong>Địa chỉ IP liên quan:</strong> <code>${String(ip).replace(/[<>&"']/g, '')}</code></p>` : ''}
        <p style="font-size:12px;color:#6c757d">Thời gian: ${new Date().toISOString()} — Vui lòng kiểm tra ngay trong Admin SOC.</p>
      </div>
    </div>
  `;
  return await sendViaSmtps({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: process.env.SMTP_PORT || 465,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to,
    subject: `[HTB Land SOC][${severity}] ${safeTitle}`,
    html
  });
}

module.exports = { sendRegistrationOtpEmail, sendPasswordResetOtpEmail, sendSecurityAlertEmail, isSmtpConfigured };
