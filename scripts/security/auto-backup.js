'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const cron = require('node-cron');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const DIR_BUNDLE_PREFIX = 'BDS_DIR_BUNDLE_V1\n';

function resolvePath(envKey, defaultRel, overrideVal) {
  const raw = String(overrideVal !== undefined ? overrideVal : (process.env[envKey] || '')).trim();
  const target = raw || defaultRel;
  return path.isAbsolute(target) ? target : path.resolve(REPO_ROOT, target);
}

/**
 * Resolve runtime configuration for auto-backup.
 * @param {object} [overrides]
 * @returns {object}
 */
function getConfig(overrides = {}) {
  const retentionRaw = overrides.retentionCount !== undefined
    ? Number(overrides.retentionCount)
    : Number(process.env.BACKUP_RETENTION_COUNT || 7);

  return {
    cronExpression: String(overrides.cronExpression || process.env.BACKUP_CRON || '0 2 * * *').trim(),
    sourcePath: resolvePath('BACKUP_SOURCE_PATH', 'web-app/prisma/dev.db', overrides.sourcePath),
    primaryDir: resolvePath('BACKUP_PRIMARY_DIR', 'backups/primary', overrides.primaryDir),
    secondaryDir: resolvePath('BACKUP_SECONDARY_DIR', 'backups/secondary', overrides.secondaryDir),
    retentionCount: Math.max(1, Number.isFinite(retentionRaw) ? Math.floor(retentionRaw) : 7),
    encryptionKeyRaw: overrides.encryptionKey !== undefined
      ? overrides.encryptionKey
      : process.env.BACKUP_ENCRYPTION_KEY
  };
}

/**
 * Validate 32-byte (64 hex character) AES-256-GCM encryption key.
 * Refuses to run with explicit guidance when key is missing or malformed.
 * @param {string} [rawKey]
 * @returns {Buffer}
 */
function validateEncryptionKey(rawKey = process.env.BACKUP_ENCRYPTION_KEY) {
  const trimmed = String(rawKey || '').trim();
  const sampleCmd = 'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"';

  if (!trimmed || trimmed.startsWith('REPLACE_WITH_')) {
    throw new Error(
      `Thiếu BACKUP_ENCRYPTION_KEY hợp lệ. Yêu cầu khóa 32-byte (đúng 64 ký tự hex). Sinh khóa bằng: ${sampleCmd}`
    );
  }

  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error(
      `BACKUP_ENCRYPTION_KEY sai độ dài hoặc định dạng (${trimmed.length} ký tự; yêu cầu đúng 64 ký tự hex = 32 bytes cho aes-256-gcm). Sinh khóa bằng: ${sampleCmd}`
    );
  }

  const keyBuf = Buffer.from(trimmed, 'hex');
  if (keyBuf.length !== 32) {
    throw new Error(`BACKUP_ENCRYPTION_KEY phải giải mã đúng 32 bytes (nhận ${keyBuf.length} bytes).`);
  }
  return keyBuf;
}

/**
 * Collect backup payload from a single file or directory and compress with gzip.
 * @param {string} sourcePath
 * @returns {{ compressed: Buffer, sourceType: 'file'|'directory', rawSha256: string, rawBytes: number, fileCount: number }}
 */
