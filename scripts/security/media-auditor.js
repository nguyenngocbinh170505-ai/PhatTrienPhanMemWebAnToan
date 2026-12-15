'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const chokidar = require('chokidar');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with defaults if .env is absent
}

function resolveDir(envKey, defaultRel) {
  const raw = String(process.env[envKey] || '').trim();
  const target = raw || defaultRel;
  return path.isAbsolute(target) ? target : path.resolve(REPO_ROOT, target);
}

/**
 * Load runtime configuration for Media Auditor from environment variables.
 * @returns {object}
 */
function getConfig() {
  const maxPdfMb = Number(process.env.MEDIA_MAX_PDF_SIZE_MB) || 10;
  const maxImgMb = Number(process.env.MEDIA_MAX_IMAGE_SIZE_MB) || 15;
  return {
    quarantineDir: resolveDir('MEDIA_QUARANTINE_DIR', 'storage/quarantine'),
    publicUploadsDir: resolveDir('MEDIA_PUBLIC_UPLOADS_DIR', 'storage/public/uploads'),
    privateDocsDir: resolveDir('MEDIA_PRIVATE_DOCS_DIR', 'storage/private/docs'),
    watermarkText: String(process.env.MEDIA_WATERMARK_TEXT || 'BĐS An Toàn · Xác thực Sổ đỏ').trim(),
    maxPdfBytes: Math.max(1, maxPdfMb) * 1024 * 1024,
    maxImageBytes: Math.max(1, maxImgMb) * 1024 * 1024
  };
}

function ensureDirectories(cfg = getConfig()) {
  fs.mkdirSync(cfg.quarantineDir, { recursive: true });
  fs.mkdirSync(cfg.publicUploadsDir, { recursive: true });
  fs.mkdirSync(cfg.privateDocsDir, { recursive: true });
}

/**
 * Inspect initial binary bytes to determine the real file format.
 * Rejects extension spoofing where binary signature mismatches.
 * @param {Buffer} buffer
 * @returns {{ type: string, mime: string, kind: 'image'|'document', allowedExts: string[], canonicalExt: string } | null}
 */
function detectMagicBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return {
      type: 'jpeg',
      mime: 'image/jpeg',
      kind: 'image',
      allowedExts: ['.jpg', '.jpeg'],
      canonicalExt: '.jpg'
    };
  }

  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return {
      type: 'png',
      mime: 'image/png',
      kind: 'image',
      allowedExts: ['.png'],
      canonicalExt: '.png'
    };
  }

  // WEBP: RIFF....WEBP (52 49 46 46 ... 57 45 42 50)
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    return {
      type: 'webp',
      mime: 'image/webp',
      kind: 'image',
      allowedExts: ['.webp'],
      canonicalExt: '.webp'
    };
  }

  // PDF: %PDF (25 50 44 46)
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
    return {
      type: 'pdf',
      mime: 'application/pdf',
      kind: 'document',
      allowedExts: ['.pdf'],
      canonicalExt: '.pdf'
    };
  }

  return null;
}

function escapeXml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Build a semi-transparent SVG watermark matching exact target dimensions.
 * @param {number} width
 * @param {number} height
 * @param {string} text
 * @returns {Buffer}
 */
