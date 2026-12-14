'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH, closeDatabase, reopenDatabase, getDb } = require('../config/db');
const { logAudit } = require('./logger');

const { REPO_ROOT } = require('../config/env');
const BACKUP_DIR = path.join(REPO_ROOT, 'backups');
const MANIFEST_PATH = path.join(BACKUP_DIR, 'manifest.json');

// Grandfather-Father-Son (GFS) Retention Policy: daily / weekly / monthly / manual
const GFS_RETENTION = {
  daily: 7,
  weekly: 4,
  monthly: 12,
  manual: 10
};

function getSecondaryBackupDir() {
  return process.env.BACKUP_SECONDARY_DIR
    ? path.resolve(process.env.BACKUP_SECONDARY_DIR)
    : path.join(BACKUP_DIR, 'replica');
}

function ensureBackupDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.mkdirSync(getSecondaryBackupDir(), { recursive: true });
  fs.mkdirSync(path.join(BACKUP_DIR, 'daily'), { recursive: true });
  fs.mkdirSync(path.join(BACKUP_DIR, 'weekly'), { recursive: true });
  if (!fs.existsSync(MANIFEST_PATH)) {
    fs.writeFileSync(
      MANIFEST_PATH,
      JSON.stringify({
        schedule: 'daily/weekly/monthly (GFS)',
        retentionPolicy: GFS_RETENTION,
        multiLocationReady: true,
        secondaryDir: getSecondaryBackupDir(),
        backups: []
      }, null, 2),
      'utf8'
    );
  }
}

function readManifest() {
  ensureBackupDir();
  try {
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    parsed.schedule = 'daily/weekly/monthly (GFS)';
    parsed.retentionPolicy = GFS_RETENTION;
    parsed.multiLocationReady = true;
    parsed.secondaryDir = getSecondaryBackupDir();
    parsed.backups = Array.isArray(parsed.backups) ? parsed.backups : [];
    return parsed;
  } catch {
    return {
      schedule: 'daily/weekly/monthly (GFS)',
      retentionPolicy: GFS_RETENTION,
      multiLocationReady: true,
      secondaryDir: getSecondaryBackupDir(),
      backups: []
    };
  }
}

