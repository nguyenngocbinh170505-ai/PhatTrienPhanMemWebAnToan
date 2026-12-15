'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const rules = require('../config/regex-rules');
const blacklist = require('../config/blacklist.json');
const { notifyAlert, REPO_ROOT } = require('../utils/notifier');

const DB_PATH = path.join(REPO_ROOT, 'web-app', 'prisma', 'dev.db');

/**
 * Listing Scam & Malicious Payload Scanner Job
 * Scans properties in DB against regex-rules.js (SQLi/XSS/Scam) and blacklist.json
 */
async function runListingScan() {
  if (!fs.existsSync(DB_PATH)) {
    return { ok: true, scanned: 0, flagged: [], note: 'Database not initialized yet.' };
  }
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const rows = db.prepare(`
    SELECT id, code, title, description, address, moderation_status
    FROM properties
    WHERE is_visible = 1 AND (moderation_note IS NULL OR moderation_note NOT LIKE '[listing-scanner]%')
  `).all();
  db.close();

  const flagged = [];
  for (const row of rows) {
    const haystack = `${row.title || ''} ${row.description || ''} ${row.address || ''}`;
    const matches = [];
    for (const [category, patterns] of Object.entries(rules)) {
      for (const rx of patterns) {
        if (rx.test(haystack)) matches.push(`${category}:${rx.source}`);
      }
    }
    for (const domain of blacklist.blockedDomains || []) {
      if (haystack.toLowerCase().includes(domain.toLowerCase())) {
        matches.push(`blacklist-domain:${domain}`);
      }
    }
    for (const phone of blacklist.blockedPhones || []) {
      if (haystack.replace(/[\s.-]/g, '').includes(phone)) {
        matches.push(`blacklist-phone:${phone}`);
      }
    }
    if (matches.length > 0) {
      flagged.push({ id: row.id, code: row.code, title: row.title, matches });
      await notifyAlert({
        job: 'listing-scanner',
        severity: 'HIGH',
        title: `Suspicious listing flagged: ${row.code}`,
        message: matches.join('; '),
        details: { propertyId: row.id, code: row.code }
      });
    }
  }

  return { ok: flagged.length === 0, scanned: rows.length, flagged };
}

if (require.main === module) {
  runListingScan().then((res) => console.log(JSON.stringify(res, null, 2)));
}

module.exports = { runListingScan };
