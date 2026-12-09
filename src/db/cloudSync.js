'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const https = require('node:https');
const { URL } = require('node:url');
const { loadEnv } = require('../security/env');

loadEnv();

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'safeland.db');
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');

let syncTimer = null;
let syncInFlight = false;
let syncQueuedAgain = false;

function getSyncConfig() {
  loadEnv();
  if (process.env.DISABLE_DB_SYNC === '1' || process.env.DISABLE_SMTP === '1') {
    return { enabled: false, url: '', secret: '' };
  }
  const explicitUrl = (process.env.DB_SYNC_URL || '').trim();
  const sharedUrl = process.env.DB_SYNC_ENABLED === '1' ? (process.env.MAIL_WEBHOOK_URL || '').trim() : '';
  const url = explicitUrl || sharedUrl;
  const secret = (process.env.DB_SYNC_SECRET || process.env.SESSION_SECRET || 'htbland-persistent-sync-2026').trim();
  return { enabled: Boolean(url), url, secret };
}

function deriveAesKey(secret) {
  return crypto.createHash('sha256').update(String(secret || 'htbland-persistent-sync-2026'), 'utf8').digest();
}

function encryptDbBuffer(rawSqliteBuf, secret) {
  if (!Buffer.isBuffer(rawSqliteBuf) || rawSqliteBuf.length < 16 || !rawSqliteBuf.subarray(0, 16).equals(SQLITE_MAGIC)) {
    throw new Error('Dữ liệu SQLite không hợp lệ để mã hóa đồng bộ.');
  }
  const gz = zlib.gzipSync(rawSqliteBuf, { level: 6 });
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(gz), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Format: [4B magic "HTB1"][12B iv][16B authTag][ciphertext]
  const packed = Buffer.concat([Buffer.from('HTB1', 'ascii'), iv, tag, enc]);
  return packed.toString('base64');
}

