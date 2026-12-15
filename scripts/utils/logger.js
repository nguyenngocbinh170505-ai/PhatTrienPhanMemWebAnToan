'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const ENV_PATH = path.join(REPO_ROOT, '.env');

try {
  require('dotenv').config({ path: ENV_PATH, quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

const VALID_LEVELS = new Set(['INFO', 'WARN', 'CRITICAL']);
const DEFAULT_LOG_FILE = path.join(REPO_ROOT, 'logs', 'security.log');

/**
 * Resolve target log file path from SECURITY_LOG_FILE or default logs/security.log.
 * @returns {string}
 */
function resolveLogFile() {
  const configured = String(process.env.SECURITY_LOG_FILE || '').trim();
  if (!configured) return DEFAULT_LOG_FILE;
  return path.isAbsolute(configured) ? configured : path.resolve(REPO_ROOT, configured);
}

const LOG_FILE = resolveLogFile();

/**
 * Format and emit a timestamped security log entry to both console and file.
 * @param {'INFO'|'WARN'|'CRITICAL'} level
 * @param {string} moduleName
 * @param {string} message
 * @param {object} [meta]
 * @returns {{ timestamp: string, level: string, module: string, message: string, meta?: object, line: string }}
 */
function log(level, moduleName, message, meta = null) {
  const normLevel = VALID_LEVELS.has(String(level).toUpperCase())
    ? String(level).toUpperCase()
    : 'INFO';
  const tag = String(moduleName || 'security').trim() || 'security';
  const timestamp = new Date().toISOString();
  const safeMeta = meta && typeof meta === 'object' && Object.keys(meta).length > 0 ? meta : null;
  const metaSuffix = safeMeta ? ` ${JSON.stringify(safeMeta)}` : '';
  const line = `[${timestamp}] [${normLevel}] [${tag}] ${String(message || '')}${metaSuffix}`;

  if (normLevel === 'CRITICAL') {
    console.error(line);
  } else if (normLevel === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }

  try {
    const targetFile = resolveLogFile();
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.appendFileSync(targetFile, `${line}\n`, 'utf8');
  } catch (err) {
    console.error(`[${timestamp}] [WARN] [logger] Failed to append ${resolveLogFile()}: ${err.message}`);
  }

  return {
    timestamp,
    level: normLevel,
    module: tag,
    message: String(message || ''),
    ...(safeMeta ? { meta: safeMeta } : {}),
    line
  };
}

function info(moduleName, message, meta) {
  return log('INFO', moduleName, message, meta);
}

function warn(moduleName, message, meta) {
  return log('WARN', moduleName, message, meta);
}

function critical(moduleName, message, meta) {
  return log('CRITICAL', moduleName, message, meta);
}

module.exports = {
  log,
  info,
  warn,
  critical,
  resolveLogFile,
  LOG_FILE,
  REPO_ROOT
};
