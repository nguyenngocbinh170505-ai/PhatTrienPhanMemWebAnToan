'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with defaults when .env is absent
}

const DEFAULT_ACCESS_LOG = path.join(REPO_ROOT, 'logs', 'access.log');
const DEFAULT_AUDIT_LOG = path.join(REPO_ROOT, 'logs', 'audit.log');
const DEFAULT_BLOCKED_IPS_FILE = path.join(REPO_ROOT, 'config', 'blocked-ips.json');

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
};

const INJECTION_RULES = [
  {
    rule: 'SQLI_UNION_SELECT',
    category: 'SQL_INJECTION',
    regex: /\bunion\s+(?:all\s+)?select\b/i
  },
  {
    rule: 'SQLI_BOOLEAN_BYPASS',
    category: 'SQL_INJECTION',
    regex: /(?:['"]|\b)\s*(?:or|and)\s+['"]?\w+['"]?\s*=\s*['"]?\w+['"]?/i
  },
  {
    rule: 'SQLI_STACKED_QUERY',
    category: 'SQL_INJECTION',
    regex: /;\s*(?:drop|delete|update|insert|alter|exec|execute|shutdown)\b/i
  },
  {
    rule: 'SQLI_TIME_BLIND',
    category: 'SQL_INJECTION',
    regex: /\b(?:sleep|benchmark)\s*\(|waitfor\s+delay\b/i
  },
  {
    rule: 'XSS_SCRIPT_TAG',
    category: 'XSS',
    regex: /<\s*\/?\s*script\b/i
  },
  {
    rule: 'XSS_EVENT_HANDLER',
    category: 'XSS',
    regex: /\bon(?:error|load|click|mouseover|focus|submit)\s*=/i
  },
  {
    rule: 'XSS_JAVASCRIPT_URI',
    category: 'XSS',
    regex: /javascript\s*:/i
  },
  {
    rule: 'PATH_TRAVERSAL',
    category: 'PATH_TRAVERSAL',
    regex: /(?:\.\.\/|\.\.\\|\/etc\/passwd|c:\\windows\\win\.ini)/i
  }
];

function resolvePathEnv(envKey, fallback) {
  const raw = String(process.env[envKey] || '').trim();
  if (!raw) return fallback;
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

/**
 * Load runtime configuration for Access Log Monitor from environment variables.
 */
function getConfig() {
  const windowSec = Math.max(5, Number(process.env.LOG_MONITOR_WINDOW_SECONDS) || 60);
  const scrapeThreshold = Math.max(2, Number(process.env.LOG_MONITOR_SCRAPE_THRESHOLD) || 30);
  const spamThreshold = Math.max(2, Number(process.env.LOG_MONITOR_SPAM_THRESHOLD) || 5);
  const resetWindowSec = Math.max(5, Number(process.env.LOG_MONITOR_RESET_WINDOW_SECONDS) || 900);
  const resetReqThreshold = Math.max(1, Number(process.env.LOG_MONITOR_RESET_REQ_THRESHOLD) || 3);
  const resetFailThreshold = Math.max(1, Number(process.env.LOG_MONITOR_RESET_FAIL_THRESHOLD) || 5);
  const blockMinutes = Math.max(1, Number(process.env.LOG_MONITOR_BLOCK_DURATION_MINUTES) || 60);

  return {
    accessLogFile: resolvePathEnv('LOG_MONITOR_ACCESS_FILE', DEFAULT_ACCESS_LOG),
    auditLogFile: resolvePathEnv('LOG_MONITOR_AUDIT_FILE', DEFAULT_AUDIT_LOG),
    blockedIpsFile: resolvePathEnv('LOG_MONITOR_BLOCKED_IPS_FILE', DEFAULT_BLOCKED_IPS_FILE),
    windowMs: windowSec * 1000,
    scrapeThreshold,
    spamThreshold,
    resetWindowMs: resetWindowSec * 1000,
    resetReqThreshold,
    resetFailThreshold,
    blockDurationMs: blockMinutes * 60 * 1000
  };
}

function ensureRequiredFiles(cfg = getConfig()) {
  fs.mkdirSync(path.dirname(cfg.accessLogFile), { recursive: true });
  if (!fs.existsSync(cfg.accessLogFile)) {
    fs.writeFileSync(cfg.accessLogFile, '', 'utf8');
  }
  fs.mkdirSync(path.dirname(cfg.auditLogFile), { recursive: true });
  if (!fs.existsSync(cfg.auditLogFile)) {
    fs.writeFileSync(cfg.auditLogFile, '', 'utf8');
  }
  fs.mkdirSync(path.dirname(cfg.blockedIpsFile), { recursive: true });
  if (!fs.existsSync(cfg.blockedIpsFile)) {
    fs.writeFileSync(cfg.blockedIpsFile, '[]\n', 'utf8');
  }
}

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

/**
 * Decode URI strings up to 2 passes safely without throwing on malformed % sequences.
 * @param {string} input
 * @returns {string}
 */
function safeDecodeUri(input) {
  let current = String(input || '');
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(current.replace(/\+/g, ' '));
      if (next === current) break;
      current = next;
    } catch (_) {
      break;
    }
  }
  return current;
}

function parseClfTimestamp(rawTs) {
  // Morgan/Nginx format: 15/Dec/2026:01:53:05 +0700
  const m = /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})\s*([+-]\d{4})?$/.exec(String(rawTs || '').trim());
  if (!m) return Date.now();
  const monthIdx = MONTHS[m[2].toLowerCase()];
  if (monthIdx === undefined) return Date.now();
  const iso = `${m[3]}-${String(monthIdx + 1).padStart(2, '0')}-${m[1]}T${m[4]}:${m[5]}:${m[6]}${m[7] ? `${m[7].slice(0, 3)}:${m[7].slice(3)}` : 'Z'}`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

/**
 * Parse a single access log line in either Morgan/Nginx Common/Combined Log Format or JSONL.
 * @param {string} line
 * @returns {{ ip: string, method: string, url: string, status: number, timestampMs: number, raw: string } | null}
 */
function parseAccessLogLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      const rec = JSON.parse(trimmed);
      const ip = normalizeIp(rec.ip || rec.remoteAddr);
      const url = String(rec.path || rec.url || '/');
      if (!ip) return null;
      return {
        ip,
        method: String(rec.method || 'GET').toUpperCase(),
        url,
        status: Number(rec.status || 200),
        timestampMs: Date.parse(rec.timestamp) || Date.now(),
        raw: trimmed
      };
    } catch (_) {
      return null;
    }
  }

  // Common / Combined Log Format (handles optional spaces inside unencoded query strings)
  const clf = /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"([A-Z]+)\s+(.+?)\s+HTTP\/[\d.]+"\s+(\d{3})/i.exec(trimmed);
  if (!clf) return null;
  const ip = normalizeIp(clf[1]);
  if (!ip) return null;
  return {
    ip,
    method: clf[3].toUpperCase(),
    url: clf[4],
    status: Number(clf[5]),
    timestampMs: parseClfTimestamp(clf[2]),
    raw: trimmed
  };
}

