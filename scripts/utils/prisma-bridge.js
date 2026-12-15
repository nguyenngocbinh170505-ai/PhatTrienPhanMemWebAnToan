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

const RETENTION_CLOSED_STATUSES = new Set(['SOLD', 'CLOSED', 'EXPIRED']);

function addFileReferenceToken(set, rawRef) {
  const str = String(rawRef || '').trim();
  if (!str || str.startsWith('data:')) return;
  const cleaned = str.split('?')[0].split('#')[0];
  const posix = cleaned.replace(/\\/g, '/').toLowerCase();
  if (!posix) return;
  set.add(posix);
  const base = path.posix.basename(posix);
  if (base && base !== '.' && base !== '/') {
    set.add(base);
  }
}

function addJsonImagesTokens(set, imagesJson) {
  if (!imagesJson) return;
  try {
    const parsed = JSON.parse(imagesJson);
    if (Array.isArray(parsed)) {
      for (const item of parsed) addFileReferenceToken(set, item);
    }
  } catch (_) {
    // Ignore malformed JSON
  }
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

      async getReferencedFileTokens() {
        const tokens = new Set();
        const [props, docs, users] = await Promise.all([
          prisma.property.findMany({ select: { imagesJson: true, videoUrl: true } }),
          prisma.document.findMany({ select: { storagePath: true, uuidName: true } }),
          prisma.user.findMany({ select: { avatar: true } })
        ]);
        for (const p of props) {
          addJsonImagesTokens(tokens, p.imagesJson);
          addFileReferenceToken(tokens, p.videoUrl);
        }
        for (const d of docs) {
          addFileReferenceToken(tokens, d.storagePath);
          addFileReferenceToken(tokens, d.uuidName);
        }
        for (const u of users) {
          addFileReferenceToken(tokens, u.avatar);
        }
        return tokens;
      },

      async findExpirableProperties(expireBeforeMs) {
        const rows = await prisma.property.findMany({
          where: { status: { in: ['approved', 'APPROVED', 'ACTIVE', 'active'] } },
          include: { owner: { select: { id: true, email: true, fullName: true } } }
        });
        return rows
          .filter((p) => Number(p.updatedAt ?? p.createdAt ?? 0) < expireBeforeMs)
          .map((p) => ({
            id: p.id,
            code: p.code,
            title: p.title,
            status: p.status,
            createdAt: Number(p.createdAt || 0),
            updatedAt: Number(p.updatedAt ?? p.createdAt ?? 0),
            ownerId: p.ownerId,
            ownerEmail: (p.owner && p.owner.email) || '',
            ownerName: (p.owner && p.owner.fullName) || ''
          }));
      },

      async markPropertyExpired(propertyId, payload) {
        const now = BigInt(Date.now());
        await prisma.property.update({
          where: { id: Number(propertyId) },
          data: {
            status: 'EXPIRED',
            flagReason: String(payload.note || '').slice(0, 500),
            updatedAt: now
          }
        });
        if (payload.ownerId) {
          await prisma.notification.create({
            data: {
              userId: Number(payload.ownerId),
              title: String(payload.ownerTitle || 'Tin đăng đã hết hạn hiển thị'),
              message: String(payload.ownerBody || payload.note || ''),
              type: 'listing_expired',
              createdAt: now
            }
          });
        }
      },

      async findRetentionTargets(retainBeforeMs) {
        const [allProps, allAppts, allDocs] = await Promise.all([
          prisma.property.findMany({
            include: { owner: { select: { id: true, email: true } } }
          }),
          prisma.appointment.findMany({
            include: { property: { select: { id: true, status: true, updatedAt: true, createdAt: true } } }
          }),
          prisma.document.findMany({
            include: { property: { select: { id: true, code: true, status: true, updatedAt: true, createdAt: true } } }
          })
        ]);

        const closedPropIds = new Set();
        const properties = [];
        for (const p of allProps) {
          const st = String(p.status || '').toUpperCase();
          const refTime = Number(p.updatedAt ?? p.createdAt ?? 0);
          if (RETENTION_CLOSED_STATUSES.has(st)) {
            if (refTime < retainBeforeMs) {
              closedPropIds.add(p.id);
              if (!p.anonymizedAt) {
                properties.push({
                  id: p.id,
                  code: p.code,
                  title: p.title,
                  description: p.description || '',
                  status: p.status,
                  updatedAt: refTime
                });
              }
            }
          }
        }

        const leads = [];
        for (const a of allAppts) {
          const st = String(a.status || '').toUpperCase();
          const linkedOld = closedPropIds.has(a.propertyId);
          const selfOld = RETENTION_CLOSED_STATUSES.has(st) && Number(a.createdAt || 0) < retainBeforeMs;
          if (!a.anonymizedAt && (linkedOld || selfOld)) {
            leads.push({
              id: a.id,
              propertyId: a.propertyId,
              customerName: a.buyerName || '',
              customerPhone: a.buyerPhone || '',
              customerEmail: a.buyerEmail || '',
              message: a.note || '',
              status: a.status,
              createdAt: Number(a.createdAt || 0)
            });
          }
        }

        const documents = [];
        for (const d of allDocs) {
          if (d.anonymizedAt || !d.storagePath || String(d.scanStatus || '').toLowerCase() === 'anonymized') continue;
          const linkedOld = d.propertyId && closedPropIds.has(d.propertyId);
          if (linkedOld) {
            documents.push({
              id: d.id,
              uuidName: d.uuidName,
              originalName: d.originalName,
              docCategory: d.docCategory,
              storagePath: d.storagePath,
              propertyId: d.propertyId,
              propertyCode: (d.property && d.property.code) || '',
              createdAt: Number(d.createdAt || 0)
            });
          }
        }

        return { properties, leads, documents };
      },

      async anonymizeProperty(id, payload) {
        const now = BigInt(Date.now());
        await prisma.property.update({
          where: { id: Number(id) },
          data: {
            description: String(payload.maskedDescription || ''),
            flagReason: String(payload.note || '').slice(0, 500),
            anonymizedAt: now
          }
        });
      },

      async anonymizeLead(id, payload) {
        await prisma.appointment.update({
          where: { id: Number(id) },
          data: {
            buyerPhone: String(payload.maskedPhone || '***'),
            buyerName: String(payload.maskedName || 'Khách hàng (Đã ẩn danh)'),
            buyerEmail: '',
            note: String(payload.maskedMessage || '[Đã ẩn danh theo chính sách lưu trữ]'),
            status: 'anonymized',
            anonymizedAt: BigInt(Date.now())
          }
        });
      },

      async markDocumentPurged(id) {
        await prisma.document.update({
          where: { id: Number(id) },
          data: {
            storagePath: null,
            scanStatus: 'anonymized',
            anonymizedAt: BigInt(Date.now())
          }
        });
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

    async getReferencedFileTokens() {
      const tokens = new Set();
      const existingTables = new Set(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)
      );

      if (existingTables.has('properties')) {
        const props = db.prepare('SELECT images_json, video_url FROM properties').all();
        for (const p of props) {
          addJsonImagesTokens(tokens, p.images_json);
          addFileReferenceToken(tokens, p.video_url);
        }
      }
      if (existingTables.has('documents')) {
        const docs = db.prepare('SELECT storage_path, uuid_name FROM documents').all();
        for (const d of docs) {
          addFileReferenceToken(tokens, d.storage_path);
          addFileReferenceToken(tokens, d.uuid_name);
        }
      }
      if (existingTables.has('users')) {
        const users = db.prepare('SELECT avatar FROM users').all();
        for (const u of users) {
          addFileReferenceToken(tokens, u.avatar);
        }
      }
      if (existingTables.has('projects')) {
        const projs = db.prepare('SELECT cover_image FROM projects').all();
        for (const pr of projs) addFileReferenceToken(tokens, pr.cover_image);
      }
      if (existingTables.has('news_articles')) {
        const news = db.prepare('SELECT cover_image FROM news_articles').all();
        for (const n of news) addFileReferenceToken(tokens, n.cover_image);
      }
      return tokens;
    },

    async findExpirableProperties(expireBeforeMs) {
      const rows = db.prepare(`
        SELECT p.id, p.code, p.title, p.moderation_status, p.sale_status,
               p.created_at, p.updated_at, p.seller_id,
               u.email AS owner_email, u.full_name AS owner_name
        FROM properties p
        LEFT JOIN users u ON u.id = p.seller_id
        WHERE LOWER(p.moderation_status) IN ('approved', 'active')
          AND LOWER(p.sale_status) NOT IN ('sold', 'closed', 'expired')
          AND COALESCE(NULLIF(p.updated_at, 0), p.created_at) < ?
      `).all(Number(expireBeforeMs));

      return rows.map((r) => ({
        id: r.id,
        code: r.code || `BDS-${r.id}`,
        title: r.title || '',
        status: r.moderation_status,
        createdAt: Number(r.created_at || 0),
        updatedAt: Number(r.updated_at || r.created_at || 0),
        ownerId: r.seller_id,
        ownerEmail: String(r.owner_email || ''),
        ownerName: String(r.owner_name || '')
      }));
    },

    async markPropertyExpired(propertyId, payload) {
      const now = Date.now();
      const note = String(payload.note || '').slice(0, 500);
      db.prepare(`
        UPDATE properties
        SET moderation_status = 'EXPIRED',
            sale_status = 'expired',
            is_visible = 0,
            moderation_note = ?,
            updated_at = ?
        WHERE id = ?
      `).run(note, now, Number(propertyId));

      if (payload.ownerId) {
        db.prepare(`
          INSERT INTO notifications (user_id, category, title, body, link_view, link_tab, is_read, created_at)
          VALUES (?, 'listing_expired', ?, ?, 'agent', 'listings', 0, ?)
        `).run(
          Number(payload.ownerId),
          String(payload.ownerTitle || 'Tin đăng đã hết hạn hiển thị'),
          String(payload.ownerBody || note),
          now
        );
      }
    },

    async findRetentionTargets(retainBeforeMs) {
      const allProps = db.prepare(`
        SELECT id, code, title, description, sale_status, moderation_status, moderation_note, created_at, updated_at
        FROM properties
      `).all();

      const closedPropIds = new Set();
      const properties = [];
      for (const p of allProps) {
        const modUpper = String(p.moderation_status || '').toUpperCase();
        const saleUpper = String(p.sale_status || '').toUpperCase();
        const refTime = Number(p.updated_at || p.created_at || 0);
        const isClosed = RETENTION_CLOSED_STATUSES.has(modUpper) || RETENTION_CLOSED_STATUSES.has(saleUpper);
        if (isClosed && refTime < retainBeforeMs) {
          closedPropIds.add(p.id);
          if (!String(p.moderation_note || '').includes('[ANONYMIZED')) {
            properties.push({
              id: p.id,
              code: p.code || `BDS-${p.id}`,
              title: p.title || '',
              description: p.description || '',
              moderationNote: p.moderation_note || '',
              status: p.moderation_status,
              saleStatus: p.sale_status,
              updatedAt: refTime
            });
          }
        }
      }

      const existingTables = new Set(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)
      );

      const leads = [];
      if (existingTables.has('leads')) {
        const leadRows = db.prepare(`
          SELECT id, property_id, customer_name, customer_phone, customer_email, message, status, created_at
          FROM leads
        `).all();
        for (const l of leadRows) {
          const stUpper = String(l.status || '').toUpperCase();
          const linkedOld = closedPropIds.has(l.property_id);
          const selfOld = (RETENTION_CLOSED_STATUSES.has(stUpper) || stUpper === 'COMPLETED' || stUpper === 'CANCELLED')
            && Number(l.created_at || 0) < retainBeforeMs;
          const alreadyAnonymized = stUpper === 'ANONYMIZED'
            && String(l.customer_phone || '').includes('****')
            && !l.customer_email;
          if (!alreadyAnonymized && (linkedOld || selfOld)) {
            leads.push({
              id: l.id,
              propertyId: l.property_id,
              customerName: l.customer_name || '',
              customerPhone: l.customer_phone || '',
              customerEmail: l.customer_email || '',
              message: l.message || '',
              status: l.status,
              createdAt: Number(l.created_at || 0)
            });
          }
        }
      }

      const documents = [];
      if (existingTables.has('documents')) {
        const docRows = db.prepare(`
          SELECT id, uuid_name, original_name, doc_category, scan_status, storage_path, property_id, created_at
          FROM documents
          WHERE LOWER(scan_status) != 'anonymized' AND COALESCE(storage_path, '') != ''
        `).all();
        for (const d of docRows) {
          const linkedOld = d.property_id && closedPropIds.has(d.property_id);
          if (linkedOld) {
            documents.push({
              id: d.id,
              uuidName: d.uuid_name,
              originalName: d.original_name,
              docCategory: d.doc_category,
              storagePath: d.storage_path,
              propertyId: d.property_id,
              createdAt: Number(d.created_at || 0)
            });
          }
        }
      }

      return { properties, leads, documents };
    },

    async anonymizeProperty(id, payload) {
      const now = Date.now();
      const note = String(payload.note || `[ANONYMIZED ${new Date(now).toISOString()}]`).slice(0, 500);
      db.prepare(`
        UPDATE properties
        SET description = ?,
            moderation_note = ?,
            updated_at = ?
        WHERE id = ?
      `).run(String(payload.maskedDescription || ''), note, now, Number(id));
    },

    async anonymizeLead(id, payload) {
      db.prepare(`
        UPDATE leads
        SET customer_phone = ?,
            customer_name = ?,
            customer_email = '',
            message = ?,
            status = 'anonymized'
        WHERE id = ?
      `).run(
        String(payload.maskedPhone || '***'),
        String(payload.maskedName || 'Khách hàng (Đã ẩn danh)'),
        String(payload.maskedMessage || '[Đã ẩn danh theo chính sách lưu trữ]'),
        Number(id)
      );
    },

    async markDocumentPurged(id) {
      db.prepare(`
        UPDATE documents
        SET storage_path = '',
            scan_status = 'anonymized'
        WHERE id = ?
      `).run(Number(id));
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
