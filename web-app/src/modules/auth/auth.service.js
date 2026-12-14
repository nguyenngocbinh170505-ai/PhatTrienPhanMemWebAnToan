'use strict';

const crypto = require('node:crypto');
const { getDb, createNotification } = require('../../config/db');
const { getConfig } = require('../../config/env');
const authMiddleware = require('../../middlewares/auth.middleware');
const { cleanString } = require('../../middlewares/validate.middleware');
const totp = require('../../utils/totp');
const hash = require('../../utils/hash');
const { writeAuditEvent } = require('../../utils/logger');
const { sendPasswordResetEmail, sendPasswordChangedAlertEmail } = require('../../utils/mailer');
const { validateForgotPasswordInput, validateResetPasswordInput } = require('./auth.schema');

const NEUTRAL_FORGOT_MESSAGE = 'Nếu địa chỉ email hợp lệ, hướng dẫn đặt lại mật khẩu đã được gửi.';

function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  }
}

/**
 * Step 1-3 of OWASP Password Reset:
 * Generate CSPRNG raw token, store SHA-256 hash only, invalidate old tokens,
 * send link anchored to APP_URL asynchronously, return constant neutral response.
 */
async function requestPasswordReset({ email, ip = '127.0.0.1', userAgent = '' }) {
  const parsed = validateForgotPasswordInput({ email });
  if (!parsed.valid) {
    return { status: 400, body: { error: parsed.error, details: parsed.details } };
  }

  const normalizedEmail = parsed.data.email;
  const db = getDb();
  const cfg = getConfig();
  const now = Date.now();
  const ttlMinutes = cfg.resetTokenTtlMinutes;
  const user = db.prepare('SELECT id, email, full_name, role, is_active FROM users WHERE LOWER(email) = ? LIMIT 1').get(normalizedEmail);

  if (user && Number(user.is_active) === 1) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hash.sha256Hex(rawToken);
    const expiresAt = now + ttlMinutes * 60 * 1000;

    runInTransaction(db, () => {
      db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now, user.id);
      db.prepare(`
        INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used_at, created_at)
        VALUES (?, ?, ?, NULL, ?)
      `).run(user.id, tokenHash, expiresAt, now);
    });

    // Strict Anti-Host Header Injection: exclusively use configured APP_URL
    const resetUrl = `${cfg.appUrl}/reset-password?token=${rawToken}`;

    setImmediate(() => {
      sendPasswordResetEmail({
        to: user.email,
        fullName: user.full_name,
        resetUrl,
        ttlMinutes
      }).catch((err) => {
        console.error('[PasswordReset] Lỗi gửi email khôi phục:', err.message);
      });
    });

    writeAuditEvent({
      event: 'PASSWORD_RESET_REQUESTED',
      user,
      ip,
      userAgent,
      status: 'ISSUED',
      resource: '/api/auth/forgot-password',
      severity: 'INFO',
      details: {
        status: 'ISSUED',
        userAgent: cleanString(userAgent, 200),
        ttlMinutes
      }
    });
  } else {
    // Timing equalization + audit trail without enumerating unknown email in response
    hash.sha256Hex(crypto.randomBytes(32));
    writeAuditEvent({
      event: 'PASSWORD_RESET_REQUESTED',
      userId: null,
      actor: normalizedEmail,
      role: 'guest',
      ip,
      userAgent,
      status: 'IGNORED_UNKNOWN_EMAIL',
      resource: '/api/auth/forgot-password',
      severity: 'INFO',
      details: {
        status: 'IGNORED_UNKNOWN_EMAIL',
        userAgent: cleanString(userAgent, 200)
      }
    });
  }

  return {
    status: 200,
    body: {
      ok: true,
      message: NEUTRAL_FORGOT_MESSAGE
    }
  };
}

/**
 * Step 4-5 of OWASP Password Reset:
 * Verify SHA-256 token hash, enforce Admin 2FA TOTP (preserving 2FA config),
 * reject reused/weak passwords, Argon2id-hash & atomically revoke all prior sessions.
 */
