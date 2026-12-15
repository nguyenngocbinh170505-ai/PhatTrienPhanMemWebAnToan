'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const logger = require('../utils/logger');

const REPO_ROOT = logger.REPO_ROOT;
const SOURCE_DB = path.join(REPO_ROOT, 'web-app', 'prisma', 'dev.db');
const CLEANER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'security', 'data-retention-cleaner.js');
const LOG_FILE = logger.resolveLogFile();

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

function parseTrailingJson(stdout) {
  const text = String(stdout || '');
  const match = text.match(/(?:^|\r?\n)(\{\r?\n[\s\S]*\})\s*$/);
  if (!match) {
    throw new Error(`Could not locate trailing JSON object in stdout:\n${text}`);
  }
  return JSON.parse(match[1]);
}

function getLogByteSize() {
  if (!fs.existsSync(LOG_FILE)) return 0;
  return fs.statSync(LOG_FILE).size;
}

function readAppendedLogUtf8(byteOffset) {
  if (!fs.existsSync(LOG_FILE)) return '';
  return fs.readFileSync(LOG_FILE).subarray(byteOffset).toString('utf8');
}

function runNodeAsync(scriptPath, args = [], extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', scriptPath, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timeout running ${path.basename(scriptPath)}`));
    }, 30000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

