'use strict';

/**
 * RBAC Least-Privilege Middleware
 * Enforces role-based permissions cleanly separated from authentication.
 */
const {
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  getUserPermissions,
  requireAuth,
  requirePermission,
  requireRole
} = require('./auth.middleware');

module.exports = {
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  getUserPermissions,
  requireAuth,
  requirePermission,
  requireRole
};
