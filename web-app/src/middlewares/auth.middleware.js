'use strict';

const crypto = require('node:crypto');
const { getDb } = require('../config/db');
const { logAudit } = require('../utils/logger');

// Session signing secret (persisted in env or generated per boot with stable fallback key for dev)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('SafeLandPro-2026-Secure-Key-' + __dirname).digest('hex');
const SESSION_COOKIE = 'safeland_session';
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const PASSWORD_MAX_AGE_DAYS = 90;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

// Slide 6: Least Privilege RBAC Permission Matrix
const ROLE_PERMISSIONS = {
  customer: [
    'properties:read',
    'wishlist:manage',
    'saved_search:manage',
    'leads:create',
    'reports:create',
    'profile:manage'
  ],
  agent: [
    'properties:read',
    'wishlist:manage',
    'saved_search:manage',
    'leads:create',
    'reports:create',
    'profile:manage',
    'agent:listings',
    'agent:leads',
    'agent:wallet',
    'agent:analytics',
    'agent:ekyc'
  ],
  moderator: [
    'properties:read',
    'profile:manage',
    'admin:panel',
    'admin:moderation',
    'admin:reports',
    'admin:master_data',
    'admin:ekyc_review',
    'admin:audit_read'
  ],
  accountant: [
    'properties:read',
    'profile:manage',
    'admin:panel',
    'admin:revenue',
    'admin:pricing',
    'admin:reconcile',
    'admin:audit_read'
  ],
  admin: [
    'properties:read',
    'wishlist:manage',
    'saved_search:manage',
    'leads:create',
    'reports:create',
    'profile:manage',
    'agent:listings',
    'agent:leads',
    'agent:wallet',
    'agent:analytics',
    'agent:ekyc',
    'admin:panel',
    'admin:moderation',
    'admin:reports',
    'admin:users',
    'admin:rbac',
    'admin:ekyc_review',
    'admin:master_data',
    'admin:revenue',
    'admin:pricing',
    'admin:reconcile',
    'admin:seo',
    'admin:security',
    'admin:backup',
    'admin:audit_read'
  ]
};

const STAFF_ROLES = ['admin', 'moderator', 'accountant'];

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function isPasswordReused(userId, newPassword) {
  const db = getDb();
  const rows = db.prepare('SELECT password_hash FROM password_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 5').all(userId);
  for (const r of rows) {
    if (verifyPassword(newPassword, r.password_hash)) return true;
  }
  return false;
}

function signToken(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.exp && data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function createSessionCookie(res, user) {
  const token = signToken({
    uid: user.id,
    role: user.role,
    email: user.email,
    typ: 'session',
    exp: Date.now() + SESSION_TTL_MS
  });
  res.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Strict',
    maxAge: Math.floor(SESSION_TTL_MS / 1000)
  });
  return token;
}

function clearSessionCookie(res) {
  res.setCookie(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'Strict',
    maxAge: 0
  });
}

function createMfaChallengeToken(userId) {
  return signToken({
    uid: userId,
    typ: 'mfa_challenge',
    exp: Date.now() + MFA_CHALLENGE_TTL_MS
  });
}

const PASSWORD_EXPIRY_EXEMPT_PATHS = new Set([
  '/api/auth/me',
  '/api/auth/logout',
  '/api/auth/change-password',
  '/api/auth/mfa/setup',
  '/api/auth/mfa/enable'
]);

function isPasswordExpired(user) {
  if (!user) return false;
  const days = Math.floor((Date.now() - (user.password_changed_at || user.created_at || Date.now())) / 86400000);
  return days >= PASSWORD_MAX_AGE_DAYS;
}

function isAccessReviewOverdue(user) {
  if (!user || !STAFF_ROLES.includes(user.role)) return false;
  if (!user.last_access_review_at) return true;
  return (Date.now() - user.last_access_review_at) >= PASSWORD_MAX_AGE_DAYS * 86400000;
}

