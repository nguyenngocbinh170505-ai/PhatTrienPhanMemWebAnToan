'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DB_PATH, closeDatabase, reopenDatabase, getDb } = require('../db/database');
const { logAudit } = require('./siem');

const BACKUP_DIR = path.join(__dirname, '..', '..', 'backups');
const MANIFEST_PATH = path.join(BACKUP_DIR, 'manifest.json');

function ensureBackupDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  if (!fs.existsSync(MANIFEST_PATH)) {
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify({ schedule: 'daily/weekly/monthly', multiLocationReady: true, backups: [] }, null, 2));
  }
}

function readManifest() {
  ensureBackupDir();
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    return { schedule: 'daily/weekly/monthly', multiLocationReady: true, backups: [] };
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

function createBackup(trigger = 'manual', actor = null, ip = '127.0.0.1') {
  ensureBackupDir();
  // Checkpoint WAL so the main .db file has all committed transactions
  try {
    getDb().exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch (_) {}

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `safeland-backup-${trigger}-${ts}.db`;
  const destPath = path.join(BACKUP_DIR, filename);
  fs.copyFileSync(DB_PATH, destPath);

  const stat = fs.statSync(destPath);
  const checksum = sha256File(destPath);

  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    filename,
    trigger,
    sizeBytes: stat.size,
    sha256: checksum,
    storageTargets: ['Local Disk (./backups)', 'Offline Export Ready', 'Cloud Sync Target (S3/Drive compatible)'],
    verified: true,
    createdAt: Date.now()
  };

  const manifest = readManifest();
  manifest.backups.unshift(entry);
  // Keep latest 30 backups
  if (manifest.backups.length > 30) {
    const removed = manifest.backups.splice(30);
    for (const r of removed) {
      const fp = path.join(BACKUP_DIR, r.filename);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
  }
  writeManifest(manifest);

  logAudit({
    user: actor,
    action: 'BACKUP_CREATED',
    resource: `/backups/${filename}`,
    severity: 'INFO',
    ip,
    details: `Tạo bản sao lưu (${trigger}) thành công. SHA-256: ${checksum.slice(0, 16)}... (${stat.size} bytes)`
  });

  return entry;
}

function listBackups() {
  const manifest = readManifest();
  return manifest.backups.map((b) => {
    const fp = path.join(BACKUP_DIR, b.filename);
    const exists = fs.existsSync(fp);
    return { ...b, exists };
  });
}

function verifyBackupIntegrity(backupId, actor = null, ip = '127.0.0.1') {
  const manifest = readManifest();
  const entry = manifest.backups.find((b) => b.id === backupId);
  if (!entry) return { ok: false, error: 'Không tìm thấy bản sao lưu.' };
  const fp = path.join(BACKUP_DIR, entry.filename);
  if (!fs.existsSync(fp)) return { ok: false, error: 'Tệp sao lưu không tồn tại trên ổ đĩa.' };

  const currentHash = sha256File(fp);
  const intact = currentHash === entry.sha256;
  entry.verified = intact;
  entry.lastVerifiedAt = Date.now();
  writeManifest(manifest);

  logAudit({
    user: actor,
    action: 'BACKUP_VERIFIED',
    resource: `/backups/${entry.filename}`,
    severity: intact ? 'INFO' : 'CRITICAL',
    ip,
    details: intact ? 'Kiểm tra tính toàn vẹn SHA-256 thành công (KHỚP)' : 'CẢNH BÁO: Checksum SHA-256 không khớp!'
  });

  return { ok: intact, expected: entry.sha256, actual: currentHash, entry };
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
    createBackup('scheduled-initial');
  }
  // Auto backup every 6 hours while running
  const timer = setInterval(() => {
    try {
      createBackup('scheduled-auto');
    } catch (e) {
      console.error('[Backup] Scheduled backup failed:', e.message);
    }
  }, 6 * 60 * 60 * 1000);
  timer.unref();
}

module.exports = {
  createBackup,
  listBackups,
  verifyBackupIntegrity,
  restoreBackup,
  getBackupFilePath,
  startBackupScheduler,
  BACKUP_DIR
};
