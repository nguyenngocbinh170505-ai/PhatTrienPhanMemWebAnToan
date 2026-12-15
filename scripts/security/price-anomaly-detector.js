'use strict';

const path = require('node:path');
const cron = require('node-cron');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');
const { createPrismaBridge } = require('../utils/prisma-bridge');
const { normalizeDistrictName } = require('../../web-app/src/utils/price-anomaly');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

const SCANNABLE_STATUSES = new Set(['ACTIVE', 'NEW', 'APPROVED', 'PENDING', 'FLAGGED']);
const BASELINE_STATUSES = new Set(['ACTIVE', 'APPROVED', 'NEW', 'PENDING']);

/**
 * Load configuration for Price Anomaly Detector from environment and overrides.
 * @param {object} [overrides]
 * @returns {object}
 */
function getConfig(overrides = {}) {
  const dropThreshold = Number(
    overrides.dropThreshold !== undefined ? overrides.dropThreshold : (process.env.PRICE_DROP_THRESHOLD || 0.45)
  );
  const minSamples = Number(
    overrides.minSamples !== undefined ? overrides.minSamples : (process.env.PRICE_MIN_SAMPLES || 3)
  );
  const sigmaMultiplier = Number(
    overrides.sigmaMultiplier !== undefined ? overrides.sigmaMultiplier : (process.env.PRICE_SIGMA_MULTIPLIER || 2)
  );
  const unitTypoRatio = Number(
    overrides.unitTypoRatio !== undefined ? overrides.unitTypoRatio : (process.env.PRICE_UNIT_TYPO_RATIO || 10)
  );
  const stableCvMax = Number(
    overrides.stableCvMax !== undefined ? overrides.stableCvMax : (process.env.PRICE_STABLE_CV_MAX || 0.35)
  );
  const minSigmaDrop = Number(
    overrides.minSigmaDrop !== undefined ? overrides.minSigmaDrop : (process.env.PRICE_SIGMA_MIN_DROP || 0.20)
  );

  return {
    cronExpression: String(overrides.cronExpression || process.env.PRICE_SCAN_CRON || '*/10 * * * *').trim(),
    dropThreshold: Number.isFinite(dropThreshold) ? Math.min(0.95, Math.max(0.05, dropThreshold)) : 0.45,
    minSamples: Number.isFinite(minSamples) ? Math.max(2, Math.floor(minSamples)) : 3,
    sigmaMultiplier: Number.isFinite(sigmaMultiplier) ? Math.max(1, sigmaMultiplier) : 2,
    unitTypoRatio: Number.isFinite(unitTypoRatio) ? Math.max(2, unitTypoRatio) : 10,
    stableCvMax: Number.isFinite(stableCvMax) ? Math.max(0.05, stableCvMax) : 0.35,
    minSigmaDrop: Number.isFinite(minSigmaDrop) ? Math.min(0.45, Math.max(0.05, minSigmaDrop)) : 0.20,
    driver: overrides.driver || process.env.PRICE_DB_DRIVER || 'sqlite',
    sqlitePath: overrides.sqlitePath || process.env.PRICE_SQLITE_PATH
  };
}

function formatMillionPerM2(vndPerM2) {
  return (Number(vndPerM2) / 1_000_000).toFixed(2);
}

/**
 * Calculate arithmetic mean, population standard deviation, median, and coefficient of variation.
 * @param {number[]} values
 * @returns {{ count: number, mean: number, stdDev: number, median: number, cv: number }}
 */
function computeStats(values) {
  if (!Array.isArray(values) || values.length === 0) {
    return { count: 0, mean: 0, stdDev: 0, median: 0, cv: 0 };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];

  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = sum / values.length;
  const variance = values.reduce((acc, v) => acc + ((v - mean) ** 2), 0) / values.length;
  const stdDev = Math.sqrt(variance);
  const cv = mean > 0 ? stdDev / mean : 0;

  return {
    count: values.length,
    mean,
    stdDev,
    median,
    cv
  };
}

/**
 * Classify probable root cause for an unusually low real estate unit price.
 * @param {number} unitPrice
 * @param {number} areaMean
 * @param {number} unitTypoRatio
 * @returns {{ category: 'UNIT_TYPO'|'BAIT_LOW_PRICE', reason: string, ownerSuggestion: string }}
 */
