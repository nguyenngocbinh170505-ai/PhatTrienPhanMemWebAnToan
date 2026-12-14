'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { inspectMagicBytes, stripJpegExif } = require('../utils/magic-bytes');
const { sha256Buffer } = require('../utils/crypto-helper');
const { notifyAlert, REPO_ROOT } = require('../utils/notifier');

const QUARANTINE_DIR = path.join(REPO_ROOT, 'storage', 'quarantine');
const VERIFIED_IMAGES_DIR = path.join(REPO_ROOT, 'storage', 'verified', 'images');
const VERIFIED_DOCS_DIR = path.join(REPO_ROOT, 'storage', 'verified', 'documents');
const WATERMARK_PATH = path.join(REPO_ROOT, 'web-app', 'public', 'assets', 'watermark.png');

/**
 * Media Auditor Job:
 * Inspects files staged in storage/quarantine/:
 *  - Verifies binary Magic Bytes (rejects spoofed extensions/polyglots)
 *  - Strips JPEG EXIF/GPS metadata to protect homeowner location
 *  - Verifies watermark asset availability
 *  - Promotes verified files to storage/verified/{images|documents} with UUID names
 */
async function runMediaAudit() {
  fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
  fs.mkdirSync(VERIFIED_IMAGES_DIR, { recursive: true });
  fs.mkdirSync(VERIFIED_DOCS_DIR, { recursive: true });

  const entries = fs.readdirSync(QUARANTINE_DIR).filter((f) => !f.startsWith('.'));
  const report = {
    scanned: entries.length,
    verified: [],
    rejected: [],
    watermarkReady: fs.existsSync(WATERMARK_PATH)
  };

  for (const name of entries) {
    const srcPath = path.join(QUARANTINE_DIR, name);
    if (!fs.statSync(srcPath).isFile()) continue;
    const raw = fs.readFileSync(srcPath);
    const detected = inspectMagicBytes(raw);

    if (!detected) {
      fs.unlinkSync(srcPath);
      report.rejected.push({ file: name, reason: 'INVALID_MAGIC_BYTES' });
      await notifyAlert({
        job: 'media-auditor',
        severity: 'HIGH',
        title: 'Quarantined file rejected (invalid Magic Bytes)',
        message: `Removed spoofed upload ${name} from storage/quarantine`,
        details: { file: name, size: raw.length }
      });
      continue;
    }

    const exifResult = detected.mime === 'image/jpeg'
      ? stripJpegExif(raw)
      : { buffer: raw, strippedSegments: 0 };

    const safeName = `${crypto.randomUUID()}${detected.ext}`;
    const destDir = detected.kind === 'document' ? VERIFIED_DOCS_DIR : VERIFIED_IMAGES_DIR;
    const destPath = path.join(destDir, safeName);
    fs.writeFileSync(destPath, exifResult.buffer);
    fs.unlinkSync(srcPath);

    report.verified.push({
      original: name,
      storedAs: safeName,
      mime: detected.mime,
      exifStripped: exifResult.strippedSegments,
      sha256: sha256Buffer(exifResult.buffer)
    });
  }

  return report;
}

if (require.main === module) {
  runMediaAudit().then((res) => console.log(JSON.stringify(res, null, 2)));
}

module.exports = { runMediaAudit };
