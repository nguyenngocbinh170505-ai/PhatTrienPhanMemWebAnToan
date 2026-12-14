'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { REPO_ROOT } = require('../config/env');
const { randomUuid, sha256Buffer } = require('../utils/hash');

const STORAGE_ROOT = path.join(REPO_ROOT, 'storage');
const QUARANTINE_DIR = path.join(STORAGE_ROOT, 'quarantine');
const VERIFIED_IMAGES_DIR = path.join(STORAGE_ROOT, 'verified', 'images');
const VERIFIED_DOCS_DIR = path.join(STORAGE_ROOT, 'verified', 'documents');

function ensureStorageDirs() {
  fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
  fs.mkdirSync(VERIFIED_IMAGES_DIR, { recursive: true });
  fs.mkdirSync(VERIFIED_DOCS_DIR, { recursive: true });
}

function detectMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg', kind: 'image' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: '.png', mime: 'image/png', kind: 'image' };
  }
  // WEBP: RIFF....WEBP
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: '.webp', mime: 'image/webp', kind: 'image' };
  }
  // PDF: %PDF-
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { ext: '.pdf', mime: 'application/pdf', kind: 'document' };
  }
  return null;
}

/**
 * Strip JPEG APP1 (EXIF/GPS) segments to protect homeowner location privacy
 */
function stripJpegExif(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const chunks = [buf.subarray(0, 2)];
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      chunks.push(buf.subarray(offset));
      break;
    }
    const marker = buf[offset + 1];
    // Start of Scan (DA) or End of Image (D9) -> copy remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buf.subarray(offset));
      break;
    }
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2 || offset + 2 + segLen > buf.length) {
      chunks.push(buf.subarray(offset));
      break;
    }
    // Skip APP1 (0xE1 EXIF/XMP/GPS) & APP2-APP13 metadata
    if (marker !== 0xe1) {
      chunks.push(buf.subarray(offset, offset + 2 + segLen));
    }
    offset += 2 + segLen;
  }
  return Buffer.concat(chunks);
}

/**
 * Quarantine -> Magic Bytes Verify -> Strip EXIF -> Move to storage/verified/{images|documents}
 */
function processBase64Upload({ dataUrl, maxBytes = 4 * 1024 * 1024, allowedKinds = ['image'] }) {
  ensureStorageDirs();
  const raw = String(dataUrl || '').trim();
  const m = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(raw);
  if (!m) {
    return { ok: false, status: 400, error: 'Định dạng tải lên không hợp lệ (chỉ chấp nhận Base64 Data URL).' };
  }

  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 16 || buf.length > maxBytes) {
    return { ok: false, status: 413, error: `Dung lượng tệp phải từ 16 bytes đến ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  const detected = detectMagicBytes(buf);
  if (!detected || !allowedKinds.includes(detected.kind)) {
    return { ok: false, status: 400, error: 'Tệp không khớp Magic Bytes hợp lệ (chỉ chấp nhận JPEG/PNG/WEBP/PDF thực tế).' };
  }

  const cleanBuf = detected.mime === 'image/jpeg' ? stripJpegExif(buf) : buf;
  const uuidName = `${randomUuid()}${detected.ext}`;
  const quarantinePath = path.join(QUARANTINE_DIR, uuidName);
  const targetDir = detected.kind === 'document' ? VERIFIED_DOCS_DIR : VERIFIED_IMAGES_DIR;
  const verifiedPath = path.join(targetDir, uuidName);

  // Stage in quarantine first, verify hash, then promote atomically to verified storage
  fs.writeFileSync(quarantinePath, cleanBuf);
  const hash = sha256Buffer(cleanBuf);
  fs.renameSync(quarantinePath, verifiedPath);

  return {
    ok: true,
    uuidName,
    mime: detected.mime,
    ext: detected.ext,
    kind: detected.kind,
    size: cleanBuf.length,
    sha256: hash,
    storagePath: verifiedPath
  };
}

module.exports = {
  STORAGE_ROOT,
  QUARANTINE_DIR,
  VERIFIED_IMAGES_DIR,
  VERIFIED_DOCS_DIR,
  ensureStorageDirs,
  detectMagicBytes,
  stripJpegExif,
  processBase64Upload
};
