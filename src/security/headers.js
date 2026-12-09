'use strict';

function securityHeadersMiddleware(req, res, next) {
  // Prevent MIME sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Clickjacking defense
  res.setHeader('X-Frame-Options', 'DENY');
  // Referrer privacy
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Limit browser features
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=()');
  // Cross-origin isolation helpers
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // Hide server fingerprint
  res.removeHeader('X-Powered-By');

  // Slide 2: HSTS (HTTP Strict Transport Security) when served over HTTPS or behind HTTPS proxy
  if (req.isSecure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }

  // Phase 1.1 & 1.2: Strict CSP Level 3 preventing XSS, CSS <style> Injection & Mixed Content
  const csp = [
    "default-src 'self'",
    "script-src 'self' https://unpkg.com",
    "script-src-attr 'none'",
    "style-src 'self' https://fonts.googleapis.com https://unpkg.com",
    "style-src-elem 'self' https://fonts.googleapis.com https://unpkg.com",
    "style-src-attr 'unsafe-inline'",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://unpkg.com",
    "media-src 'self' blob:",
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ];
  if (req.isSecure) {
    csp.push('upgrade-insecure-requests');
  }
  res.setHeader('Content-Security-Policy', csp.join('; '));

  next();
}

module.exports = { securityHeadersMiddleware };
