'use strict';

const fs = require('node:fs');
const path = require('node:path');
const cron = require('node-cron');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');
const { createPrismaBridge } = require('../utils/prisma-bridge');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

function resolveConfiguredPath(val, fallbackRel) {
  const raw = String(val || '').trim();
  const target = raw || fallbackRel;
  return path.isAbsolute(target) ? path.resolve(target) : path.resolve(REPO_ROOT, target);
}

/**
 * Load retention configuration from environment variables and overrides.
 * @param {object} [overrides]
 * @returns {object}
 */
function getConfig(overrides = {}) {
  const graceHours = Number(
    overrides.orphanGraceHours !== undefined
      ? overrides.orphanGraceHours
      : (process.env.ORPHAN_GRACE_HOURS || 24)
  );
  const expireDays = Number(
    overrides.listingExpireDays !== undefined
      ? overrides.listingExpireDays
      : (process.env.LISTING_EXPIRE_DAYS || 45)
  );
  const retentionDays = Number(
    overrides.dataRetentionDays !== undefined
      ? overrides.dataRetentionDays
      : (process.env.DATA_RETENTION_DAYS || 90)
  );

  return {
    cronExpression: String(overrides.cronExpression || process.env.CLEANUP_CRON || '0 3 * * *').trim(),
    dryRun: Boolean(overrides.dryRun),
    uploadsDir: resolveConfiguredPath(
      overrides.uploadsDir !== undefined ? overrides.uploadsDir : process.env.MEDIA_PUBLIC_UPLOADS_DIR,
      'storage/public/uploads'
    ),
    docsDir: resolveConfiguredPath(
      overrides.docsDir !== undefined ? overrides.docsDir : process.env.MEDIA_PRIVATE_DOCS_DIR,
      'storage/private/docs'
    ),
    orphanGraceHours: Number.isFinite(graceHours) ? Math.max(0, graceHours) : 24,
    listingExpireDays: Number.isFinite(expireDays) ? Math.max(1, expireDays) : 45,
    dataRetentionDays: Number.isFinite(retentionDays) ? Math.max(1, retentionDays) : 90,
    driver: overrides.driver || process.env.PRICE_DB_DRIVER || 'sqlite',
    sqlitePath: overrides.sqlitePath || process.env.PRICE_SQLITE_PATH
  };
}

/**
 * Mask phone numbers for retention compliance (e.g. 0912345678 -> 091****678).
 * @param {string} phone
 * @returns {string}
 */
function maskPhoneNumber(phone) {
  const trimmed = String(phone || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('****')) return trimmed;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 6) {
    return `${trimmed.slice(0, 1)}***`;
  }
  const head = digits.slice(0, 3);
  const tail = digits.slice(-3);
  return `${head}****${tail}`;
}

/**
 * Mask any embedded Vietnamese phone numbers inside free-text descriptions.
 * @param {string} text
 * @returns {string}
 */
function maskPhonesInText(text) {
  return String(text || '').replace(/\b(?:\+?84|0)(?:[\s.\-]*\d){8,10}\b/g, (match) => maskPhoneNumber(match));
}

function isInsideRoot(targetPath, rootDir) {
  const absTarget = path.resolve(targetPath);
  const absRoot = path.resolve(rootDir);
  const rel = path.relative(absRoot, absTarget);
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function isSafeStoragePath(filePath, allowedRoots) {
  if (!filePath) return false;
  return allowedRoots.some((root) => isInsideRoot(filePath, root));
}

async function listDirectoryFilesRecursive(rootDir) {
  if (!fs.existsSync(rootDir)) return [];
  const results = [];

  async function walk(currentDir) {
    const entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const absPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(absPath);
      } else if (entry.isFile()) {
        const stat = await fs.promises.stat(absPath);
        results.push({
          absPath,
          name: entry.name,
          relPosix: path.relative(REPO_ROOT, absPath).split(path.sep).join('/'),
          size: stat.size,
          mtimeMs: stat.mtimeMs
        });
      }
    }
  }

  await walk(rootDir);
  return results;
}

