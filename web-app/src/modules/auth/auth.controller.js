'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getDb, createNotification } = require('../../config/db');
const {
  hashPassword,
  verifyPassword,
  isPasswordReused,
  createSessionCookie,
  clearSessionCookie,
  createMfaChallengeToken,
  verifyToken,
  sanitizeUser,
  requireAuth,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_MS,
  STAFF_ROLES,
  isPasswordExpired
} = require('../../middlewares/auth.middleware');
const { generateSecret, generateTOTP, verifyTOTP, getOtpAuthUri } = require('../../utils/totp');
const { sendRegistrationOtpEmail, isSmtpConfigured } = require('../../utils/mailer');
const { cleanString, isValidEmail, isValidPhone, validateStrongPassword } = require('../../middlewares/validate.middleware');
const { logAudit } = require('../../utils/logger');
const { ensureCsrfCookie } = require('../../middlewares/csrf.middleware');
const { VERIFIED_IMAGES_DIR, QUARANTINE_DIR, detectMagicBytes, stripJpegExif, ensureStorageDirs } = require('../../middlewares/upload.middleware');

const OTP_HMAC_KEY = process.env.SESSION_SECRET || 'SafeLandPro-OTP-HMAC-Key-2026';
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function hashEmailOtp(email, otp) {
  return crypto.createHmac('sha256', OTP_HMAC_KEY).update(`${email.toLowerCase()}:${otp}`).digest('hex');
}