function enforcePasswordNotExpired(req, res) {
  if (req.user && isPasswordExpired(req.user) && !PASSWORD_EXPIRY_EXEMPT_PATHS.has(req.pathname)) {
    logAudit({
      user: req.user,
      action: 'PASSWORD_EXPIRED_BLOCKED',
      resource: req.pathname,
      severity: 'WARN',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Chặn truy cập do mật khẩu đã quá hạn ${PASSWORD_MAX_AGE_DAYS} ngày`
    });
    res.json(403, {
      error: `Mật khẩu của bạn đã quá hạn ${PASSWORD_MAX_AGE_DAYS} ngày. Vui lòng đổi mật khẩu mới để tiếp tục sử dụng hệ thống.`,
      password_expired: true
    });
    return false;
  }
  return true;
}

function sanitizeUser(u) {
  if (!u) return null;
  const daysSincePwdChange = Math.floor((Date.now() - (u.password_changed_at || u.created_at)) / 86400000);
  return {
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    phone: u.phone,
    role: u.role,
    avatar: u.avatar || '',
    permissions: ROLE_PERMISSIONS[u.role] || [],
    wallet_balance: u.wallet_balance,
    membership_plan: u.membership_plan,
    ekyc_status: u.ekyc_status,
    ekyc_cccd: u.ekyc_cccd ? u.ekyc_cccd.replace(/^(\d{3})\d+(\d{3})$/, '$1******$2') : '',
    mfa_enabled: Boolean(u.mfa_enabled),
    is_active: Boolean(u.is_active),
    password_age_days: daysSincePwdChange,
    password_expiring_soon: daysSincePwdChange >= PASSWORD_MAX_AGE_DAYS - 10,
    password_expired: daysSincePwdChange >= PASSWORD_MAX_AGE_DAYS,
    last_access_review_at: u.last_access_review_at,
    access_review_overdue: isAccessReviewOverdue(u),
    created_at: u.created_at
  };
}

function loadUserMiddleware(req, res, next) {
  const token = req.cookies[SESSION_COOKIE];
  req.user = null;
  if (token) {
    const decoded = verifyToken(token);
    if (decoded && decoded.typ === 'session') {
      const db = getDb();
      const user = db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(decoded.uid);
      if (user) {
        req.user = user;
        req.userPermissions = ROLE_PERMISSIONS[user.role] || [];
      }
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.json(401, { error: 'Vui lòng đăng nhập để thực hiện thao tác này.' });
  }
  if (!enforcePasswordNotExpired(req, res)) return;
  next();
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.json(401, { error: 'Yêu cầu xác thực đăng nhập.' });
    }
    if (!enforcePasswordNotExpired(req, res)) return;
    const perms = ROLE_PERMISSIONS[req.user.role] || [];
    if (!perms.includes(permission)) {
      logAudit({
        user: req.user,
        action: 'RBAC_DENIED',
        resource: req.pathname,
        severity: 'WARN',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: `Thiếu quyền '${permission}' (Role hiện tại: ${req.user.role})`
      });
      return res.json(403, {
        error: `Từ chối truy cập (RBAC - Least Privilege): Vai trò '${req.user.role}' không có quyền '${permission}'.`
      });
    }
    next();
  };
}

function requireAnyPermission(permissions) {
  return (req, res, next) => {
    if (!req.user) {
      return res.json(401, { error: 'Yêu cầu xác thực đăng nhập.' });
    }
    if (!enforcePasswordNotExpired(req, res)) return;
    const perms = ROLE_PERMISSIONS[req.user.role] || [];
    if (!permissions.some((p) => perms.includes(p))) {
      logAudit({
        user: req.user,
        action: 'RBAC_DENIED',
        resource: req.pathname,
        severity: 'WARN',
        ip: req.clientIp,
        userAgent: req.headers['user-agent'],
        details: `Thiếu một trong các quyền [${permissions.join(', ')}] (Role hiện tại: ${req.user.role})`
      });
      return res.json(403, {
        error: `Từ chối truy cập (RBAC - Least Privilege): Vai trò '${req.user.role}' không có quyền truy cập tài nguyên này.`
      });
    }
    next();
  };
}

module.exports = {
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  SESSION_COOKIE,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_MS,
  PASSWORD_MAX_AGE_DAYS,
  hashPassword,
  verifyPassword,
  isPasswordReused,
  isPasswordExpired,
  isAccessReviewOverdue,
  signToken,
  verifyToken,
  createSessionCookie,
  clearSessionCookie,
  createMfaChallengeToken,
  sanitizeUser,
  loadUserMiddleware,
  requireAuth,
  requirePermission,
  requireAnyPermission
};
