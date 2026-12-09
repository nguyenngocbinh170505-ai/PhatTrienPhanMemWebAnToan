'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../db/database');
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
} = require('../security/auth');
const { generateSecret, generateTOTP, verifyTOTP, getOtpAuthUri } = require('../security/totp');
const { sendRegistrationOtpEmail, sendPasswordResetOtpEmail, isSmtpConfigured } = require('../security/mailer');
const { cleanString, isValidEmail, isValidPhone, validateStrongPassword } = require('../security/validator');
const { logAudit } = require('../security/siem');
const { ensureCsrfCookie } = require('../security/csrf');

const OTP_HMAC_KEY = process.env.SESSION_SECRET || 'SafeLandPro-OTP-HMAC-Key-2026';
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function hashEmailOtp(email, otp) {
  return crypto.createHmac('sha256', OTP_HMAC_KEY).update(`${email.toLowerCase()}:${otp}`).digest('hex');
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
    const confirmPassword = req.body.confirm_password;

    if (!isValidEmail(email)) return res.json(400, { error: 'Email không hợp lệ.' });
    if (fullName.length < 2) return res.json(400, { error: 'Vui lòng nhập họ tên đầy đủ.' });
    if (phone && !isValidPhone(phone)) return res.json(400, { error: 'Số điện thoại không đúng định dạng Việt Nam.' });
    if (confirmPassword !== undefined && password !== String(confirmPassword)) {
      return res.json(400, { error: 'Mật khẩu nhập lại không khớp. Vui lòng kiểm tra lại.' });
    }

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
    const confirmPassword = req.body.confirm_password;
    const otpCode = String(req.body.otp_code || '').trim();
    const role = req.body.role === 'agent' ? 'agent' : 'customer'; // Never allow self-registering admin/staff!

    if (!isValidEmail(email)) return res.json(400, { error: 'Email không hợp lệ.' });
    if (fullName.length < 2) return res.json(400, { error: 'Vui lòng nhập họ tên đầy đủ.' });
    if (phone && !isValidPhone(phone)) return res.json(400, { error: 'Số điện thoại không đúng định dạng Việt Nam.' });
    if (confirmPassword !== undefined && password !== String(confirmPassword)) {
      return res.json(400, { error: 'Mật khẩu nhập lại không khớp. Vui lòng kiểm tra lại.' });
    }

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

  // Login (with Brute-force Lockout + MFA/2FA challenge for enabled accounts)
  app.post('/api/auth/login', (req, res) => {
    const db = getDb();
    const email = cleanString(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');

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
      return res.json(401, { error: 'Email hoặc mật khẩu không chính xác.' });
    }

    if (!user.is_active) {
      return res.json(403, { error: 'Tài khoản đã bị vô hiệu hóa bởi quản trị viên.' });
    }

    if (user.locked_until && user.locked_until > Date.now()) {
      const waitMin = Math.ceil((user.locked_until - Date.now()) / 60000);
      return res.json(423, { error: `Tài khoản đang bị tạm khóa chống Brute-force. Thử lại sau ${waitMin} phút.` });
    }

    if (!verifyPassword(password, user.password_hash)) {
      const attempts = (user.failed_login_attempts || 0) + 1;
      const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : null;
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

      return res.json(401, {
        error: lockedUntil
          ? 'Nhập sai quá 5 lần. Tài khoản đã bị khóa tạm thời 15 phút để chống tấn công Brute-force.'
          : `Email hoặc mật khẩu không chính xác (lần sai ${attempts}/${MAX_FAILED_ATTEMPTS}).`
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
      // Provide current demo OTP ONLY in non-production educational mode so students/teachers can test MFA immediately without scanning QR!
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
        message: 'Tài khoản bật bảo vệ MFA/2FA. Vui lòng nhập mã TOTP 6 chữ số từ ứng dụng xác thực.'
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

    res.json(200, {
      user: sanitizeUser(user),
      password_expired: pwdExpired,
      message: pwdExpired
        ? 'Mật khẩu của bạn đã quá hạn 90 ngày. Vui lòng đổi mật khẩu mới để tiếp tục sử dụng hệ thống!'
        : 'Đăng nhập thành công!'
    });
  });

  // Verify MFA / 2FA TOTP step 2
  app.post('/api/auth/verify-mfa', (req, res) => {
    const db = getDb();
    const challengeToken = String(req.body.challenge_token || '');
    const otpCode = String(req.body.otp_code || '').trim();

    const decoded = verifyToken(challengeToken);
    if (!decoded || decoded.typ !== 'mfa_challenge') {
      return res.json(401, { error: 'Phiên xác thực 2FA đã hết hạn. Vui lòng đăng nhập lại.' });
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
      return res.json(401, { error: 'Mã xác thực 2FA (TOTP) không chính xác hoặc đã hết hạn.' });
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

    res.json(200, {
      user: sanitizeUser(user),
      password_expired: pwdExpired,
      message: pwdExpired
        ? 'Xác thực 2FA thành công! Mật khẩu của bạn đã quá hạn 90 ngày, vui lòng đổi mật khẩu mới ngay.'
        : 'Xác thực 2FA thành công!'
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

  // Forgot Password — Step 1: Send 6-digit OTP to registered Email
  app.post('/api/auth/forgot-password/send-otp', async (req, res) => {
    const db = getDb();
    const email = cleanString(req.body.email, 120).toLowerCase();
    if (!isValidEmail(email)) return res.json(400, { error: 'Vui lòng nhập địa chỉ email hợp lệ.' });

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) return res.json(404, { error: 'Không tìm thấy tài khoản nào đăng ký bằng email này.' });
    if (!user.is_active) return res.json(403, { error: 'Tài khoản này đang bị vô hiệu hóa. Vui lòng liên hệ quản trị viên.' });

    const now = Date.now();
    const latest = db.prepare(`
      SELECT * FROM email_otps WHERE email = ? AND purpose = 'reset_password' AND used = 0 ORDER BY created_at DESC LIMIT 1
    `).get(email);
    if (latest && latest.resend_after > now) {
      const waitSec = Math.ceil((latest.resend_after - now) / 1000);
      return res.json(429, { error: `Vui lòng chờ ${waitSec} giây trước khi gửi lại mã khôi phục.`, retry_after_seconds: waitSec });
    }

    db.prepare("UPDATE email_otps SET used = 1 WHERE email = ? AND purpose = 'reset_password' AND used = 0").run(email);

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashEmailOtp(email, otp);

    try {
      const mailRes = await sendPasswordResetOtpEmail({ to: email, fullName: user.full_name, otp });
      db.prepare(`
        INSERT INTO email_otps (email, purpose, otp_hash, attempts, used, expires_at, resend_after, created_at)
        VALUES (?, 'reset_password', ?, 0, 0, ?, ?, ?)
      `).run(email, otpHash, now + OTP_TTL_MS, now + OTP_COOLDOWN_MS, now);

      logAudit({
        user,
        action: 'PASSWORD_RESET_OTP_SENT',
        resource: '/api/auth/forgot-password/send-otp',
        severity: 'INFO',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: `Gửi mã OTP khôi phục mật khẩu tới ${email} (mode: ${mailRes.mode})`
      });

      res.json(200, {
        sent: true,
        delivery_mode: mailRes.mode,
        cooldown_seconds: Math.floor(OTP_COOLDOWN_MS / 1000),
        expires_minutes: Math.floor(OTP_TTL_MS / 60000),
        demo_email_otp: mailRes.demoOtp,
        message: mailRes.sent
          ? `Đã gửi mã OTP 6 chữ số đặt lại mật khẩu tới ${email}! Vui lòng kiểm tra hộp thư (kể cả mục Spam).`
          : `Đã tạo mã OTP đặt lại mật khẩu cho ${email} (môi trường cục bộ).`
      });
    } catch (err) {
      logAudit({
        user,
        action: 'PASSWORD_RESET_OTP_FAILED',
        resource: '/api/auth/forgot-password/send-otp',
        severity: 'HIGH',
        ip: req.clientIp,
        details: `Lỗi gửi OTP khôi phục mật khẩu tới ${email}: ${err.message}`
      });
      res.json(502, { error: `Không thể gửi email khôi phục: ${err.message}` });
    }
  });

  // Forgot Password — Step 2: Verify 6-digit OTP & Set New Strong Password
  app.post('/api/auth/forgot-password/reset', (req, res) => {
    const db = getDb();
    const email = cleanString(req.body.email, 120).toLowerCase();
    const otpCode = String(req.body.otp_code || '').trim();
    const newPassword = String(req.body.new_password || '');
    const confirmPassword = String(req.body.confirm_password || '');

    if (!isValidEmail(email)) return res.json(400, { error: 'Email không hợp lệ.' });
    if (!/^\d{6}$/.test(otpCode)) return res.json(400, { error: 'Vui lòng nhập đúng mã OTP 6 chữ số đã gửi về email.' });
    if (newPassword !== confirmPassword) return res.json(400, { error: 'Mật khẩu mới nhập lại không khớp.' });

    const pwdCheck = validateStrongPassword(newPassword);
    if (!pwdCheck.valid) {
      return res.json(400, {
        error: 'Mật khẩu mới chưa đạt chuẩn an toàn bảo mật.',
        details: pwdCheck.errors
      });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !user.is_active) return res.json(404, { error: 'Tài khoản không tồn tại hoặc đã bị khóa.' });

    const now = Date.now();
    const record = db.prepare(`
      SELECT * FROM email_otps WHERE email = ? AND purpose = 'reset_password' AND used = 0 ORDER BY created_at DESC LIMIT 1
    `).get(email);

    if (!record) return res.json(400, { error: 'Chưa có mã OTP khôi phục hợp lệ. Vui lòng bấm gửi mã trước.' });
    if (record.expires_at < now) {
      db.prepare('UPDATE email_otps SET used = 1 WHERE id = ?').run(record.id);
      return res.json(400, { error: 'Mã OTP đã hết hạn (5 phút). Vui lòng yêu cầu gửi mã mới.' });
    }
    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      db.prepare('UPDATE email_otps SET used = 1 WHERE id = ?').run(record.id);
      return res.json(429, { error: 'Nhập sai mã OTP quá 5 lần. Mã đã bị hủy, vui lòng gửi mã mới.' });
    }

    const expectedHash = hashEmailOtp(email, otpCode);
    const matched = crypto.timingSafeEqual(Buffer.from(record.otp_hash, 'hex'), Buffer.from(expectedHash, 'hex'));
    if (!matched) {
      db.prepare('UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?').run(record.id);
      const remain = OTP_MAX_ATTEMPTS - (record.attempts + 1);
      logAudit({
        user,
        action: 'PASSWORD_RESET_OTP_INVALID',
        resource: '/api/auth/forgot-password/reset',
        severity: 'WARN',
        ip: req.clientIp,
        details: `Sai mã OTP đặt lại mật khẩu cho ${email} (còn ${remain} lần thử)`
      });
      return res.json(400, { error: `Mã OTP không chính xác (còn ${Math.max(0, remain)} lần thử).` });
    }

    // Prevent reusing any of the last 5 passwords (Slide 4 policy)
    const history = db.prepare('SELECT password_hash FROM password_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 5').all(user.id);
    for (const h of history) {
      if (verifyPassword(newPassword, h.password_hash)) {
        return res.json(400, { error: 'Không được sử dụng lại 5 mật khẩu gần nhất. Hãy chọn mật khẩu mới khác.' });
      }
    }

    const newHash = hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ?, password_changed_at = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?')
      .run(newHash, now, user.id);
    db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)').run(user.id, newHash, now);
    db.prepare('UPDATE email_otps SET used = 1 WHERE id = ?').run(record.id);

    logAudit({
      user,
      action: 'PASSWORD_RESET_SUCCESS',
      resource: '/api/auth/forgot-password/reset',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Đặt lại mật khẩu thành công qua Email OTP cho ${email}`
    });

    res.json(200, { message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay bằng mật khẩu mới.' });
  });
}

module.exports = { registerAuthRoutes };
