'use strict';

const fs = require('node:fs');
const path = require('node:path');
const cron = require('node-cron');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');
const { createListingAdapter } = require('../utils/listing-adapter');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Ignore when .env is absent
}

const DEFAULT_BLACKLIST_FILE = path.join(REPO_ROOT, 'config', 'blacklist.json');
const DEFAULT_CRON_SCHEDULE = '*/5 * * * *';

const SHORTENER_DOMAINS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'cutt.ly',
  'rebrand.ly',
  'rb.gy',
  'is.gd',
  'ow.ly',
  'shorturl.at',
  's.id',
  'v.gd'
]);

function resolveBlacklistPath(customPath) {
  const raw = String(customPath || process.env.LISTING_BLACKLIST_FILE || '').trim();
  if (!raw) return DEFAULT_BLACKLIST_FILE;
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

function loadBlacklist(customPath) {
  const filePath = resolveBlacklistPath(customPath);
  const raw = fs.readFileSync(filePath, 'utf8');
  const data = JSON.parse(raw);
  return {
    phones: Array.isArray(data.phones) ? data.phones : [],
    keywords: Array.isArray(data.keywords) ? data.keywords : [],
    allowedDomains: Array.isArray(data.allowedDomains) ? data.allowedDomains : []
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collapseSpaces(text) {
  return String(text || '')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize Vietnamese phone strings by stripping punctuation/whitespace and +84 prefix.
 * @param {string} raw
 * @returns {string}
 */
function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('84') && digits.length >= 10) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

/**
 * Extract phone numbers from listing text and return raw + normalized digit forms.
 * @param {string} text
 * @returns {Array<{ raw: string, normalized: string }>}
 */
function extractPhones(text) {
  const matches = String(text || '').match(/(?:\+?84|0)(?:[\s.\-()]*\d){8,10}/g) || [];
  return matches.map((raw) => ({
    raw: raw.trim(),
    normalized: normalizePhone(raw)
  }));
}

/**
 * Extract URLs and bare shortener links from listing copy without false-matching decimals or Vietnamese city abbreviations.
 * @param {string} text
 * @returns {Array<{ raw: string, hostname: string, cleanHost: string, isShortener: boolean }>}
 */
function extractUrls(text) {
  const pattern = /(?:https?:\/\/[^\s<>"')\]}]+|\bwww\.[^\s<>"')\]}]+|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,12}\/[^\s<>"')\]}]+)/gi;
  const rawHits = String(text || '').match(pattern) || [];
  const results = [];
  const seen = new Set();

  for (const hit of rawHits) {
    const cleaned = hit.replace(/[.,;:!?)]+$/, '');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);

    const candidate = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    try {
      const parsed = new URL(candidate);
      const hostname = parsed.hostname.toLowerCase();
      const cleanHost = hostname.replace(/^www\./, '');
      if (!hostname.includes('.')) continue;
      results.push({
        raw: cleaned,
        hostname,
        cleanHost,
        isShortener: SHORTENER_DOMAINS.has(cleanHost)
      });
    } catch (_) {
      // Ignore unparseable URL tokens
    }
  }

  return results;
}

function isDomainAllowed(hostname, allowedDomains) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  if (!host || SHORTENER_DOMAINS.has(host)) return false;

  return allowedDomains.some((entry) => {
    const allowed = String(entry || '').trim().toLowerCase().replace(/^www\./, '');
    if (!allowed) return false;
    return host === allowed || host.endsWith(`.${allowed}`);
  });
}

function findKeywordMatches(haystack, keywords) {
  const normalizedText = collapseSpaces(haystack);
  const reasons = [];

  for (const kw of keywords) {
    const words = collapseSpaces(kw).split(' ').filter(Boolean);
    if (words.length === 0) continue;
    const rx = new RegExp(words.map(escapeRegExp).join('\\s+'), 'i');
    if (rx.test(normalizedText)) {
      reasons.push(`Từ khóa nhạy cảm lừa đảo: "${kw}"`);
    }
  }

  return reasons;
}

function findBlacklistedPhoneMatches(haystack, blockedPhones) {
  const extracted = extractPhones(haystack);
  const compactDigits = normalizePhone(haystack);
  const reasons = [];

  for (const blocked of blockedPhones) {
    const normBlocked = normalizePhone(blocked);
    if (!normBlocked) continue;

    const matchedItem = extracted.find((p) => p.normalized === normBlocked);
    if (matchedItem) {
      reasons.push(`Số điện thoại trong blacklist: ${normBlocked} (khớp "${matchedItem.raw}")`);
    } else if (compactDigits.includes(normBlocked)) {
      reasons.push(`Số điện thoại trong blacklist: ${normBlocked}`);
    }
  }

  return reasons;
}

function findUrlViolations(haystack, allowedDomains) {
  const urls = extractUrls(haystack);
  const reasons = [];

  for (const u of urls) {
    if (u.isShortener) {
      reasons.push(`Liên kết rút gọn lạ bị cấm: ${u.cleanHost} (${u.raw})`);
    } else if (!isDomainAllowed(u.cleanHost, allowedDomains)) {
      reasons.push(`Liên kết ngoài danh sách tên miền an toàn: ${u.cleanHost} (${u.raw})`);
    }
  }

  return reasons;
}

/**
 * Analyze one listing against keyword, phone, and domain allowlist rules.
 * @param {object} listing
 * @param {{ phones: string[], keywords: string[], allowedDomains: string[] }} blacklist
 * @returns {{ violated: boolean, flagReasons: string[] }}
 */
