'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');

const logger = require('../utils/logger');
const { runIntegrityCheck, initBaseline, loadBaseline } = require('./fim-watcher');

const REPO_ROOT = logger.REPO_ROOT;
const FIM_SCRIPT = path.join(REPO_ROOT, 'scripts', 'security', 'fim-watcher.js');
const BACKUP_SCRIPT = path.join(REPO_ROOT, 'scripts', 'security', 'auto-backup.js');
const RESTORE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'security', 'restore-backup.js');
const LOG_FILE = logger.resolveLogFile();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function getLogByteSize() {
  if (!fs.existsSync(LOG_FILE)) return 0;
  return fs.statSync(LOG_FILE).size;
}

function readAppendedLogUtf8(byteOffset) {
  if (!fs.existsSync(LOG_FILE)) return '';
  const buf = fs.readFileSync(LOG_FILE);
  return buf.subarray(byteOffset).toString('utf8');
}

async function waitForLogMatch(byteOffset, predicate, timeoutMs = 8000, label = 'log match') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const chunk = readAppendedLogUtf8(byteOffset);
    if (predicate(chunk)) return chunk;
    await sleep(100);
  }
  const finalChunk = readAppendedLogUtf8(byteOffset);
  throw new Error(`Timeout (${timeoutMs}ms) waiting for ${label}. Appended log:\n${finalChunk}`);
}

function runNode(scriptPath, args = [], extraEnv = {}) {
  return spawnSync(process.execPath, ['--no-warnings', scriptPath, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    timeout: 30000
  });
}

function parseTrailingJson(stdout) {
  const text = String(stdout || '');
  const match = text.match(/(?:^|\r?\n)(\{\r?\n[\s\S]*\})\s*$/);
  if (!match) {
    throw new Error(`Could not locate trailing JSON object in stdout:\n${text}`);
  }
  return JSON.parse(match[1]);
}