function setupSeededFixtures(tmpDbPath, tmpUploadsDir, tmpDocsDir) {
  assert.ok(fs.existsSync(SOURCE_DB), `Source DB missing: ${SOURCE_DB}`);
  fs.mkdirSync(tmpUploadsDir, { recursive: true });
  fs.mkdirSync(tmpDocsDir, { recursive: true });

  const src = new DatabaseSync(SOURCE_DB, { readOnly: true });
  const schemaRows = src.prepare(`
    SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name IN ('users', 'properties', 'leads', 'documents', 'notifications') AND sql IS NOT NULL
  `).all();
  src.close();

  const db = new DatabaseSync(tmpDbPath);
  for (const row of schemaRows) {
    db.exec(`${row.sql};`);
  }

  const now = Date.now();
  const sellerInfo = db.prepare(`
    INSERT INTO users (email, full_name, phone, password_hash, role, password_changed_at, created_at)
    VALUES ('seller-retention@bdsantoan.vn', 'Chủ tin Kiểm thử Retention', '0909888777', 'dummy-hash', 'agent', ?, ?)
  `).run(now, now);
  const sellerId = Number(sellerInfo.lastInsertRowid);

  // Create physical files on disk
  const oldOrphanPath = path.join(tmpUploadsDir, 'old-orphan-30h.jpg');
  const freshOrphanPath = path.join(tmpUploadsDir, 'fresh-orphan-1m.jpg');
  const referencedImgPath = path.join(tmpUploadsDir, 'active-referenced-40h.jpg');
  const oldLegalPdfPath = path.join(tmpDocsDir, 'so-do-cu-100d.pdf');

  fs.writeFileSync(oldOrphanPath, Buffer.alloc(4096, 0xab));
  fs.writeFileSync(freshOrphanPath, Buffer.alloc(2048, 0xcd));
  fs.writeFileSync(referencedImgPath, Buffer.alloc(3072, 0xef));
  fs.writeFileSync(oldLegalPdfPath, Buffer.from('%PDF-1.4\n% Fake historical legal scan 100d\n%%EOF\n', 'utf8'));

  // Adjust mtimes cleanly
  const oldOrphanTime = new Date(now - 30 * HOUR_MS);
  const freshOrphanTime = new Date(now - 60 * 1000);
  const refImgTime = new Date(now - 40 * HOUR_MS);
  fs.utimesSync(oldOrphanPath, oldOrphanTime, oldOrphanTime);
  fs.utimesSync(freshOrphanPath, freshOrphanTime, freshOrphanTime);
  fs.utimesSync(referencedImgPath, refImgTime, refImgTime);

  const insProp = db.prepare(`
    INSERT INTO properties (
      code, seller_id, title, transaction_type, property_type, province, district, ward, address,
      price, price_unit, area, description, images_json, lat, lng,
      sale_status, moderation_status, moderation_note, is_visible, pushed_at, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, 'buy', 'Căn hộ', 'Hà Nội', 'Quận Cầu Giấy', 'Dịch Vọng', 'Địa chỉ kiểm thử',
      5500000000, 'VND', 100, ?, ?, 21.03, 105.79, ?, ?, '', ?, ?, ?, ?, ?)
  `);

  const ts10d = now - 10 * DAY_MS;
  const ts50d = now - 50 * DAY_MS;
  const ts100d = now - 100 * DAY_MS;

  const actRes = insProp.run(
    'ACT-10D', sellerId, 'Tin còn hạn 10 ngày', 'Mô tả sạch còn hạn',
    JSON.stringify([`/uploads/active-referenced-40h.jpg`]),
    'available', 'approved', 1, ts10d, now + 35 * DAY_MS, ts10d, ts10d
  );

  const expRes = insProp.run(
    'EXP-50D', sellerId, 'Tin hết hạn 50 ngày', 'Tin đã quá hạn 45 ngày chưa gia hạn',
    '[]',
    'available', 'approved', 1, ts50d, ts50d + 30 * DAY_MS, ts50d, ts50d
  );

  const soldRes = insProp.run(
    'SOLD-100D', sellerId, 'Giao dịch đã chốt 100 ngày trước', 'Liên hệ chủ cũ 0987654321 trước khi ẩn danh',
    '[]',
    'sold', 'approved', 0, ts100d, ts100d + 30 * DAY_MS, ts100d, ts100d
  );
  const soldId = Number(soldRes.lastInsertRowid);

  // Old closed/sold lead with sensitive phone + email
  const leadRes = db.prepare(`
    INSERT INTO leads (property_id, seller_id, lead_type, customer_name, customer_phone, customer_email, message, status, created_at)
    VALUES (?, ?, 'appointment', 'Nguyễn Văn Khách Cũ', '0912345678', 'khachhang100@safeland.vn', 'Đặt lịch xem nhà 100 ngày trước', 'closed', ?)
  `).run(soldId, sellerId, ts100d);

  // Old legal scan PDF attached to SOLD-100D
  const docRes = db.prepare(`
    INSERT INTO documents (uuid_name, original_name, mime_type, size_bytes, sha256_hash, doc_category, scan_status, storage_path, owner_id, property_id, created_at)
    VALUES ('so-do-cu-100d.pdf', 'so-do-ban-scan.pdf', 'application/pdf', ?, 'deadbeef1234', 'so_do', 'verified', ?, ?, ?, ?)
  `).run(fs.statSync(oldLegalPdfPath).size, oldLegalPdfPath, sellerId, soldId, ts100d);

  db.close();

  return {
    sellerId,
    activeId: Number(actRes.lastInsertRowid),
    expiredId: Number(expRes.lastInsertRowid),
    soldId,
    leadId: Number(leadRes.lastInsertRowid),
    docId: Number(docRes.lastInsertRowid),
    oldOrphanPath,
    freshOrphanPath,
    referencedImgPath,
    oldLegalPdfPath
  };
}

