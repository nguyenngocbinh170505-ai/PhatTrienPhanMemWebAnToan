'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sha256Buffer } = require('../utils/crypto-helper');
const { notifyAlert, REPO_ROOT } = require('../utils/notifier');

const TARGET_DIR = path.join(REPO_ROOT, 'web-app', 'src');
const BASELINE_PATH = path.join(__dirname, '..', 'config', 'fim-baseline.json');

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.json')) out.push(full);
  }
  return out;
}

/**
 * Normalize CRLF/LF before SHA-256 hashing so Windows baselines match Ubuntu/Linux CI runners.
 * @param {string} fp
 * @returns {string}
 */
function sha256NormalizedSourceFile(fp) {
  const text = fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n');
  return sha256Buffer(Buffer.from(text, 'utf8'));
}

function computeHashes() {
  const files = {};
  for (const fp of walkFiles(TARGET_DIR)) {
    const rel = path.relative(REPO_ROOT, fp).replace(/\\/g, '/');
    files[rel] = sha256NormalizedSourceFile(fp);
  }
  return files;
}

function initBaseline() {
  const baseline = {
    generatedAt: new Date().toISOString(),
    algorithm: 'SHA-256',
    monitoredRoot: 'web-app/src',
    files: computeHashes()
  };
  fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
  fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
  return baseline;
}

async function checkIntegrity() {
  if (!fs.existsSync(BASELINE_PATH)) {
    const b = initBaseline();
    return { ok: true, initialized: true, fileCount: Object.keys(b.files).length, added: [], modified: [], deleted: [] };
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const expected = baseline.files || {};
  const actual = computeHashes();

  const added = [];
  const modified = [];
  const deleted = [];

  for (const [rel, hash] of Object.entries(actual)) {
    if (!expected[rel]) added.push(rel);
    else if (expected[rel] !== hash) modified.push(rel);
  }
  for (const rel of Object.keys(expected)) {
    if (!actual[rel]) deleted.push(rel);
  }

  const ok = added.length === 0 && modified.length === 0 && deleted.length === 0;
  if (!ok) {
    await notifyAlert({
      job: 'fim-watcher',
      severity: 'CRITICAL',
      title: 'File Integrity Monitoring (FIM) mismatch in web-app/src',
      message: `added=${added.length}, modified=${modified.length}, deleted=${deleted.length}`,
      details: { added, modified, deleted }
    });
  }

  return { ok, fileCount: Object.keys(actual).length, added, modified, deleted };
}

if (require.main === module) {
  if (process.argv.includes('--init')) {
    const b = initBaseline();
    console.log(`[FIM] Baseline initialized (${Object.keys(b.files).length} files hashed with SHA-256).`);
  } else {
    checkIntegrity().then((res) => {
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
    });
  }
}

module.exports = { initBaseline, checkIntegrity };