function collectBackupPayload(sourcePath) {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Nguồn sao lưu không tồn tại: ${sourcePath}`);
  }

  const stat = fs.statSync(sourcePath);
  if (stat.isFile()) {
    const raw = fs.readFileSync(sourcePath);
    const compressed = zlib.gzipSync(raw, { level: 6 });
    const rawSha256 = crypto.createHash('sha256').update(raw).digest('hex');
    return {
      compressed,
      sourceType: 'file',
      rawSha256,
      rawBytes: raw.length,
      fileCount: 1
    };
  }

  if (stat.isDirectory()) {
    const files = [];
    function walkDir(currentDir) {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const abs = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          walkDir(abs);
        } else if (entry.isFile()) {
          const rel = path.relative(sourcePath, abs).split(path.sep).join('/');
          const content = fs.readFileSync(abs);
          files.push({
            path: rel,
            sha256: crypto.createHash('sha256').update(content).digest('hex'),
            size: content.length,
            contentBase64: content.toString('base64')
          });
        }
      }
    }
    walkDir(sourcePath);
    files.sort((a, b) => a.path.localeCompare(b.path));

    const manifestJson = JSON.stringify({
      version: 1,
      rootName: path.basename(sourcePath),
      createdAt: new Date().toISOString(),
      fileCount: files.length,
      files
    });
    const raw = Buffer.concat([Buffer.from(DIR_BUNDLE_PREFIX, 'utf8'), Buffer.from(manifestJson, 'utf8')]);
    const compressed = zlib.gzipSync(raw, { level: 6 });
    const rawSha256 = crypto.createHash('sha256').update(raw).digest('hex');
    return {
      compressed,
      sourceType: 'directory',
      rawSha256,
      rawBytes: raw.length,
      fileCount: files.length
    };
  }

  throw new Error(`Đường dẫn nguồn sao lưu không phải tệp hoặc thư mục hợp lệ: ${sourcePath}`);
}

/**
 * Encrypt Buffer with AES-256-GCM packing [IV (12B)][AuthTag (16B)][Ciphertext].
 * @param {Buffer} plainBuffer
 * @param {Buffer} keyBuffer
 * @returns {Buffer}
 */
function encryptBufferAes256Gcm(plainBuffer, keyBuffer) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv, { authTagLength: AUTH_TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]);
}

/**
 * Atomically write buffer to destination file using temporary file rename.
 * @param {string} destFile
 * @param {Buffer} data
 */
function writeAtomic(destFile, data) {
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const tmpFile = `${destFile}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, data);
  fs.renameSync(tmpFile, destFile);
}

/**
 * Keep at most retentionCount newest .enc backups in dirPath and delete older ones.
 * @param {string} dirPath
 * @param {number} retentionCount
 * @returns {string[]} Deleted filenames
 */
