'use strict';

const fs = require('node:fs');
const path = require('node:path');
const cron = require('node-cron');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');
const { createListingAdapter } = require('../utils/listing-adapter');
const {
  loadBlacklist,
  normalizePhone,
  extractPhones,
  extractUrls,
  isDomainAllowed,
  analyzeListing
} = require('../../web-app/src/utils/listing-fraud-detector');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Ignore when .env is absent
}

const DEFAULT_CRON_SCHEDULE = '*/5 * * * *';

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
