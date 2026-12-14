'use strict';

const { logSecurityEvent } = require('../utils/logger');
const { maybeAutoBanIp } = require('./waf.middleware');

// Slide 5 & 7: Sliding-Window Anti-DDoS & Brute-force Rate Limiter
const buckets = new Map();

const TIERS = {
  auth: { windowMs: 60 * 1000, max: 20, label: 'RATE-AUTH-001' },
  api: { windowMs: 60 * 1000, max: 180, label: 'RATE-API-002' },
  global: { windowMs: 60 * 1000, max: 400, label: 'RATE-DDOS-003' }
};

const DEFAULT_BUCKET_TTL_MS = 16 * 60 * 1000;

function cleanupOldEntries() {
  const now = Date.now();
  for (const [k, timestamps] of buckets.entries()) {
    const filtered = timestamps.filter((t) => now - t < DEFAULT_BUCKET_TTL_MS);
    if (filtered.length === 0) buckets.delete(k);
    else buckets.set(k, filtered);
  }
}

const cleanupTimer = setInterval(cleanupOldEntries, 60 * 1000);
cleanupTimer.unref();

function resetRateBuckets(prefix = '') {
  if (!prefix) {
    buckets.clear();
    return;
  }
  for (const k of buckets.keys()) {
    if (k.startsWith(prefix)) buckets.delete(k);
  }
}

function checkRate(key, limit, windowMs) {
  const now = Date.now();
  const list = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  buckets.set(key, list);
  return {
    allowed: list.length <= limit,
    current: list.length,
    limit,
    remaining: Math.max(0, limit - list.length),
    resetSec: Math.ceil(windowMs / 1000)
  };
}

function rateLimitMiddleware(req, res, next) {
  // Skip static asset files from strict API throttling, still apply global ceiling
  const isApi = req.pathname.startsWith('/api/');
  const isAuth = req.pathname === '/api/auth/login' || req.pathname === '/api/auth/register' || req.pathname === '/api/auth/register/send-otp' || req.pathname === '/api/auth/verify-mfa';

  const tier = isAuth ? TIERS.auth : isApi ? TIERS.api : TIERS.global;
  const key = `${tier.label}:${req.clientIp}`;
  const result = checkRate(key, tier.max, tier.windowMs);

  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Policy', `${result.limit};w=${result.resetSec}`);

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.resetSec));
    logSecurityEvent({
      eventType: isAuth ? 'BRUTE_FORCE' : 'DDOS_RATE_LIMIT',
      severity: 'HIGH',
      ip: req.clientIp,
      method: req.method,
      path: req.pathname,
      ruleMatched: tier.label,
      payloadSample: `${result.current}/${result.limit} requests trong ${result.resetSec}s`,
      actionTaken: 'RATE_LIMITED_429'
    });
    maybeAutoBanIp(req.clientIp, isAuth ? 'BRUTE_FORCE' : 'DDOS_RATE_LIMIT');
    return res.json(429, {
      error: 'Quá nhiều yêu cầu trong thời gian ngắn (Anti-DDoS / Chống Brute-force). Vui lòng thử lại sau ít phút.',
      retry_after_seconds: result.resetSec,
      rule: tier.label
    });
  }

  next();
}

function getRateLimitStats() {
  return {
    activeTrackedKeys: buckets.size,
    tiers: TIERS
  };
}

/**
 * Dual sliding-window rate limit for forgot-password:
 * limits BOTH client IP and normalized target email address.
 */
function forgotPasswordRateLimit(req, res, next) {
  const max = Math.max(1, Number(process.env.FORGOT_PWD_RATE_MAX || 3));
  const windowMs = Math.max(1000, Number(process.env.FORGOT_PWD_RATE_WINDOW_MS || 15 * 60 * 1000));
  const ip = req.clientIp || '127.0.0.1';
  const rawEmail = req.body && req.body.email ? String(req.body.email).trim().toLowerCase() : '';

  const ipRes = checkRate(`forgot_ip:${ip}`, max, windowMs);
  const emailRes = rawEmail ? checkRate(`forgot_email:${rawEmail}`, max, windowMs) : { allowed: true, resetSec: ipRes.resetSec };

  res.setHeader('X-RateLimit-Limit', String(max));
  res.setHeader('X-RateLimit-Remaining', String(Math.min(ipRes.remaining, emailRes.remaining ?? ipRes.remaining)));

  if (!ipRes.allowed || !emailRes.allowed) {
    const retrySec = Math.max(ipRes.resetSec, emailRes.resetSec || 0);
    res.setHeader('Retry-After', String(retrySec));
    logSecurityEvent({
      eventType: 'BRUTE_FORCE',
      severity: 'HIGH',
      ip,
      method: req.method,
      path: req.pathname,
      ruleMatched: !ipRes.allowed ? 'RATE-FORGOT-IP' : 'RATE-FORGOT-EMAIL',
      payloadSample: `Vượt ngưỡng khôi phục mật khẩu (${max} lần/${Math.round(windowMs / 60000)} phút)`,
      actionTaken: 'RATE_LIMITED_429'
    });
    return res.json(429, {
      error: 'Bạn đã gửi quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau ít phút.',
      retry_after_seconds: retrySec
    });
  }
  next();
}

/**
 * Per-IP rate limit guarding token guessing on reset-password.
 */
function resetPasswordRateLimit(req, res, next) {
  const max = Math.max(1, Number(process.env.RESET_PWD_RATE_MAX || 10));
  const windowMs = Math.max(1000, Number(process.env.RESET_PWD_RATE_WINDOW_MS || 15 * 60 * 1000));
  const ip = req.clientIp || '127.0.0.1';
  const result = checkRate(`reset_ip:${ip}`, max, windowMs);

  res.setHeader('X-RateLimit-Limit', String(max));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.resetSec));
    logSecurityEvent({
      eventType: 'BRUTE_FORCE',
      severity: 'HIGH',
      ip,
      method: req.method,
      path: req.pathname,
      ruleMatched: 'RATE-RESET-TOKEN',
      payloadSample: `Thử dò token đặt lại mật khẩu (${result.current}/${max})`,
      actionTaken: 'RATE_LIMITED_429'
    });
    return res.json(429, {
      error: 'Quá nhiều lần thử xác minh mã đặt lại mật khẩu. Vui lòng thử lại sau.',
      retry_after_seconds: result.resetSec
    });
  }
  next();
}

module.exports = {
  rateLimitMiddleware,
  forgotPasswordRateLimit,
  resetPasswordRateLimit,
  resetRateBuckets,
  getRateLimitStats,
  checkRate
};
