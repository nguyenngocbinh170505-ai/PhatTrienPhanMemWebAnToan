'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execSync } = require('node:child_process');
const { REPO_ROOT } = require('./env');

const CERT_DIR = path.join(REPO_ROOT, 'nginx', 'certs');
const KEY_PATH = path.join(CERT_DIR, 'server.key');
const CERT_PATH = path.join(CERT_DIR, 'server.crt');

function securityHeadersMiddleware(req, res, next) {
  const reqPath = String(req.url || '/').split('?')[0];
  const isSylvaHeroFrame =
    reqPath === '/landing-pages/inner-green-3d.html' ||
    reqPath === '/assets/landing-pages/inner-green-3d.html';
  const isStrictNoReferrerPath =
    reqPath === '/reset-password' ||
    reqPath === '/dat-lai-mat-khau' ||
    reqPath === '/quen-mat-khau' ||
    reqPath === '/forgot-password' ||
    reqPath.startsWith('/api/auth/reset-password');
  const hasRecaptchaKey = Boolean(String(process.env.RECAPTCHA_SITE_KEY || '').trim());

  // Prevent MIME sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Clickjacking defense (allow same-origin embed exclusively for the sandboxed SylvaHero frame)
  res.setHeader('X-Frame-Options', isSylvaHeroFrame ? 'SAMEORIGIN' : 'DENY');
  // Strict no-referrer on password reset views to avoid leaking tokens in Referer header
  res.setHeader('Referrer-Policy', isStrictNoReferrerPath ? 'no-referrer' : 'strict-origin-when-cross-origin');
  // Limit browser features
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=()');
  // Cross-origin isolation helpers
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // Hide server fingerprint
  res.removeHeader('X-Powered-By');

  // HSTS (HTTP Strict Transport Security) when served over HTTPS or behind HTTPS proxy
  if (req.isSecure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }

  // Strict CSP Level 3 preventing XSS, CSS <style> Injection & Mixed Content
  const scriptSrc = hasRecaptchaKey
    ? "script-src 'self' https://unpkg.com https://www.google.com https://www.gstatic.com"
    : "script-src 'self' https://unpkg.com";
  const frameSrc = hasRecaptchaKey
    ? "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://www.google.com https://recaptcha.google.com"
    : "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com";

  const csp = isSylvaHeroFrame
    ? [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "style-src-elem 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "style-src-attr 'unsafe-inline'",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'"
      ]
    : [
        "default-src 'self'",
        scriptSrc,
        "script-src-attr 'none'",
        "style-src 'self' https://fonts.googleapis.com https://unpkg.com",
        "style-src-elem 'self' https://fonts.googleapis.com https://unpkg.com",
        "style-src-attr 'unsafe-inline'",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://unpkg.com",
        "media-src 'self' blob:",
        frameSrc,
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

// Pure-Node ASN.1 DER Self-Signed X.509 v3 Certificate Generator (fallback when OpenSSL is absent)
function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}
function derInt(val) {
  let buf = Buffer.isBuffer(val) ? val : Buffer.from([val]);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
  return derTag(0x02, buf);
}
function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}
function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    const stack = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}
function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}
function derSeq(items) {
  return derTag(0x30, items);
}
function derSet(items) {
  return derTag(0x31, items);
}
function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const s =
    String(date.getUTCFullYear()).slice(-2) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return derTag(0x17, Buffer.from(s, 'ascii'));
}
function toPem(label, derBuf) {
  const b64 = derBuf.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

function generateCertPureNode() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const sha256RsaAlg = derSeq([derOid('1.2.840.113549.1.1.11'), derTag(0x05, Buffer.alloc(0))]);
  const rdn = (oid, val) => derSet([derSeq([derOid(oid), derUtf8(val)])]);
  const name = derSeq([
    rdn('2.5.4.6', 'VN'),
    rdn('2.5.4.10', 'BDS An Toan Real Estate'),
    rdn('2.5.4.3', 'localhost')
  ]);
  const now = new Date();
  const notBefore = new Date(now.getTime() - 60 * 1000);
  const notAfter = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  const serial = crypto.randomBytes(16);
  serial[0] &= 0x7f;
  const sanExt = derSeq([
    derOid('2.5.29.17'),
    derTag(0x04, derSeq([
      derTag(0x82, Buffer.from('localhost', 'ascii')),
      derTag(0x87, Buffer.from([127, 0, 0, 1]))
    ]))
  ]);
  const tbs = derSeq([
    derTag(0xa0, derInt(2)),
    derInt(serial),
    sha256RsaAlg,
    name,
    derSeq([derUtcTime(notBefore), derUtcTime(notAfter)]),
    name,
    publicKey,
    derTag(0xa3, derSeq([sanExt]))
  ]);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbs);
  const sig = signer.sign(privateKey);
  const certDer = derSeq([tbs, sha256RsaAlg, derBitString(sig)]);
  fs.writeFileSync(KEY_PATH, privateKey, { mode: 0o600 });
  fs.writeFileSync(CERT_PATH, toPem('CERTIFICATE', certDer), { mode: 0o644 });
}

function ensureSelfSignedCert() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  if (fs.existsSync(KEY_PATH) && fs.existsSync(CERT_PATH)) {
    return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: false };
  }
  try {
    execSync(
      `openssl req -x509 -newkey rsa:2048 -nodes -keyout "${KEY_PATH}" -out "${CERT_PATH}" -days 365 -subj "/C=VN/ST=HoChiMinh/L=HoChiMinh/O=BDSAnToan/CN=localhost"`,
      { stdio: 'ignore' }
    );
    return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: true };
  } catch {
    try {
      generateCertPureNode();
      return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: true };
    } catch {
      return { keyPath: null, certPath: null, generated: false };
    }
  }
}

module.exports = { securityHeadersMiddleware, ensureSelfSignedCert, CERT_DIR, KEY_PATH, CERT_PATH };