function analyzeListing(listing, blacklist) {
  const combinedCopy = `${listing.title || ''}\n${listing.description || ''}`;
  const fullContactText = `${combinedCopy}\n${listing.contactPhone || ''}`;

  const flagReasons = [
    ...findKeywordMatches(combinedCopy, blacklist.keywords),
    ...findBlacklistedPhoneMatches(fullContactText, blacklist.phones),
    ...findUrlViolations(combinedCopy, blacklist.allowedDomains)
  ];

  return {
    violated: flagReasons.length > 0,
    flagReasons
  };
}

/**
 * Scan all ACTIVE and NEW listings once, flagging any violations to PENDING_REVIEW.
 * @param {{ adapter?: object, blacklistPath?: string }} [options]
 * @returns {Promise<{ scanned: number, flaggedCount: number, cleanCount: number, flagged: object[], clean: string[] }>}
 */
async function scanListingsOnce(options = {}) {
  const adapter = options.adapter || createListingAdapter(options);
  const blacklist = loadBlacklist(options.blacklistPath);
  const scannable = adapter.getScannableListings();

  const flagged = [];
  const clean = [];

  for (const listing of scannable) {
    const analysis = analyzeListing(listing, blacklist);
    if (!analysis.violated) {
      clean.push(listing.id);
      continue;
    }

    const updated = adapter.flagListing(listing.id, analysis.flagReasons);
    flagged.push({
      id: updated.id,
      title: updated.title || listing.title,
      previousStatus: listing.status,
      status: updated.status,
      flagReasons: updated.flagReasons
    });

    const summaryMsg = `Tin đăng ${listing.id} chuyển sang PENDING_REVIEW (${analysis.flagReasons.length} vi phạm): ${analysis.flagReasons.join(' | ')}`;
    logger.warn('listing-scanner', summaryMsg, {
      listingId: listing.id,
      previousStatus: listing.status,
      newStatus: updated.status,
      flagReasons: analysis.flagReasons
    });

    await sendAlert({
      level: 'WARN',
      title: `Cảnh báo tin đăng có dấu hiệu lừa đảo (${listing.id})`,
      message: summaryMsg,
      meta: {
        listingId: listing.id,
        title: listing.title,
        flagReasons: analysis.flagReasons
      }
    });
  }

  const report = {
    driver: adapter.driver,
    scanned: scannable.length,
    flaggedCount: flagged.length,
    cleanCount: clean.length,
    flagged,
    clean
  };

  logger.info('listing-scanner', 'Hoàn tất phiên rà soát tin đăng', {
    driver: report.driver,
    scanned: report.scanned,
    flaggedCount: report.flaggedCount,
    cleanCount: report.cleanCount
  });

  return report;
}

/**
 * Start recurring scheduled listing scanner powered by node-cron.
 * @param {{ cronExpression?: string, registerSignals?: boolean, adapter?: object, blacklistPath?: string }} [options]
 * @returns {{ cronExpression: string, task: import('node-cron').ScheduledTask, stop: () => void }}
 */
function startScheduler(options = {}) {
  const { registerSignals = true } = options;
  let cronExpression = String(options.cronExpression || process.env.LISTING_SCAN_CRON || DEFAULT_CRON_SCHEDULE).trim();
  if (!cron.validate(cronExpression)) {
    logger.warn('listing-scanner', `Biểu thức cron "${cronExpression}" không hợp lệ, dùng mặc định "${DEFAULT_CRON_SCHEDULE}".`);
    cronExpression = DEFAULT_CRON_SCHEDULE;
  }

  let isScanning = false;
  const runTick = async () => {
    if (isScanning) {
      logger.warn('listing-scanner', 'Bỏ qua chu kỳ cron vì phiên quét trước chưa kết thúc.');
      return;
    }
    isScanning = true;
    try {
      await scanListingsOnce(options);
    } catch (err) {
      logger.critical('listing-scanner', `Lỗi trong chu kỳ rà soát tin đăng: ${err.message}`);
    } finally {
      isScanning = false;
    }
  };

  const task = cron.schedule(cronExpression, () => {
    void runTick();
  });

  logger.info('listing-scanner', `Đã bật lịch rà soát tin đăng tự động (cron: "${cronExpression}")`);

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    task.stop();
    logger.info('listing-scanner', 'Đã dừng lịch rà soát tin đăng an toàn.');
  };

  if (registerSignals) {
    const handleSignal = (sig) => {
      logger.info('listing-scanner', `Nhận tín hiệu ${sig}, đang dừng listing-scanner...`);
      stop();
      process.exit(0);
    };
    process.once('SIGINT', () => handleSignal('SIGINT'));
    process.once('SIGTERM', () => handleSignal('SIGTERM'));
  }

  return { cronExpression, task, stop, runTick };
}

if (require.main === module) {
  const once = process.argv.includes('--once');
  if (once) {
    scanListingsOnce()
      .then((report) => {
        console.log(JSON.stringify(report, null, 2));
      })
      .catch((err) => {
        logger.critical('listing-scanner', `Quét tin đăng --once thất bại: ${err.message}`);
        process.exit(1);
      });
  } else {
    try {
      startScheduler({ registerSignals: true });
    } catch (err) {
      logger.critical('listing-scanner', `Không thể khởi động listing-scanner scheduler: ${err.message}`);
      process.exit(1);
    }
  }
}

module.exports = {
  normalizePhone,
  extractPhones,
  extractUrls,
  isDomainAllowed,
  analyzeListing,
  loadBlacklist,
  scanListingsOnce,
  startScheduler
};