/**
 * Task A: Detect and remove orphan files older than ORPHAN_GRACE_HOURS.
 * @param {object} bridge
 * @param {object} cfg
 * @param {number} nowMs
 */
async function cleanOrphanFiles(bridge, cfg, nowMs = Date.now()) {
  const graceMs = cfg.orphanGraceHours * 3600 * 1000;
  const referenced = await bridge.getReferencedFileTokens();

  const scanDirs = [
    { label: 'uploads', dir: cfg.uploadsDir },
    { label: 'private_docs', dir: cfg.docsDir }
  ];

  const deletedFiles = [];
  const dryRunCandidates = [];
  const skippedGracePeriod = [];
  const skippedReferenced = [];
  let scannedCount = 0;
  let freedBytes = 0;

  for (const item of scanDirs) {
    const files = await listDirectoryFilesRecursive(item.dir);
    for (const f of files) {
      scannedCount += 1;
      const baseLower = f.name.toLowerCase();
      const relLower = f.relPosix.toLowerCase();
      const absLower = f.absPath.replace(/\\/g, '/').toLowerCase();

      const isReferenced = referenced.has(baseLower)
        || referenced.has(relLower)
        || referenced.has(absLower);

      if (isReferenced) {
        skippedReferenced.push(f.relPosix);
        continue;
      }

      const ageMs = nowMs - f.mtimeMs;
      const ageHours = Math.round((ageMs / 3600000) * 100) / 100;
      if (ageMs < graceMs) {
        skippedGracePeriod.push({
          file: f.relPosix,
          name: f.name,
          ageHours,
          graceHours: cfg.orphanGraceHours,
          size: f.size
        });
        continue;
      }

      if (cfg.dryRun) {
        dryRunCandidates.push({
          file: f.relPosix,
          name: f.name,
          dir: item.label,
          ageHours,
          size: f.size
        });
        freedBytes += f.size;
      } else if (isSafeStoragePath(f.absPath, [cfg.uploadsDir, cfg.docsDir])) {
        await fs.promises.unlink(f.absPath);
        deletedFiles.push({
          file: f.relPosix,
          name: f.name,
          dir: item.label,
          ageHours,
          size: f.size
        });
        freedBytes += f.size;
      }
    }
  }

  return {
    scannedCount,
    referencedSkipped: skippedReferenced.length,
    graceSkippedCount: skippedGracePeriod.length,
    skippedGracePeriod,
    deletedCount: cfg.dryRun ? 0 : deletedFiles.length,
    wouldDeleteCount: cfg.dryRun ? dryRunCandidates.length : 0,
    deletedFiles: cfg.dryRun ? dryRunCandidates : deletedFiles,
    freedBytes
  };
}

/**
 * Task B: Mark active listings older than LISTING_EXPIRE_DAYS as EXPIRED & notify owner.
 * @param {object} bridge
 * @param {object} cfg
 * @param {number} nowMs
 */
async function expireOldListings(bridge, cfg, nowMs = Date.now()) {
  const expireBeforeMs = nowMs - cfg.listingExpireDays * 86400000;
  const candidates = await bridge.findExpirableProperties(expireBeforeMs);
  const expiredItems = [];

  for (const prop of candidates) {
    const ageDays = Math.floor((nowMs - prop.updatedAt) / 86400000);
    const note = `[data-retention-cleaner] Tự động hết hạn tin đăng sau ${ageDays} ngày không gia hạn (ngưỡng ${cfg.listingExpireDays} ngày).`;

    if (cfg.dryRun) {
      expiredItems.push({
        id: prop.id,
        code: prop.code,
        title: prop.title,
        ageDays,
        ownerEmail: prop.ownerEmail,
        action: 'WOULD_EXPIRE'
      });
      continue;
    }

    await bridge.markPropertyExpired(prop.id, {
      note,
      ownerId: prop.ownerId,
      ownerTitle: `Tin đăng ${prop.code} đã hết hạn hiển thị`,
      ownerBody: `Tin đăng "${prop.title}" (${prop.code}) đã hoạt động quá ${cfg.listingExpireDays} ngày và chuyển sang trạng thái EXPIRED. Vui lòng truy cập trang Quản lý tin để gia hạn hiển thị.`
    });

    await sendAlert({
      level: 'INFO',
      title: `Nhắc gia hạn tin đăng hết hạn (${prop.code})`,
      message: `Tin "${prop.title}" (${prop.code}) của ${prop.ownerEmail || 'chủ tin'} đã hết hạn sau ${ageDays} ngày và chuyển trạng thái EXPIRED.`,
      meta: {
        code: prop.code,
        ageDays,
        expireDaysThreshold: cfg.listingExpireDays,
        ownerEmail: prop.ownerEmail
      }
    });

    expiredItems.push({
      id: prop.id,
      code: prop.code,
      title: prop.title,
      ageDays,
      ownerEmail: prop.ownerEmail,
      action: 'EXPIRED'
    });
  }

  return {
    matchedCount: candidates.length,
    expiredCount: cfg.dryRun ? 0 : expiredItems.length,
    wouldExpireCount: cfg.dryRun ? expiredItems.length : 0,
    items: expiredItems
  };
}

