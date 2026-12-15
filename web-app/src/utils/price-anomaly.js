'use strict';

/**
 * Real-Time & Batch Real Estate Price Anomaly Engine (Zero external dependencies).
 * Shared cleanly between Express web-app controllers and security-scripts batch jobs.
 */

function normalizeDistrictName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/^(?:thành phố|tp\.?\s*|quận|q\.?\s*|huyện|h\.?\s*|thị xã|tx\.?\s*)+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeProvinceName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/^(?:thành phố|tp\.?\s*|tỉnh\s+)+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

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

  return { count: values.length, mean, stdDev, median, cv };
}

function formatMillion(vndPerM2) {
  return (Number(vndPerM2) / 1_000_000).toFixed(2);
}

function classifyPriceAnomaly(unitPrice, benchmarkPrice, unitTypoRatio = 10) {
  if (unitPrice > 0 && (benchmarkPrice / unitPrice) >= unitTypoRatio) {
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
 * Evaluate a single candidate listing in real time against existing approved DB listings.
 * Fallback tiers ensure low-sample districts still catch obvious bait/unit-typo prices safely.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} candidate
 * @param {object} [options]
 */
function evaluateRealtimeListingPrice(db, candidate, options = {}) {
  const dropThreshold = Number(options.dropThreshold ?? process.env.PRICE_DROP_THRESHOLD ?? 0.45);
  const minSamples = Math.max(2, Math.floor(Number(options.minSamples ?? process.env.PRICE_MIN_SAMPLES ?? 3)));
  const sigmaMultiplier = Number(options.sigmaMultiplier ?? process.env.PRICE_SIGMA_MULTIPLIER ?? 2);
  const unitTypoRatio = Number(options.unitTypoRatio ?? process.env.PRICE_UNIT_TYPO_RATIO ?? 10);
  const stableCvMax = Number(options.stableCvMax ?? process.env.PRICE_STABLE_CV_MAX ?? 0.35);
  const minSigmaDrop = Number(options.minSigmaDrop ?? process.env.PRICE_SIGMA_MIN_DROP ?? 0.20);

  const price = Number(candidate.price);
  const area = Number(candidate.area);
  const district = String(candidate.district || '').trim();
  const province = String(candidate.province || '').trim();
  const propertyType = String(candidate.propertyType || candidate.property_type || '').trim();
  const transactionType = String(candidate.transactionType || candidate.transaction_type || 'buy').trim().toLowerCase();

  if (!Number.isFinite(price) || !Number.isFinite(area) || price <= 0 || area <= 0 || !propertyType) {
    return { flagged: false, reason: '' };
  }

  const unitPrice = price / area;
  const rows = db.prepare(`
    SELECT id, price, area, district, province, property_type, transaction_type
    FROM properties
    WHERE moderation_status IN ('approved', 'ACTIVE')
      AND price > 0
      AND area > 0
      AND property_type = ?
      AND transaction_type = ?
  `).all(propertyType, transactionType);

  const normCandidateId = candidate.id !== undefined && candidate.id !== null ? String(candidate.id) : null;
  const allPeers = rows
    .filter((r) => normCandidateId === null || String(r.id) !== normCandidateId)
    .map((r) => ({ ...r, unitPrice: Number(r.price) / Number(r.area) }))
    .filter((r) => Number.isFinite(r.unitPrice) && r.unitPrice > 0);

  const normDist = normalizeDistrictName(district);
  const normProv = normalizeProvinceName(province);

  const districtPeers = normDist
    ? allPeers.filter((r) => normalizeDistrictName(r.district) === normDist)
    : [];
  const provincePeers = normProv
    ? allPeers.filter((r) => normalizeProvinceName(r.province) === normProv)
    : [];

  let scope = null;
  let activePeers = [];

  if (districtPeers.length >= minSamples) {
    scope = 'district';
    activePeers = districtPeers;
  } else if (provincePeers.length >= minSamples) {
    scope = 'province';
    activePeers = provincePeers;
  } else if (allPeers.length >= minSamples) {
    scope = 'market_type';
    activePeers = allPeers;
  } else {
    return { flagged: false, scope: 'insufficient_samples', reason: '' };
  }

  const rawStats = computeStats(activePeers.map((p) => p.unitPrice));
  const trimmedPeers = activePeers.filter((p) => p.unitPrice >= rawStats.median * 0.25);
  const peersForCalc = trimmedPeers.length >= minSamples ? trimmedPeers : activePeers;
  const stats = computeStats(peersForCalc.map((p) => p.unitPrice));

  const benchmark = scope === 'market_type' ? stats.median : stats.mean;
  if (benchmark <= 0) {
    return { flagged: false, scope, reason: '' };
  }

  const dropRatio = (benchmark - unitPrice) / benchmark;
  const belowFloor = scope === 'market_type'
    ? unitPrice < benchmark * (1 - Math.max(dropThreshold, 0.55))
    : unitPrice < benchmark * (1 - dropThreshold);

  const belowTwoSigma = scope === 'district'
    && stats.stdDev > 0
    && stats.cv <= stableCvMax
    && dropRatio >= minSigmaDrop
    && unitPrice < (stats.mean - sigmaMultiplier * stats.stdDev);

  if (!belowFloor && !belowTwoSigma) {
    return {
      flagged: false,
      scope,
      unitPrice: Math.round(unitPrice),
      benchmarkUnitPrice: Math.round(benchmark),
      dropPercent: Math.round(dropRatio * 1000) / 10
    };
  }

  const classification = classifyPriceAnomaly(unitPrice, benchmark, unitTypoRatio);
  const triggers = [];
  if (belowFloor) {
    const pctLabel = scope === 'market_type'
      ? Math.round(Math.max(dropThreshold, 0.55) * 100)
      : Math.round(dropThreshold * 100);
    triggers.push(`BELOW_FLOOR_${pctLabel}PCT`);
  }
  if (belowTwoSigma) triggers.push(`BELOW_${sigmaMultiplier}_SIGMA`);

  const dropPercent = Math.round(dropRatio * 1000) / 10;
  const unitM = formatMillion(unitPrice);
  const benchM = formatMillion(benchmark);
  const stdM = formatMillion(stats.stdDev);
  const scopeLabel = scope === 'district' ? 'khu vực' : (scope === 'province' ? 'tỉnh/thành' : 'phân khúc');

  const moderationNote = `[price-anomaly-detector] ${classification.reason} | Đơn giá: ${unitM} tr/m² vs TB ${scopeLabel}: ${benchM} tr/m² (lệch -${dropPercent}%, σ=${stdM} tr/m²)`.slice(0, 500);

  return {
    flagged: true,
    scope,
    category: classification.category,
    reason: classification.reason,
    ownerSuggestion: classification.ownerSuggestion,
    unitPrice: Math.round(unitPrice),
    benchmarkUnitPrice: Math.round(benchmark),
    areaStdDev: Math.round(stats.stdDev),
    unitPriceMillionM2: Number(unitM),
    benchmarkMillionM2: Number(benchM),
    dropPercent,
    triggers,
    moderationNote
  };
}

module.exports = {
  normalizeDistrictName,
  normalizeProvinceName,
  computeStats,
  classifyPriceAnomaly,
  evaluateRealtimeListingPrice
};