async function executePasswordReset({ token, newPassword, totpCode, ip = '127.0.0.1', userAgent = '' }) {
  const validated = validateResetPasswordInput({ token, newPassword, totpCode });
  if (!validated.valid) {
    writeAuditEvent({
      event: 'PASSWORD_RESET_FAILED',
      ip,
      userAgent,
      status: 'VALIDATION_ERROR',
      resource: '/api/auth/reset-password',
      severity: 'WARN',
      details: {
        status: 'FAILED',
        reason: 'VALIDATION_ERROR',
        userAgent: cleanString(userAgent, 200)
      }
    });
    return { status: 400, body: { error: validated.error, details: validated.details } };
  }

  const db = getDb();
  const now = Date.now();
  const tokenHash = hash.sha256Hex(validated.data.token);

  const row = db.prepare(`
    SELECT t.id AS prt_id, t.expires_at AS prt_expires_at, t.used_at AS prt_used_at,
           u.*
    FROM password_reset_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ?
    LIMIT 1
  `).get(tokenHash);

  if (!row || Number(row.is_active) !== 1 || row.prt_used_at !== null || Number(row.prt_expires_at) <= now) {
    const reason = !row
      ? 'TOKEN_NOT_FOUND'
      : Number(row.is_active) !== 1
        ? 'USER_INACTIVE'
        : row.prt_used_at !== null
          ? 'TOKEN_ALREADY_USED'
          : 'TOKEN_EXPIRED';

    writeAuditEvent({
      event: 'PASSWORD_RESET_FAILED',
      user: row ? row : null,
      ip,
      userAgent,
      status: reason,
      resource: '/api/auth/reset-password',
      severity: 'WARN',
      details: {
        status: 'FAILED',
        reason,
        userAgent: cleanString(userAgent, 200)
      }
    });

    const msg = reason === 'TOKEN_ALREADY_USED'
      ? 'Liên kết đặt lại mật khẩu này đã được sử dụng và không còn hiệu lực.'
      : reason === 'TOKEN_EXPIRED'
        ? 'Liên kết đặt lại mật khẩu đã hết hạn. Vui lòng yêu cầu liên kết mới.'
        : 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.';

    return { status: 400, body: { error: msg } };
  }

  const isAdminWith2fa = String(row.role || '').toUpperCase() === 'ADMIN' && Boolean(row.mfa_enabled);
  if (isAdminWith2fa) {
    const code = validated.data.totpCode;
    if (!code || !row.mfa_secret || !totp.verifyTOTP(row.mfa_secret, code)) {
      writeAuditEvent({
        event: 'PASSWORD_RESET_FAILED',
        user: row,
        ip,
        userAgent,
        status: code ? 'ADMIN_2FA_INVALID' : 'ADMIN_2FA_REQUIRED',
        resource: '/api/auth/reset-password',
        severity: 'HIGH',
        details: {
          status: 'FAILED',
          reason: code ? 'ADMIN_2FA_INVALID' : 'ADMIN_2FA_REQUIRED',
          userAgent: cleanString(userAgent, 200)
        }
      });
      return {
        status: 403,
        body: {
          error: 'Tài khoản Quản trị (Admin) đã bật 2FA bắt buộc nhập đúng mã xác thực TOTP 6 chữ số (cấu hình 2FA vẫn được giữ nguyên).',
          mfa_required: true
        }
      };
    }
  }

  if (hash.verifyPassword(validated.data.newPassword, row.password_hash) || authMiddleware.isPasswordReused(row.id, validated.data.newPassword, row.password_hash)) {
    writeAuditEvent({
      event: 'PASSWORD_RESET_FAILED',
      user: row,
      ip,
      userAgent,
      status: 'PASSWORD_REUSED',
      resource: '/api/auth/reset-password',
      severity: 'WARN',
      details: {
        status: 'FAILED',
        reason: 'PASSWORD_REUSED',
        userAgent: cleanString(userAgent, 200)
      }
    });
    return {
      status: 400,
      body: { error: 'Mật khẩu mới không được trùng với mật khẩu hiện tại hoặc 5 mật khẩu gần nhất.' }
    };
  }

  const newHash = hash.hashPassword(validated.data.newPassword);

  try {
    runInTransaction(db, () => {
      const tokenRes = db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, row.prt_id);
      if (!tokenRes || tokenRes.changes !== 1) {
        const err = new Error('Liên kết đặt lại mật khẩu này đã được sử dụng.');
        err.code = 'TOKEN_REPLAYED';
        throw err;
      }

      // Preserve mfa_enabled and mfa_secret untouched; increment token_version to invalidate all prior sessions
      db.prepare(`
        UPDATE users
        SET password_hash = ?,
            password_changed_at = ?,
            failed_login_attempts = 0,
            locked_until = NULL,
            token_version = COALESCE(token_version, 0) + 1
        WHERE id = ?
      `).run(newHash, now, row.id);

      db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now, row.id);
      db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)').run(row.id, newHash, now);
    });
  } catch (err) {
    if (err.code === 'TOKEN_REPLAYED') {
      return { status: 400, body: { error: err.message } };
    }
    throw err;
  }

  const changedIso = new Date(now).toISOString();
  writeAuditEvent({
    event: 'PASSWORD_RESET_SUCCESS',
    user: row,
    ip,
    userAgent,
    status: 'SUCCESS',
    resource: '/api/auth/reset-password',
    severity: 'INFO',
    details: {
      status: 'SUCCESS',
      sessionsRevoked: true,
      mfaPreserved: Boolean(row.mfa_enabled),
      userAgent: cleanString(userAgent, 200)
    }
  });

  createNotification({
    userId: row.id,
    category: 'security_login',
    title: '🔐 Mật khẩu tài khoản vừa được đặt lại',
    body: `Mật khẩu được cập nhật thành công từ IP ${ip} lúc ${changedIso}. Toàn bộ phiên cũ đã được thu hồi.`,
    linkView: 'auth'
  });

  setImmediate(() => {
    sendPasswordChangedAlertEmail({
      to: row.email,
      fullName: row.full_name,
      ip,
      userAgent,
      timestamp: changedIso
    }).catch((err) => {
      console.error('[PasswordReset] Lỗi gửi email cảnh báo đổi mật khẩu:', err.message);
    });
  });

  return {
    status: 200,
    body: {
      ok: true,
      message: 'Đặt lại mật khẩu thành công! Toàn bộ phiên đăng nhập trước đó đã bị hủy. Vui lòng đăng nhập lại bằng mật khẩu mới.'
    }
  };
}

module.exports = {
  ...hash,
  ...totp,
  ...authMiddleware,
  NEUTRAL_FORGOT_MESSAGE,
  requestPasswordReset,
  executePasswordReset
};