async function main() {
  console.log('=== KIỂM CHỨNG NGHIỆM THU GIAI ĐOẠN 4/5 (FIM + AES-256-GCM BACKUP/RESTORE) ===');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bds-stage4-test-'));
  const fakeShellPath = path.join(REPO_ROOT, 'scripts', 'security', 'shell.js');
  let watchProc = null;
  let createdPrimaryEnc = null;
  let createdSecondaryEnc = null;

  try {
    // -------------------------------------------------------------------------
    // TEST 1: FIM --init & --watch phát hiện Web Shell (shell.js) thời gian thực
    // -------------------------------------------------------------------------
    if (fs.existsSync(fakeShellPath)) {
      fs.unlinkSync(fakeShellPath);
    }

    const initRun = runNode(FIM_SCRIPT, ['--init']);
    assert.equal(initRun.status, 0, `fim:init failed: ${initRun.stderr}`);
    const initJson = parseTrailingJson(initRun.stdout);
    assert.equal(initJson.ok, true);
    assert.ok(initJson.fileCount > 0, 'Baseline must track at least 1 file');
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'config', 'fim-baseline.json')), 'config/fim-baseline.json missing');
    console.log(`[PASS] 1. fim:init tạo config/fim-baseline.json thành công (${initJson.fileCount} tệp SHA-256).`);

    const watchLogOffset = getLogByteSize();
    watchProc = spawn(process.execPath, ['--no-warnings', FIM_SCRIPT, '--watch'], {
      cwd: REPO_ROOT,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    await waitForLogMatch(
      watchLogOffset,
      (txt) => txt.includes('FIM watcher sẵn sàng'),
      8000,
      'FIM watcher ready'
    );

    const dropOffset = getLogByteSize();
    fs.writeFileSync(
      fakeShellPath,
      '// test webshell indicator for Stage 4 FIM acceptance check\nconsole.log("webshell");\n',
      'utf8'
    );

    const alertChunk = await waitForLogMatch(
      dropOffset,
      (txt) => (
        txt.includes('[CRITICAL]')
        && txt.includes('UNAUTHORIZED_NEW_FILE')
        && txt.includes('shell.js')
        && txt.includes('[DRY-RUN]')
      ),
      8000,
      'CRITICAL FIM alert for shell.js'
    );
    assert.ok(alertChunk.includes('scripts/security/shell.js'), 'Log must identify exact relative path scripts/security/shell.js');
    console.log('[PASS] 2. fim:watch phát hiện shell.js trái phép theo thời gian thực -> ghi CRITICAL & gửi cảnh báo.');

    watchProc.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => watchProc.once('close', resolve)),
      sleep(2000)
    ]);
    watchProc = null;

    fs.unlinkSync(fakeShellPath);
    const cleanCheckRun = runNode(FIM_SCRIPT, ['--check']);
    assert.equal(cleanCheckRun.status, 0, `fim:check after deleting shell.js failed: ${cleanCheckRun.stdout}`);
    console.log('[PASS] 3. Đã xóa shell.js và xác nhận fim:check trở về trạng thái sạch.');

    // -------------------------------------------------------------------------
    // TEST 2: FIM phát hiện FILE_MODIFIED & FILE_DELETED trên thư mục cách ly
    // -------------------------------------------------------------------------
    const isoWatchDir = path.join(tmpRoot, 'watched-src');
    const isoTargetFile = path.join(isoWatchDir, 'app.js');
    const isoBaselineFile = path.join(tmpRoot, 'iso-baseline.json');
    fs.mkdirSync(isoWatchDir, { recursive: true });
    fs.writeFileSync(isoTargetFile, 'module.exports = { safe: true };\n', 'utf8');

    initBaseline({
      repoRoot: tmpRoot,
      watchDirs: ['watched-src'],
      baselineFile: isoBaselineFile
    });
    const isoBaseline = loadBaseline(isoBaselineFile);

    fs.writeFileSync(isoTargetFile, 'module.exports = { safe: false, backdoor: 1 };\n', 'utf8');
    const modCheck = await runIntegrityCheck(isoBaseline, {
      repoRoot: tmpRoot,
      watchDirs: ['watched-src'],
      baselineFile: isoBaselineFile
    });
    assert.equal(modCheck.ok, false);
    assert.deepEqual(modCheck.modified, ['watched-src/app.js']);

    fs.unlinkSync(isoTargetFile);
    const delCheck = await runIntegrityCheck(isoBaseline, {
      repoRoot: tmpRoot,
      watchDirs: ['watched-src'],
      baselineFile: isoBaselineFile
    });
    assert.equal(delCheck.ok, false);
    assert.deepEqual(delCheck.deleted, ['watched-src/app.js']);
    console.log('[PASS] 4. FIM phát hiện chính xác cả thay đổi nội dung (FILE_MODIFIED) lẫn xóa tệp (FILE_DELETED).');

    // -------------------------------------------------------------------------
    // TEST 3: auto-backup.js từ chối khóa sai độ dài / thiếu khóa
    // -------------------------------------------------------------------------
    const missingKeyRun = runNode(BACKUP_SCRIPT, ['--once'], { BACKUP_ENCRYPTION_KEY: '' });
    assert.notEqual(missingKeyRun.status, 0, 'Missing BACKUP_ENCRYPTION_KEY must fail');
    assert.ok(missingKeyRun.stderr.includes('64 ký tự hex'), 'Must explain 64-hex requirement');

    const badKeyRun = runNode(BACKUP_SCRIPT, ['--once'], { BACKUP_ENCRYPTION_KEY: 'too-short-hex-key' });
    assert.notEqual(badKeyRun.status, 0, 'Invalid short key must fail');
    assert.ok(badKeyRun.stderr.includes('64 ký tự hex'), 'Must explain 64-hex requirement on malformed key');
    console.log('[PASS] 5. auto-backup.js từ chối chạy khi thiếu hoặc sai độ dài BACKUP_ENCRYPTION_KEY.');

    // -------------------------------------------------------------------------
    // TEST 4: auto-backup.js --once lưu bản .enc tại primary & secondary + retention
    // -------------------------------------------------------------------------
    const validKey = crypto.randomBytes(32).toString('hex');
    const sourceDb = path.join(REPO_ROOT, 'web-app', 'prisma', 'dev.db');
    assert.ok(fs.existsSync(sourceDb), 'web-app/prisma/dev.db must exist for backup acceptance test');
    const expectedDbHash = sha256File(sourceDb);

    const backupRun = runNode(BACKUP_SCRIPT, ['--once'], { BACKUP_ENCRYPTION_KEY: validKey });
    assert.equal(backupRun.status, 0, `backup:run --once failed: ${backupRun.stderr}`);
    const backupMeta = parseTrailingJson(backupRun.stdout);
    createdPrimaryEnc = backupMeta.primaryPath;
    createdSecondaryEnc = backupMeta.secondaryPath;

    assert.ok(fs.existsSync(createdPrimaryEnc), 'Primary .enc missing');
    assert.ok(fs.existsSync(createdSecondaryEnc), 'Secondary .enc missing');
    assert.equal(
      sha256File(createdPrimaryEnc),
      sha256File(createdSecondaryEnc),
      'Primary and secondary .enc checksums must match'
    );
    assert.ok(fs.statSync(createdPrimaryEnc).size > 28, 'Encrypted payload must exceed 28-byte IV+AuthTag header');
    console.log(`[PASS] 6. backup:run --once tạo tệp .enc giống hệt nhau ở backups/primary & backups/secondary (${backupMeta.fileName}).`);

    // Verify retention keeps only max N backups
    const retPrimary = path.join(tmpRoot, 'ret-primary');
    const retSecondary = path.join(tmpRoot, 'ret-secondary');
    const retEnv = {
      BACKUP_ENCRYPTION_KEY: validKey,
      BACKUP_PRIMARY_DIR: retPrimary,
      BACKUP_SECONDARY_DIR: retSecondary,
      BACKUP_RETENTION_COUNT: '2'
    };
    for (let i = 0; i < 3; i += 1) {
      const r = runNode(BACKUP_SCRIPT, ['--once'], retEnv);
      assert.equal(r.status, 0, `Retention backup run #${i + 1} failed: ${r.stderr}`);
      await sleep(30);
    }
    const keptPrimary = fs.readdirSync(retPrimary).filter((f) => f.endsWith('.enc'));
    const keptSecondary = fs.readdirSync(retSecondary).filter((f) => f.endsWith('.enc'));
    assert.equal(keptPrimary.length, 2, 'Primary retention must keep max 2 copies');
    assert.equal(keptSecondary.length, 2, 'Secondary retention must keep max 2 copies');
    console.log('[PASS] 7. Chính sách xoay vòng (retention=2) tự động xóa bản sao lưu cũ trên cả 2 vùng lưu trữ.');

    // -------------------------------------------------------------------------
    // TEST 5: restore-backup.js khôi phục khớp 100% SHA-256 bản gốc
    // -------------------------------------------------------------------------
    const restoredDbPath = path.join(tmpRoot, 'restored-dev.db');
    const restoreRun = runNode(
      RESTORE_SCRIPT,
      [createdPrimaryEnc, '--out', restoredDbPath],
      { BACKUP_ENCRYPTION_KEY: validKey }
    );
    assert.equal(restoreRun.status, 0, `backup:restore failed: ${restoreRun.stderr}`);
    const restoreMeta = parseTrailingJson(restoreRun.stdout);
    assert.equal(restoreMeta.sha256, expectedDbHash, 'Restored DB SHA-256 must match original dev.db 100%');
    assert.equal(sha256File(restoredDbPath), expectedDbHash, 'Restored file on disk must match original dev.db 100%');
    console.log(`[PASS] 8. backup:restore giải mã & khôi phục dữ liệu khớp 100% SHA-256 bản gốc (${expectedDbHash.slice(0, 16)}...).`);

    // -------------------------------------------------------------------------
    // TEST 6: Chỉnh sửa 1 byte trong tệp .enc -> bắt buộc lỗi xác thực GCM
    // -------------------------------------------------------------------------
    const tamperedCipherPath = path.join(tmpRoot, 'tampered-cipher.enc');
    const tamperedBytes = fs.readFileSync(createdPrimaryEnc);
    tamperedBytes[tamperedBytes.length - 1] ^= 0x01;
    fs.writeFileSync(tamperedCipherPath, tamperedBytes);

    const tamperedOutPath = path.join(tmpRoot, 'should-not-exist-1.db');
    const tamperOffset = getLogByteSize();
    const tamperRun = runNode(
      RESTORE_SCRIPT,
      [tamperedCipherPath, '--out', tamperedOutPath],
      { BACKUP_ENCRYPTION_KEY: validKey }
    );
    assert.notEqual(tamperRun.status, 0, 'Restoring a 1-byte-tampered ciphertext MUST fail');
    assert.equal(fs.existsSync(tamperedOutPath), false, 'Corrupted output file must never be written');
    const tamperLog = readAppendedLogUtf8(tamperOffset);
    assert.ok(tamperLog.includes('[CRITICAL]') && tamperLog.includes('AES-256-GCM'), 'Must log CRITICAL GCM auth failure');

    const tamperedTagPath = path.join(tmpRoot, 'tampered-tag.enc');
    const tagBytes = fs.readFileSync(createdPrimaryEnc);
    tagBytes[14] ^= 0x01; // Flip 1 bit inside AuthTag (bytes 12..27)
    fs.writeFileSync(tamperedTagPath, tagBytes);
    const tamperTagOut = path.join(tmpRoot, 'should-not-exist-2.db');
    const tamperTagRun = runNode(
      RESTORE_SCRIPT,
      [tamperedTagPath, '--out', tamperTagOut],
      { BACKUP_ENCRYPTION_KEY: validKey }
    );
    assert.notEqual(tamperTagRun.status, 0, 'Restoring with 1-bit-altered AuthTag MUST fail');
    assert.equal(fs.existsSync(tamperTagOut), false, 'Corrupted output file must never be written on AuthTag mismatch');

    const wrongKey = crypto.randomBytes(32).toString('hex');
    const wrongKeyOut = path.join(tmpRoot, 'should-not-exist-3.db');
    const wrongKeyRun = runNode(
      RESTORE_SCRIPT,
      [createdPrimaryEnc, '--out', wrongKeyOut],
      { BACKUP_ENCRYPTION_KEY: wrongKey }
    );
    assert.notEqual(wrongKeyRun.status, 0, 'Restoring with wrong BACKUP_ENCRYPTION_KEY MUST fail');
    console.log('[PASS] 9. Chỉnh sửa 1 byte Ciphertext/AuthTag hoặc sai khóa đều bị chặn & báo lỗi xác thực GCM.');

    console.log('\nTẤT CẢ 9 KIỂM THỬ NGHIỆM THU GIAI ĐOẠN 4/5 ĐÃ ĐẠT (9/9 PASS).');
  } finally {
    if (watchProc && !watchProc.killed) {
      watchProc.kill('SIGKILL');
    }
    if (fs.existsSync(fakeShellPath)) {
      fs.unlinkSync(fakeShellPath);
    }
    // Remove temporary backups created specifically by automated test suite so workspace stays tidy
    if (createdPrimaryEnc && fs.existsSync(createdPrimaryEnc)) {
      fs.unlinkSync(createdPrimaryEnc);
    }
    if (createdSecondaryEnc && fs.existsSync(createdSecondaryEnc)) {
      fs.unlinkSync(createdSecondaryEnc);
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n[FAIL] Kiểm thử Stage 4 thất bại:', err);
  process.exit(1);
});