/**
 * Parse a JSON Lines entry from logs/audit.log.
 */
function parseAuditLogLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;
  try {
    const rec = JSON.parse(trimmed);
    const ip = normalizeIp(rec.ip || rec.ip_address);
    const event = String(rec.event || rec.action || '').trim().toUpperCase();
    if (!ip || !event) return null;
    return {
      ip,
      event,
      userId: rec.userId ?? null,
      actor: String(rec.actor || 'anonymous'),
      status: String(rec.status || ''),
      timestampMs: Date.parse(rec.timestamp) || Date.now(),
      raw: trimmed
    };
  } catch (_) {
    return null;
  }
}

/**
 * Check decoded URL/query string against SQLi, XSS, and Path Traversal rules.
 * @param {string} url
 */
function detectInjection(url) {
  const decoded = safeDecodeUri(url);
  for (const r of INJECTION_RULES) {
    if (r.regex.test(decoded)) {
      return { rule: r.rule, category: r.category, decodedUrl: decoded };
    }
  }
  return null;
}

function stripQuery(url) {
  return String(url || '').split('?')[0];
}

function isScrapingEndpoint(url) {
  const cleanPath = stripQuery(url);
  return (
    /^\/api\/properties\/\d+(?:\/(?:phone|reveal-phone))?\/?$/i.test(cleanPath) ||
    /^\/bat-dong-san\/[^/]+\/?$/i.test(cleanPath) ||
    /^\/listings\/[^/]+\/?$/i.test(cleanPath) ||
    /^\/properties\/[^/]+\/?$/i.test(cleanPath)
  );
}

