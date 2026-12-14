'use strict';

const fs = require('node:fs');
const path = require('node:path');
const logger = require('./logger');

const REPO_ROOT = logger.REPO_ROOT;
const DEFAULT_SQLITE_PATH = path.join(REPO_ROOT, 'web-app', 'prisma', 'dev.db');

function resolvePath(val, fallback) {
  const raw = String(val || '').trim();
  if (!raw) return fallback;
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

function normalizeStatus(rawStatus) {
  const upper = String(rawStatus || '').trim().toUpperCase();
  if (upper === 'APPROVED') return 'ACTIVE';
  if (upper === 'PENDING') return 'NEW';
  return upper || 'NEW';
}

/**
 * Create a unified Prisma / SQLite database bridge for security analyzers.
 * Always exposes async fetchAllProperties(), flagPriceAnomaly(), and $disconnect().
 * @param {{ driver?: string, sqlitePath?: string }} [options]
 */
function createPrismaBridge(options = {}) {
  const driver = String(options.driver || process.env.PRICE_DB_DRIVER || 'sqlite')
    .trim()
    .toLowerCase();

  if (driver === 'prisma') {
    let PrismaClient;
    try {
      ({ PrismaClient } = require('@prisma/client'));
    } catch (err) {
      throw new Error(
        `Không thể nạp @prisma/client (${err.message}). Hãy cài "@prisma/client" + chạy "npx prisma generate", hoặc đặt PRICE_DB_DRIVER=sqlite.`
      );
    }

    const prisma = new PrismaClient();
    let disconnected = false;

    return {
      driver: 'prisma',
      source: 'DATABASE_URL (@prisma/client)',

      async fetchAllProperties() {
        const rows = await prisma.property.findMany({
          include: {
            owner: {
              select: { id: true, email: true, fullName: true, phone: true }
            }
          }
        });

        return rows.map((p) => ({
          id: p.id,
          code: p.code,
          title: p.title,
          price: Number(p.price || 0),
          area: Number(p.areaM2 || 0),
          district: String(p.district || '').trim(),
          propertyType: String(p.propertyType || '').trim(),
          transactionType: String(p.txType || 'buy').trim().toLowerCase(),
          rawStatus: p.status,
          status: normalizeStatus(p.status),
          priceAlert: Boolean(p.priceAlert),
          moderationNote: String(p.flagReason || ''),
          ownerId: p.ownerId,
          ownerEmail: (p.owner && p.owner.email) || '',
          ownerName: (p.owner && p.owner.fullName) || '',
          ownerPhone: (p.owner && p.owner.phone) || ''
        }));
      },

      async flagPriceAnomaly(propertyId, payload) {
        const now = BigInt(Date.now());
        await prisma.property.update({
          where: { id: Number(propertyId) },
          data: {
            status: 'PRICE_ALERT',
            priceAlert: true,
            flagReason: String(payload.note || '').slice(0, 500),
            priceCheckedAt: now
          }
        });

        if (payload.ownerId) {
          await prisma.notification.create({
            data: {
              userId: Number(payload.ownerId),
              title: String(payload.ownerTitle || 'Xác nhận lại giá tin đăng bất động sản'),
              message: String(payload.ownerBody || payload.note || ''),
              type: 'price_alert',
              createdAt: now
            }
          });
        }
      },

      async $disconnect() {
        if (disconnected) return;
        disconnected = true;
        await prisma.$disconnect();
      }
    };
  }

  // Default: zero-dependency SQLite runtime (web-app/prisma/dev.db via node:sqlite)
  const { DatabaseSync } = require('node:sqlite');
  const dbPath = options.sqlitePath
    ? resolvePath(options.sqlitePath, DEFAULT_SQLITE_PATH)
    : resolvePath(process.env.PRICE_SQLITE_PATH, DEFAULT_SQLITE_PATH);

  if (!fs.existsSync(dbPath)) {
    throw new Error(`Không tìm thấy cơ sở dữ liệu SQLite tại: ${dbPath}`);
  }

  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  let closed = false;

  return {
    driver: 'sqlite',
    source: dbPath,

    async fetchAllProperties() {
      const rows = db.prepare(`
        SELECT p.id, p.code, p.title, p.price, p.area, p.district, p.property_type,
               p.transaction_type, p.moderation_status, p.moderation_note, p.is_visible,
               p.seller_id, u.email AS owner_email, u.full_name AS owner_name, u.phone AS owner_phone
        FROM properties p
        LEFT JOIN users u ON u.id = p.seller_id
      `).all();

      return rows.map((r) => ({
        id: r.id,
        code: r.code || `BDS-${r.id}`,
        title: r.title || '',
        price: Number(r.price || 0),
        area: Number(r.area || 0),
        district: String(r.district || '').trim(),
        propertyType: String(r.property_type || '').trim(),
        transactionType: String(r.transaction_type || 'buy').trim().toLowerCase(),
        rawStatus: r.moderation_status,
        status: normalizeStatus(r.moderation_status),
        priceAlert: String(r.moderation_status || '').toUpperCase() === 'PRICE_ALERT',
        moderationNote: String(r.moderation_note || ''),
        ownerId: r.seller_id,
        ownerEmail: String(r.owner_email || ''),
        ownerName: String(r.owner_name || ''),
        ownerPhone: String(r.owner_phone || '')
      }));
    },

    async flagPriceAnomaly(propertyId, payload) {
      const now = Date.now();
      const note = String(payload.note || '').slice(0, 500);

      db.prepare(`
        UPDATE properties
        SET moderation_status = 'PRICE_ALERT',
            is_visible = 0,
            moderation_note = ?,
            updated_at = ?
        WHERE id = ?
      `).run(note, now, Number(propertyId));

      if (payload.ownerId) {
        db.prepare(`
          INSERT INTO notifications (user_id, category, title, body, link_view, link_tab, is_read, created_at)
          VALUES (?, 'price_alert', ?, ?, 'agent', 'listings', 0, ?)
        `).run(
          Number(payload.ownerId),
          String(payload.ownerTitle || 'Yêu cầu xác nhận lại giá tin đăng'),
          String(payload.ownerBody || note),
          now
        );
      }
    },

    async $disconnect() {
      if (closed) return;
      closed = true;
      db.close();
    }
  };
}

module.exports = {
  createPrismaBridge,
  DEFAULT_SQLITE_PATH,
  normalizeStatus
};
