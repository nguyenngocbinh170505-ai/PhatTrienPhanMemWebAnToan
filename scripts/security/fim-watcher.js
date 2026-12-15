'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const chokidar = require('chokidar');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

const DEFAULT_WATCH_DIRS = ['web-app/src', 'middlewares', 'scripts/security'];
const IGNORED_SEGMENTS = new Set(['node_modules', 'logs', 'backups', '.git', 'storage', '.vscode', '.idea']);

function toPosixRelative(repoRoot, targetPath) {
  return path.relative(repoRoot, path.resolve(targetPath)).split(path.sep).join('/');
}

/**
 * Resolve runtime configuration for FIM Watcher.
 * @param {object} [overrides]
 * @returns {object}
 */
function getConfig(overrides = {}) {
  const repoRoot = overrides.repoRoot ? path.resolve(overrides.repoRoot) : REPO_ROOT;
  const rawDirs = overrides.watchDirs !== undefined
    ? overrides.watchDirs
    : String(process.env.FIM_WATCH_DIRS || '').trim();

  const watchDirsList = Array.isArray(rawDirs)
    ? rawDirs.filter(Boolean)
    : (rawDirs ? rawDirs.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_WATCH_DIRS);

  const baselineRaw = overrides.baselineFile
    || String(process.env.FIM_BASELINE_FILE || '').trim()
    || 'config/fim-baseline.json';
  const baselineFile = path.isAbsolute(baselineRaw)
    ? baselineRaw
    : path.resolve(repoRoot, baselineRaw);

  const periodicSeconds = Number(
    overrides.periodicScanSeconds !== undefined
      ? overrides.periodicScanSeconds
      : (process.env.FIM_PERIODIC_SCAN_SECONDS || 60)
  );

  return {
    repoRoot,
    watchDirs: watchDirsList,
    baselineFile,
    baselineRel: toPosixRelative(repoRoot, baselineFile),
    periodicScanMs: Math.max(5, Number.isFinite(periodicSeconds) ? periodicSeconds : 60) * 1000
  };
}

/**
 * Determine whether a filesystem path inside repoRoot should be excluded from FIM.
 * @param {string} targetPath
 * @param {string} repoRoot
 * @param {string} [baselineRel]
 * @returns {boolean}
 */
function isIgnoredPath(targetPath, repoRoot, baselineRel = 'config/fim-baseline.json') {
  const rel = toPosixRelative(repoRoot, targetPath);
  if (!rel || rel === '.' || rel.startsWith('..')) return false;
  if (rel === baselineRel) return true;

  const segments = rel.split('/');
  for (const seg of segments) {
    if (!seg) continue;
    if (IGNORED_SEGMENTS.has(seg)) return true;
    if (seg.startsWith('.')) return true;
  }
  return false;
}

/**
 * Compute SHA-256 hex digest for a file synchronously via Buffer read.
 * @param {string} filePath
 * @returns {{ sha256: string, size: number, mtimeMs: number } | null}
 */
function computeFileSha256(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const content = fs.readFileSync(filePath);
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    return {
      sha256,
      size: stat.size,
      mtimeMs: Math.round(stat.mtimeMs)
    };
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Recursively scan monitored directories and collect SHA-256 digests keyed by POSIX relative path.
 * @param {string[]} watchDirs
 * @param {{ repoRoot?: string, baselineRel?: string }} [options]
 * @returns {Record<string, { sha256: string, size: number, mtimeMs: number }>}
 */
function scanMonitoredFiles(watchDirs, options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const baselineRel = options.baselineRel || 'config/fim-baseline.json';
  const collected = new Map();

  function walkDir(absDir) {
    if (!fs.existsSync(absDir)) return;
    if (isIgnoredPath(absDir, repoRoot, baselineRel)) return;

    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(absDir, entry.name);
      if (isIgnoredPath(fullPath, repoRoot, baselineRel)) continue;

      if (entry.isDirectory()) {
        walkDir(fullPath);
      } else if (entry.isFile()) {
        const rel = toPosixRelative(repoRoot, fullPath);
        const info = computeFileSha256(fullPath);
        if (info) {
          collected.set(rel, info);
        }
      }
    }
  }

  for (const dirItem of watchDirs) {
    const absDir = path.isAbsolute(dirItem) ? dirItem : path.resolve(repoRoot, dirItem);
    walkDir(absDir);
  }

  const sorted = {};
  for (const key of Array.from(collected.keys()).sort()) {
    sorted[key] = collected.get(key);
  }
  return sorted;
}

