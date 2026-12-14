'use strict';

const fs = require('node:fs');
const path = require('node:path');
const logger = require('./logger');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Ignore when .env is absent
}

const DEFAULT_MOCK_FILE = path.join(REPO_ROOT, 'config', 'mock-listings.json');
const DEFAULT_SQLITE_PATH = path.join(REPO_ROOT, 'web-app', 'prisma', 'dev.db');
const SCANNABLE_STATUSES = new Set(['ACTIVE', 'NEW']);

function resolveConfiguredPath(envValue, fallbackPath) {
  const raw = String(envValue || '').trim();
  if (!raw) return fallbackPath;
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

function readJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Listing mock file must contain a JSON array: ${filePath}`);
  }
  return parsed;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function createMockAdapter(mockFilePath) {
  return {
    driver: 'mock',
    sourcePath: mockFilePath,

    getAllListings() {
      return readJsonArray(mockFilePath);
    },

    getScannableListings() {
      return readJsonArray(mockFilePath).filter((item) =>
        SCANNABLE_STATUSES.has(String(item.status || '').trim().toUpperCase())
      );
    },

    flagListing(id, flagReasons) {
      const listings = readJsonArray(mockFilePath);
      const idx = listings.findIndex((item) => String(item.id) === String(id));
      if (idx === -1) {
        throw new Error(`Listing not found in mock store: ${id}`);
      }
      const updated = {
        ...listings[idx],
        status: 'PENDING_REVIEW',
        flagReasons: Array.isArray(flagReasons) ? [...flagReasons] : [String(flagReasons)],
        flaggedAt: new Date().toISOString()
      };
      listings[idx] = updated;
      writeJsonAtomic(mockFilePath, listings);
      return updated;
    }
  };
}

function mapSqliteModerationToStatus(modStatus) {
  const norm = String(modStatus || '').toLowerCase();
  if (norm === 'approved') return 'ACTIVE';
  if (norm === 'pending') return 'NEW';
  return norm.toUpperCase() || 'NEW';
}

function createSqliteAdapter(sqlitePath) {
  const { DatabaseSync } = require('node:sqlite');

  function queryListings(onlyScannable) {
    if (!fs.existsSync(sqlitePath)) return [];
    const db = new DatabaseSync(sqlitePath, { readOnly: true });
    try {
      const rows = db.prepare(`
        SELECT p.id, p.code, p.title, p.description, p.moderation_status, p.moderation_note, u.phone AS contactPhone
        FROM properties p
        LEFT JOIN users u ON u.id = p.seller_id
      `).all();

      return rows
        .map((r) => ({
          id: r.code || String(r.id),
          dbId: r.id,
          title: r.title || '',
          description: r.description || '',
          contactPhone: r.contactPhone || '',
          status: mapSqliteModerationToStatus(r.moderation_status),
          flagReasons: []
        }))
        .filter((item) => !onlyScannable || SCANNABLE_STATUSES.has(item.status));
    } finally {
      db.close();
    }
  }

  return {
    driver: 'sqlite',
    sourcePath: sqlitePath,

    getAllListings() {
      return queryListings(false);
    },

    getScannableListings() {
      return queryListings(true);
    },

    flagListing(id, flagReasons) {
      if (!fs.existsSync(sqlitePath)) {
        throw new Error(`SQLite database not found: ${sqlitePath}`);
      }
      const db = new DatabaseSync(sqlitePath);
      try {
        const note = `[listing-scanner] PENDING_REVIEW: ${flagReasons.join('; ')}`;
        db.prepare(`
          UPDATE properties
          SET moderation_status = 'pending',
              is_visible = 0,
              moderation_note = ?,
              updated_at = ?
          WHERE code = ? OR CAST(id AS TEXT) = ?
        `).run(note.slice(0, 500), Date.now(), String(id), String(id));
        return {
          id,
          status: 'PENDING_REVIEW',
          flagReasons: [...flagReasons],
          flaggedAt: new Date().toISOString()
        };
      } finally {
        db.close();
      }
    }
  };
}

/**
 * Create a decoupled listing storage adapter ('mock' by default or 'sqlite' for production DB).
 * @param {{ driver?: string, mockFilePath?: string, sqlitePath?: string }} [options]
 */
function createListingAdapter(options = {}) {
  const driver = String(options.driver || process.env.LISTING_ADAPTER_DRIVER || 'mock')
    .trim()
    .toLowerCase();

  if (driver === 'sqlite') {
    const dbPath = options.sqlitePath || resolveConfiguredPath(process.env.LISTING_SQLITE_PATH, DEFAULT_SQLITE_PATH);
    return createSqliteAdapter(dbPath);
  }

  const mockFile = options.mockFilePath || resolveConfiguredPath(process.env.LISTING_MOCK_FILE, DEFAULT_MOCK_FILE);
  return createMockAdapter(mockFile);
}

module.exports = {
  createListingAdapter,
  DEFAULT_MOCK_FILE,
  DEFAULT_SQLITE_PATH
};