function isSpamFormEndpoint(method, url) {
  if (method !== 'POST') return false;
  const cleanPath = stripQuery(url);
  return (
    /^\/api\/(?:appointments|contact)\/?$/i.test(cleanPath) ||
    /^\/api\/properties\/\d+\/leads\/?$/i.test(cleanPath)
  );
}

class SlidingWindowTracker {
  constructor(windowMs) {
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  hit(ip, ts) {
    const cutoff = ts - this.windowMs;
    let arr = this.buckets.get(ip);
    if (!arr) {
      arr = [];
      this.buckets.set(ip, arr);
    }
    arr.push(ts);
    while (arr.length > 0 && arr[0] < cutoff) {
      arr.shift();
    }
    return arr.length;
  }
}

function readBlockedList(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * Create a stateful rule engine & IP auto-blocker sharing blocked-ips persistence.
 * @param {object} [overrides]
 */
function createMonitorEngine(overrides = {}) {
  const cfg = { ...getConfig(), ...overrides };
  ensureRequiredFiles(cfg);

  const scrapeWindow = new SlidingWindowTracker(cfg.windowMs);
  const spamWindow = new SlidingWindowTracker(cfg.windowMs);
  const resetReqWindow = new SlidingWindowTracker(cfg.resetWindowMs);
  const resetFailWindow = new SlidingWindowTracker(cfg.resetWindowMs);
  const sessionBlocked = new Set();

  // Seed session cache with any unexpired entries currently on disk
  const now = Date.now();
  for (const item of readBlockedList(cfg.blockedIpsFile)) {
    const exp = item.expiresAt ? Date.parse(item.expiresAt) : Infinity;
    if (item.ip && (!Number.isFinite(exp) || exp > now)) {
      sessionBlocked.add(normalizeIp(item.ip));
    }
  }

  async function blockIp({ ip, rule, reason, sample, hitsInWindow }) {
    const cleanIp = normalizeIp(ip);
    if (!cleanIp || sessionBlocked.has(cleanIp)) return false;

    const list = readBlockedList(cfg.blockedIpsFile);
    const activeExisting = list.find((entry) => {
      if (normalizeIp(entry.ip) !== cleanIp) return false;
      const exp = entry.expiresAt ? Date.parse(entry.expiresAt) : Infinity;
      return !Number.isFinite(exp) || exp > Date.now();
    });
    if (activeExisting) {
      sessionBlocked.add(cleanIp);
      return false;
    }

    const blockedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + cfg.blockDurationMs).toISOString();
    const record = {
      ip: cleanIp,
      reason,
      rule,
      sample: String(sample || '').slice(0, 240),
      hitsInWindow: hitsInWindow || 1,
      blockedAt,
      expiresAt
    };

    const filtered = list.filter((entry) => normalizeIp(entry.ip) !== cleanIp);
    filtered.push(record);
    writeJsonAtomic(cfg.blockedIpsFile, filtered);
    sessionBlocked.add(cleanIp);

    logger.critical('log-monitor', `CHẶN IP TẤN CÔNG ${cleanIp} [${rule}]: ${reason}`, {
      ip: cleanIp,
      rule,
      sample: record.sample,
      expiresAt
    });

    await sendAlert({
      level: 'CRITICAL',
      title: `Chặn IP tự động từ access.log (${cleanIp})`,
      message: `${reason} | Mẫu: ${record.sample}`,
      meta: record
    });

    return true;
  }

  async function processLine(line) {
    const entry = parseAccessLogLine(line);
    if (!entry) return { status: 'ignored' };

    // Rule 1: SQLi / XSS / Path Traversal in decoded URL & query string
    const inj = detectInjection(entry.url);
    if (inj) {
      const newlyBlocked = await blockIp({
        ip: entry.ip,
        rule: inj.rule,
        reason: `Phát hiện ${inj.category} trên đường dẫn/bộ lọc tìm kiếm`,
        sample: `${entry.method} ${inj.decodedUrl}`,
        hitsInWindow: 1
      });
      return { status: 'violation', type: inj.category, ip: entry.ip, newlyBlocked };
    }

    // Rule 2: Scraping burst on property detail / reveal-phone endpoints
    if (isScrapingEndpoint(entry.url)) {
      const count = scrapeWindow.hit(entry.ip, entry.timestampMs);
      if (count > cfg.scrapeThreshold) {
        const newlyBlocked = await blockIp({
          ip: entry.ip,
          rule: 'SCRAPING_BOT_BURST',
          reason: `Bot cào dữ liệu vượt ngưỡng (${count} > ${cfg.scrapeThreshold} request/${Math.round(cfg.windowMs / 1000)}s)`,
          sample: `${entry.method} ${entry.url}`,
          hitsInWindow: count
        });
        return { status: 'violation', type: 'SCRAPING', ip: entry.ip, count, newlyBlocked };
      }
    }

    // Rule 3: Spam appointment / contact form POSTs
    if (isSpamFormEndpoint(entry.method, entry.url)) {
      const count = spamWindow.hit(entry.ip, entry.timestampMs);
      if (count > cfg.spamThreshold) {
        const newlyBlocked = await blockIp({
          ip: entry.ip,
          rule: 'FORM_SPAM_BURST',
          reason: `Spam form đặt lịch / liên hệ vượt ngưỡng (${count} > ${cfg.spamThreshold} POST/${Math.round(cfg.windowMs / 1000)}s)`,
          sample: `${entry.method} ${entry.url}`,
          hitsInWindow: count
        });
        return { status: 'violation', type: 'FORM_SPAM', ip: entry.ip, count, newlyBlocked };
      }
    }

    return { status: 'ok', ip: entry.ip };
  }

  /**
   * Detect password-reset abuse patterns from logs/audit.log JSONL events.
   */
  async function processAuditLine(line) {
    const entry = parseAuditLogLine(line);
    if (!entry) return { status: 'ignored' };

    if (entry.event === 'PASSWORD_RESET_REQUESTED') {
      const count = resetReqWindow.hit(entry.ip, entry.timestampMs);
      if (count > cfg.resetReqThreshold) {
        const newlyBlocked = await blockIp({
          ip: entry.ip,
          rule: 'PASSWORD_RESET_SPAM',
          reason: `Spam yêu cầu quên mật khẩu từ audit.log (${count} > ${cfg.resetReqThreshold}/${Math.round(cfg.resetWindowMs / 1000)}s)`,
          sample: `PASSWORD_RESET_REQUESTED actor=${entry.actor}`,
          hitsInWindow: count
        });
        return { status: 'violation', type: 'PASSWORD_RESET_SPAM', ip: entry.ip, count, newlyBlocked };
      }
    }

    if (entry.event === 'PASSWORD_RESET_FAILED') {
      const count = resetFailWindow.hit(entry.ip, entry.timestampMs);
      if (count >= cfg.resetFailThreshold) {
        const newlyBlocked = await blockIp({
          ip: entry.ip,
          rule: 'PASSWORD_RESET_BRUTEFORCE',
          reason: `Thử sai token/TOTP đặt lại mật khẩu liên tiếp (${count} >= ${cfg.resetFailThreshold}/${Math.round(cfg.resetWindowMs / 1000)}s)`,
          sample: `PASSWORD_RESET_FAILED actor=${entry.actor} status=${entry.status}`,
          hitsInWindow: count
        });
        return { status: 'violation', type: 'PASSWORD_RESET_BRUTEFORCE', ip: entry.ip, count, newlyBlocked };
      }
    }

    return { status: 'ok', ip: entry.ip };
  }

  return { cfg, processLine, processAuditLine, sessionBlocked };
}

/**
 * Stream strictly [startOffset, endOffset) bytes via fs.createReadStream + readline (O(1) memory).
 */
async function readChunkStream(filePath, startOffset, endOffset, onLine) {
  if (endOffset <= startOffset) return 0;
  let processed = 0;

  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, {
      start: startOffset,
      end: endOffset - 1,
      encoding: 'utf8'
    });
    const rl = readline.createInterface({
      input: stream,
      crlfDelay: Infinity
    });