/**
 * Task C: Anonymize old closed/sold/expired leads & properties and purge legacy legal scans.
 * @param {object} bridge
 * @param {object} cfg
 * @param {number} nowMs
 */
async function anonymizeAndPurgeOldRecords(bridge, cfg, nowMs = Date.now()) {
  const retainBeforeMs = nowMs - cfg.dataRetentionDays * 86400000;
  const targets = await bridge.findRetentionTargets(retainBeforeMs);
  const stampIso = new Date(nowMs).toISOString();

  const allowedDocRoots = [
    cfg.docsDir,
    path.join(REPO_ROOT, 'storage'),
    ...targets.documents.map((d) => path.dirname(path.resolve(d.storagePath)))
  ];

  const anonymizedLeads = [];
  const anonymizedProperties = [];
  const purgedDocuments = [];
  let freedBytes = 0;

  for (const lead of targets.leads) {
    const maskedPhone = maskPhoneNumber(lead.customerPhone);
    const preview = {
      id: lead.id,
      propertyId: lead.propertyId,
      maskedPhone,
      action: cfg.dryRun ? 'WOULD_ANONYMIZE_LEAD' : 'ANONYMIZED'
    };

    if (!cfg.dryRun) {
      await bridge.anonymizeLead(lead.id, {
        maskedPhone,
        maskedName: 'Khách hàng (Đã ẩn danh)',
        maskedMessage: '[Nội dung liên hệ đã ẩn danh theo chính sách lưu trữ dữ liệu]'
      });
    }
    anonymizedLeads.push(preview);
  }

  for (const prop of targets.properties) {
    const maskedDescription = `${maskPhonesInText(prop.description).slice(0, 120)} [Đã ẩn danh thông tin liên hệ sau ${cfg.dataRetentionDays} ngày]`;
    const prevNote = prop.moderationNote ? `${prop.moderationNote} | ` : '';
    const note = `${prevNote}[ANONYMIZED ${stampIso}] Đã ẩn danh dữ liệu lưu trữ quá ${cfg.dataRetentionDays} ngày.`;

    if (!cfg.dryRun) {
      await bridge.anonymizeProperty(prop.id, {
        maskedDescription,
        note
      });
    }
    anonymizedProperties.push({
      id: prop.id,
      code: prop.code,
      action: cfg.dryRun ? 'WOULD_ANONYMIZE_PROPERTY' : 'ANONYMIZED'
    });
  }

  for (const doc of targets.documents) {
    const resolvedDocPath = path.isAbsolute(doc.storagePath)
      ? path.resolve(doc.storagePath)
      : path.resolve(REPO_ROOT, doc.storagePath);

    let fileSize = 0;
    const existsOnDisk = fs.existsSync(resolvedDocPath);
    if (existsOnDisk) {
      try {
        fileSize = fs.statSync(resolvedDocPath).size;
      } catch (_) {
        fileSize = 0;
      }
    }

    if (cfg.dryRun) {
      if (existsOnDisk) freedBytes += fileSize;
      purgedDocuments.push({
        id: doc.id,
        uuidName: doc.uuidName,
        storagePath: resolvedDocPath,
        size: fileSize,
        action: 'WOULD_PURGE_LEGAL_DOC'
      });
      continue;
    }

    if (existsOnDisk && isSafeStoragePath(resolvedDocPath, allowedDocRoots)) {
      await fs.promises.unlink(resolvedDocPath);
      freedBytes += fileSize;
    }
    await bridge.markDocumentPurged(doc.id);

    purgedDocuments.push({
      id: doc.id,
      uuidName: doc.uuidName,
      storagePath: resolvedDocPath,
      size: fileSize,
      action: 'PURGED'
    });
  }

  return {
    anonymizedLeadsCount: cfg.dryRun ? 0 : anonymizedLeads.length,
    wouldAnonymizeLeadsCount: cfg.dryRun ? anonymizedLeads.length : 0,
    anonymizedPropertiesCount: cfg.dryRun ? 0 : anonymizedProperties.length,
    wouldAnonymizePropertiesCount: cfg.dryRun ? anonymizedProperties.length : 0,
    purgedDocsCount: cfg.dryRun ? 0 : purgedDocuments.length,
    wouldPurgeDocsCount: cfg.dryRun ? purgedDocuments.length : 0,
    leads: anonymizedLeads,
    properties: anonymizedProperties,
    documents: purgedDocuments,
    freedBytes
  };
}

