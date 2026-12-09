'use strict';

const tls = require('node:tls');
const { loadEnv } = require('./env');

loadEnv();

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

function encodeMimeWord(text) {
  return `=?UTF-8?B?${Buffer.from(String(text), 'utf8').toString('base64')}?=`;
}

// Pure Node.js SMTPS (TLS 1.2+ Implicit TLS on port 465) client — zero external npm dependencies!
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
      reject(new Error('Hết thời gian kết nối tới máy chủ SMTP.'));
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
        await sendCmd('EHLO safeland.local', [250]);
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

async function sendRegistrationOtpEmail({ to, fullName, otp }) {
  loadEnv();
  const safeName = String(fullName || 'Quý khách').replace(/[<>&"']/g, '');
  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #dce5e2;border-radius:16px;overflow:hidden;background:#ffffff">
      <div style="background:linear-gradient(135deg,#0b2b26,#15473e);padding:24px 28px;color:#ffffff">
        <div style="font-size:12px;letter-spacing:1.5px;color:#f3d28f;font-weight:700">HTB LAND • XÁC THỰC BẢO MẬT</div>
        <h2 style="margin:6px 0 0;font-size:20px">Mã OTP xác nhận đăng ký tài khoản</h2>
      </div>
      <div style="padding:26px 28px;color:#102320;line-height:1.6">
        <p style="margin-top:0">Xin chào <strong>${safeName}</strong>,</p>
        <p>Cảm ơn bạn đã đăng ký tài khoản tại <strong>HTB Land</strong>. Vui lòng nhập mã OTP 6 chữ số dưới đây để hoàn tất xác thực email:</p>
        <div style="margin:22px 0;padding:18px;text-align:center;background:#f4f7f6;border:2px dashed #c89a4b;border-radius:12px">
          <div style="font-size:34px;font-weight:800;letter-spacing:10px;color:#0b2b26;font-family:Consolas,monospace">${otp}</div>
          <div style="font-size:12px;color:#5a6f6b;margin-top:6px">Mã có hiệu lực trong <strong>5 phút</strong> và chỉ sử dụng 1 lần.</div>
        </div>
        <p style="font-size:13px;color:#5a6f6b;background:#fef6e4;padding:10px 14px;border-radius:8px;border-left:3px solid #c89a4b">
          <strong>Lưu ý an toàn:</strong> Tuyệt đối không chia sẻ mã OTP này cho bất kỳ ai. Nếu bạn không thực hiện yêu cầu đăng ký, hãy bỏ qua email này.
        </p>
      </div>
    </div>
  `;

  if (!isSmtpConfigured()) {
    console.log(`[SafeLand Mailer - DEMO MODE] OTP for ${to}: ${otp} (Cấu hình SMTP_USER & SMTP_PASS trong .env để gửi email thật)`);
    return { sent: false, mode: 'demo_preview', demoOtp: otp };
  }

  return await sendViaSmtps({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: process.env.SMTP_PORT || 465,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to,
    subject: `[HTB Land] Mã OTP xác thực đăng ký: ${otp}`,
    html
  });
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

module.exports = { sendRegistrationOtpEmail, sendSecurityAlertEmail, isSmtpConfigured };
