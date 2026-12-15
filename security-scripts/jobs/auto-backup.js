'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { encryptAes256Gcm, sha256File } = require('../utils/crypto-helper');
const { notifyAlert, REPO_ROOT } = require('../utils/notifier');

const DB_PATH = path.join(REPO_ROOT, 'web-app', 'prisma', 'dev.db');
const BACKUPS_DIR = path.join(REPO_ROOT, 'backups');

/**
 * Automated Encrypted Database Backup Job
 * Creates AES-256-GCM encrypted snapshots inside backups/daily/ or backups/weekly/
 */
async function runAutoBackup(tier = 'daily') {
  const safeTier = tier === 'weekly' ? 'weekly' : 'daily';
  const targetDir = path.join(BACKUPS_DIR, safeTier);
  fs.mkdirSync(targetDir, { recursive: true });

  if (!fs.existsSync(DB_PATH)) {
    // Initialize DB if not created yet
    require(path.join(REPO_ROOT, 'web-app', 'src', 'config', 'db')).initDatabase();
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rawCopy = path.join(targetDir, `bds-${safeTier}-${stamp}.db`);
  const encFile = `${rawCopy}.enc`;
  const key = process.env.BACKUP_ENCRYPTION_KEY || 'bds-an-toan-default-aes256-key';

  fs.copyFileSync(DB_PATH, rawCopy);
  const rawSha = sha256File(rawCopy);
  const encSha = encryptAes256Gcm(rawCopy, encFile, key);
  fs.unlinkSync(rawCopy); // Keep ONLY AES-256-GCM ciphertext at rest!

  const result = {
    ok: true,
    tier: safeTier,
    encryptedFile: path.relative(REPO_ROOT, encFile).replace(/\\/g, '/'),
    sizeBytes: fs.statSync(encFile).size,
    plaintextSha256: rawSha,
    ciphertextSha256: encSha,
    cipher: 'AES-256-GCM'
  };

  await notifyAlert({
    job: 'auto-backup',
    severity: 'INFO',
    title: `Encrypted ${safeTier} backup completed`,
    message: `${result.encryptedFile} (${result.sizeBytes} bytes)`,
    details: result
  });

  return result;
}

if (require.main === module) {
  const tier = process.argv.includes('--weekly') ? 'weekly' : 'daily';
  runAutoBackup(tier).then((res) => console.log(JSON.stringify(res, null, 2)));
}

module.exports = { runAutoBackup };