/**
 * Execute sequential retention cleanup tasks (A: orphans, B: expire, C: anonymize & purge).
 * Always disconnects Prisma/SQLite cleanly inside finally.
 * @param {object} [overrides]
 */
async function runRetentionCleanup(overrides = {}) {
  const cfg = getConfig(overrides);
  const bridge = createPrismaBridge(cfg);
  const nowMs = overrides.nowMs || Date.now();

  try {
    const taskA = await cleanOrphanFiles(bridge, cfg, nowMs);
    const taskB = await expireOldListings(bridge, cfg, nowMs);
    const taskC = await anonymizeAndPurgeOldRecords(bridge, cfg, nowMs);

    const totalFreedBytes = taskA.freedBytes + taskC.freedBytes;
    const totalFreedMB = Number((totalFreedBytes / (1024 * 1024)).toFixed(4));

    const summary = {
      ok: true,
      dryRun: cfg.dryRun,
      driver: bridge.driver,
      executedAt: new Date(nowMs).toISOString(),
      policy: {
        orphanGraceHours: cfg.orphanGraceHours,
        listingExpireDays: cfg.listingExpireDays,
        dataRetentionDays: cfg.dataRetentionDays
      },
      summary: {
        orphanFilesDeleted: cfg.dryRun ? taskA.wouldDeleteCount : taskA.deletedCount,
        orphanGraceSkipped: taskA.graceSkippedCount,
        freedBytes: totalFreedBytes,
        freedMB: totalFreedMB,
        listingsExpired: cfg.dryRun ? taskB.wouldExpireCount : taskB.expiredCount,
        leadsAnonymized: cfg.dryRun ? taskC.wouldAnonymizeLeadsCount : taskC.anonymizedLeadsCount,
        propertiesAnonymized: cfg.dryRun ? taskC.wouldAnonymizePropertiesCount : taskC.anonymizedPropertiesCount,
        legalDocsPurged: cfg.dryRun ? taskC.wouldPurgeDocsCount : taskC.purgedDocsCount
      },
      taskA_orphanFiles: taskA,
      taskB_expiredListings: taskB,
      taskC_retentionAnonymization: taskC
    };

    const modeTag = cfg.dryRun ? '[DRY-RUN] ' : '';
    logger.info(
      'data-retention-cleaner',
      `${modeTag}Tóm tắt dọn dẹp dữ liệu: tệp rác=${summary.summary.orphanFilesDeleted} (giữ grace=${summary.summary.orphanGraceSkipped}), giải phóng=${totalFreedMB} MB (${totalFreedBytes} bytes), hết hạn EXPIRED=${summary.summary.listingsExpired}, ẩn danh lead=${summary.summary.leadsAnonymized}, xóa hồ sơ pháp lý=${summary.summary.legalDocsPurged}.`,
      summary.summary
    );

    return summary;
  } finally {
    await bridge.$disconnect();
  }
}