/**
 * Build and save SHA-256 integrity baseline to config/fim-baseline.json.
 * @param {object} [overrides]
 * @returns {object}
 */
function initBaseline(overrides = {}) {
  const cfg = getConfig(overrides);
  const files = scanMonitoredFiles(cfg.watchDirs, {
    repoRoot: cfg.repoRoot,
    baselineRel: cfg.baselineRel
  });

  const payload = {
    version: 1,
    algorithm: 'sha256',
    generatedAt: new Date().toISOString(),
    watchDirs: cfg.watchDirs,
    fileCount: Object.keys(files).length,
    files
  };

  fs.mkdirSync(path.dirname(cfg.baselineFile), { recursive: true });
  fs.writeFileSync(cfg.baselineFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  logger.info('fim-watcher', `Đã khởi tạo FIM baseline SHA-256 (${payload.fileCount} tệp)`, {
    baselineFile: cfg.baselineRel,
    watchDirs: cfg.watchDirs
  });

  return payload;
}

/**
 * Load existing baseline JSON from disk.
 * @param {string} [baselineFile]
 * @returns {object}
 */
function loadBaseline(baselineFile) {
  const target = baselineFile || getConfig().baselineFile;
  if (!fs.existsSync(target)) {
    throw new Error(`Không tìm thấy FIM baseline tại "${target}". Vui lòng chạy "npm run fim:init" trước.`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (err) {
    throw new Error(`FIM baseline bị lỗi định dạng JSON (${target}): ${err.message}`);
  }
  if (!parsed || typeof parsed.files !== 'object' || parsed.files === null) {
    throw new Error(`FIM baseline không hợp lệ (${target}): thiếu thuộc tính "files".`);
  }
  return parsed;
}

/**
 * Compare current filesystem hashes against baseline and emit CRITICAL alerts on drift.
 * @param {object} baseline
 * @param {{ cfg?: object, alertState?: Map<string, string>, silentClean?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, checked: number, modified: string[], deleted: string[], added: string[], alertsSent: number }>}
 */
async function runIntegrityCheck(baseline, options = {}) {
  const cfg = options.cfg || getConfig(options);
  const alertState = options.alertState || null;
  const watchDirs = Array.isArray(baseline.watchDirs) && baseline.watchDirs.length > 0 && !options.watchDirs
    ? baseline.watchDirs
    : cfg.watchDirs;

  const currentFiles = scanMonitoredFiles(watchDirs, {
    repoRoot: cfg.repoRoot,
    baselineRel: cfg.baselineRel
  });

  const baselineFiles = baseline.files || {};
  const modified = [];
  const deleted = [];
  const added = [];
  let alertsSent = 0;

  async function emitDriftAlert(eventType, relPath, title, message, meta) {
    const stateKey = meta.currentHash ? `${eventType}:${meta.currentHash}` : eventType;
    if (alertState && alertState.get(relPath) === stateKey) {
      return;
    }
    if (alertState) {
      alertState.set(relPath, stateKey);
    }

    logger.critical('fim-watcher', `[${eventType}] ${message}`, { path: relPath, ...meta });
    await sendAlert({
      level: 'CRITICAL',
      title,
      message,
      meta: { eventType, path: relPath, ...meta }
    });
    alertsSent += 1;
  }

  for (const [relPath, baseMeta] of Object.entries(baselineFiles)) {
    const cur = currentFiles[relPath];
    if (!cur) {
      deleted.push(relPath);
      await emitDriftAlert(
        'FILE_DELETED',
        relPath,
        'Cảnh báo FIM: Tệp nguồn bị xóa bất thường',
        `Tệp "${relPath}" có trong baseline nhưng đã bị xóa khỏi hệ thống.`,
        { expectedHash: baseMeta.sha256 }
      );
      continue;
    }

    if (cur.sha256 !== baseMeta.sha256) {
      modified.push(relPath);
      await emitDriftAlert(
        'FILE_MODIFIED',
        relPath,
        'Cảnh báo FIM: Tệp nguồn bị chỉnh sửa trái phép',
        `Tệp "${relPath}" có SHA-256 khác baseline (nghi ngờ can thiệp mã nguồn).`,
        { expectedHash: baseMeta.sha256, currentHash: cur.sha256 }
      );
    } else if (alertState && alertState.has(relPath)) {
      alertState.delete(relPath);
      logger.info('fim-watcher', `Tệp "${relPath}" đã khớp lại chữ ký SHA-256 baseline.`);
    }
  }

  for (const [relPath, cur] of Object.entries(currentFiles)) {
    if (!Object.prototype.hasOwnProperty.call(baselineFiles, relPath)) {
      added.push(relPath);
      await emitDriftAlert(
        'UNAUTHORIZED_NEW_FILE',
        relPath,
        'Cảnh báo FIM: Phát hiện tệp lạ mới (nghi Web Shell)',
        `Phát hiện tệp mới không có trong baseline tại "${relPath}".`,
        { currentHash: cur.sha256, size: cur.size }
      );
    }
  }

  if (alertState) {
    for (const [trackedRel, stateVal] of Array.from(alertState.entries())) {
      if (stateVal.startsWith('UNAUTHORIZED_NEW_FILE:') && !Object.prototype.hasOwnProperty.call(currentFiles, trackedRel)) {
        alertState.delete(trackedRel);
        logger.info('fim-watcher', `Tệp lạ "${trackedRel}" đã được dọn dẹp khỏi thư mục giám sát.`);
      }
    }
  }

  const ok = modified.length === 0 && deleted.length === 0 && added.length === 0;
  if (ok && !options.silentClean) {
    logger.info('fim-watcher', `Kiểm tra toàn vẹn SHA-256 hợp lệ (${Object.keys(currentFiles).length} tệp).`);
  }

  return {
    ok,
    checked: Object.keys(currentFiles).length,
    modified,
    deleted,
    added,
    alertsSent
  };
}

/**
 * Evaluate a single chokidar change/add/unlink event against the baseline.
 * @param {'add'|'change'|'unlink'} evt
 * @param {string} fullPath
 * @param {object} baseline
 * @param {object} cfg
 * @param {Map<string, string>} alertState
 */
async function handleRealtimeEvent(evt, fullPath, baseline, cfg, alertState) {
  if (isIgnoredPath(fullPath, cfg.repoRoot, cfg.baselineRel)) return;

  const relPath = toPosixRelative(cfg.repoRoot, fullPath);
  if (!relPath || relPath.startsWith('..')) return;

  const expected = baseline.files[relPath];

  if (evt === 'unlink') {
    if (expected) {
      if (alertState.get(relPath) !== 'FILE_DELETED') {
        alertState.set(relPath, 'FILE_DELETED');
        const msg = `Tệp "${relPath}" đã bị xóa theo thời gian thực.`;
        logger.critical('fim-watcher', `[FILE_DELETED] ${msg}`, { path: relPath, expectedHash: expected.sha256 });
        await sendAlert({
          level: 'CRITICAL',
          title: 'Cảnh báo FIM Realtime: Tệp nguồn bị xóa',
          message: msg,
          meta: { eventType: 'FILE_DELETED', path: relPath, expectedHash: expected.sha256 }
        });
      }
    } else if (alertState.has(relPath)) {
      alertState.delete(relPath);
      logger.info('fim-watcher', `Tệp lạ "${relPath}" đã bị xóa.`);
    }
    return;
  }

  const info = computeFileSha256(fullPath);
  if (!info) return;

  if (!expected) {
    const stateKey = `UNAUTHORIZED_NEW_FILE:${info.sha256}`;
    if (alertState.get(relPath) !== stateKey) {
      alertState.set(relPath, stateKey);
      const msg = `Phát hiện tệp mới không có trong baseline "${relPath}" (nghi vấn chèn Web Shell).`;
      logger.critical('fim-watcher', `[UNAUTHORIZED_NEW_FILE] ${msg}`, {
        path: relPath,
        currentHash: info.sha256,
        size: info.size
      });
      await sendAlert({
        level: 'CRITICAL',
        title: 'Cảnh báo FIM Realtime: Phát hiện tệp lạ (Web Shell)',
        message: msg,
        meta: { eventType: 'UNAUTHORIZED_NEW_FILE', path: relPath, currentHash: info.sha256, size: info.size }
      });
    }
    return;
  }

  if (info.sha256 !== expected.sha256) {
    const stateKey = `FILE_MODIFIED:${info.sha256}`;
    if (alertState.get(relPath) !== stateKey) {
      alertState.set(relPath, stateKey);
      const msg = `Phát hiện thay đổi nội dung trái phép tại "${relPath}" (SHA-256 sai lệch).`;
      logger.critical('fim-watcher', `[FILE_MODIFIED] ${msg}`, {
        path: relPath,
        expectedHash: expected.sha256,
        currentHash: info.sha256
      });
      await sendAlert({
        level: 'CRITICAL',
        title: 'Cảnh báo FIM Realtime: Mã nguồn bị sửa đổi',
        message: msg,
        meta: {
          eventType: 'FILE_MODIFIED',
          path: relPath,
          expectedHash: expected.sha256,
          currentHash: info.sha256
        }
      });
    }
  } else if (alertState.has(relPath)) {
    alertState.delete(relPath);
    logger.info('fim-watcher', `Tệp "${relPath}" đã được khôi phục đúng SHA-256 baseline.`);
  }
}

/**
 * Start real-time chokidar FIM watcher + periodic full SHA-256 verification.
 * @param {object} [overrides]
 * @returns {Promise<{ watcher: import('chokidar').FSWatcher, close: () => Promise<void> }>}
 */
async function startWatcher(overrides = {}) {
  const cfg = getConfig(overrides);
  const { registerSignals = true } = overrides;
  const baseline = loadBaseline(cfg.baselineFile);
  const watchDirs = Array.isArray(baseline.watchDirs) && baseline.watchDirs.length > 0 && !overrides.watchDirs
    ? baseline.watchDirs
    : cfg.watchDirs;

  const resolvedDirs = watchDirs
    .map((dirItem) => (path.isAbsolute(dirItem) ? dirItem : path.resolve(cfg.repoRoot, dirItem)))
    .filter((absDir) => fs.existsSync(absDir));

  if (resolvedDirs.length === 0) {
    throw new Error('Không có thư mục giám sát hợp lệ nào tồn tại để theo dõi FIM.');
  }

  const alertState = new Map();
  await runIntegrityCheck(baseline, { cfg, alertState, watchDirs, silentClean: true });

  const watcher = chokidar.watch(resolvedDirs, {
    ignored: (targetPath) => isIgnoredPath(targetPath, cfg.repoRoot, cfg.baselineRel),
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 120,
      pollInterval: 40
    }
  });

  let eventQueue = Promise.resolve();
  const enqueueEvent = (evt, targetPath) => {
    eventQueue = eventQueue
      .then(() => handleRealtimeEvent(evt, targetPath, baseline, cfg, alertState))
      .catch((err) => {
        logger.warn('fim-watcher', `Lỗi xử lý sự kiện FIM (${evt} ${targetPath}): ${err.message}`);
      });
  };

  watcher.on('add', (targetPath) => enqueueEvent('add', targetPath));
  watcher.on('change', (targetPath) => enqueueEvent('change', targetPath));
  watcher.on('unlink', (targetPath) => enqueueEvent('unlink', targetPath));
  watcher.on('error', (err) => {
    logger.critical('fim-watcher', `Lỗi bộ theo dõi chokidar: ${err.message}`);
  });

  const periodicTimer = setInterval(() => {
    eventQueue = eventQueue
      .then(() => runIntegrityCheck(baseline, { cfg, alertState, watchDirs, silentClean: true }))
      .catch((err) => {
        logger.warn('fim-watcher', `Lỗi kiểm tra định kỳ FIM: ${err.message}`);
      });
  }, cfg.periodicScanMs);

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(periodicTimer);
    await watcher.close();
    await eventQueue;
    logger.info('fim-watcher', 'Đã dừng bộ giám sát toàn vẹn tệp FIM an toàn.');
  };

  if (registerSignals) {
    const onSignal = async (signal) => {
      logger.info('fim-watcher', `Nhận tín hiệu ${signal}, đang dừng FIM watcher...`);
      try {
        await close();
      } finally {
        process.exit(0);
      }
    };
    process.once('SIGINT', () => { void onSignal('SIGINT'); });
    process.once('SIGTERM', () => { void onSignal('SIGTERM'); });
  }

  return new Promise((resolve) => {
    watcher.once('ready', () => {
      logger.info('fim-watcher', `FIM watcher sẵn sàng (${baseline.fileCount} tệp baseline, chu kỳ kiểm tra lại ${cfg.periodicScanMs / 1000}s)`, {
        watchDirs
      });
      resolve({ watcher, close });
    });
  });
}

function parseCliArgs(argv) {
  const flags = new Set(argv.slice(2));
  return {
    init: flags.has('--init'),
    watch: flags.has('--watch'),
    check: flags.has('--check')
  };
}

if (require.main === module) {
  const args = parseCliArgs(process.argv);

  if (args.init) {
    try {
      const payload = initBaseline();
      console.log(JSON.stringify({ ok: true, fileCount: payload.fileCount, generatedAt: payload.generatedAt, watchDirs: payload.watchDirs }, null, 2));
    } catch (err) {
      logger.critical('fim-watcher', `Khởi tạo FIM baseline thất bại: ${err.message}`);
      process.exit(1);
    }
  } else if (args.check) {
    try {
      const cfg = getConfig();
      const baseline = loadBaseline(cfg.baselineFile);
      runIntegrityCheck(baseline, { cfg })
        .then((res) => {
          console.log(JSON.stringify(res, null, 2));
          process.exit(res.ok ? 0 : 2);
        })
        .catch((err) => {
          logger.critical('fim-watcher', `Kiểm tra FIM thất bại: ${err.message}`);
          process.exit(1);
        });
    } catch (err) {
      logger.critical('fim-watcher', `Kiểm tra FIM thất bại: ${err.message}`);
      process.exit(1);
    }
  } else if (args.watch) {
    startWatcher({ registerSignals: true }).catch((err) => {
      logger.critical('fim-watcher', `Không thể khởi động FIM watcher: ${err.message}`);
      process.exit(1);
    });
  } else {
    console.error('Cách dùng: node scripts/security/fim-watcher.js [--init | --watch | --check]');
    process.exit(1);
  }
}

module.exports = {
  getConfig,
  isIgnoredPath,
  computeFileSha256,
  scanMonitoredFiles,
  initBaseline,
  loadBaseline,
  runIntegrityCheck,
  startWatcher
};
