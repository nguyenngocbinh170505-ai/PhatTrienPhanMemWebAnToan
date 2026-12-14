'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const WEBAPP_ROOT = path.resolve(__dirname, '..', '..');

let loaded = false;

function parseEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function loadEnv() {
  if (loaded) return getConfig();
  loaded = true;
  // Load web-app/.env first, then root .env fallback (existing OS env vars always win)
  parseEnvFile(path.join(WEBAPP_ROOT, '.env'));
  parseEnvFile(path.join(REPO_ROOT, '.env'));
  return getConfig();
}

function getConfig() {
  const port = Number(process.env.PORT || 3000);
  const httpsPort = Number(process.env.HTTPS_PORT || 3443);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`[Env] PORT không hợp lệ: ${process.env.PORT}`);
  }
  const rawTtl = Number(process.env.RESET_TOKEN_TTL_MINUTES || 15);
  const resetTokenTtlMinutes = Number.isFinite(rawTtl)
    ? Math.min(15, Math.max(5, Math.round(rawTtl)))
    : 15;
  const rawAppUrl = String(process.env.APP_URL || `http://localhost:${port}`).trim().replace(/\/+$/, '');

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port,
    httpsPort,
    forceHttps: process.env.FORCE_HTTPS === 'true',
    isCloudPaas: Boolean(process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.DISABLE_LOCAL_HTTPS === 'true'),
    allowedOrigins: String(process.env.CORS_ORIGINS || 'http://localhost:3000,https://localhost:3443')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    appUrl: rawAppUrl || `http://localhost:${port}`,
    resetTokenTtlMinutes,
    mailFrom: String(process.env.MAIL_FROM || process.env.SMTP_FROM || 'HTB LAND Security <no-reply@htbland.vn>').trim(),
    recaptchaSiteKey: String(process.env.RECAPTCHA_SITE_KEY || '').trim(),
    recaptchaSecretKey: String(process.env.RECAPTCHA_SECRET_KEY || '').trim(),
    repoRoot: REPO_ROOT,
    webappRoot: WEBAPP_ROOT
  };
}

module.exports = { loadEnv, getConfig, REPO_ROOT, WEBAPP_ROOT };
