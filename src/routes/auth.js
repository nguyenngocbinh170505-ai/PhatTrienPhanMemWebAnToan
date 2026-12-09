'use strict';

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
  STAFF_ROLES
} = require('../security/auth');
const { generateSecret, generateTOTP, verifyTOTP, getOtpAuthUri } = require('../security/totp');
const { cleanString, isValidEmail, isValidPhone, validateStrongPassword } = require('../security/validator');
const { logAudit } = require('../security/siem');
const { ensureCsrfCookie } = require('../security/csrf');

function registerAuthRoutes(app) {
  // Fetch CSRF token & current user session
  app.get('/api/auth/me', (req, res) => {
    const csrfToken = ensureCsrfCookie(req, res);
    res.json(200, {
      csrfToken,
      user: req.user ? sanitizeUser(req.user) : null,
      protocol: req.isSecure ? 'https' : 'http'
    });
  });

  // Register (Customer or Agent)
  app.post('/api/auth/register', (req, res) => {
    const db = getDb();
    const email = cleanString(req.body.email, 120).toLowerCase();
    const fullName = cleanString(req.body.full_name, 100);
    const phone = cleanString(req.body.phone, 20);
    const password = String(req.body.password || '');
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

    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) return res.json(409, { error: 'Email đã được đăng ký trên hệ thống.' });

    const now = Date.now();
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
      action: 'USER_REGISTER',
      resource: '/api/auth/register',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Đăng ký tài khoản mới với vai trò ${role}`
    });

    res.json(201, { user: sanitizeUser(newUser), message: 'Đăng ký tài khoản thành công!' });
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
    logAudit({
      user,
      action: 'LOGIN_SUCCESS',
      resource: '/api/auth/login',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: 'Đăng nhập thành công'
    });

    res.json(200, { user: sanitizeUser(user), message: 'Đăng nhập thành công!' });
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
    logAudit({
      user,
      action: 'LOGIN_MFA_SUCCESS',
      resource: '/api/auth/verify-mfa',
      severity: 'INFO',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: 'Xác thực 2FA TOTP thành công'
    });

    res.json(200, { user: sanitizeUser(user), message: 'Xác thực 2FA thành công!' });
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
}

module.exports = { registerAuthRoutes };