/**
 * Schedule automated daily cleanup via node-cron with graceful shutdown.
 * @param {object} [overrides]
 */
function startScheduler(overrides = {}) {
  const cfg = getConfig(overrides);
  if (!cron.validate(cfg.cronExpression)) {
    throw new Error(`Biểu thức cron không hợp lệ (${cfg.cronExpression}).`);
  }

  let running = false;
  let activeRun = null;

  const task = cron.schedule(cfg.cronExpression, async () => {
    if (running) {
      logger.warn('data-retention-cleaner', 'Bỏ qua chu kỳ dọn dẹp vì tiến trình trước chưa kết thúc.');
      return;
    }
    running = true;
    activeRun = runRetentionCleanup(overrides)
      .catch((err) => {
        logger.critical('data-retention-cleaner', `Lỗi chu kỳ dọn dẹp dữ liệu: ${err.message}`);
      })
      .finally(() => {
        running = false;
        activeRun = null;
      });
    await activeRun;
  });

  const stop = async () => {
    task.stop();
    if (activeRun) await activeRun;
    logger.info('data-retention-cleaner', 'Đã dừng bộ lập lịch dọn dẹp dữ liệu an toàn.');
  };

  if (overrides.registerSignals !== false) {
    const handleSignal = async (sig) => {
      logger.info('data-retention-cleaner', `Nhận tín hiệu ${sig}, đang thoát an toàn...`);
      try {
        await stop();
      } finally {
        process.exitCode = 0;
      }
    };
    process.once('SIGINT', () => { void handleSignal('SIGINT'); });
    process.once('SIGTERM', () => { void handleSignal('SIGTERM'); });
  }

  logger.info(
    'data-retention-cleaner',
    `Đã khởi động lịch dọn dẹp & ẩn danh tự động (cron: "${cfg.cronExpression}", dryRun=${cfg.dryRun}).`
  );

  return { task, stop, cronExpression: cfg.cronExpression };
}

function parseCliArgs(argv) {
  const opts = { once: false, dryRun: false, schedule: false };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--once') opts.once = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--schedule') opts.schedule = true;
    else if (arg === '--db' && args[i + 1]) opts.sqlitePath = args[++i];
    else if (arg === '--driver' && args[i + 1]) opts.driver = args[++i];
    else if (arg === '--uploads-dir' && args[i + 1]) opts.uploadsDir = args[++i];
    else if (arg === '--docs-dir' && args[i + 1]) opts.docsDir = args[++i];
    else if (arg === '--grace-hours' && args[i + 1]) opts.orphanGraceHours = Number(args[++i]);
    else if (arg === '--expire-days' && args[i + 1]) opts.listingExpireDays = Number(args[++i]);
    else if (arg === '--retention-days' && args[i + 1]) opts.dataRetentionDays = Number(args[++i]);
    else if (arg === '--cron' && args[i + 1]) opts.cronExpression = args[++i];
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv);
  if (opts.once || (opts.dryRun && !opts.schedule)) {
    runRetentionCleanup(opts)
      .then((res) => {
        console.log(JSON.stringify(res, null, 2));
      })
      .catch((err) => {
        logger.critical('data-retention-cleaner', `Dọn dẹp dữ liệu thất bại: ${err.message}`);
        console.error(`[ERROR] ${err.message}`);
        process.exitCode = 1;
      });
  } else {
    try {
      startScheduler({ ...opts, registerSignals: true });
    } catch (err) {
      logger.critical('data-retention-cleaner', `Không thể khởi động scheduler dọn dẹp: ${err.message}`);
      console.error(`[ERROR] ${err.message}`);
      process.exitCode = 1;
    }
  }
}

module.exports = {
  getConfig,
  maskPhoneNumber,
  maskPhonesInText,
  cleanOrphanFiles,
  expireOldListings,
  anonymizeAndPurgeOldRecords,
  runRetentionCleanup,
  startScheduler
};