function decryptDbBuffer(b64Payload, secret) {
  const packed = Buffer.from(String(b64Payload || '').trim(), 'base64');
  if (packed.length < 40 || packed.subarray(0, 4).toString('ascii') !== 'HTB1') {
    throw new Error('Gói sao lưu đồng bộ không đúng định dạng HTB1.');
  }
  const iv = packed.subarray(4, 16);
  const tag = packed.subarray(16, 32);
  const enc = packed.subarray(32);
  const key = deriveAesKey(secret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const gz = Buffer.concat([decipher.update(enc), decipher.final()]);
  const raw = zlib.gunzipSync(gz);
  if (raw.length < 16 || !raw.subarray(0, 16).equals(SQLITE_MAGIC)) {
    throw new Error('Tệp giải mã không phải cơ sở dữ liệu SQLite hợp lệ.');
  }
  return raw;
}

function postJsonFollowRedirects(urlString, body, { timeoutMs = 18000, maxRedirects = 4, method = 'POST' } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlString);
    const payload = method === 'GET' ? null : JSON.stringify(body);
    const headers = {};
    if (payload !== null) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = https.request({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method,
      family: 4,
      headers,
      timeout: timeoutMs
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
        res.resume();
        const nextUrl = new URL(res.headers.location, urlString).toString();
        const nextMethod = [301, 302, 303].includes(res.statusCode) ? 'GET' : method;
        postJsonFollowRedirects(nextUrl, body, { timeoutMs, maxRedirects: maxRedirects - 1, method: nextMethod })
          .then(resolve, reject);
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Cloud DB Sync timeout')));
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

// Pull encrypted DB snapshot from Google Drive on boot (before opening SQLite!)
async function pullCloudDbIfEnabled() {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return { restored: false, reason: 'disabled' };

  try {
    const authToken = crypto.createHash('sha256').update(`sync-auth:${cfg.secret}`).digest('hex').slice(0, 32);
    const res = await postJsonFollowRedirects(cfg.url, {
      action: 'load_db',
      sync_token: authToken
    }, { timeoutMs: 15000 });

    if (res.status >= 200 && res.status < 300 && res.json && res.json.ok === true) {
      if (!res.json.found || !res.json.payload) {
        console.log('[HTB Land CloudSync] Chưa có bản lưu trên Google Drive — sẽ khởi tạo mới và tự động đồng bộ.');
        return { restored: false, reason: 'not_found' };
      }
      const rawBuf = decryptDbBuffer(res.json.payload, cfg.secret);
      fs.mkdirSync(DATA_DIR, { recursive: true });
      for (const ext of ['-wal', '-shm']) {
        const sidecar = DB_PATH + ext;
        if (fs.existsSync(sidecar)) {
          try { fs.unlinkSync(sidecar); } catch {}
        }
      }
      const tmpPath = DB_PATH + '.cloudtmp';
      fs.writeFileSync(tmpPath, rawBuf);
      fs.renameSync(tmpPath, DB_PATH);
      console.log(`[HTB Land CloudSync] ✓ Đã khôi phục toàn bộ dữ liệu bền vững từ Google Drive (${Math.round(rawBuf.length / 1024)} KB, AES-256-GCM).`);
      return { restored: true, bytes: rawBuf.length };
    }
    console.warn(`[HTB Land CloudSync] Không thể tải bản lưu (HTTP ${res.status}): ${(res.text || '').slice(0, 120)}`);
    return { restored: false, reason: 'http_error' };
  } catch (err) {
    console.warn('[HTB Land CloudSync] Khôi phục khi khởi động thất bại (dùng DB cục bộ):', err.message);
    return { restored: false, reason: err.message };
  }
}

async function pushCloudDbNow() {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return { synced: false, reason: 'disabled' };
  if (syncInFlight) {
    syncQueuedAgain = true;
    return { synced: false, reason: 'queued' };
  }
  syncInFlight = true;
  try {
    const { getDb } = require('./database');
    const db = getDb();
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
    if (!fs.existsSync(DB_PATH)) return { synced: false, reason: 'no_db' };

    const rawBuf = fs.readFileSync(DB_PATH);
    const encryptedB64 = encryptDbBuffer(rawBuf, cfg.secret);
    const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
    const authToken = crypto.createHash('sha256').update(`sync-auth:${cfg.secret}`).digest('hex').slice(0, 32);

    const res = await postJsonFollowRedirects(cfg.url, {
      action: 'save_db',
      sync_token: authToken,
      payload: encryptedB64,
      sha256,
      updated_at: new Date().toISOString()
    }, { timeoutMs: 20000 });

    if (res.status >= 200 && res.status < 300 && res.json && res.json.ok === true) {
      console.log(`[HTB Land CloudSync] ✓ Đã đồng bộ lưu dữ liệu lên Google Drive (${Math.round(encryptedB64.length / 1024)} KB mã hóa AES-256-GCM).`);
      return { synced: true, bytes: encryptedB64.length, sha256 };
    }
    console.warn(`[HTB Land CloudSync] Lỗi lưu lên Drive (HTTP ${res.status}): ${(res.text || '').slice(0, 120)}`);
    return { synced: false, reason: 'remote_error' };
  } catch (err) {
    console.warn('[HTB Land CloudSync] Lỗi đồng bộ lưu:', err.message);
    return { synced: false, reason: err.message };
  } finally {
    syncInFlight = false;
    if (syncQueuedAgain) {
      syncQueuedAgain = false;
      scheduleCloudDbPush(1500);
    }
  }
}

function scheduleCloudDbPush(delayMs = 2500) {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    pushCloudDbNow();
  }, delayMs);
  if (typeof syncTimer.unref === 'function') syncTimer.unref();
}

module.exports = {
  getSyncConfig,
  encryptDbBuffer,
  decryptDbBuffer,
  pullCloudDbIfEnabled,
  pushCloudDbNow,
  scheduleCloudDbPush
};