function classifyAnomaly(unitPrice, areaMean, unitTypoRatio = 10) {
  if (unitPrice > 0 && (areaMean / unitPrice) >= unitTypoRatio) {
    return {
      category: 'UNIT_TYPO',
      reason: 'Nghi vấn nhập nhầm đơn vị (tỷ thành triệu)',
      ownerSuggestion: 'Vui lòng kiểm tra lại đơn vị tiền tệ (VNĐ/tỷ so với triệu) trên tin đăng và cập nhật lại để hệ thống duyệt hiển thị.'
    };
  }

  return {
    category: 'BAIT_LOW_PRICE',
    reason: 'Giá thấp bất thường so với mặt bằng khu vực (nghi vấn tin mồi câu)',
    ownerSuggestion: 'Đơn giá/m² hiện thấp bất thường so với mặt bằng khu vực. Vui lòng xác nhận lại mức giá thực tế hoặc bổ sung chứng từ giải trình.'
  };
}

/**
 * Analyze listings grouped by (district, propertyType, transactionType) for price anomalies.
 * @param {object[]} listings
 * @param {object} [cfg]
 * @returns {object}
 */
function analyzePriceAnomalies(listings, cfg = getConfig()) {
  const validListings = [];
  let skippedInvalid = 0;

  for (const row of listings) {
    const price = Number(row.price);
    const area = Number(row.area);
    const district = String(row.district || '').trim();
    const propertyType = String(row.propertyType || '').trim();
    const txType = String(row.transactionType || 'buy').trim().toLowerCase();

    if (!Number.isFinite(price) || !Number.isFinite(area) || price <= 0 || area <= 0 || !district || !propertyType) {
      skippedInvalid += 1;
      continue;
    }

    validListings.push({
      ...row,
      price,
      area,
      unitPrice: price / area,
      district,
      propertyType,
      transactionType: txType,
      normStatus: String(row.status || '').trim().toUpperCase()
    });
  }

  // Group by normalized (district, propertyType, transactionType) so "Quận Cầu Giấy" === "Cầu Giấy"
  const groups = new Map();
  for (const item of validListings) {
    if (item.normStatus === 'PRICE_ALERT' || item.normStatus === 'REJECTED' || item.normStatus === 'REMOVED') {
      continue;
    }
    const normDistrict = normalizeDistrictName(item.district) || item.district.toLowerCase();
    const key = `${normDistrict}||${item.propertyType}||${item.transactionType}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  let groupsEvaluated = 0;
  let skippedSmallGroups = 0;
  const anomalies = [];
  const groupSummaries = [];

  for (const [groupKey, groupItems] of groups.entries()) {
    const baselinePool = groupItems.filter((g) => BASELINE_STATUSES.has(g.normStatus));
    if (baselinePool.length < cfg.minSamples) {
      skippedSmallGroups += 1;
      continue;
    }

    groupsEvaluated += 1;
    const poolStats = computeStats(baselinePool.map((g) => g.unitPrice));

    // Trim severe downward outliers (< 25% of group median) so extreme typos do not depress μ
    const robustPool = baselinePool.filter((g) => g.unitPrice >= poolStats.median * 0.25);
    const effectivePool = robustPool.length >= cfg.minSamples ? robustPool : baselinePool;

    const summaryStats = computeStats(effectivePool.map((g) => g.unitPrice));
    groupSummaries.push({
      groupKey,
      district: groupItems[0].district,
      propertyType: groupItems[0].propertyType,
      transactionType: groupItems[0].transactionType,
      sampleCount: effectivePool.length,
      meanUnitPrice: Math.round(summaryStats.mean),
      stdDevUnitPrice: Math.round(summaryStats.stdDev),
      medianUnitPrice: Math.round(summaryStats.median)
    });

    for (const candidate of groupItems) {
      if (!SCANNABLE_STATUSES.has(candidate.normStatus)) continue;

      let peers = effectivePool.filter((p) => String(p.id) !== String(candidate.id));
      if (peers.length < cfg.minSamples) {
        peers = baselinePool.filter(
          (p) => String(p.id) !== String(candidate.id) && p.unitPrice >= poolStats.median * 0.1
        );
      }
      if (peers.length < cfg.minSamples) {
        peers = baselinePool.filter((p) => String(p.id) !== String(candidate.id));
      }
      if (peers.length < cfg.minSamples) continue;

      const stats = computeStats(peers.map((p) => p.unitPrice));
      if (stats.mean <= 0) continue;

      const dropRatio = (stats.mean - candidate.unitPrice) / stats.mean;
      const belowFloor = candidate.unitPrice < (stats.mean * (1 - cfg.dropThreshold));
      const sigmaThresholdPrice = stats.mean - (cfg.sigmaMultiplier * stats.stdDev);
      const belowTwoSigma = (
        stats.stdDev > 0
        && stats.cv <= cfg.stableCvMax
        && dropRatio >= cfg.minSigmaDrop
        && candidate.unitPrice < sigmaThresholdPrice
      );

      if (!belowFloor && !belowTwoSigma) continue;

      const classification = classifyAnomaly(candidate.unitPrice, stats.mean, cfg.unitTypoRatio);
      const triggers = [];
      if (belowFloor) triggers.push(`BELOW_FLOOR_${Math.round(cfg.dropThreshold * 100)}PCT`);
      if (belowTwoSigma) triggers.push(`BELOW_${cfg.sigmaMultiplier}_SIGMA`);

      anomalies.push({
        id: candidate.id,
        code: candidate.code,
        title: candidate.title,
        district: candidate.district,
        propertyType: candidate.propertyType,
        transactionType: candidate.transactionType,
        price: candidate.price,
        area: candidate.area,
        unitPrice: Math.round(candidate.unitPrice),
        areaMean: Math.round(stats.mean),
        areaStdDev: Math.round(stats.stdDev),
        areaMedian: Math.round(stats.median),
        peerSamples: peers.length,
        dropPercent: Math.round(dropRatio * 1000) / 10,
        triggers,
        category: classification.category,
        reason: classification.reason,
        ownerSuggestion: classification.ownerSuggestion,
        ownerId: candidate.ownerId,
        ownerEmail: candidate.ownerEmail,
        ownerName: candidate.ownerName
      });
    }
  }

  return {
    totalListings: listings.length,
    validListings: validListings.length,
    skippedInvalid,
    groupsEvaluated,
    skippedSmallGroups,
    anomalies,
    groupSummaries
  };
}

/**
 * Run one complete price anomaly scan cycle and safely close DB connection afterward.
 * @param {object} [overrides]
 * @returns {Promise<object>}
 */
async function runPriceAnomalyScan(overrides = {}) {
  const cfg = getConfig(overrides);
  const bridge = createPrismaBridge(cfg);

  try {
    const listings = await bridge.fetchAllProperties();
    const analysis = analyzePriceAnomalies(listings, cfg);
    const flagged = [];

    for (const item of analysis.anomalies) {
      const unitM = formatMillionPerM2(item.unitPrice);
      const meanM = formatMillionPerM2(item.areaMean);
      const stdM = formatMillionPerM2(item.areaStdDev);

      const dbNote = `[price-anomaly-detector] ${item.reason} | Đơn giá: ${unitM} tr/m² vs TB khu vực: ${meanM} tr/m² (lệch -${item.dropPercent}%, σ=${stdM} tr/m²)`;
      const ownerBody = `Tin đăng ${item.code} (${item.district} · ${item.propertyType}) có đơn giá ${unitM} tr/m², thấp hơn ${item.dropPercent}% so với mặt bằng khu vực (${meanM} tr/m²). ${item.reason}. ${item.ownerSuggestion}`;

      await bridge.flagPriceAnomaly(item.id, {
        status: 'PRICE_ALERT',
        note: dbNote,
        ownerId: item.ownerId,
        ownerTitle: `Xác nhận lại giá tin ${item.code} (${item.reason})`,
        ownerBody
      });

      logger.warn('price-anomaly-detector', `Gắn cờ PRICE_ALERT cho tin ${item.code}: ${item.reason}`, {
        id: item.id,
        code: item.code,
        district: item.district,
        propertyType: item.propertyType,
        unitPriceVndPerM2: item.unitPrice,
        areaMeanVndPerM2: item.areaMean,
        areaStdDevVndPerM2: item.areaStdDev,
        dropPercent: item.dropPercent,
        category: item.category,
        triggers: item.triggers,
        ownerEmail: item.ownerEmail || 'unknown'
      });

      await sendAlert({
        level: 'WARN',
        title: `Cảnh báo giá bất thường (${item.code} · ${item.district})`,
        message: `${item.reason}. Đơn giá ${unitM} tr/m² so với trung bình khu vực ${meanM} tr/m² (giảm ${item.dropPercent}%). Đã gửi yêu cầu xác nhận giá tới người đăng (${item.ownerEmail || 'ID ' + item.ownerId}).`,
        meta: {
          code: item.code,
          district: item.district,
          propertyType: item.propertyType,
          category: item.category,
          unitPriceMillionM2: Number(unitM),
          areaMeanMillionM2: Number(meanM),
          dropPercent: item.dropPercent,
          ownerEmail: item.ownerEmail
        }
      });

      flagged.push({
        id: item.id,
        code: item.code,
        status: 'PRICE_ALERT',
        category: item.category,
        reason: item.reason,
        unitPriceMillionM2: Number(unitM),
        areaMeanMillionM2: Number(meanM),
        dropPercent: item.dropPercent,
        triggers: item.triggers
      });
    }

    logger.info(
      'price-anomaly-detector',
      `Hoàn tất quét giá bất thường (${analysis.validListings}/${analysis.totalListings} tin hợp lệ, ${analysis.groupsEvaluated} nhóm đủ mẫu >= ${cfg.minSamples}, gắn cờ ${flagged.length} tin).`,
      {
        driver: bridge.driver,
        flaggedCount: flagged.length,
        skippedInvalid: analysis.skippedInvalid,
        skippedSmallGroups: analysis.skippedSmallGroups
      }
    );

    return {
      ok: true,
      driver: bridge.driver,
      totalListings: analysis.totalListings,
      validListings: analysis.validListings,
      skippedInvalid: analysis.skippedInvalid,
      groupsEvaluated: analysis.groupsEvaluated,
      skippedSmallGroups: analysis.skippedSmallGroups,
      flaggedCount: flagged.length,
      flagged,
      groupSummaries: analysis.groupSummaries
    };
  } finally {
    await bridge.$disconnect();
  }
}

/**
 * Start node-cron scheduled scanner with graceful SIGINT/SIGTERM handling.
 * @param {object} [overrides]
 */
function startScheduler(overrides = {}) {
  const cfg = getConfig(overrides);
  if (!cron.validate(cfg.cronExpression)) {
    throw new Error(`Biểu thức cron không hợp lệ (${cfg.cronExpression}).`);
  }

  let running = false;
  let activePromise = null;

  const task = cron.schedule(cfg.cronExpression, async () => {
    if (running) {
      logger.warn('price-anomaly-detector', 'Bỏ qua chu kỳ quét giá vì phiên trước chưa hoàn tất.');
      return;
    }
    running = true;
    activePromise = runPriceAnomalyScan(overrides)
      .catch((err) => {
        logger.critical('price-anomaly-detector', `Lỗi chu kỳ quét giá định kỳ: ${err.message}`);
      })
      .finally(() => {
        running = false;
        activePromise = null;
      });
    await activePromise;
  });

  const stop = async () => {
    task.stop();
    if (activePromise) {
      await activePromise;
    }
    logger.info('price-anomaly-detector', 'Đã dừng bộ lập lịch quét bất thường giá an toàn.');
  };

  if (overrides.registerSignals !== false) {
    const onSignal = async (sig) => {
      logger.info('price-anomaly-detector', `Nhận tín hiệu ${sig}, đang đóng kết nối và thoát an toàn...`);
      try {
        await stop();
      } finally {
        process.exitCode = 0;
      }
    };
    process.once('SIGINT', () => { void onSignal('SIGINT'); });
    process.once('SIGTERM', () => { void onSignal('SIGTERM'); });
  }

  logger.info(
    'price-anomaly-detector',
    `Đã bật bộ quét bất thường giá tự động (cron: "${cfg.cronExpression}", ngưỡng giảm >= ${Math.round(cfg.dropThreshold * 100)}%, tối thiểu ${cfg.minSamples} mẫu/nhóm).`
  );

  return { task, stop, cronExpression: cfg.cronExpression };
}

function parseCliArgs(argv) {
  const opts = { once: false };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--once') opts.once = true;
    else if (arg === '--db' && args[i + 1]) opts.sqlitePath = args[++i];
    else if (arg === '--driver' && args[i + 1]) opts.driver = args[++i];
    else if (arg === '--threshold' && args[i + 1]) opts.dropThreshold = Number(args[++i]);
    else if (arg === '--min-samples' && args[i + 1]) opts.minSamples = Number(args[++i]);
    else if (arg === '--cron' && args[i + 1]) opts.cronExpression = args[++i];
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv);
  if (opts.once) {
    runPriceAnomalyScan(opts)
      .then((res) => {
        console.log(JSON.stringify(res, null, 2));
      })
      .catch((err) => {
        logger.critical('price-anomaly-detector', `Quét giá bất thường thất bại: ${err.message}`);
        console.error(`[ERROR] ${err.message}`);
        process.exitCode = 1;
      });
  } else {
    try {
      startScheduler({ ...opts, registerSignals: true });
    } catch (err) {
      logger.critical('price-anomaly-detector', `Không thể khởi động scheduler quét giá: ${err.message}`);
      console.error(`[ERROR] ${err.message}`);
      process.exitCode = 1;
    }
  }
}

module.exports = {
  getConfig,
  computeStats,
  classifyAnomaly,
  analyzePriceAnomalies,
  runPriceAnomalyScan,
  startScheduler
};
