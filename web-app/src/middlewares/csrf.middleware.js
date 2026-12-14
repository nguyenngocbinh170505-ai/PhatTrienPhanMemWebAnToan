'use strict';

const crypto = require('node:crypto');
const { logSecurityEvent } = require('../utils/logger');

const CSRF_COOKIE = 'safeland_csrf';
const CSRF_HEADER = 'x-csrf-token';

function ensureCsrfCookie(req, res) {
  let token = req.cookies[CSRF_COOKIE];
  if (!token || token.length < 32) {
    token = crypto.randomBytes(24).toString('hex');
    res.setCookie(CSRF_COOKIE, token, {
      httpOnly: false, // readable by frontend JS for double-submit header
      sameSite: 'Strict',
      maxAge: 86400
    });
  }
  req.csrfToken = token;
  return token;
}

function csrfMiddleware(req, res, next) {
  ensureCsrfCookie(req, res);

  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }

  // Only enforce on /api/ mutations; allow login/register/security-incident/logout if no cookie yet?
  // No — frontend ALWAYS fetches CSRF token on boot or reads cookie. Still verify strictly when cookie exists!
  const cookieToken = req.cookies[CSRF_COOKIE];
  const headerToken = req.headers[CSRF_HEADER];

  // Exempt automated security self-test endpoint only if explicitly authenticated? No, test sends CSRF too.
  if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length ||
      !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(String(headerToken)))) {
    logSecurityEvent({
      eventType: 'CSRF_MISMATCH',
      severity: 'HIGH',
      ip: req.clientIp,
      method: req.method,
      path: req.pathname,
      ruleMatched: 'CSRF-DOUBLE-SUBMIT-001',
      payloadSample: headerToken ? 'Token không khớp' : 'Thiếu X-CSRF-Token header',
      actionTaken: 'BLOCKED_403'
    });
    return res.json(403, {
      error: 'Xác thực CSRF thất bại. Vui lòng tải lại trang hoặc đính kèm header X-CSRF-Token hợp lệ.',
      csrf_error: true
    });
  }

  next();
}

module.exports = { csrfMiddleware, ensureCsrfCookie, CSRF_COOKIE, CSRF_HEADER };
