'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');
const {
  IV_LENGTH,
  AUTH_TAG_LENGTH,
  DIR_BUNDLE_PREFIX,
  validateEncryptionKey
} = require('./auto-backup');

const REPO_ROOT = logger.REPO_ROOT;
const HEADER_LENGTH = IV_LENGTH + AUTH_TAG_LENGTH;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

/**
 * Decrypt AES-256-GCM payload formatted as [IV (12B)][AuthTag (16B)][Ciphertext].
 * Throws an authentication error if even 1 byte was altered or key does not match.
 * @param {Buffer} encryptedBuffer
 * @param {Buffer} keyBuffer
 * @returns {Buffer}
 */
function decryptBufferAes256Gcm(encryptedBuffer, keyBuffer) {
  if (!Buffer.isBuffer(encryptedBuffer) || encryptedBuffer.length <= HEADER_LENGTH) {
    throw new Error(
      `Tệp sao lưu mã hóa không hợp lệ hoặc bị cắt cụt (kích thước tối thiểu > ${HEADER_LENGTH} bytes).`
    );
  }

  const iv = encryptedBuffer.subarray(0, IV_LENGTH);
  const authTag = encryptedBuffer.subarray(IV_LENGTH, HEADER_LENGTH);
  const ciphertext = encryptedBuffer.subarray(HEADER_LENGTH);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err) {
    throw new Error(
      `Xác thực toàn vẹn AES-256-GCM thất bại (tệp bị chỉnh sửa/giả mạo hoặc sai BACKUP_ENCRYPTION_KEY): ${err.message}`
    );
  }
}

/**
 * Safely extract a directory bundle archive while preventing path traversal.
 * @param {string} jsonText
 * @param {string} targetDir
 * @returns {{ extractedFiles: number, rootDir: string }}
 */
function extractDirectoryBundle(jsonText, targetDir) {
  const manifest = JSON.parse(jsonText);
  if (!manifest || !Array.isArray(manifest.files)) {
    throw new Error('Gói thư mục giải mã không đúng định dạng manifest.');
  }

  const absRoot = path.resolve(targetDir);
  fs.mkdirSync(absRoot, { recursive: true });

  for (const item of manifest.files) {
    if (!item || typeof item.path !== 'string' || typeof item.contentBase64 !== 'string') {
      throw new Error('Mục tệp trong gói thư mục không hợp lệ.');
    }
    const resolvedDest = path.resolve(absRoot, item.path);
    const relCheck = path.relative(absRoot, resolvedDest);
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error(`Phát hiện đường dẫn vượt cấp trái phép khi khôi phục: ${item.path}`);
    }

    const content = Buffer.from(item.contentBase64, 'base64');
    if (item.sha256) {
      const actualHash = crypto.createHash('sha256').update(content).digest('hex');
      if (actualHash !== item.sha256) {
        throw new Error(`Hash nội bộ không khớp khi khôi phục tệp ${item.path}.`);
      }
    }

    fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
    fs.writeFileSync(resolvedDest, content);
  }

  return {
    extractedFiles: manifest.files.length,
    rootDir: absRoot
  };
}

/**
 * Decrypt, authenticate, decompress, and restore an encrypted .enc backup file.
 * @param {string} encFilePath
 * @param {string} [outPath]
 * @param {object} [overrides]
 * @returns {Promise<object>}
 */
async function restoreBackup(encFilePath, outPath, overrides = {}) {
  const absEncPath = path.isAbsolute(encFilePath)
    ? encFilePath
    : path.resolve(REPO_ROOT, encFilePath);

  if (!fs.existsSync(absEncPath)) {
    throw new Error(`Không tìm thấy tệp sao lưu mã hóa: ${absEncPath}`);
  }

  const rawBase = path.basename(absEncPath).replace(/\.enc$/i, '');
  const resolvedOut = outPath
    ? (path.isAbsolute(outPath) ? outPath : path.resolve(REPO_ROOT, outPath))
    : path.resolve(REPO_ROOT, 'backups', 'restored', `${rawBase}.restored`);

  let keyBuffer;
  try {
    keyBuffer = validateEncryptionKey(
      overrides.encryptionKey !== undefined ? overrides.encryptionKey : process.env.BACKUP_ENCRYPTION_KEY
    );
  } catch (keyErr) {
    logger.critical('restore-backup', keyErr.message, { encFile: absEncPath });
    throw keyErr;
  }

  try {
    const encryptedBuffer = fs.readFileSync(absEncPath);
    const compressedPayload = decryptBufferAes256Gcm(encryptedBuffer, keyBuffer);
    const restoredBuffer = zlib.gunzipSync(compressedPayload);

    const prefixBuf = Buffer.from(DIR_BUNDLE_PREFIX, 'utf8');
    if (
      restoredBuffer.length >= prefixBuf.length
      && restoredBuffer.subarray(0, prefixBuf.length).equals(prefixBuf)
    ) {
      const jsonText = restoredBuffer.subarray(prefixBuf.length).toString('utf8');
      const extracted = extractDirectoryBundle(jsonText, resolvedOut);
      const bundleSha256 = crypto.createHash('sha256').update(restoredBuffer).digest('hex');

      logger.info('restore-backup', `Khôi phục thư mục sao lưu thành công (${extracted.extractedFiles} tệp)`, {
        encFile: absEncPath,
        outputPath: extracted.rootDir,
        sha256: bundleSha256
      });

      return {
        ok: true,
        mode: 'directory',
        encFile: absEncPath,
        outputPath: extracted.rootDir,
        fileCount: extracted.extractedFiles,
        bytes: restoredBuffer.length,
        sha256: bundleSha256
      };
    }

    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    const tmpOut = `${resolvedOut}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(tmpOut, restoredBuffer);
    fs.renameSync(tmpOut, resolvedOut);

    const sha256 = crypto.createHash('sha256').update(restoredBuffer).digest('hex');
    logger.info('restore-backup', 'Giải mã và xác thực toàn vẹn tệp sao lưu thành công (100% khớp)', {
      encFile: absEncPath,
      outputPath: resolvedOut,
      bytes: restoredBuffer.length,
      sha256
    });

    return {
      ok: true,
      mode: 'file',
      encFile: absEncPath,
      outputPath: resolvedOut,
      bytes: restoredBuffer.length,
      sha256
    };
  } catch (err) {
    logger.critical('restore-backup', `Giải mã / khôi phục sao lưu thất bại: ${err.message}`, {
      encFile: absEncPath
    });
    await sendAlert({
      level: 'CRITICAL',
      title: 'Cảnh báo Restore Backup: Xác thực AES-256-GCM thất bại',
      message: err.message,
      meta: { encFile: absEncPath }
    });
    throw err;
  }
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  let encPath = '';
  let outPath = '';

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if ((arg === '--out' || arg === '-o') && args[i + 1]) {
      outPath = args[++i];
    } else if (!arg.startsWith('-')) {
      if (!encPath) encPath = arg;
      else if (!outPath) outPath = arg;
    }
  }
  return { encPath, outPath };
}

if (require.main === module) {
  const { encPath, outPath } = parseCliArgs(process.argv);
  if (!encPath) {
    console.error('Cách dùng: node scripts/security/restore-backup.js <duong-dan-tep.enc> [--out <tep-khoi-phuc>]');
    process.exit(1);
  }

  restoreBackup(encPath, outPath || undefined)
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error(`[ERROR] ${err.message}`);
      process.exit(1);
    });
}

module.exports = {
  HEADER_LENGTH,
  decryptBufferAes256Gcm,
  extractDirectoryBundle,
  restoreBackup
};
