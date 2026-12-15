'use strict';

const { getDb } = require('../config/db');
const { logAudit } = require('../utils/logger');

/**
 * Anti-IDOR Ownership Verification Middleware
 * Verifies that the authenticated user owns the target resource (or holds an explicit admin permission).
 */
function requireOwnership({ table, idParam = 'id', ownerColumn = 'owner_id', adminPermission = 'admin:moderation' }) {
  return (req, res, next) => {
    if (!req.user) {
      return res.json(401, { error: 'Vui lòng đăng nhập để truy cập tài nguyên này.' });
    }
    const resourceId = Number(req.params?.[idParam]);
    if (!Number.isInteger(resourceId) || resourceId <= 0) {
      return res.json(400, { error: 'Mã tài nguyên không hợp lệ.' });
    }

    const allowedTables = new Set(['properties', 'documents', 'inquiries']);
    const allowedOwnerCols = new Set(['owner_id', 'agent_id', 'user_id']);
    if (!allowedTables.has(table) || !allowedOwnerCols.has(ownerColumn)) {
      return res.json(500, { error: 'Cấu hình kiểm tra quyền sở hữu không hợp lệ.' });
    }

    const db = getDb();
    const row = db.prepare(`SELECT id, ${ownerColumn} AS owner_ref FROM ${table} WHERE id = ?`).get(resourceId);
    if (!row) {
      return res.json(404, { error: 'Không tìm thấy tài nguyên yêu cầu.' });
    }

    const isOwner = Number(row.owner_ref) === Number(req.user.id);
    const hasAdminOverride = Array.isArray(req.user.permissions) && req.user.permissions.includes(adminPermission);
    if (!isOwner && !hasAdminOverride) {
      logAudit({
        user: req.user,
        action: 'IDOR_BLOCKED',
        resource: `${table}:${resourceId}`,
        severity: 'HIGH',
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        details: `Unauthorized access attempt to ${table}#${resourceId} owned by user#${row.owner_ref}`
      });
      return res.json(403, { error: 'Bạn không có quyền truy cập hoặc chỉnh sửa tài nguyên của người khác (IDOR Protected).' });
    }

    req.ownedResource = row;
    next();
  };
}

module.exports = { requireOwnership };
