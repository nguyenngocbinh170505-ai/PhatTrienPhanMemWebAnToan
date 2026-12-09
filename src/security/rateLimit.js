'use strict';

const { logSecurityEvent } = require('./siem');
const { maybeAutoBanIp } = require('./waf');

// Slide 5 & 7: Sliding-Window Anti-DDoS & Brute-force Rate Limiter
const buckets = new Map();

const TIERS = {
  auth: { windowMs: 60 * 1000, max: 20, label: 'RATE-AUTH-001' },
  api: { windowMs: 60 * 1000, max: 180, label: 'RATE-API-002' },
  global: { windowMs: 60 * 1000, max: 400, label: 'RATE-DDOS-003' }
};

function cleanupOldEntries() {
  const now = Date.now();
  for (const [k, timestamps] of buckets.entries()) {
    const filtered = timestamps.filter((t) => now - t < 120 * 1000);
    if (filtered.length === 0) buckets.delete(k);
    else buckets.set(k, filtered);
  }
}

const cleanupTimer = setInterval(cleanupOldEntries, 60 * 1000);
cleanupTimer.unref();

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
  const isAuth = req.pathname === '/api/auth/login'
    || req.pathname === '/api/auth/register'
    || req.pathname === '/api/auth/register/send-otp'
    || req.pathname === '/api/auth/verify-mfa'
    || req.pathname === '/api/auth/forgot-password/send-otp'
    || req.pathname === '/api/auth/forgot-password/reset';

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

function resetRateLimits() {
  buckets.clear();
}

module.exports = { rateLimitMiddleware, getRateLimitStats, checkRate, resetRateLimits };
