'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const logger = require('../utils/logger');
const { analyzePriceAnomalies } = require('./price-anomaly-detector');
const { normalizeDistrictName, evaluateRealtimeListingPrice } = require('../../web-app/src/utils/price-anomaly');

const REPO_ROOT = logger.REPO_ROOT;
const SOURCE_DB = path.join(REPO_ROOT, 'web-app', 'prisma', 'dev.db');
const DETECTOR_SCRIPT = path.join(REPO_ROOT, 'scripts', 'security', 'price-anomaly-detector.js');
const LOG_FILE = logger.resolveLogFile();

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

function createSeededTestDatabase(dbPath) {
  assert.ok(fs.existsSync(SOURCE_DB), `Source DB missing: ${SOURCE_DB}`);

  const src = new DatabaseSync(SOURCE_DB, { readOnly: true });
  const schemaRows = src.prepare(`
    SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name IN ('users', 'properties', 'notifications') AND sql IS NOT NULL
  `).all();
  src.close();

  const db = new DatabaseSync(dbPath);
  for (const row of schemaRows) {
    db.exec(`${row.sql};`);
  }

  const now = Date.now();
  const userInfo = db.prepare(`
    INSERT INTO users (email, full_name, phone, password_hash, role, password_changed_at, created_at)
    VALUES ('agent-price-test@bdsantoan.vn', 'Môi giới Kiểm thử Giá', '0901234567', 'dummy-hash', 'agent', ?, ?)
  `).run(now, now);
  const sellerId = Number(userInfo.lastInsertRowid);

  const insertProp = db.prepare(`
    INSERT INTO properties (
      code, seller_id, title, transaction_type, property_type, province, district, ward, address,
      price, price_unit, area, bedrooms, bathrooms, floors, direction, legal_status, description,
      lat, lng, moderation_status, moderation_note, is_visible, pushed_at, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, 'buy', ?, 'Hà Nội', ?, 'Dịch Vọng', 'Đường Cầu Giấy', ?, 'VND', ?, 3, 2, 1, 'Đông Nam',
      'Sổ đỏ / Sổ hồng', 'Tin kiểm thử bất thường giá bất động sản', 21.03, 105.79, 'approved', '', 1, ?, ?, ?, ?)
  `);

  const exp = now + 30 * 86400000;
  const rowsToSeed = [
    // Nhóm Cầu Giấy · Căn hộ · Mua (4 tin chuẩn 50–60 triệu/m²)
    ['CG-NORM-01', 'Căn hộ 100m² Cầu Giấy giá chuẩn 52tr/m²', 'Căn hộ', 'Quận Cầu Giấy', 5200000000, 100],
    ['CG-NORM-02', 'Căn hộ 90m² Cầu Giấy giá chuẩn 55tr/m²', 'Căn hộ', 'Quận Cầu Giấy', 4950000000, 90],
    ['CG-NORM-03', 'Căn hộ 110m² Cầu Giấy giá chuẩn 58tr/m²', 'Căn hộ', 'Quận Cầu Giấy', 6380000000, 110],
    ['CG-NORM-04', 'Căn hộ 100m² Cầu Giấy giá chuẩn 55tr/m²', 'Căn hộ', 'Quận Cầu Giấy', 5500000000, 100],
    // 1 tin giá rẻ ảo nghi vấn mồi câu (~20 triệu/m², lệch -63.6%)
    ['CG-BAIT-05', 'Căn hộ 100m² Cầu Giấy bán siêu rẻ 2 tỷ (20tr/m²)', 'Căn hộ', 'Quận Cầu Giấy', 2000000000, 100],
    // 1 tin nhập nhầm đơn vị (5 triệu thay vì 5 tỷ -> 0.05 triệu/m²)
    ['CG-TYPO-06', 'Căn hộ 100m² Cầu Giấy ghi nhầm 5 triệu', 'Căn hộ', 'Quận Cầu Giấy', 5000000, 100],
    // Bản ghi lỗi area = 0 cần được bỏ qua an toàn
    ['CG-ZERO-07', 'Tin lỗi diện tích bằng 0m²', 'Căn hộ', 'Quận Cầu Giấy', 5000000000, 0],
    // Nhóm ít hơn PRICE_MIN_SAMPLES (chỉ 2 tin) không được gắn cờ sai
    ['HK-SMALL-01', 'Biệt thự Hoàn Kiếm mẫu 1', 'Biệt thự', 'Quận Hoàn Kiếm', 16000000000, 200],
    ['HK-SMALL-02', 'Biệt thự Hoàn Kiếm mẫu 2', 'Biệt thự', 'Quận Hoàn Kiếm', 5000000000, 200]
  ];

  for (const [code, title, propType, district, price, area] of rowsToSeed) {
    insertProp.run(code, sellerId, title, propType, district, price, area, now, exp, now, now);
  }

  db.close();
  return sellerId;
}