function enforceRetention(dirPath, retentionCount) {
  if (!fs.existsSync(dirPath)) return [];
  const keepCount = Math.max(1, Number(retentionCount) || 7);

  const encFiles = fs.readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.enc'))
    .map((entry) => {
      const fullPath = path.join(dirPath, entry.name);
      const stat = fs.statSync(fullPath);
      return { name: entry.name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.name.localeCompare(a.name) || (b.mtimeMs - a.mtimeMs));

  const toDelete = encFiles.slice(keepCount);
  const deleted = [];
  for (const item of toDelete) {
    fs.unlinkSync(item.fullPath);
    deleted.push(item.name);
  }
  return deleted;
}

/**
 * Execute one full encrypted backup cycle to primary and secondary backup locations.
 * @param {object} [overrides]
 * @returns {Promise<object>}
 */
async function runBackupOnce(overrides = {}) {
  const cfg = getConfig(overrides);
  let keyBuffer;

  try {
    keyBuffer = validateEncryptionKey(cfg.encryptionKeyRaw);
  } catch (keyErr) {
    logger.critical('auto-backup', keyErr.message);
    throw keyErr;
  }

  try {
    const payload = collectBackupPayload(cfg.sourcePath);
    const encrypted = encryptBufferAes256Gcm(payload.compressed, keyBuffer);
    const encSha256 = crypto.createHash('sha256').update(encrypted).digest('hex');

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const suffix = crypto.randomBytes(2).toString('hex');
    const fileName = `backup-${stamp}-${suffix}.enc`;

    const primaryPath = path.join(cfg.primaryDir, fileName);
    const secondaryPath = path.join(cfg.secondaryDir, fileName);

    writeAtomic(primaryPath, encrypted);
    writeAtomic(secondaryPath, encrypted);

    const prunedPrimary = enforceRetention(cfg.primaryDir, cfg.retentionCount);
    const prunedSecondary = enforceRetention(cfg.secondaryDir, cfg.retentionCount);

    const result = {
      ok: true,
      fileName,
      sourcePath: cfg.sourcePath,
      sourceType: payload.sourceType,
      fileCount: payload.fileCount,
      rawBytes: payload.rawBytes,
      compressedBytes: payload.compressed.length,
      encryptedBytes: encrypted.length,
      rawSha256: payload.rawSha256,
      encryptedSha256: encSha256,
      primaryPath,
      secondaryPath,
      retentionCount: cfg.retentionCount,
      prunedPrimary,
      prunedSecondary
    };

    logger.info('auto-backup', `Sao lưu mã hóa AES-256-GCM thành công: ${fileName}`, {
      sourceType: payload.sourceType,
      rawBytes: payload.rawBytes,
      encryptedBytes: encrypted.length,
      encryptedSha256: encSha256,
      primaryPath: path.relative(REPO_ROOT, primaryPath).split(path.sep).join('/'),
      secondaryPath: path.relative(REPO_ROOT, secondaryPath).split(path.sep).join('/'),
      pruned: prunedPrimary.length + prunedSecondary.length
    });

    return result;
  } catch (err) {
    logger.critical('auto-backup', `Sao lưu mã hóa thất bại: ${err.message}`, {
      sourcePath: cfg.sourcePath
    });
    await sendAlert({
      level: 'CRITICAL',
      title: 'Cảnh báo Auto-Backup: Sao lưu mã hóa thất bại',
      message: err.message,
      meta: { sourcePath: cfg.sourcePath }
    });
    throw err;
  }
}

/**
 * Start cron-scheduled encrypted backups with graceful shutdown.
 * @param {object} [overrides]
 * @returns {{ task: import('node-cron').ScheduledTask, stop: () => void, cronExpression: string }}
 */
function startScheduler(overrides = {}) {
  const cfg = getConfig(overrides);
  validateEncryptionKey(cfg.encryptionKeyRaw);

  if (!cron.validate(cfg.cronExpression)) {
    throw new Error(`Biểu thức cron không hợp lệ (${cfg.cronExpression}).`);
  }

  let running = false;
  const task = cron.schedule(cfg.cronExpression, async () => {
    if (running) {
      logger.warn('auto-backup', 'Bỏ qua chu kỳ sao lưu vì tác vụ trước chưa hoàn tất.');
      return;
    }
    running = true;
    try {
      await runBackupOnce(overrides);
    } catch (_) {
      // Logged & alerted inside runBackupOnce
    } finally {
      running = false;
    }
  });

  const stop = () => {
    task.stop();
    logger.info('auto-backup', 'Đã dừng bộ lập lịch sao lưu tự động an toàn.');
  };

  if (overrides.registerSignals !== false) {
    const handleSignal = (signal) => {
      logger.info('auto-backup', `Nhận tín hiệu ${signal}, đang dừng scheduler...`);
      stop();
      process.exit(0);
    };
    process.once('SIGINT', () => handleSignal('SIGINT'));
    process.once('SIGTERM', () => handleSignal('SIGTERM'));
  }

  logger.info('auto-backup', `Đang chạy bộ lập lịch sao lưu AES-256-GCM (cron: "${cfg.cronExpression}", giữ tối đa ${cfg.retentionCount} bản).`, {
    sourcePath: cfg.sourcePath,
    primaryDir: cfg.primaryDir,
    secondaryDir: cfg.secondaryDir
  });

  return { task, stop, cronExpression: cfg.cronExpression };
}

function parseCliArgs(argv) {
  const opts = { once: false };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--once') opts.once = true;
    else if (arg === '--source' && args[i + 1]) opts.sourcePath = args[++i];
    else if (arg === '--primary' && args[i + 1]) opts.primaryDir = args[++i];
    else if (arg === '--secondary' && args[i + 1]) opts.secondaryDir = args[++i];
    else if (arg === '--retention' && args[i + 1]) opts.retentionCount = Number(args[++i]);
    else if (arg === '--cron' && args[i + 1]) opts.cronExpression = args[++i];
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv);
  if (opts.once) {
    runBackupOnce(opts)
      .then((res) => {
        console.log(JSON.stringify(res, null, 2));
      })
      .catch((err) => {
        console.error(`[ERROR] ${err.message}`);
        process.exit(1);
      });
  } else {
    try {
      startScheduler({ ...opts, registerSignals: true });
    } catch (err) {
      logger.critical('auto-backup', `Không thể khởi động auto-backup: ${err.message}`);
      console.error(`[ERROR] ${err.message}`);
      process.exit(1);
    }
  }
}

module.exports = {
  IV_LENGTH,
  AUTH_TAG_LENGTH,
  DIR_BUNDLE_PREFIX,
  getConfig,
  validateEncryptionKey,
  collectBackupPayload,
  encryptBufferAes256Gcm,
  enforceRetention,
  runBackupOnce,
  startScheduler
};