function buildWatermarkSvg(width, height, text) {
  const safeW = Math.max(80, Math.round(width));
  const safeH = Math.max(80, Math.round(height));
  const label = escapeXml(text || 'BĐS An Toàn · Xác thực Sổ đỏ');

  const cornerFontSize = Math.max(12, Math.min(26, Math.round(safeW * 0.025)));
  const diagFontSize = Math.max(14, Math.min(44, Math.round(safeW * 0.045)));
  const padX = Math.round(cornerFontSize * 0.9);
  const badgeH = Math.round(cornerFontSize * 2.15);
  const estTextW = Math.round(label.length * cornerFontSize * 0.58);
  const badgeW = Math.min(safeW - 16, estTextW + padX * 2);
  const margin = Math.max(8, Math.round(Math.min(safeW, safeH) * 0.03));
  const badgeX = Math.max(8, safeW - badgeW - margin);
  const badgeY = Math.max(8, safeH - badgeH - margin);
  const textX = badgeX + badgeW / 2;
  const textY = badgeY + badgeH / 2 + cornerFontSize * 0.34;

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${safeW}" height="${safeH}" viewBox="0 0 ${safeW} ${safeH}">
      <g transform="translate(${safeW / 2}, ${safeH / 2}) rotate(-24)">
        <text
          x="0"
          y="0"
          text-anchor="middle"
          font-family="Arial, Helvetica, sans-serif"
          font-size="${diagFontSize}"
          font-weight="700"
          fill="#FFFFFF"
          fill-opacity="0.22"
          stroke="#111110"
          stroke-opacity="0.18"
          stroke-width="1"
          letter-spacing="1.5"
        >${label}</text>
      </g>
      <rect
        x="${badgeX}"
        y="${badgeY}"
        width="${badgeW}"
        height="${badgeH}"
        rx="4"
        fill="#141715"
        fill-opacity="0.58"
        stroke="#FFFFFF"
        stroke-opacity="0.32"
        stroke-width="1"
      />
      <text
        x="${textX}"
        y="${textY}"
        text-anchor="middle"
        font-family="Arial, Helvetica, sans-serif"
        font-size="${cornerFontSize}"
        font-weight="600"
        fill="#FFFFFF"
        fill-opacity="0.9"
      >${label}</text>
    </svg>
  `.trim();

  return Buffer.from(svg, 'utf8');
}

function buildSafeOutputName(originalName, canonicalExt) {
  const baseRaw = path.basename(originalName, path.extname(originalName));
  const cleanBase = baseRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 36) || 'asset';
  const shortId = crypto.randomUUID().slice(0, 8);
  return `${cleanBase}-${shortId}${canonicalExt}`;
}

function safeUnlink(targetPath) {
  try {
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  } catch (err) {
    logger.warn('media-auditor', `Không thể xóa tệp cách ly ${path.basename(targetPath)}: ${err.message}`);
  }
}

function readHeaderBytes(filePath, length = 16) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

async function rejectFile(filePath, fileName, reason, message, meta = {}) {
  logger.warn('media-auditor', message, { file: fileName, reason, ...meta });
  await sendAlert({
    level: 'WARN',
    title: `Từ chối tệp trong vùng cách ly (${reason})`,
    message,
    meta: { file: fileName, reason, ...meta }
  });
  safeUnlink(filePath);
  return { status: 'rejected', file: fileName, reason };
}

function encodeImagePipeline(pipeline, type) {
  if (type === 'jpeg') return pipeline.jpeg({ quality: 88, mozjpeg: false });
  if (type === 'png') return pipeline.png({ compressionLevel: 8 });
  if (type === 'webp') return pipeline.webp({ quality: 86 });
  return pipeline;
}

/**
 * Audit a single file in storage/quarantine:
 *  - Verifies Magic Bytes match file extension
 *  - Strips EXIF metadata & composites watermark onto clean images
 *  - Validates PDF size limit and isolates into private storage
 * @param {string} filePath
 * @returns {Promise<object>}
 */
async function auditFile(filePath) {
  const cfg = getConfig();
  ensureDirectories(cfg);
  const fileName = path.basename(filePath);

  if (!fileName || fileName.startsWith('.')) {
    return { status: 'skipped', file: fileName, reason: 'DOTFILE' };
  }

  try {
    if (!fs.existsSync(filePath)) {
      return { status: 'skipped', file: fileName, reason: 'MISSING' };
    }
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) {
      return { status: 'skipped', file: fileName, reason: 'NOT_A_FILE' };
    }

    if (stats.size === 0) {
      return await rejectFile(filePath, fileName, 'EMPTY_FILE', `Tệp rỗng (0 bytes) bị xóa khỏi vùng cách ly: ${fileName}`);
    }

    const header = readHeaderBytes(filePath, 16);
    const detected = detectMagicBytes(header);
    const ext = path.extname(fileName).toLowerCase();

    if (!detected) {
      return await rejectFile(
        filePath,
        fileName,
        'INVALID_MAGIC_BYTES',
        `Từ chối tệp ${fileName} (đuôi "${ext || 'none'}"): Magic Bytes không thuộc định dạng JPEG/PNG/WEBP/PDF hợp lệ.`,
        { ext, headerHex: header.subarray(0, 8).toString('hex'), sizeBytes: stats.size }
      );
    }

    if (!detected.allowedExts.includes(ext)) {
      return await rejectFile(
        filePath,
        fileName,
        'EXTENSION_MISMATCH',
        `Phát hiện giả mạo phần mở rộng ở tệp ${fileName}: đuôi "${ext}" nhưng chữ ký nhị phân là ${detected.mime}.`,
        { ext, detectedMime: detected.mime, sizeBytes: stats.size }
      );
    }

    if (detected.kind === 'document') {
      if (stats.size > cfg.maxPdfBytes) {
        return await rejectFile(
          filePath,
          fileName,
          'PDF_TOO_LARGE',
          `Tệp PDF ${fileName} vượt giới hạn ${(cfg.maxPdfBytes / (1024 * 1024)).toFixed(1)}MB.`,
          { sizeBytes: stats.size, maxPdfBytes: cfg.maxPdfBytes }
        );
      }

      const safePdfName = buildSafeOutputName(fileName, '.pdf');
      const destPath = path.join(cfg.privateDocsDir, safePdfName);
      fs.copyFileSync(filePath, destPath);
      safeUnlink(filePath);

      logger.info('media-auditor', `Đã chuyển PDF hợp lệ vào kho riêng tư: ${safePdfName}`, {
        originalFile: fileName,
        sizeBytes: stats.size,
        destDir: cfg.privateDocsDir
      });
      return {
        status: 'approved',
        kind: 'document',
        file: fileName,
        outputName: safePdfName,
        outputPath: destPath,
        mime: detected.mime
      };
    }

    // Validated image pipeline
    if (stats.size > cfg.maxImageBytes) {
      return await rejectFile(
        filePath,
        fileName,
        'IMAGE_TOO_LARGE',
        `Ảnh ${fileName} vượt dung lượng tối đa ${(cfg.maxImageBytes / (1024 * 1024)).toFixed(1)}MB.`,
        { sizeBytes: stats.size, maxImageBytes: cfg.maxImageBytes }
      );
    }

    // Read into Buffer so libvips does not keep an open OS handle on Windows during unlink
    const rawBuffer = fs.readFileSync(filePath);
    const inputMeta = await sharp(rawBuffer).metadata();

    // Re-orient upright & strip all EXIF/GPS metadata by materializing clean pixels first
    const cleanBase = await sharp(rawBuffer).rotate().toBuffer({ resolveWithObject: true });
    const watermarkSvg = buildWatermarkSvg(cleanBase.info.width, cleanBase.info.height, cfg.watermarkText);

    const safeImgName = buildSafeOutputName(fileName, detected.canonicalExt);
    const destPath = path.join(cfg.publicUploadsDir, safeImgName);

    const composited = sharp(cleanBase.data).composite([{ input: watermarkSvg, left: 0, top: 0 }]);
    await encodeImagePipeline(composited, detected.type).toFile(destPath);
    safeUnlink(filePath);

    logger.info('media-auditor', `Đã làm sạch EXIF, gắn watermark và xuất ảnh: ${safeImgName}`, {
      originalFile: fileName,
      hadExifInput: Boolean(inputMeta.exif),
      dimensions: `${cleanBase.info.width}x${cleanBase.info.height}`,
      mime: detected.mime
    });

    return {
      status: 'approved',
      kind: 'image',
      file: fileName,
      outputName: safeImgName,
      outputPath: destPath,
      mime: detected.mime,
      hadExifInput: Boolean(inputMeta.exif),
      exifStripped: true
    };
  } catch (err) {
    logger.warn('media-auditor', `Lỗi xử lý tệp ${fileName}: ${err.message}`, { file: fileName });
    await sendAlert({
      level: 'WARN',
      title: 'Lỗi xử lý tệp tải lên (tệp nghi vấn bị loại bỏ)',
      message: `Không thể xử lý tệp ${fileName}: ${err.message}`,
      meta: { file: fileName }
    });
    safeUnlink(filePath);
    return { status: 'error', file: fileName, error: err.message };
  }
}

/**
 * Scan all existing files in storage/quarantine/ once and return summary.
 * @returns {Promise<{ scanned: number, approved: number, rejected: number, errors: number, results: object[] }>}
 */
async function scanQuarantineOnce() {
  const cfg = getConfig();
  ensureDirectories(cfg);

  const entries = fs.readdirSync(cfg.quarantineDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => path.join(cfg.quarantineDir, entry.name));

  const results = [];
  for (const fp of entries) {
    results.push(await auditFile(fp));
  }

  const summary = {
    scanned: results.length,
    approved: results.filter((r) => r.status === 'approved').length,
    rejected: results.filter((r) => r.status === 'rejected').length,
    errors: results.filter((r) => r.status === 'error').length,
    results
  };

  logger.info('media-auditor', 'Hoàn tất phiên quét vùng cách ly (--once)', {
    scanned: summary.scanned,
    approved: summary.approved,
    rejected: summary.rejected,
    errors: summary.errors
  });

  return summary;
}

/**
 * Watch storage/quarantine/ continuously for incoming uploads with graceful shutdown.
 * @param {{ registerSignals?: boolean }} [options]
 * @returns {Promise<{ watcher: import('chokidar').FSWatcher, close: () => Promise<void> }>}
 */
function startWatcher(options = {}) {
  const cfg = getConfig();
  ensureDirectories(cfg);
  const { registerSignals = true } = options;

  const inFlight = new Set();
  const watcher = chokidar.watch(cfg.quarantineDir, {
    ignored: (targetPath) => path.basename(targetPath).startsWith('.'),
    persistent: true,
    ignoreInitial: false,
    depth: 0,
    awaitWriteFinish: {
      stabilityThreshold: 250,
      pollInterval: 80
    }
  });

  const enqueue = async (targetPath) => {
    const resolved = path.resolve(targetPath);
    if (inFlight.has(resolved)) return;
    inFlight.add(resolved);
    try {
      await auditFile(resolved);
    } finally {
      inFlight.delete(resolved);
    }
  };

  watcher.on('add', (targetPath) => {
    void enqueue(targetPath);
  });

  watcher.on('error', (err) => {
    logger.critical('media-auditor', `Lỗi bộ theo dõi chokidar: ${err.message}`);
  });

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await watcher.close();
    logger.info('media-auditor', 'Đã dừng bộ theo dõi vùng cách ly an toàn.');
  };

  if (registerSignals) {
    const handleSignal = async (signal) => {
      logger.info('media-auditor', `Nhận tín hiệu ${signal}, đang thoát an toàn...`);
      try {
        await close();
      } finally {
        process.exit(0);
      }
    };
    process.once('SIGINT', () => { void handleSignal('SIGINT'); });
    process.once('SIGTERM', () => { void handleSignal('SIGTERM'); });
  }

  return new Promise((resolve) => {
    watcher.once('ready', () => {
      logger.info('media-auditor', `Đang giám sát vùng cách ly: ${cfg.quarantineDir}`);
      resolve({ watcher, close });
    });
  });
}

if (require.main === module) {
  const once = process.argv.includes('--once');
  if (once) {
    scanQuarantineOnce()
      .then((summary) => {
        console.log(JSON.stringify(summary, null, 2));
      })
      .catch((err) => {
        logger.critical('media-auditor', `Media Auditor --once thất bại: ${err.message}`);
        process.exit(1);
      });
  } else {
    startWatcher({ registerSignals: true }).catch((err) => {
      logger.critical('media-auditor', `Không thể khởi động Media Auditor watcher: ${err.message}`);
      process.exit(1);
    });
  }
}

module.exports = {
  getConfig,
  detectMagicBytes,
  buildWatermarkSvg,
  auditFile,
  scanQuarantineOnce,
  startWatcher
};
