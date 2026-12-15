'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const logger = require('../utils/logger');
const { getConfig, startWatcher } = require('./media-auditor');

const REPO_ROOT = logger.REPO_ROOT;

function removeMatchingFiles(dir, prefixes) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (prefixes.some((p) => name.startsWith(p))) {
      fs.unlinkSync(path.join(dir, name));
    }
  }
}

function createArchitecturalSampleSvg(width, height) {
  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#D7E3DF"/>
          <stop offset="100%" stop-color="#F1F1EE"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#sky)"/>
      <rect x="0" y="${Math.round(height * 0.68)}" width="${width}" height="${Math.round(height * 0.32)}" fill="#264E3D"/>
      <rect x="${Math.round(width * 0.14)}" y="${Math.round(height * 0.24)}" width="${Math.round(width * 0.72)}" height="${Math.round(height * 0.48)}" fill="#FFFFFF" stroke="#111110" stroke-width="2"/>
      <rect x="${Math.round(width * 0.20)}" y="${Math.round(height * 0.34)}" width="${Math.round(width * 0.26)}" height="${Math.round(height * 0.28)}" fill="#141715"/>
      <rect x="${Math.round(width * 0.52)}" y="${Math.round(height * 0.34)}" width="${Math.round(width * 0.28)}" height="${Math.round(height * 0.28)}" fill="#1A3C2E"/>
    </svg>
  `.trim());
}

async function computeMeanPixelDelta(bufA, bufB) {
  const rawA = await sharp(bufA).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const rawB = await sharp(bufB).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(rawA.info.width, rawB.info.width);
  assert.equal(rawA.info.height, rawB.info.height);

  let changedChannels = 0;
  for (let i = 0; i < rawA.data.length; i++) {
    if (Math.abs(rawA.data[i] - rawB.data[i]) > 8) {
      changedChannels += 1;
    }
  }
  return changedChannels / rawA.data.length;
}

async function runTests() {
  const cfg = getConfig();
  const logFile = logger.resolveLogFile();

  fs.mkdirSync(cfg.quarantineDir, { recursive: true });
  fs.mkdirSync(cfg.publicUploadsDir, { recursive: true });
  fs.mkdirSync(cfg.privateDocsDir, { recursive: true });

  const testPrefixes = [
    'spoofed-payload',
    'spoofed-doc',
    'wrong-ext',
    'real-villa-gps',
    'hop-dong-hop-le',
    'live-watch-room'
  ];

  // Start from clean fixture state for repeatability
  removeMatchingFiles(cfg.quarantineDir, testPrefixes);
  removeMatchingFiles(cfg.publicUploadsDir, testPrefixes);
  removeMatchingFiles(cfg.privateDocsDir, testPrefixes);

  const initialLogSize = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;

  // 1. Spoofed .jpg (actually plain text)
  const spoofJpg = path.join(cfg.quarantineDir, 'spoofed-payload.jpg');
  fs.writeFileSync(spoofJpg, 'MZ-fake-executable-or-txt-disguised-as-jpg\n', 'utf8');

  // 2. Spoofed .pdf (actually plain text)
  const spoofPdf = path.join(cfg.quarantineDir, 'spoofed-doc.pdf');
  fs.writeFileSync(spoofPdf, 'Not a real PDF binary payload\n', 'utf8');

  // 3. Extension mismatch: valid JPEG binary renamed to .png
  const wrongExtPng = path.join(cfg.quarantineDir, 'wrong-ext.png');
  const mismatchJpegBuf = await sharp(createArchitecturalSampleSvg(320, 200)).jpeg({ quality: 85 }).toBuffer();
  fs.writeFileSync(wrongExtPng, mismatchJpegBuf);

  // 4. Valid 800x500 JPEG WITH embedded EXIF metadata (camera/software)
  const sampleSvg = createArchitecturalSampleSvg(800, 500);
  const unwatermarkedCleanJpeg = await sharp(sampleSvg).jpeg({ quality: 88 }).toBuffer();
  const exifLadenJpeg = await sharp(sampleSvg)
    .withExif({
      IFD0: {
        Make: 'Canon',
        Model: 'EOS-GPS-Test',
        Software: 'ExifLeakSimulator'
      }
    })
    .jpeg({ quality: 92 })
    .toBuffer();

  const preMeta = await sharp(exifLadenJpeg).metadata();
  assert.ok(preMeta.exif && preMeta.exif.length > 0, 'Test fixture must contain EXIF before audit');

  const validJpgPath = path.join(cfg.quarantineDir, 'real-villa-gps.jpg');
  fs.writeFileSync(validJpgPath, exifLadenJpeg);

  // 5. Valid PDF under 10MB
  const validPdfPath = path.join(cfg.quarantineDir, 'hop-dong-hop-le.pdf');
  fs.writeFileSync(
    validPdfPath,
    Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n', 'utf8')
  );

  console.log('\n=== [TEST 1/2] Chạy CLI: node scripts/security/media-auditor.js --once ===');
  const cliOut = execFileSync(
    process.execPath,
    ['--no-warnings', path.join('scripts', 'security', 'media-auditor.js'), '--once'],
    { cwd: REPO_ROOT, encoding: 'utf8' }
  );
  console.log(cliOut);

  // Verify quarantine is drained of all test files
  const remainingQuarantine = fs.readdirSync(cfg.quarantineDir).filter((f) => !f.startsWith('.'));
  assert.equal(remainingQuarantine.length, 0, `Quarantine must be clean, found: ${remainingQuarantine.join(', ')}`);

  // Verify spoofed/mismatched files never entered public or private destinations
  const uploadFiles = fs.readdirSync(cfg.publicUploadsDir);
  const privateFiles = fs.readdirSync(cfg.privateDocsDir);
  assert.ok(!uploadFiles.some((f) => f.startsWith('spoofed-payload')), 'Spoofed JPG must not reach uploads');
  assert.ok(!uploadFiles.some((f) => f.startsWith('wrong-ext')), 'Extension-mismatched PNG must not reach uploads');
  assert.ok(!privateFiles.some((f) => f.startsWith('spoofed-doc')), 'Spoofed PDF must not reach private docs');

  // Verify clean watermarked image exists & EXIF was stripped
  const processedImgName = uploadFiles.find((f) => f.startsWith('real-villa-gps-') && f.endsWith('.jpg'));
  assert.ok(processedImgName, 'Processed real-villa-gps-*.jpg must exist in storage/public/uploads/');
  const processedImgPath = path.join(cfg.publicUploadsDir, processedImgName);
  const outBuf = fs.readFileSync(processedImgPath);
  const outMeta = await sharp(outBuf).metadata();
  assert.equal(outMeta.format, 'jpeg');
  assert.equal(outMeta.width, 800);
  assert.equal(outMeta.height, 500);
  assert.ok(!outMeta.exif, 'Output JPEG must have ALL EXIF metadata stripped');

  const deltaRatio = await computeMeanPixelDelta(unwatermarkedCleanJpeg, outBuf);
  assert.ok(deltaRatio > 0.005, `Expected visible watermark pixel delta (>0.5%), got ${(deltaRatio * 100).toFixed(2)}%`);

  // Verify valid PDF moved cleanly to storage/private/docs
  const processedPdfName = privateFiles.find((f) => f.startsWith('hop-dong-hop-le-') && f.endsWith('.pdf'));
  assert.ok(processedPdfName, 'Valid PDF must be promoted to storage/private/docs/');
  const processedPdfHeader = fs.readFileSync(path.join(cfg.privateDocsDir, processedPdfName)).subarray(0, 5).toString('ascii');
  assert.equal(processedPdfHeader, '%PDF-');

  // Verify logs/security.log recorded WARN alerts for all 3 spoofed/mismatched inputs
  assert.ok(fs.existsSync(logFile), 'logs/security.log must be created');
  const appendedLog = fs.readFileSync(logFile).subarray(initialLogSize).toString('utf8');
  assert.ok(appendedLog.includes('[WARN]') && appendedLog.includes('spoofed-payload.jpg'), 'WARN log for spoofed-payload.jpg missing');
  assert.ok(appendedLog.includes('[WARN]') && appendedLog.includes('spoofed-doc.pdf'), 'WARN log for spoofed-doc.pdf missing');
  assert.ok(appendedLog.includes('[WARN]') && appendedLog.includes('wrong-ext.png'), 'WARN log for wrong-ext.png missing');

  console.log('\n=== [TEST 2/2] Chạy kiểm thử Watcher nền (chokidar) ===');
  const watcherHandle = await startWatcher({ registerSignals: false });
  let processedPngName = '';
  try {
    const validPngPath = path.join(cfg.quarantineDir, 'live-watch-room.png');
    const pngBuf = await sharp(createArchitecturalSampleSvg(640, 400)).png().toBuffer();
    fs.writeFileSync(validPngPath, pngBuf);

    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const files = fs.readdirSync(cfg.publicUploadsDir);
      const found = files.find((f) => f.startsWith('live-watch-room-') && f.endsWith('.png'));
      if (found && !fs.existsSync(validPngPath)) {
        processedPngName = found;
        break;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.ok(processedPngName, 'Chokidar watcher must process live-watch-room.png automatically');
    const pngMeta = await sharp(path.join(cfg.publicUploadsDir, processedPngName)).metadata();
    assert.equal(pngMeta.format, 'png');
    assert.ok(!pngMeta.exif, 'Watcher-processed PNG must not carry EXIF');
  } finally {
    await watcherHandle.close();
  }

  console.log('\n=== TÓM TẮT NGHIỆM THU MODULE 1 (media-auditor.js) ===');
  console.log(JSON.stringify({
    ok: true,
    rejectedInQuarantine: ['spoofed-payload.jpg', 'spoofed-doc.pdf', 'wrong-ext.png'],
    quarantineRemaining: 0,
    publicWatermarkedImage: path.relative(REPO_ROOT, processedImgPath).replace(/\\/g, '/'),
    publicWatcherImage: path.relative(REPO_ROOT, path.join(cfg.publicUploadsDir, processedPngName)).replace(/\\/g, '/'),
    privatePdfDoc: path.relative(REPO_ROOT, path.join(cfg.privateDocsDir, processedPdfName)).replace(/\\/g, '/'),
    inputHadExif: true,
    outputHasExif: false,
    watermarkPixelDeltaPercent: Number((deltaRatio * 100).toFixed(2)),
    securityLogFile: path.relative(REPO_ROOT, logFile).replace(/\\/g, '/')
  }, null, 2));
}

runTests().catch((err) => {
  console.error('\n[FAIL] Test Media Auditor thất bại:', err);
  process.exit(1);
});