function writeManifest(manifest) {
  ensureBackupDir();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function classifyBackupTier(trigger, dateObj = new Date()) {
  if (trigger === 'daily' || trigger === 'weekly' || trigger === 'monthly') return trigger;
  if (trigger === 'manual' || trigger === 'cli-manual' || trigger === 'pre-restore') return 'manual';
  if (dateObj.getUTCDate() === 1) return 'monthly';
  if (dateObj.getUTCDay() === 0) return 'weekly';
  return 'daily';
}

function encryptBackupAes256Gcm(srcPath, destPath, keyMaterial) {
  const key = crypto.createHash('sha256').update(String(keyMaterial)).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = fs.readFileSync(srcPath);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Format: [12-byte IV][16-byte AuthTag][Ciphertext]
  fs.writeFileSync(destPath, Buffer.concat([iv, authTag, encrypted]));
  return sha256File(destPath);
}

function decryptBackupAes256Gcm(encPath, destPath, keyMaterial) {
  const raw = fs.readFileSync(encPath);
  if (raw.length <= 28) throw new Error('Tệp sao lưu mã hóa không hợp lệ.');
  const key = crypto.createHash('sha256').update(String(keyMaterial)).digest();
  const iv = raw.subarray(0, 12);
  const authTag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  fs.writeFileSync(destPath, plaintext);
  return sha256File(destPath);
}

async function syncBackupToCloud(backupId, actor = null, ip = '127.0.0.1') {
  const uploadBase = process.env.BACKUP_CLOUD_UPLOAD_URL;
  if (!uploadBase || !/^https?:\/\//i.test(uploadBase)) {
    return { ok: false, configured: false, error: 'Chưa cấu hình BACKUP_CLOUD_UPLOAD_URL trong biến môi trường (.env).' };
  }

  const manifest = readManifest();
  const entry = manifest.backups.find((b) => b.id === backupId);
  if (!entry) return { ok: false, configured: true, error: 'Không tìm thấy bản sao lưu.' };

  const secFp = path.join(getSecondaryBackupDir(), entry.mirrorFilename || entry.filename);
  const uploadPath = fs.existsSync(secFp) ? secFp : path.join(BACKUP_DIR, entry.filename);
  if (!fs.existsSync(uploadPath)) {
    return { ok: false, configured: true, error: 'Tệp sao lưu không tồn tại trên ổ đĩa.' };
  }

  const uploadName = path.basename(uploadPath);
  const targetUrl = uploadBase.includes('{filename}')
    ? uploadBase.replace('{filename}', encodeURIComponent(uploadName))
    : `${uploadBase.replace(/\/+$/, '')}/${encodeURIComponent(uploadName)}`;

  const method = (process.env.BACKUP_CLOUD_UPLOAD_METHOD || 'PUT').toUpperCase();
  const headers = {
    'Content-Type': 'application/octet-stream',
    'X-Backup-Filename': uploadName,
    'X-Backup-Tier': entry.tier || 'manual',
    'X-Backup-SHA256': entry.mirrorSha256 || entry.sha256,
    'X-Backup-Encrypted': entry.encryptedMirror ? 'aes-256-gcm' : 'none'
  };
  if (process.env.BACKUP_CLOUD_AUTH_TOKEN) {
    headers.Authorization = `Bearer ${process.env.BACKUP_CLOUD_AUTH_TOKEN}`;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const body = fs.readFileSync(uploadPath);
    const resp = await fetch(targetUrl, { method, headers, body, signal: controller.signal });
    clearTimeout(timer);

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    entry.cloudSynced = true;
    entry.cloudSyncedAt = Date.now();
    entry.cloudUploadStatus = `ok_${resp.status}`;
    writeManifest(manifest);

    logAudit({
      user: actor,
      action: 'BACKUP_CLOUD_SYNCED',
      resource: `/backups/${uploadName}`,
      severity: 'INFO',
      ip,
      details: `Đồng bộ bản sao lưu lên Cloud Object Storage thành công (${method} HTTP ${resp.status}, encrypted=${entry.encryptedMirror})`
    });

    return { ok: true, configured: true, status: resp.status, filename: uploadName, encrypted: entry.encryptedMirror };
  } catch (err) {
    logAudit({
      user: actor,
      action: 'BACKUP_CLOUD_SYNC_FAILED',
      resource: `/backups/${uploadName}`,
      severity: 'HIGH',
      ip,
      details: `Lỗi đồng bộ Cloud Backup: ${err.message}`
    });
    return { ok: false, configured: true, error: `Đồng bộ Cloud thất bại: ${err.message}` };
  }
}

function enforceGfsRetention(manifest) {
  const secDir = getSecondaryBackupDir();
  const kept = [];
  const counts = { daily: 0, weekly: 0, monthly: 0, manual: 0 };

  for (const b of manifest.backups) {
    const tier = GFS_RETENTION[b.tier] ? b.tier : 'manual';
    const maxForTier = GFS_RETENTION[tier];
    if (counts[tier] < maxForTier) {
      counts[tier] += 1;
      kept.push(b);
    } else {
      const fp = path.join(BACKUP_DIR, b.filename);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      const secFp = path.join(secDir, b.mirrorFilename || b.filename);
      if (fs.existsSync(secFp)) fs.unlinkSync(secFp);
    }
  }
  manifest.backups = kept;
}

function createBackup(trigger = 'manual', actor = null, ip = '127.0.0.1') {
  ensureBackupDir();
  // Checkpoint WAL so the main .db file has all committed transactions
  try {
    getDb().exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch (_) {}

  const now = new Date();
  const tier = classifyBackupTier(trigger, now);
  const ts = now.toISOString().replace(/[:.]/g, '-');
  const filename = `safeland-backup-${tier}-${trigger}-${ts}.db`;
  const destPath = path.join(BACKUP_DIR, filename);
  fs.copyFileSync(DB_PATH, destPath);

  const stat = fs.statSync(destPath);
  const checksum = sha256File(destPath);

  // Multi-location replication: copy (or AES-256-GCM encrypt if BACKUP_ENCRYPTION_KEY is set) to secondary mirror
  const secDir = getSecondaryBackupDir();
  const encKey = process.env.BACKUP_ENCRYPTION_KEY || '';
  let mirrorFilename = filename;
  let mirrorSha256 = checksum;
  let encryptedMirror = false;
  if (encKey) {
    mirrorFilename = `${filename}.enc`;
    mirrorSha256 = encryptBackupAes256Gcm(destPath, path.join(secDir, mirrorFilename), encKey);
    encryptedMirror = true;
  } else {
    fs.copyFileSync(destPath, path.join(secDir, mirrorFilename));
  }

  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    filename,
    mirrorFilename,
    tier,
    trigger,
    sizeBytes: stat.size,
    sha256: checksum,
    mirrorSha256,
    encryptedMirror,
    storageTargets: [
      'Local Disk (./backups)',
      encryptedMirror ? `Encrypted Mirror AES-256-GCM (${path.basename(secDir)})` : `Secondary Mirror (${path.basename(secDir)})`,
      'Offline Download Ready (SHA-256)'
    ],
    verified: true,
    cloudSynced: false,
    cloudSyncedAt: null,
    restoreDrillOk: null,
    lastRestoreDrillAt: null,
    createdAt: Date.now()
  };

  const manifest = readManifest();
  manifest.backups.unshift(entry);
  enforceGfsRetention(manifest);
  writeManifest(manifest);

  // Asynchronous off-site cloud sync when BACKUP_CLOUD_UPLOAD_URL is configured
  if (process.env.BACKUP_CLOUD_UPLOAD_URL) {
    syncBackupToCloud(entry.id, actor, ip).catch(() => {});
  }

  logAudit({
    user: actor,
    action: 'BACKUP_CREATED',
    resource: `/backups/${filename}`,
    severity: 'INFO',
    ip,
    details: `Tạo bản sao lưu GFS [${tier.toUpperCase()}/${trigger}] + nhân bản đa nơi thành công. SHA-256: ${checksum.slice(0, 16)}... (${stat.size} bytes)`
  });

  return entry;
}

function listBackups() {
  const manifest = readManifest();
  const secDir = getSecondaryBackupDir();
  return manifest.backups.map((b) => {
    const fp = path.join(BACKUP_DIR, b.filename);
    const secFp = path.join(secDir, b.mirrorFilename || b.filename);
    return {
      ...b,
      tier: b.tier || 'manual',
      exists: fs.existsSync(fp),
      mirrorExists: fs.existsSync(secFp)
    };
  });
}

function getBackupPolicySummary() {
  const list = listBackups();
  const tierCounts = { daily: 0, weekly: 0, monthly: 0, manual: 0 };
  for (const b of list) {
    if (tierCounts[b.tier] !== undefined) tierCounts[b.tier] += 1;
    else tierCounts.manual += 1;
  }
  return {
    schedule: 'daily / weekly / monthly (GFS)',
    retentionPolicy: GFS_RETENTION,
    tierCounts,
    secondaryMirrorDir: getSecondaryBackupDir(),
    encryptionEnabled: Boolean(process.env.BACKUP_ENCRYPTION_KEY),
    cloudSyncConfigured: Boolean(process.env.BACKUP_CLOUD_UPLOAD_URL),
    totalBackups: list.length
  };
}

function verifyBackupIntegrity(backupId, actor = null, ip = '127.0.0.1') {
  const manifest = readManifest();
  const entry = manifest.backups.find((b) => b.id === backupId);
  if (!entry) return { ok: false, error: 'Không tìm thấy bản sao lưu.' };
  const fp = path.join(BACKUP_DIR, entry.filename);
  if (!fs.existsSync(fp)) return { ok: false, error: 'Tệp sao lưu không tồn tại trên ổ đĩa.' };

  const currentHash = sha256File(fp);
  const intact = currentHash === entry.sha256;

  // Also check secondary mirror if recorded
  const secFp = path.join(getSecondaryBackupDir(), entry.mirrorFilename || entry.filename);
  const mirrorExists = fs.existsSync(secFp);
  const mirrorIntact = mirrorExists
    ? sha256File(secFp) === (entry.mirrorSha256 || entry.sha256)
    : false;

  entry.verified = intact;
  entry.lastVerifiedAt = Date.now();
  writeManifest(manifest);

  logAudit({
    user: actor,
    action: 'BACKUP_VERIFIED',
    resource: `/backups/${entry.filename}`,
    severity: intact ? 'INFO' : 'CRITICAL',
    ip,
    details: intact
      ? `Kiểm tra SHA-256 chính KHỚP (Mirror đa nơi: ${mirrorIntact ? 'KHỚP' : 'CHƯA ĐỒNG BỘ'})`
      : 'CẢNH BÁO: Checksum SHA-256 không khớp!'
  });

  return { ok: intact, mirrorIntact, expected: entry.sha256, actual: currentHash, entry };
}

// Automated Restore Drill: mount a temp copy of the backup in SQLite read-only mode & execute PRAGMA integrity_check
function runRestoreDrill(backupId, actor = null, ip = '127.0.0.1') {
  const check = verifyBackupIntegrity(backupId, actor, ip);
  if (!check.ok) {
    return { ok: false, error: check.error || 'Bản sao lưu không đạt kiểm tra toàn vẹn SHA-256.' };
  }

  const srcPath = path.join(BACKUP_DIR, check.entry.filename);
  const tmpPath = path.join(BACKUP_DIR, `.drill-${check.entry.id}-${Date.now()}.tmp.db`);
  let drillDb = null;
  let integrityResult = 'failed';
  let tableStats = {};

  try {
    fs.copyFileSync(srcPath, tmpPath);
    drillDb = new DatabaseSync(tmpPath, { readOnly: true });
    const integrityRow = drillDb.prepare('PRAGMA integrity_check;').get();
    integrityResult = integrityRow ? String(Object.values(integrityRow)[0]) : 'unknown';

    tableStats = {
      users: drillDb.prepare('SELECT COUNT(*) AS c FROM users').get().c,
      properties: drillDb.prepare('SELECT COUNT(*) AS c FROM properties').get().c,
      audit_logs: drillDb.prepare('SELECT COUNT(*) AS c FROM audit_logs').get().c
    };

    const drillOk = integrityResult.toLowerCase() === 'ok' && tableStats.users > 0;
    const manifest = readManifest();
    const target = manifest.backups.find((b) => b.id === backupId);
    if (target) {
      target.restoreDrillOk = drillOk;
      target.lastRestoreDrillAt = Date.now();
      target.restoreDrillSummary = `PRAGMA integrity_check=${integrityResult} (users=${tableStats.users}, properties=${tableStats.properties})`;
      writeManifest(manifest);
    }

    logAudit({
      user: actor,
      action: 'BACKUP_RESTORE_DRILL',
      resource: `/backups/${check.entry.filename}`,
      severity: drillOk ? 'INFO' : 'CRITICAL',
      ip,
      details: `Diễn tập phục hồi (Restore Drill): integrity=${integrityResult}, users=${tableStats.users}, properties=${tableStats.properties}, audit_logs=${tableStats.audit_logs}`
    });

    return {
      ok: drillOk,
      integrity: integrityResult,
      tableStats,
      mirrorIntact: check.mirrorIntact,
      backup: check.entry
    };
  } catch (err) {
    logAudit({
      user: actor,
      action: 'BACKUP_RESTORE_DRILL_FAILED',
      resource: `/backups/${check.entry.filename}`,
      severity: 'CRITICAL',
      ip,
      details: `Lỗi diễn tập phục hồi: ${err.message}`
    });
    return { ok: false, error: `Diễn tập phục hồi thất bại: ${err.message}` };
  } finally {
    try { if (drillDb) drillDb.close(); } catch (_) {}
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
  }
}

function restoreBackup(backupId, actor = null, ip = '127.0.0.1') {
  const check = verifyBackupIntegrity(backupId, actor, ip);
  if (!check.ok) return { ok: false, error: check.error || 'Bản sao lưu bị hỏng hoặc bị thay đổi (SHA-256 mismatch).' };

  const fp = path.join(BACKUP_DIR, check.entry.filename);
  // Create a pre-restore safety snapshot first
  createBackup('pre-restore', actor, ip);

  closeDatabase();
  // Remove WAL/SHM files before restoring clean snapshot
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(DB_PATH + suffix)) fs.unlinkSync(DB_PATH + suffix);
  }
  fs.copyFileSync(fp, DB_PATH);
  reopenDatabase();

  logAudit({
    user: actor,
    action: 'BACKUP_RESTORED',
    resource: `/backups/${check.entry.filename}`,
    severity: 'WARN',
    ip,
    details: `Đã phục hồi cơ sở dữ liệu từ bản sao lưu ${check.entry.filename}`
  });

  return { ok: true, restored: check.entry };
}