    const lines = [];
    rl.on('line', (line) => {
      if (line.trim()) lines.push(line);
    });
    rl.on('error', reject);
    stream.on('error', reject);
    rl.on('close', async () => {
      try {
        for (const l of lines) {
          await onLine(l);
          processed += 1;
        }
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });

  return processed;
}

/**
 * Scan the entire access log once from byte 0 using streaming readline.
 */
async function scanLogOnce(options = {}) {
  const engine = createMonitorEngine(options);
  const stat = fs.statSync(engine.cfg.accessLogFile);
  let linesRead = 0;
  let violations = 0;

  linesRead = await readChunkStream(engine.cfg.accessLogFile, 0, stat.size, async (line) => {
    const res = await engine.processLine(line);
    if (res.status === 'violation') violations += 1;
  });

  return {
    accessLogFile: engine.cfg.accessLogFile,
    blockedIpsFile: engine.cfg.blockedIpsFile,
    linesRead,
    violations,
    blockedIps: readBlockedList(engine.cfg.blockedIpsFile)
  };
}

/**
 * Scan logs/audit.log once from byte 0 using streaming readline.
 */
async function scanAuditLogOnce(options = {}) {
  const engine = createMonitorEngine(options);
  const stat = fs.statSync(engine.cfg.auditLogFile);
  let linesRead = 0;
  let violations = 0;

  linesRead = await readChunkStream(engine.cfg.auditLogFile, 0, stat.size, async (line) => {
    const res = await engine.processAuditLine(line);
    if (res.status === 'violation') violations += 1;
  });

  return {
    auditLogFile: engine.cfg.auditLogFile,
    blockedIpsFile: engine.cfg.blockedIpsFile,
    linesRead,
    violations,
    blockedIps: readBlockedList(engine.cfg.blockedIpsFile)
  };
}

async function advanceFileOffset(filePath, currentOffset, onLine) {
  if (!fs.existsSync(filePath)) return currentOffset;
  const stat = fs.statSync(filePath);
  let offset = stat.size < currentOffset ? 0 : currentOffset;
  if (stat.size > offset) {
    const targetEnd = stat.size;
    await readChunkStream(filePath, offset, targetEnd, onLine);
    offset = targetEnd;
  }
  return offset;
}

/**
 * Tail logs/access.log and logs/audit.log in real time by byte offset without loading whole files into memory.
 */
async function startLogMonitor(options = {}) {
  const { fromStart = false, registerSignals = true, ...engineOpts } = options;
  const engine = createMonitorEngine(engineOpts);
  const { accessLogFile, auditLogFile } = engine.cfg;

  let accessOffset = fromStart ? 0 : fs.statSync(accessLogFile).size;
  let auditOffset = fromStart ? 0 : fs.statSync(auditLogFile).size;
  let draining = false;
  let pendingTrigger = false;
  let stopped = false;

  async function drainNewBytes() {
    if (stopped) return;
    if (draining) {
      pendingTrigger = true;
      return;
    }
    draining = true;
    try {
      do {
        pendingTrigger = false;
        accessOffset = await advanceFileOffset(accessLogFile, accessOffset, (line) => engine.processLine(line));
        auditOffset = await advanceFileOffset(auditLogFile, auditOffset, (line) => engine.processAuditLine(line));
      } while (pendingTrigger && !stopped);
    } catch (err) {
      logger.warn('log-monitor', `Lỗi đọc luồng nhật ký: ${err.message}`);
    } finally {
      draining = false;
    }
  }

  if (fromStart && (accessOffset === 0 || auditOffset === 0)) {
    await drainNewBytes();
  }

  const watchedDirs = [...new Set([path.dirname(accessLogFile), path.dirname(auditLogFile)])];
  const targetNames = new Set([path.basename(accessLogFile), path.basename(auditLogFile)]);
  const watchers = watchedDirs.map((dir) => fs.watch(dir, (_ev, filename) => {
    if (!filename || targetNames.has(String(filename))) {
      void drainNewBytes();
    }
  }));
  const pollTimer = setInterval(() => { void drainNewBytes(); }, 200);

  logger.info('log-monitor', `Đang giám sát luồng truy cập theo thời gian thực: ${accessLogFile}`, {
    byteOffset: accessOffset,
    auditLogFile,
    auditByteOffset: auditOffset,
    scrapeThreshold: `${engine.cfg.scrapeThreshold}/${Math.round(engine.cfg.windowMs / 1000)}s`,
    spamThreshold: `${engine.cfg.spamThreshold}/${Math.round(engine.cfg.windowMs / 1000)}s`,
    resetReqThreshold: `${engine.cfg.resetReqThreshold}/${Math.round(engine.cfg.resetWindowMs / 1000)}s`,
    resetFailThreshold: `${engine.cfg.resetFailThreshold}/${Math.round(engine.cfg.resetWindowMs / 1000)}s`
  });

  const stop = async () => {
    if (stopped) return;
    await drainNewBytes();
    stopped = true;
    clearInterval(pollTimer);
    for (const w of watchers) {
      try { w.close(); } catch (_) {}
    }
    logger.info('log-monitor', 'Đã dừng trình giám sát access.log & audit.log an toàn.');
  };

  if (registerSignals) {
    const handleSignal = async (sig) => {
      logger.info('log-monitor', `Nhận tín hiệu ${sig}, đang dừng log-monitor...`);
      try {
        await stop();
      } finally {
        process.exit(0);
      }
    };
    process.once('SIGINT', () => { void handleSignal('SIGINT'); });
    process.once('SIGTERM', () => { void handleSignal('SIGTERM'); });
  }

  return { engine, stop, drainNewBytes };
}

if (require.main === module) {
  const once = process.argv.includes('--once');
  const fromStart = process.argv.includes('--from-start');

  if (once) {
    scanLogOnce()
      .then((res) => console.log(JSON.stringify(res, null, 2)))
      .catch((err) => {
        logger.critical('log-monitor', `Quét access.log --once thất bại: ${err.message}`);
        process.exit(1);
      });
  } else {
    startLogMonitor({ fromStart, registerSignals: true }).catch((err) => {
      logger.critical('log-monitor', `Không thể khởi động log-monitor: ${err.message}`);
      process.exit(1);
    });
  }
}

module.exports = {
  getConfig,
  safeDecodeUri,
  parseAccessLogLine,
  parseAuditLogLine,
  detectInjection,
  isScrapingEndpoint,
  isSpamFormEndpoint,
  SlidingWindowTracker,
  createMonitorEngine,
  scanLogOnce,
  scanAuditLogOnce,
  startLogMonitor
};
