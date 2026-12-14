'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const logger = require('../utils/logger');
const { createListingAdapter } = require('../utils/listing-adapter');
const { startScheduler } = require('./listing-scanner');

const REPO_ROOT = logger.REPO_ROOT;
const SOURCE_MOCK = path.join(REPO_ROOT, 'config', 'mock-listings.json');

async function runTests() {
  const tmpFile = path.join(os.tmpdir(), `bds-mock-listings-${process.pid}-${Date.now()}.json`);
  fs.copyFileSync(SOURCE_MOCK, tmpFile);

  try {
    const logFile = logger.resolveLogFile();
    const initialLogSize = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;

    console.log('\n=== [TEST 1/3] Chạy CLI: node scripts/security/listing-scanner.js --once ===');
    const cliOut = execFileSync(
      process.execPath,
      ['--no-warnings', path.join('scripts', 'security', 'listing-scanner.js'), '--once'],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { ...process.env, LISTING_ADAPTER_DRIVER: 'mock', LISTING_MOCK_FILE: tmpFile }
      }
    );
    console.log(cliOut);

    const updated = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
    assert.equal(updated.length, 4);

    const clean = updated.find((x) => x.id === 'LST-2026-001');
    const scamKw = updated.find((x) => x.id === 'LST-2026-002');
    const badPhone = updated.find((x) => x.id === 'LST-2026-003');
    const badLink = updated.find((x) => x.id === 'LST-2026-004');

    // Clean listing stays ACTIVE with 0 flagReasons
    assert.equal(clean.status, 'ACTIVE');
    assert.deepEqual(clean.flagReasons, []);

    // Keyword scam listing flagged to PENDING_REVIEW
    assert.equal(scamKw.status, 'PENDING_REVIEW');
    assert.ok(scamKw.flagReasons.length >= 2, `Expected keyword flagReasons, got: ${JSON.stringify(scamKw.flagReasons)}`);
    assert.ok(scamKw.flagReasons.some((r) => r.includes('chuyển cọc giữ chỗ gấp')));
    assert.ok(scamKw.flagReasons.some((r) => r.includes('giá rẻ hơn thị trường 50%')));

    // Blacklisted phone listing flagged to PENDING_REVIEW (normalized from dots/hyphens/+84)
    assert.equal(badPhone.status, 'PENDING_REVIEW');
    assert.ok(badPhone.flagReasons.some((r) => r.includes('0900000999')));
    assert.ok(badPhone.flagReasons.some((r) => r.includes('0888999000')));

    // Disallowed / shortener URL listing flagged to PENDING_REVIEW
    assert.equal(badLink.status, 'PENDING_REVIEW');
    assert.ok(badLink.flagReasons.some((r) => r.includes('bit.ly')));
    assert.ok(badLink.flagReasons.some((r) => r.includes('scam-deposit-now.example')));

    // Verify idempotency: second --once run only scans the remaining ACTIVE clean listing and flags 0
    console.log('\n=== [TEST 2/3] Kiểm tra quét lại lần 2 (chỉ quét tin sạch còn ACTIVE) ===');
    const secondOut = execFileSync(
      process.execPath,
      ['--no-warnings', path.join('scripts', 'security', 'listing-scanner.js'), '--once'],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { ...process.env, LISTING_ADAPTER_DRIVER: 'mock', LISTING_MOCK_FILE: tmpFile }
      }
    );
    const jsonMatch = secondOut.match(/(?:^|\r?\n)(\{[\s\S]*\})\s*$/);
    assert.ok(jsonMatch, `Expected JSON report block in CLI output:\n${secondOut}`);
    const secondSummary = JSON.parse(jsonMatch[1]);
    assert.equal(secondSummary.scanned, 1);
    assert.equal(secondSummary.flaggedCount, 0);
    assert.deepEqual(secondSummary.clean, ['LST-2026-001']);

    // Verify WARN entries recorded in logs/security.log (slice by UTF-8 byte offset)
    const appendedLog = fs.readFileSync(logFile).subarray(initialLogSize).toString('utf8');
    assert.ok(appendedLog.includes('[WARN]') && appendedLog.includes('LST-2026-002'));
    assert.ok(appendedLog.includes('[WARN]') && appendedLog.includes('LST-2026-003'));
    assert.ok(appendedLog.includes('[WARN]') && appendedLog.includes('LST-2026-004'));
    assert.ok(!appendedLog.includes('LST-2026-001 chuyển sang PENDING_REVIEW'));

    // Verify cron scheduler setup & clean teardown + SQLite read-only adapter connectivity
    console.log('\n=== [TEST 3/3] Kiểm thử node-cron scheduler & SQLite adapter ===');
    const sched = startScheduler({
      cronExpression: '*/5 * * * *',
      registerSignals: false,
      mockFilePath: tmpFile
    });
    assert.equal(sched.cronExpression, '*/5 * * * *');
    await sched.runTick();
    sched.stop();

    const sqliteAdapter = createListingAdapter({ driver: 'sqlite' });
    const sqliteRows = sqliteAdapter.getAllListings();
    assert.ok(Array.isArray(sqliteRows), 'SQLite adapter getAllListings() must return an array');

    console.log('\n=== TÓM TẮT NGHIỆM THU MODULE 2 (listing-scanner.js) ===');
    console.log(JSON.stringify({
      ok: true,
      totalFixtures: updated.length,
      cleanListing: { id: clean.id, status: clean.status, flagReasons: clean.flagReasons },
      flaggedListings: [scamKw, badPhone, badLink].map((x) => ({
        id: x.id,
        status: x.status,
        flagReasons: x.flagReasons
      })),
      sqliteAdapterRowsVisible: sqliteRows.length,
      securityLogFile: path.relative(REPO_ROOT, logFile).replace(/\\/g, '/')
    }, null, 2));
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
}

runTests().catch((err) => {
  console.error('\n[FAIL] Test Listing Scanner thất bại:', err);
  process.exit(1);
});