async function main() {
  console.log('=== KIỂM CHỨNG NGHIỆM THU GIAI ĐOẠN 6/7 (PHÁT HIỆN BẤT THƯỜNG GIÁ BĐS) ===');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bds-stage6-test-'));
  const tmpDbPath = path.join(tmpRoot, 'price-anomaly-test.db');

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Kiểm tra quy tắc lệch dưới 2 độ lệch chuẩn (μ - 2σ) trên cụm ổn định
    // -------------------------------------------------------------------------
    const sigmaSample = [
      { id: 1, code: 'S1', district: 'Quận 1', propertyType: 'Căn hộ', transactionType: 'buy', status: 'ACTIVE', price: 5400000000, area: 100 },
      { id: 2, code: 'S2', district: 'Quận 1', propertyType: 'Căn hộ', transactionType: 'buy', status: 'ACTIVE', price: 5500000000, area: 100 },
      { id: 3, code: 'S3', district: 'Quận 1', propertyType: 'Căn hộ', transactionType: 'buy', status: 'ACTIVE', price: 5500000000, area: 100 },
      { id: 4, code: 'S4', district: 'Quận 1', propertyType: 'Căn hộ', transactionType: 'buy', status: 'ACTIVE', price: 5600000000, area: 100 },
      { id: 5, code: 'S5-DIP', district: 'Quận 1', propertyType: 'Căn hộ', transactionType: 'buy', status: 'ACTIVE', price: 4000000000, area: 100 }
    ];
    const sigmaAnalysis = analyzePriceAnomalies(sigmaSample);
    assert.equal(sigmaAnalysis.anomalies.length, 1, 'Only S5-DIP should trigger 2-sigma rule');
    assert.equal(sigmaAnalysis.anomalies[0].code, 'S5-DIP');
    assert.ok(sigmaAnalysis.anomalies[0].triggers.includes('BELOW_2_SIGMA'));
    console.log('[PASS] 1. Quy tắc thống kê (μ - 2σ) phát hiện chính xác tin lệch bất thường trên nhóm ổn định.');

    // -------------------------------------------------------------------------
    // TEST 2: Seed CSDL SQLite mẫu (4 chuẩn + 1 mồi câu 20tr/m² + 1 nhầm 5 triệu)
    // -------------------------------------------------------------------------
    const sellerId = createSeededTestDatabase(tmpDbPath);
    const logOffset = getLogByteSize();

    const scanRun = await runNodeAsync(
      DETECTOR_SCRIPT,
      ['--once', '--db', tmpDbPath]
    );
    assert.equal(scanRun.status, 0, `scan:price-anomaly --once failed: ${scanRun.stderr}`);
    const resJson = parseTrailingJson(scanRun.stdout);

    assert.equal(resJson.ok, true);
    assert.equal(resJson.skippedInvalid, 1, 'Listing with area = 0 must be skipped cleanly');
    assert.equal(resJson.skippedSmallGroups, 1, 'Small district group (< 3 samples) must be skipped');
    assert.equal(resJson.flaggedCount, 2, 'Exactly 2 anomalous listings must be flagged');
    console.log('[PASS] 2. Chạy CLI scan:price-anomaly --once gắn cờ đúng 2 tin bất thường & bỏ qua tin lỗi/ít mẫu.');

    // -------------------------------------------------------------------------
    // TEST 3: Xác minh trạng thái DB & phân loại lý do của từng bản ghi
    // -------------------------------------------------------------------------
    const verifyDb = new DatabaseSync(tmpDbPath, { readOnly: true });
    const rows = verifyDb.prepare('SELECT code, moderation_status, moderation_note, is_visible FROM properties').all();
    const notifs = verifyDb.prepare('SELECT user_id, category, title, body FROM notifications WHERE user_id = ?').all(sellerId);
    verifyDb.close();

    const byCode = Object.fromEntries(rows.map((r) => [r.code, r]));

    for (const normCode of ['CG-NORM-01', 'CG-NORM-02', 'CG-NORM-03', 'CG-NORM-04', 'CG-ZERO-07', 'HK-SMALL-01', 'HK-SMALL-02']) {
      assert.equal(byCode[normCode].moderation_status, 'approved', `${normCode} must remain approved`);
      assert.equal(byCode[normCode].is_visible, 1, `${normCode} must stay visible`);
    }

    assert.equal(byCode['CG-BAIT-05'].moderation_status, 'PRICE_ALERT');
    assert.equal(byCode['CG-BAIT-05'].is_visible, 0);
    assert.ok(
      byCode['CG-BAIT-05'].moderation_note.includes('Giá thấp bất thường so với mặt bằng khu vực (nghi vấn tin mồi câu)'),
      `Unexpected bait note: ${byCode['CG-BAIT-05'].moderation_note}`
    );

    assert.equal(byCode['CG-TYPO-06'].moderation_status, 'PRICE_ALERT');
    assert.equal(byCode['CG-TYPO-06'].is_visible, 0);
    assert.ok(
      byCode['CG-TYPO-06'].moderation_note.includes('Nghi vấn nhập nhầm đơn vị (tỷ thành triệu)'),
      `Unexpected typo note: ${byCode['CG-TYPO-06'].moderation_note}`
    );
    console.log('[PASS] 3. Cả 4 tin chuẩn giữ nguyên; CG-BAIT-05 -> mồi câu, CG-TYPO-06 -> nhầm đơn vị đều chuyển PRICE_ALERT.');

    assert.equal(notifs.length, 2, 'Owner must receive 2 in-app price confirmation notifications');
    assert.ok(notifs.every((n) => n.category === 'price_alert'));

    const appendedLog = readAppendedLogUtf8(logOffset);
    assert.ok(appendedLog.includes('[WARN]') && appendedLog.includes('price-anomaly-detector'));
    assert.ok(appendedLog.includes('CG-BAIT-05') && appendedLog.includes('CG-TYPO-06'));
    assert.ok(appendedLog.includes('[DRY-RUN]'), 'notifier.js must fire alerts');
    console.log('[PASS] 4. Đã ghi log WARN vào security.log, gửi cảnh báo notifier.js & tạo 2 thông báo xác nhận giá cho người đăng.');

    // Idempotency check: re-running once should find 0 new anomalies since the 2 flagged ones are already PRICE_ALERT
    const secondRun = await runNodeAsync(DETECTOR_SCRIPT, ['--once', '--db', tmpDbPath]);
    assert.equal(secondRun.status, 0);
    const secondJson = parseTrailingJson(secondRun.stdout);
    assert.equal(secondJson.flaggedCount, 0, 'Already flagged PRICE_ALERT listings must not trigger duplicate alerts');
    console.log('[PASS] 5. Kiểm tra idempotency: lần quét lại không báo trùng các tin đã mang trạng thái PRICE_ALERT.');

    // -------------------------------------------------------------------------
    // TEST 6: Kiểm tra đánh giá thời gian thực khi đăng tin trên Web API (chuẩn hóa quận & fallback)
    // -------------------------------------------------------------------------
    assert.equal(normalizeDistrictName('Quận Cầu Giấy'), normalizeDistrictName('Cầu Giấy'));
    const rtDb = new DatabaseSync(tmpDbPath, { readOnly: true });
    try {
      const validRealtime = evaluateRealtimeListingPrice(rtDb, {
        title: 'Mẫu 1 hợp lệ',
        district: 'Cầu Giấy',
        province: 'Hà Nội',
        propertyType: 'Căn hộ',
        transactionType: 'buy',
        price: 5500000000,
        area: 100
      });
      assert.equal(validRealtime.flagged, false, 'Mẫu 1 hợp lệ 55tr/m² không được gắn cờ');

      const baitRealtime = evaluateRealtimeListingPrice(rtDb, {
        title: 'Mẫu 2 mồi câu 2 tỷ',
        district: 'Cầu Giấy',
        province: 'Hà Nội',
        propertyType: 'Căn hộ',
        transactionType: 'buy',
        price: 2000000000,
        area: 100
      });
      assert.equal(baitRealtime.flagged, true, 'Mẫu 2 giá 2 tỷ / 100m² (20tr/m²) phải bị gắn cờ thời gian thực');
      assert.equal(baitRealtime.category, 'BAIT_LOW_PRICE');

      const fallbackTypoRealtime = evaluateRealtimeListingPrice(rtDb, {
        title: 'Mẫu nhập nhầm 5 triệu khi chọn mặc định TP. Thủ Đức',
        district: 'TP. Thủ Đức',
        province: 'TP. Hồ Chí Minh',
        propertyType: 'Căn hộ',
        transactionType: 'buy',
        price: 5000000,
        area: 100
      });
      assert.equal(fallbackTypoRealtime.flagged, true, 'Fallback phân khúc vẫn phải bắt được tin 5 triệu');
      assert.equal(fallbackTypoRealtime.category, 'UNIT_TYPO');
    } finally {
      rtDb.close();
    }
    console.log('[PASS] 6. Đánh giá thời gian thực POST/PUT chuẩn hóa quận/huyện & fallback bắt chuẩn Mẫu 1/Mẫu 2.');

    console.log('\nTẤT CẢ 6 KIỂM THỬ NGHIỆM THU GIAI ĐOẠN 6/7 ĐÃ ĐẠT (6/6 PASS).');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n[FAIL] Kiểm thử Stage 6 thất bại:', err);
  process.exitCode = 1;
});
