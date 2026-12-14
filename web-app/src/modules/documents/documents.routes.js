'use strict';

const fs = require('node:fs');
const { getDb } = require('../../config/db');
const { requireAuth } = require('../../middlewares/rbac.middleware');
const { requireOwnership } = require('../../middlewares/owner.middleware');
const { processBase64Upload } = require('../../middlewares/upload.middleware');
const { cleanString } = require('../../middlewares/validate.middleware');
const { logAudit } = require('../../utils/logger');

/**
 * Protected Legal Documents Module (Sổ đỏ / Hợp đồng / eKYC)
 * Files are stored strictly outside web-app/public in storage/verified/documents/
 * and downloaded ONLY through RBAC + Anti-IDOR ownership verification.
 */
function registerDocumentRoutes(app) {
  app.post('/api/documents/upload', requireAuth, (req, res) => {
    const body = req.body || {};
    const category = ['so_do', 'hop_dong', 'ekyc'].includes(body.doc_category) ? body.doc_category : 'so_do';
    const originalName = cleanString(body.original_name || 'ho-so-phap-ly.pdf', 180);
    const propertyId = body.property_id ? Number(body.property_id) : null;

    const uploaded = processBase64Upload({
      dataUrl: body.data_url,
      maxBytes: 5 * 1024 * 1024,
      allowedKinds: ['document', 'image']
    });
    if (!uploaded.ok) {
      return res.json(uploaded.status || 400, { error: uploaded.error });
    }

    const db = getDb();
    const info = db.prepare(`
      INSERT INTO documents (uuid_name, original_name, mime_type, size_bytes, sha256_hash, doc_category, scan_status, storage_path, owner_id, property_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'verified', ?, ?, ?, ?)
    `).run(
      uploaded.uuidName,
      originalName,
      uploaded.mime,
      uploaded.size,
      uploaded.sha256,
      category,
      uploaded.storagePath,
      req.user.id,
      Number.isInteger(propertyId) ? propertyId : null,
      Date.now()
    );

    logAudit({
      user: req.user,
      action: 'DOCUMENT_UPLOAD',
      resource: `documents:${info.lastInsertRowid}`,
      severity: 'INFO',
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      details: `Uploaded ${category} (${uploaded.mime}, ${uploaded.size} bytes, sha256=${uploaded.sha256.slice(0, 12)})`
    });

    res.json(201, {
      id: Number(info.lastInsertRowid),
      uuid_name: uploaded.uuidName,
      mime: uploaded.mime,
      size: uploaded.size,
      sha256: uploaded.sha256,
      download_url: `/api/documents/${info.lastInsertRowid}/download`
    });
  });

  app.get('/api/documents/my', requireAuth, (req, res) => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT id, uuid_name, original_name, mime_type, size_bytes, sha256_hash, doc_category, scan_status, property_id, created_at
      FROM documents WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50
    `).all(req.user.id);
    res.json(200, { items: rows });
  });

  app.get(
    '/api/documents/:id/download',
    requireAuth,
    requireOwnership({ table: 'documents', idParam: 'id', ownerColumn: 'owner_id', adminPermission: 'admin:moderation' }),
    (req, res) => {
      const db = getDb();
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(req.params.id));
      if (!doc || !fs.existsSync(doc.storage_path)) {
        return res.json(404, { error: 'Tài liệu không tồn tại trên kho lưu trữ an toàn.' });
      }
      const data = fs.readFileSync(doc.storage_path);
      logAudit({
        user: req.user,
        action: 'DOCUMENT_DOWNLOAD',
        resource: `documents:${doc.id}`,
        severity: 'INFO',
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        details: `Downloaded protected document ${doc.uuid_name}`
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', doc.mime_type);
      res.setHeader('Content-Disposition', `attachment; filename="${doc.uuid_name}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', data.length);
      res.end(data);
    }
  );
}

module.exports = { registerDocumentRoutes };