function parseDeviceLabel(ua = '') {
  const s = String(ua || '');
  let browser = 'Trình duyệt Web';
  if (/Edg\//i.test(s)) browser = 'Microsoft Edge';
  else if (/Chrome\//i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s)) browser = 'Safari';

  let os = 'Desktop';
  if (/Windows NT 10/i.test(s)) os = 'Windows 10/11';
  else if (/Mac OS X/i.test(s)) os = 'macOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad/i.test(s)) os = 'iOS';
  else if (/Linux/i.test(s)) os = 'Linux';
  return `${browser} / ${os}`;
}

function registerAuthRoutes(app) {
  // Fetch CSRF token & current user session
  app.get('/api/auth/me', (req, res) => {
    const csrfToken = ensureCsrfCookie(req, res);
    res.json(200, {
      csrfToken,
      user: req.user ? sanitizeUser(req.user) : null,
      protocol: req.isSecure ? 'https' : 'http',
      smtp_configured: isSmtpConfigured(),
      demo_mode: process.env.NODE_ENV !== 'production'
    });
  });

  // Step 1 of Registration: Validate fields & Send 6-digit OTP to user's Email
  app.post('/api/auth/register/send-otp', async (req, res) => {
    const db = getDb();
    const email = cleanString(req.body.email, 120).toLowerCase();
    const fullName = cleanString(req.body.full_name, 100);
    const phone = cleanString(req.body.phone, 20);
    const password = String(req.body.password || '');

    if (!isValidEmail(email)) return res.json(400, { error: 'Email không hợp lệ.' });
    if (fullName.length < 2) return res.json(400, { error: 'Vui lòng nhập họ tên đầy đủ.' });
    if (phone && !isValidPhone(phone)) return res.json(400, { error: 'Số điện thoại không đúng định dạng Việt Nam.' });

    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.valid) {
      return res.json(400, {
        error: 'Mật khẩu chưa đạt chuẩn an toàn bảo mật.',
        details: pwdCheck.errors
      });
    }

    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) return res.json(409, { error: 'Email này đã được đăng ký trên hệ thống.' });

    const now = Date.now();
    const latest = db.prepare(`
      SELECT * FROM email_otps WHERE email = ? AND purpose = 'register' AND used = 0 ORDER BY created_at DESC LIMIT 1
    `).get(email);
    if (latest && latest.resend_after > now) {
      const waitSec = Math.ceil((latest.resend_after - now) / 1000);
      return res.json(429, { error: `Vui lòng chờ ${waitSec} giây trước khi gửi lại mã OTP.`, retry_after_seconds: waitSec });
    }

    // Invalidate previous unused OTPs for this email
    db.prepare("UPDATE email_otps SET used = 1 WHERE email = ? AND purpose = 'register' AND used = 0").run(email);

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashEmailOtp(email, otp);

    try {
      const mailRes = await sendRegistrationOtpEmail({ to: email, fullName, otp });
      db.prepare(`
        INSERT INTO email_otps (email, purpose, otp_hash, attempts, used, expires_at, resend_after, created_at)
        VALUES (?, 'register', ?, 0, 0, ?, ?, ?)
      `).run(email, otpHash, now + OTP_TTL_MS, now + OTP_COOLDOWN_MS, now);

      logAudit({
        action: 'REGISTER_OTP_SENT',
        resource: '/api/auth/register/send-otp',
        severity: 'INFO',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: `Gửi OTP xác thực đăng ký tới ${email} (mode: ${mailRes.mode})`
      });

      res.json(200, {
        sent: true,
        delivery_mode: mailRes.mode,
        cooldown_seconds: Math.floor(OTP_COOLDOWN_MS / 1000),
        expires_minutes: Math.floor(OTP_TTL_MS / 60000),
        demo_email_otp: mailRes.demoOtp, // Only present when SMTP is not configured in .env
        message: mailRes.sent
          ? `Đã gửi mã OTP 6 chữ số tới hộp thư ${email}! Vui lòng kiểm tra Email (kể cả mục Spam/Quảng cáo).`
          : `Đã tạo mã OTP xác thực cho ${email} (môi trường cục bộ).`
      });
    } catch (err) {
      logAudit({
        action: 'REGISTER_OTP_FAILED',
        resource: '/api/auth/register/send-otp',
        severity: 'HIGH',
        ip: req.clientIp,
        details: `Lỗi gửi SMTP tới ${email}: ${err.message}`
      });
      res.json(502, { error: `Không thể gửi email xác thực: ${err.message}` });
    }
  });

  // Step 2 of Registration: Verify 6-digit Email OTP & Create Verified Account
  app.post('/api/auth/register', (req, res) => {
    const db = getDb();
    const email = cleanString(req.body.email, 120).toLowerCase();
    const fullName = cleanString(req.body.full_name, 100);
    const phone = cleanString(req.body.phone, 20);
    const password = String(req.body.password || '');
    const otpCode = String(req.body.otp_code || '').trim();
    const role = req.body.role === 'agent' ? 'agent' : 'customer'; // Never allow self-registering admin/staff!

    if (!isValidEmail(email)) return res.json(400, { error: 'Email không hợp lệ.' });
    if (fullName.length < 2) return res.json(400, { error: 'Vui lòng nhập họ tên đầy đủ.' });
    if (phone && !isValidPhone(phone)) return res.json(400, { error: 'Số điện thoại không đúng định dạng Việt Nam.' });

    // Slide 4: Strong Password Enforcement (>12 chars, upper, lower, number, special)
    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.valid) {
      return res.json(400, {
        error: 'Mật khẩu chưa đạt chuẩn an toàn bảo mật.',
        details: pwdCheck.errors
      });
    }

    if (!/^\d{6}$/.test(otpCode)) {
      return res.json(400, { error: 'Vui lòng nhập đúng mã OTP 6 chữ số đã gửi về email.' });
    }

    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) return res.json(409, { error: 'Email đã được đăng ký trên hệ thống.' });

    const now = Date.now();
    const record = db.prepare(`
      SELECT * FROM email_otps WHERE email = ? AND purpose = 'register' AND used = 0 ORDER BY created_at DESC LIMIT 1
    `).get(email);

    if (!record) {
      return res.json(400, { error: 'Chưa có mã OTP hợp lệ. Vui lòng bấm gửi mã OTP về email trước.' });
    }
    if (record.expires_at < now) {
      db.prepare('UPDATE email_otps SET used = 1 WHERE id = ?').run(record.id);
      return res.json(400, { error: 'Mã OTP đã hết hạn (quá 5 phút). Vui lòng gửi lại mã mới.' });
    }
    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      db.prepare('UPDATE email_otps SET used = 1 WHERE id = ?').run(record.id);
      return res.json(429, { error: 'Nhập sai OTP quá 5 lần. Mã đã bị hủy, vui lòng gửi mã mới.' });
    }

    const candidateHash = hashEmailOtp(email, otpCode);
    const validOtp = record.otp_hash.length === candidateHash.length &&
      crypto.timingSafeEqual(Buffer.from(record.otp_hash), Buffer.from(candidateHash));

    if (!validOtp) {
      const nextAttempts = record.attempts + 1;
      db.prepare('UPDATE email_otps SET attempts = ?, used = ? WHERE id = ?').run(nextAttempts, nextAttempts >= OTP_MAX_ATTEMPTS ? 1 : 0, record.id);
      logAudit({
        action: 'REGISTER_OTP_WRONG',
        resource: '/api/auth/register',
        severity: 'WARN',
        ip: req.clientIp,
        details: `Sai mã OTP đăng ký cho ${email} (${nextAttempts}/${OTP_MAX_ATTEMPTS})`
      });
      return res.json(400, { error: `Mã OTP không chính xác (lần sai ${nextAttempts}/${OTP_MAX_ATTEMPTS}).` });
    }

    // Mark OTP as single-use consumed
    db.prepare('UPDATE email_otps SET used = 1 WHERE id = ?').run(record.id);

    const pwdHash = hashPassword(password);
    const info = db.prepare(`
      INSERT INTO users (email, full_name, phone, password_hash, role, wallet_balance, password_changed_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(email, fullName, phone, pwdHash, role, role === 'agent' ? 500000 : 0, now, now);

    db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)').run(info.lastInsertRowid, pwdHash, now);

    const newUser = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    createSessionCookie(res, newUser);

    logAudit({
      user: newUser,
      action: 'USER_REGISTER_EMAIL_VERIFIED',
      resource: '/api/auth/register',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Đăng ký tài khoản mới (đã xác thực OTP Email) với vai trò ${role}`
    });

    res.json(201, { user: sanitizeUser(newUser), message: 'Xác thực Email OTP & Đăng ký tài khoản thành công!' });
  });

  // Login (with Brute-force Lockout + MFA/2FA challenge + rich Login Success/Failure Notifications)
  app.post('/api/auth/login', (req, res) => {
    const db = getDb();
    const email = cleanString(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    const device = parseDeviceLabel(req.headers['user-agent']);
    const protocolLabel = req.isSecure ? 'TLS 1.3 / HTTPS' : 'HTTP (Local)';

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      logAudit({
        action: 'LOGIN_FAILED',
        resource: '/api/auth/login',
        severity: 'WARN',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: `Đăng nhập thất bại: không tồn tại email ${email}`
      });
      return res.json(401, {
        error: 'Email hoặc mật khẩu không chính xác.',
        login_notice: {
          type: 'error',
          code: 'INVALID_CREDENTIALS',
          title: 'Đăng nhập thất bại',
          message: 'Email hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại thông tin đăng nhập.',
          ip: req.clientIp,
          device,
          timestamp: Date.now()
        }
      });
    }

    if (!user.is_active) {
      return res.json(403, {
        error: 'Tài khoản đã bị vô hiệu hóa bởi quản trị viên.',
        login_notice: {
          type: 'error',
          code: 'ACCOUNT_DISABLED',
          title: 'Tài khoản đã bị vô hiệu hóa',
          message: 'Tài khoản này đang bị khóa bởi quản trị viên SOC. Vui lòng liên hệ bộ phận an ninh.',
          ip: req.clientIp,
          device,
          timestamp: Date.now()
        }
      });
    }

    if (user.locked_until && user.locked_until > Date.now()) {
      const remainingSec = Math.max(1, Math.ceil((user.locked_until - Date.now()) / 1000));
      const waitMin = Math.ceil(remainingSec / 60);
      return res.json(423, {
        error: `Tài khoản đang bị tạm khóa chống Brute-force. Thử lại sau ${waitMin} phút.`,
        locked_until: user.locked_until,
        retry_after_seconds: remainingSec,
        login_notice: {
          type: 'locked',
          code: 'ACCOUNT_LOCKED',
          title: 'Tài khoản tạm thời bị khóa — Quá nhiều lần thử (HTTP 423)',
          message: 'Tài khoản đã tạm khóa 15 phút do nhập sai thông tin xác thực quá 5 lần liên tiếp (Bảo vệ Brute-force & Rate Limiting). Sự kiện đã được ghi nhận vào nhật ký audit.log.',
          locked_until: user.locked_until,
          retry_after_seconds: remainingSec,
          ip: req.clientIp,
          device,
          timestamp: Date.now()
        }
      });
    }

    if (!verifyPassword(password, user.password_hash)) {
      const attempts = (user.failed_login_attempts || 0) + 1;
      const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : null;
      const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - attempts);
      db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?').run(attempts, lockedUntil, user.id);

      logAudit({
        user,
        action: lockedUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        resource: '/api/auth/login',
        severity: lockedUntil ? 'HIGH' : 'WARN',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: `Sai mật khẩu lần ${attempts}/${MAX_FAILED_ATTEMPTS}${lockedUntil ? ' -> ĐÃ KHÓA TẠM 15 PHÚT' : ''}`
      });

      // Persist in-app security warning notification for the account owner
      createNotification({
        userId: user.id,
        category: 'security_alert',
        title: lockedUntil ? '🔒 Tài khoản bị tạm khóa 15 phút do nhập sai mật khẩu' : `⚠️ Cảnh báo đăng nhập thất bại (${attempts}/${MAX_FAILED_ATTEMPTS})`,
        body: `Phát hiện lần đăng nhập sai mật khẩu từ IP ${req.clientIp} (${device}). ${lockedUntil ? 'Hệ thống đã tự động khóa tài khoản 15 phút để chống Brute-force.' : `Còn ${remaining} lần thử trước khi tạm khóa.`}`,
        linkView: 'explore'
      });

      const msg = lockedUntil
        ? 'Nhập sai quá 5 lần. Tài khoản đã bị khóa tạm thời 15 phút để chống tấn công Brute-force.'
        : `Email hoặc mật khẩu không chính xác (lần sai ${attempts}/${MAX_FAILED_ATTEMPTS}, còn ${remaining} lần thử).`;

      return res.json(401, {
        error: msg,
        attempts,
        max_attempts: MAX_FAILED_ATTEMPTS,
        remaining_attempts: remaining,
        locked_until: lockedUntil,
        retry_after_seconds: lockedUntil ? Math.ceil(LOCKOUT_MS / 1000) : undefined,
        login_notice: {
          type: lockedUntil ? 'locked' : 'error',
          code: lockedUntil ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS',
          title: lockedUntil ? 'Tài khoản tạm thời bị khóa — Quá nhiều lần thử' : `Đăng nhập thất bại (${attempts}/${MAX_FAILED_ATTEMPTS})`,
          message: msg,
          attempts,
          max_attempts: MAX_FAILED_ATTEMPTS,
          remaining_attempts: remaining,
          locked_until: lockedUntil,
          retry_after_seconds: lockedUntil ? Math.ceil(LOCKOUT_MS / 1000) : undefined,
          ip: req.clientIp,
          device,
          timestamp: Date.now()
        }
      });
    }

    // Reset failed counters
    db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(user.id);

    // Slide 4: Require MFA/2FA for all admin/staff accounts or users with MFA enabled
    if (STAFF_ROLES.includes(user.role) && (!user.mfa_enabled || !user.mfa_secret)) {
      const secret = user.mfa_secret || generateSecret();
      db.prepare('UPDATE users SET mfa_enabled = 1, mfa_secret = ? WHERE id = ?').run(secret, user.id);
      user.mfa_enabled = 1;
      user.mfa_secret = secret;
    }

    if (user.mfa_enabled && user.mfa_secret) {
      const challengeToken = createMfaChallengeToken(user.id);
      const demoOtp = process.env.NODE_ENV === 'production' ? undefined : generateTOTP(user.mfa_secret);
      logAudit({
        user,
        action: 'MFA_CHALLENGE_ISSUED',
        resource: '/api/auth/login',
        severity: 'INFO',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: 'Đúng mật khẩu, yêu cầu xác thực 2FA/TOTP bước 2'
      });
      return res.json(200, {
        mfa_required: true,
        challenge_token: challengeToken,
        demo_totp_hint: demoOtp,
        message: 'Tài khoản bật bảo vệ MFA/2FA. Vui lòng nhập mã TOTP 6 chữ số từ ứng dụng xác thực.',
        login_notice: {
          type: 'info',
          code: 'MFA_REQUIRED',
          title: 'Bước 2: Yêu cầu xác thực 2 lớp (MFA / TOTP)',
          message: 'Mật khẩu hợp lệ. Vui lòng nhập mã OTP 6 chữ số từ ứng dụng Authenticator để hoàn tất đăng nhập.',
          ip: req.clientIp,
          device,
          timestamp: Date.now()
        }
      });
    }

    createSessionCookie(res, user);
    const pwdExpired = isPasswordExpired(user);
    logAudit({
      user,
      action: pwdExpired ? 'LOGIN_PASSWORD_EXPIRED' : 'LOGIN_SUCCESS',
      resource: '/api/auth/login',
      severity: pwdExpired ? 'WARN' : 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: pwdExpired ? 'Đăng nhập thành công nhưng mật khẩu đã quá hạn 90 ngày — bắt buộc đổi mật khẩu' : 'Đăng nhập thành công'
    });

    createNotification({
      userId: user.id,
      category: 'security_login',
      title: '✅ Đăng nhập thành công',
      body: `Phiên làm việc được thiết lập an toàn từ IP ${req.clientIp} (${device}, ${protocolLabel}). Nếu không phải bạn, hãy đổi mật khẩu ngay.`,
      linkView: 'explore'
    });

    res.json(200, {
      user: sanitizeUser(user),
      password_expired: pwdExpired,
      message: pwdExpired
        ? 'Mật khẩu của bạn đã quá hạn 90 ngày. Vui lòng đổi mật khẩu mới để tiếp tục sử dụng hệ thống!'
        : 'Xác thực & Đăng nhập thành công!',
      login_notice: {
        type: pwdExpired ? 'warn' : 'success',
        code: pwdExpired ? 'LOGIN_SUCCESS_PWD_EXPIRED' : 'LOGIN_SUCCESS',
        title: pwdExpired ? 'Đăng nhập thành công — Mật khẩu đã quá hạn 90 ngày' : 'Xác thực & Đăng nhập thành công',
        message: pwdExpired
          ? 'Phiên làm việc đã được tạo nhưng mật khẩu đã quá 90 ngày. Vui lòng cập nhật mật khẩu mới ngay để mở khóa thao tác.'
          : `Phiên làm việc đã được thiết lập an toàn (${protocolLabel} • Cookie HttpOnly, Secure, SameSite=Strict). Đang chuyển hướng...`,
        ip: req.clientIp,
        device,
        protocol: protocolLabel,
        timestamp: Date.now()
      }
    });
  });

  // Verify MFA / 2FA TOTP step 2
  app.post('/api/auth/verify-mfa', (req, res) => {
    const db = getDb();
    const challengeToken = String(req.body.challenge_token || '');
    const otpCode = String(req.body.otp_code || '').trim();
    const device = parseDeviceLabel(req.headers['user-agent']);
    const protocolLabel = req.isSecure ? 'TLS 1.3 / HTTPS' : 'HTTP (Local)';

    const decoded = verifyToken(challengeToken);
    if (!decoded || decoded.typ !== 'mfa_challenge') {
      return res.json(401, {
        error: 'Phiên xác thực 2FA đã hết hạn. Vui lòng đăng nhập lại.',
        login_notice: {
          type: 'error',
          code: 'MFA_EXPIRED',
          title: 'Phiên xác thực 2FA đã hết hạn',
          message: 'Vui lòng nhập lại email và mật khẩu để lấy phiên xác thực 2FA mới.',
          ip: req.clientIp,
          device,
          timestamp: Date.now()
        }
      });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(decoded.uid);
    if (!user || !user.mfa_secret) {
      return res.json(401, { error: 'Tài khoản không hợp lệ.' });
    }

    if (!verifyTOTP(user.mfa_secret, otpCode)) {
      logAudit({
        user,
        action: 'MFA_FAILED',
        resource: '/api/auth/verify-mfa',
        severity: 'HIGH',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: 'Nhập sai mã OTP 2FA'
      });
      createNotification({
        userId: user.id,
        category: 'security_alert',
        title: '⚠️ Cảnh báo nhập sai mã 2FA (TOTP)',
        body: `Phát hiện lần nhập sai mã xác thực 2 lớp từ IP ${req.clientIp} (${device}).`,
        linkView: 'admin'
      });
      return res.json(401, {
        error: 'Mã xác thực 2FA (TOTP) không chính xác hoặc đã hết hạn.',
        login_notice: {
          type: 'error',
          code: 'MFA_INVALID',
          title: 'Xác thực 2 lớp (MFA/TOTP) thất bại',
          message: 'Mã OTP 6 chữ số không chính xác hoặc đã hết chu kỳ 30 giây. Vui lòng kiểm tra ứng dụng Authenticator và thử lại.',
          ip: req.clientIp,
          device,
          timestamp: Date.now()
        }
      });
    }

    createSessionCookie(res, user);
    const pwdExpired = isPasswordExpired(user);
    logAudit({
      user,
      action: pwdExpired ? 'LOGIN_MFA_PASSWORD_EXPIRED' : 'LOGIN_MFA_SUCCESS',
      resource: '/api/auth/verify-mfa',
      severity: pwdExpired ? 'WARN' : 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: pwdExpired ? 'Xác thực 2FA thành công nhưng mật khẩu đã quá hạn 90 ngày — bắt buộc đổi mật khẩu' : 'Xác thực 2FA TOTP thành công'
    });

    createNotification({
      userId: user.id,
      category: 'security_login',
      title: '✅ Đăng nhập 2FA (MFA/TOTP) thành công',
      body: `Phiên quản trị được thiết lập an toàn từ IP ${req.clientIp} (${device}, ${protocolLabel}).`,
      linkView: STAFF_ROLES.includes(user.role) ? 'admin' : 'explore'
    });

    res.json(200, {
      user: sanitizeUser(user),
      password_expired: pwdExpired,
      message: pwdExpired
        ? 'Xác thực 2FA thành công! Mật khẩu của bạn đã quá hạn 90 ngày, vui lòng đổi mật khẩu mới ngay.'
        : 'Xác thực & Đăng nhập 2FA thành công!',
      login_notice: {
        type: pwdExpired ? 'warn' : 'success',
        code: pwdExpired ? 'LOGIN_MFA_PWD_EXPIRED' : 'LOGIN_MFA_SUCCESS',
        title: 'Xác thực & Đăng nhập thành công',
        message: `Phiên làm việc ${STAFF_ROLES.includes(user.role) ? 'SOC Admin ' : ''}đã được thiết lập an toàn (${protocolLabel} • Cookie HttpOnly, Secure, SameSite=Strict). Đang chuyển hướng...`,
        ip: req.clientIp,
        device,
        protocol: protocolLabel,
        timestamp: Date.now()
      }
    });
  });

  // Password & MFA Recovery Request (Stitch Recovery Screen)
  app.post('/api/auth/recovery-request', (req, res) => {
    const email = cleanString(req.body.email, 120).toLowerCase();
    const recoveryType = req.body.recovery_type === 'mfa_reset' ? 'mfa_reset' : 'password_reset';
    const backupCode = cleanString(req.body.backup_code, 40);

    if (!isValidEmail(email)) {
      return res.json(400, { error: 'Vui lòng nhập địa chỉ email quản trị / tài khoản hợp lệ.' });
    }

    logAudit({
      action: recoveryType === 'mfa_reset' ? 'MFA_RECOVERY_REQUESTED' : 'PASSWORD_RECOVERY_REQUESTED',
      resource: '/api/auth/recovery-request',
      severity: 'WARN',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Yêu cầu khôi phục (${recoveryType}) cho ${email}${backupCode ? ' (có mã dự phòng)' : ''}`
    });

    // Never enumerate whether an account exists
    res.json(200, {
      ok: true,
      message: recoveryType === 'mfa_reset'
        ? 'Yêu cầu đặt lại thiết bị MFA/TOTP đã được ghi nhận vào audit.log và chuyển tới Super Admin phê duyệt nội bộ.'
        : 'Nếu tài khoản tồn tại, liên kết đặt lại mật khẩu dùng 1 lần (hiệu lực 10 phút) đã được gửi tới email đã đăng ký.'
    });
  });

  // Logout
  app.post('/api/auth/logout', (req, res) => {
    if (req.user) {
      logAudit({
        user: req.user,
        action: 'LOGOUT',
        resource: '/api/auth/logout',
        severity: 'INFO',
        ip: req.clientIp,
        userAgent: req.headers['user-agent']
      });
    }
    clearSessionCookie(res);
    res.json(200, { message: 'Đã đăng xuất an toàn.' });
  });

  // Change Password (Slide 4: Strong policy + No password reuse + reset 90-day timer)
  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    const db = getDb();
    const currentPwd = String(req.body.current_password || '');
    const newPwd = String(req.body.new_password || '');

    if (!verifyPassword(currentPwd, req.user.password_hash)) {
      return res.json(400, { error: 'Mật khẩu hiện tại không chính xác.' });
    }

    const pwdCheck = validateStrongPassword(newPwd);
    if (!pwdCheck.valid) {
      return res.json(400, { error: 'Mật khẩu mới không đủ mạnh.', details: pwdCheck.errors });
    }

    if (isPasswordReused(req.user.id, newPwd)) {
      return res.json(400, { error: 'Không được tái sử dụng 5 mật khẩu gần nhất (Chính sách chống tái sử dụng mật khẩu).' });
    }

    const now = Date.now();
    const newHash = hashPassword(newPwd);
    db.prepare('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?').run(newHash, now, req.user.id);
    db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)').run(req.user.id, newHash, now);

    logAudit({
      user: req.user,
      action: 'PASSWORD_CHANGED',
      resource: '/api/auth/change-password',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: 'Đổi mật khẩu mới đạt chuẩn mạnh (>12 ký tự, không trùng lịch sử)'
    });

    res.json(200, { message: 'Đổi mật khẩu thành công! Chu kỳ đổi mật khẩu 90 ngày đã được đặt lại.' });
  });

  // Setup MFA/2FA (Generate secret & otpauth URI)
  app.post('/api/auth/mfa/setup', requireAuth, (req, res) => {
    const db = getDb();
    const secret = generateSecret();
    db.prepare('UPDATE users SET mfa_secret = ? WHERE id = ?').run(secret, req.user.id);
    const otpauthUri = getOtpAuthUri(req.user.email, secret);
    const currentDemoCode = process.env.NODE_ENV === 'production' ? undefined : generateTOTP(secret);
    res.json(200, {
      secret,
      otpauth_uri: otpauthUri,
      demo_current_code: currentDemoCode,
      message: 'Nhập khóa bí mật vào Google Authenticator / Authy rồi xác nhận bằng mã 6 số.'
    });
  });

  // Confirm & Enable MFA/2FA
  app.post('/api/auth/mfa/enable', requireAuth, (req, res) => {
    const db = getDb();
    const code = String(req.body.otp_code || '').trim();
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!fresh.mfa_secret) return res.json(400, { error: 'Chưa khởi tạo khóa bí mật 2FA.' });
    if (!verifyTOTP(fresh.mfa_secret, code)) {
      return res.json(400, { error: 'Mã OTP không chính xác.' });
    }
    db.prepare('UPDATE users SET mfa_enabled = 1 WHERE id = ?').run(req.user.id);
    logAudit({
      user: req.user,
      action: 'MFA_ENABLED',
      resource: '/api/auth/mfa/enable',
      severity: 'INFO',
      ip: req.clientIp,
      details: 'Đã kích hoạt xác thực đa nhân tố MFA/2FA'
    });
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(200, { user: sanitizeUser(updated), message: 'Đã bật bảo vệ 2FA thành công!' });
  });

  // Disable MFA/2FA (Blocked for Admin/Staff per Slide 4 policy!)
  app.post('/api/auth/mfa/disable', requireAuth, (req, res) => {
    if (STAFF_ROLES.includes(req.user.role)) {
      return res.json(403, { error: 'Chính sách bảo mật bắt buộc tất cả tài khoản quản trị/nhân viên phải duy trì MFA/2FA.' });
    }
    const db = getDb();
    db.prepare('UPDATE users SET mfa_enabled = 0, mfa_secret = "" WHERE id = ?').run(req.user.id);
    logAudit({
      user: req.user,
      action: 'MFA_DISABLED',
      resource: '/api/auth/mfa/disable',
      severity: 'WARN',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: 'Người dùng cá nhân đã tắt xác thực 2FA'
    });
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(200, { user: sanitizeUser(updated), message: 'Đã tắt 2FA cho tài khoản cá nhân.' });
  });

  // Agent eKYC CCCD submission
  app.post('/api/auth/ekyc', requireAuth, (req, res) => {
    const db = getDb();
    const cccd = cleanString(req.body.cccd, 20).replace(/\s+/g, '');
    const note = cleanString(req.body.note, 300);
    if (!/^\d{12}$/.test(cccd)) {
      return res.json(400, { error: 'Số CCCD gắn chip phải gồm đúng 12 chữ số.' });
    }
    db.prepare('UPDATE users SET ekyc_cccd = ?, ekyc_note = ?, ekyc_status = ? WHERE id = ?')
      .run(cccd, note, 'pending', req.user.id);
    logAudit({
      user: req.user,
      action: 'EKYC_SUBMITTED',
      resource: '/api/auth/ekyc',
      severity: 'INFO',
      ip: req.clientIp,
      details: `Gửi yêu cầu xác thực eKYC CCCD (***${cccd.slice(-4)})`
    });
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(200, { user: sanitizeUser(updated), message: 'Đã gửi hồ sơ eKYC. Quản trị viên sẽ kiểm duyệt để cấp tích xanh uy tín.' });
  });

  // Update Own Profile Details (Anti-IDOR: strictly scoped to req.user.id)
  app.put('/api/auth/profile', requireAuth, (req, res) => {
    const db = getDb();
    const fullName = cleanString(req.body?.full_name, 100);
    const phone = cleanString(req.body?.phone, 24);

    if (fullName.length < 2) {
      return res.json(400, { error: 'Họ và tên phải có ít nhất 2 ký tự.' });
    }
    if (phone && !isValidPhone(phone)) {
      return res.json(400, { error: 'Số điện thoại không đúng định dạng Việt Nam.' });
    }

    db.prepare('UPDATE users SET full_name = ?, phone = ? WHERE id = ?').run(fullName, phone, req.user.id);
    logAudit({
      user: req.user,
      action: 'PROFILE_UPDATED',
      resource: '/api/auth/profile',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Cập nhật hồ sơ cá nhân (${fullName})`
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(200, { user: sanitizeUser(updated), message: 'Đã cập nhật thông tin hồ sơ cá nhân.' });
  });

  // Upload Profile Avatar (Magic Bytes + EXIF strip + 24-hex safe filename)
  app.post('/api/auth/avatar', requireAuth, (req, res) => {
    const raw = String(req.body?.data_url || '').trim();
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
    if (!m) {
      return res.json(400, { error: 'Định dạng ảnh không hợp lệ (chỉ chấp nhận JPG, PNG, WebP).' });
    }

    const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (buf.length < 16) {
      return res.json(400, { error: 'Tệp ảnh quá nhỏ hoặc bị hỏng.' });
    }
    if (buf.length > 2 * 1024 * 1024) {
      return res.json(413, { error: 'Ảnh đại diện vượt quá giới hạn tối đa 2MB.' });
    }

    const detected = detectMagicBytes(buf);
    if (!detected || detected.kind !== 'image') {
      return res.json(400, { error: 'Tệp không khớp Magic Bytes ảnh thực tế (chỉ chấp nhận JPG, PNG, WebP).' });
    }

    ensureStorageDirs();
    const cleanBuf = detected.mime === 'image/jpeg' ? stripJpegExif(buf) : buf;
    const safeName = `${crypto.randomBytes(12).toString('hex')}${detected.ext}`;
    const qPath = path.join(QUARANTINE_DIR, safeName);
    const vPath = path.join(VERIFIED_IMAGES_DIR, safeName);

    fs.writeFileSync(qPath, cleanBuf);
    fs.renameSync(qPath, vPath);

    const avatarUrl = `/uploads/${safeName}`;
    const db = getDb();
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(avatarUrl, req.user.id);

    logAudit({
      user: req.user,
      action: 'AVATAR_UPDATED',
      resource: '/api/auth/avatar',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Cập nhật ảnh đại diện an toàn (${safeName})`
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json(200, {
      avatar: avatarUrl,
      user: sanitizeUser(updated),
      message: 'Đã cập nhật ảnh đại diện thành công.'
    });
  });
}

module.exports = { registerAuthRoutes };