async function main() {
  console.log('=== KIỂM CHỨNG NGHIỆM THU GIAI ĐOẠN 7/7 (CLEANUP, EXPIRE & ANONYMIZATION) ===');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bds-stage7-test-'));
  const tmpDbPath = path.join(tmpRoot, 'retention-test.db');
  const tmpUploadsDir = path.join(tmpRoot, 'uploads');
  const tmpDocsDir = path.join(tmpRoot, 'private-docs');

  try {
    const fx = setupSeededFixtures(tmpDbPath, tmpUploadsDir, tmpDocsDir);
    const baseArgs = ['--db', tmpDbPath, '--uploads-dir', tmpUploadsDir, '--docs-dir', tmpDocsDir];

    // -------------------------------------------------------------------------
    // TEST 1: --dry-run mô phỏng chính xác nhưng KHÔNG xóa tệp hay sửa DB
    // -------------------------------------------------------------------------
    const dryRun = await runNodeAsync(CLEANER_SCRIPT, [...baseArgs, '--once', '--dry-run']);
    assert.equal(dryRun.status, 0, `cleanup --dry-run failed: ${dryRun.stderr}`);
    const dryJson = parseTrailingJson(dryRun.stdout);

    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.summary.orphanFilesDeleted, 1, 'Dry-run must report 1 deletable old orphan');
    assert.equal(dryJson.summary.orphanGraceSkipped, 1, 'Dry-run must report 1 file skipped by 24h grace period');
    assert.equal(dryJson.summary.listingsExpired, 1, 'Dry-run must report 1 listing ready to expire (EXP-50D)');
    assert.equal(dryJson.summary.leadsAnonymized, 1, 'Dry-run must report 1 old lead to anonymize');
    assert.equal(dryJson.summary.legalDocsPurged, 1, 'Dry-run must report 1 legal doc PDF to purge');

    // Assert zero destructive mutations after --dry-run
    assert.equal(fs.existsSync(fx.oldOrphanPath), true, '--dry-run must NOT delete old orphan file');
    assert.equal(fs.existsSync(fx.freshOrphanPath), true);
    assert.equal(fs.existsSync(fx.referencedImgPath), true);
    assert.equal(fs.existsSync(fx.oldLegalPdfPath), true, '--dry-run must NOT delete legal scan PDF');

    const dbCheckDry = new DatabaseSync(tmpDbPath, { readOnly: true });
    assert.equal(dbCheckDry.prepare('SELECT moderation_status FROM properties WHERE id = ?').get(fx.expiredId).moderation_status, 'approved');
    assert.equal(dbCheckDry.prepare('SELECT customer_phone FROM leads WHERE id = ?').get(fx.leadId).customer_phone, '0912345678');
    dbCheckDry.close();
    console.log('[PASS] 1. cleanup:dry-run thống kê chính xác và giữ nguyên vẹn 100% tệp/DB (không sửa đổi).');

    // -------------------------------------------------------------------------
    // TEST 2: Chạy thật (--once) xử lý tuần tự 3 tác vụ A, B, C
    // -------------------------------------------------------------------------
    const logOffset = getLogByteSize();
    const liveRun = await runNodeAsync(CLEANER_SCRIPT, [...baseArgs, '--once']);
    assert.equal(liveRun.status, 0, `cleanup --once failed: ${liveRun.stderr}`);
    const liveJson = parseTrailingJson(liveRun.stdout);

    assert.equal(liveJson.dryRun, false);
    assert.equal(liveJson.summary.orphanFilesDeleted, 1);
    assert.equal(liveJson.summary.orphanGraceSkipped, 1);
    assert.equal(liveJson.summary.listingsExpired, 1);
    assert.equal(liveJson.summary.leadsAnonymized, 1);
    assert.equal(liveJson.summary.legalDocsPurged, 1);
    assert.ok(liveJson.summary.freedBytes > 4096, 'Total freed bytes must include old orphan + PDF');

    // Verify Task A physical filesystem outcomes
    assert.equal(fs.existsSync(fx.oldOrphanPath), false, 'Old orphan (>24h) must be unlinked');
    assert.equal(fs.existsSync(fx.freshOrphanPath), true, 'Fresh orphan (1m ago) MUST be preserved by 24h grace period');
    assert.equal(fs.existsSync(fx.referencedImgPath), true, 'DB-referenced image MUST never be deleted');
    console.log('[PASS] 2. Tác vụ A: Xóa tệp mồ côi >24h; bảo vệ đúng tệp vừa tạo 1 phút và tệp đang tham chiếu DB.');

    // Verify Task B & Task C database + filesystem outcomes
    const dbCheckLive = new DatabaseSync(tmpDbPath, { readOnly: true });
    const actProp = dbCheckLive.prepare('SELECT moderation_status, is_visible FROM properties WHERE id = ?').get(fx.activeId);
    const expProp = dbCheckLive.prepare('SELECT moderation_status, sale_status, is_visible FROM properties WHERE id = ?').get(fx.expiredId);
    const soldProp = dbCheckLive.prepare('SELECT description, moderation_note FROM properties WHERE id = ?').get(fx.soldId);
    const maskedLead = dbCheckLive.prepare('SELECT customer_phone, customer_email, status FROM leads WHERE id = ?').get(fx.leadId);
    const purgedDoc = dbCheckLive.prepare('SELECT storage_path, scan_status FROM documents WHERE id = ?').get(fx.docId);
    const sellerNotifs = dbCheckLive.prepare('SELECT category, title FROM notifications WHERE user_id = ?').all(fx.sellerId);
    dbCheckLive.close();

    assert.equal(actProp.moderation_status, 'approved', '10-day listing must remain approved');
    assert.equal(expProp.moderation_status, 'EXPIRED', '50-day listing must transition to EXPIRED');
    assert.equal(expProp.is_visible, 0, 'Expired listing must be hidden from public');
    assert.ok(sellerNotifs.some((n) => n.category === 'listing_expired'), 'Owner must receive expiry renewal notification');
    console.log('[PASS] 3. Tác vụ B: Tin 50 ngày chuyển sang EXPIRED + thông báo nhắc gia hạn; tin 10 ngày giữ nguyên.');

    assert.equal(maskedLead.customer_phone, '091****678', 'Phone 0912345678 must mask to 091****678');
    assert.equal(maskedLead.customer_email, '', 'Customer email must be cleared');
    assert.equal(maskedLead.status, 'anonymized');
    assert.ok(soldProp.description.includes('098****321'), 'Phone inside old description must also be masked');
    assert.ok(soldProp.moderation_note.includes('[ANONYMIZED '), 'Property note must carry [ANONYMIZED] marker');
    assert.equal(fs.existsSync(fx.oldLegalPdfPath), false, 'Physical legal scan PDF must be permanently deleted');
    assert.equal(purgedDoc.storage_path, '', 'DB document storage_path must be cleared');
    assert.equal(purgedDoc.scan_status, 'anonymized');
    console.log('[PASS] 4. Tác vụ C: Mask SĐT 0912345678 -> 091****678, ẩn danh giao dịch 100 ngày & xóa vĩnh viễn sổ đỏ cũ.');

    // Verify security.log & notifier output
    const logChunk = readAppendedLogUtf8(logOffset);
    assert.ok(logChunk.includes('[data-retention-cleaner]') && logChunk.includes('Tóm tắt dọn dẹp dữ liệu'));
    assert.ok(logChunk.includes('[DRY-RUN] Nhắc gia hạn tin đăng hết hạn'));

    // -------------------------------------------------------------------------
    // TEST 3: Idempotency check
    // -------------------------------------------------------------------------
    const rerun = await runNodeAsync(CLEANER_SCRIPT, [...baseArgs, '--once']);
    assert.equal(rerun.status, 0);
    const rerunJson = parseTrailingJson(rerun.stdout);
    assert.equal(rerunJson.summary.orphanFilesDeleted, 0);
    assert.equal(rerunJson.summary.listingsExpired, 0);
    assert.equal(rerunJson.summary.leadsAnonymized, 0);
    assert.equal(rerunJson.summary.legalDocsPurged, 0);
    console.log('[PASS] 5. Kiểm tra idempotency & logs/security.log: chạy lại không xử lý trùng lặp.');

    console.log('\nTẤT CẢ 5 KIỂM THỬ NGHIỆM THU GIAI ĐOẠN 7/7 ĐÃ ĐẠT (5/5 PASS).');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n[FAIL] Kiểm thử Stage 7 thất bại:', err);
  process.exitCode = 1;
});
