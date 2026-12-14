'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_BLOCKED_IPS_FILE = path.join(REPO_ROOT, 'config', 'blocked-ips.json');

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed when .env is absent
}

function resolveBlockedIpsFile(customPath) {
  const raw = String(customPath || process.env.LOG_MONITOR_BLOCKED_IPS_FILE || '').trim();
  if (!raw) return DEFAULT_BLOCKED_IPS_FILE;
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

/**
 * Normalize an IP address string (strips ::ffff: IPv4-mapped IPv6 prefix).
 * @param {string} raw
 * @returns {string}
 */
function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.includes(',')) ip = ip.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

function parseBlockedEntries(filePath) {
  if (!fs.existsSync(filePath)) return { map: new Map(), mtimeMs: 0 };
  const stat = fs.statSync(filePath);
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return { map: new Map(), mtimeMs: stat.mtimeMs };

  const parsed = JSON.parse(raw);
  const map = new Map();
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' ? Object.values(parsed) : []);

  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') {
      const ip = normalizeIp(item);
      if (ip) map.set(ip, { ip, reason: 'Blocked IP' });
      continue;
    }
    const ip = normalizeIp(item.ip || item.ip_address);
    if (ip) map.set(ip, { ...item, ip });
  }

  return { map, mtimeMs: stat.mtimeMs };
}

function sendForbidden(res, payload) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(403).json(payload);
  }
  const body = JSON.stringify(payload);
  res.statusCode = 403;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

/**
 * Create an Express/Node HTTP IP blocker middleware backed by config/blocked-ips.json.
 * Auto-reloads via fs.watch + fast mtimeMs fallback check whenever the JSON file changes.
 * @param {{ filePath?: string, trustProxy?: boolean }} [options]
 */
function createIpBlocker(options = {}) {
  const filePath = resolveBlockedIpsFile(options.filePath);
  const trustProxy = options.trustProxy !== undefined
    ? Boolean(options.trustProxy)
    : process.env.TRUST_PROXY === 'true';

  let blockedMap = new Map();
  let lastMtimeMs = -1;
  let watcher = null;
  let watcherInitialized = false;

  function reload(force = false) {
    try {
      if (!fs.existsSync(filePath)) {
        blockedMap = new Map();
        lastMtimeMs = 0;
        return;
      }
      const stat = fs.statSync(filePath);
      if (!force && stat.mtimeMs === lastMtimeMs) return;
      const loaded = parseBlockedEntries(filePath);
      blockedMap = loaded.map;
      lastMtimeMs = loaded.mtimeMs;
    } catch (_) {
      // Retain last known-good blocklist if file is mid-write
    }
  }

  function ensureWatcher() {
    if (watcherInitialized) return;
    watcherInitialized = true;
    try {
      const watchDir = path.dirname(filePath);
      const targetName = path.basename(filePath);
      if (!fs.existsSync(watchDir)) return;
      watcher = fs.watch(watchDir, (_eventType, filename) => {
        if (!filename || String(filename) === targetName) {
          reload(true);
        }
      });
      if (typeof watcher.unref === 'function') watcher.unref();
    } catch (_) {
      // Fallback mtimeMs check on request remains active
    }
  }

  reload(true);
  ensureWatcher();

  function middleware(req, res, next) {
    reload(false);

    const rawIp = trustProxy
      ? (req.headers?.['x-forwarded-for'] || req.clientIp || req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress)
      : (req.clientIp || req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress);
    const clientIp = normalizeIp(rawIp);

    const entry = clientIp ? blockedMap.get(clientIp) : null;
    if (entry) {
      const expiresMs = entry.expiresAt ? Date.parse(entry.expiresAt) : Infinity;
      if (!Number.isFinite(expiresMs) || expiresMs > Date.now()) {
        return sendForbidden(res, {
          error: '403 Forbidden — Địa chỉ IP của bạn đã bị chặn do phát hiện hành vi tấn công.',
          code: 'IP_BLOCKED',
          ip: clientIp,
          reason: entry.reason || 'Security rule violation',
          blockedAt: entry.blockedAt || null,
          expiresAt: entry.expiresAt || null
        });
      }
      blockedMap.delete(clientIp);
    }

    if (typeof next === 'function') return next();
  }

  middleware.reload = () => reload(true);
  middleware.getBlockedCount = () => blockedMap.size;
  middleware.close = () => {
    if (watcher) {
      try { watcher.close(); } catch (_) {}
      watcher = null;
    }
  };

  return middleware;
}

let defaultInstance = null;
function ipBlocker(req, res, next) {
  if (!defaultInstance) defaultInstance = createIpBlocker();
  return defaultInstance(req, res, next);
}

module.exports = {
  createIpBlocker,
  ipBlocker,
  normalizeIp,
  DEFAULT_BLOCKED_IPS_FILE
};