function getBackupFilePath(backupId) {
  const manifest = readManifest();
  const entry = manifest.backups.find((b) => b.id === backupId);
  if (!entry) return null;
  const fp = path.join(BACKUP_DIR, entry.filename);
  if (!fs.existsSync(fp)) return null;
  return { filePath: fp, entry };
}

function startBackupScheduler() {
  ensureBackupDir();
  const manifest = readManifest();
  if (manifest.backups.length === 0) {
    const initial = createBackup('daily');
    runRestoreDrill(initial.id, null, '127.0.0.1');
  }
  // Auto GFS backup every 6 hours + automatic restore drill on the newly created snapshot
  const timer = setInterval(() => {
    try {
      const entry = createBackup('scheduled-auto');
      runRestoreDrill(entry.id, null, '127.0.0.1');
    } catch (e) {
      console.error('[Backup] Scheduled backup/drill failed:', e.message);
    }
  }, 6 * 60 * 60 * 1000);
  timer.unref();
}

module.exports = {
  createBackup,
  listBackups,
  getBackupPolicySummary,
  verifyBackupIntegrity,
  runRestoreDrill,
  restoreBackup,
  getBackupFilePath,
  encryptBackupAes256Gcm,
  decryptBackupAes256Gcm,
  syncBackupToCloud,
  startBackupScheduler,
  GFS_RETENTION,
  BACKUP_DIR
};
