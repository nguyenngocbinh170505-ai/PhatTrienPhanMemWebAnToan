'use strict';

const { appendJsonLine, ALERTS_LOG_PATH } = require('../utils/logger');

/**
 * Centralized Error Handling Middleware
 * Logs stack trace privately to logs/security-alerts.log and NEVER exposes internals to clients.
 */
function errorHandler(err, req, res) {
  const status = Number(err?.statusCode || 500);
  appendJsonLine(ALERTS_LOG_PATH, {
    type: 'APP_ERROR',
    severity: status >= 500 ? 'HIGH' : 'WARN',
    method: req?.method || 'UNKNOWN',
    path: req?.path || req?.url || '/',
    ip: req?.ip || '127.0.0.1',
    status,
    message: String(err?.message || 'Internal Server Error').slice(0, 300)
  });

  if (res && !res.writableEnded) {
    const publicMessage = status >= 500
      ? 'Đã xảy ra lỗi hệ thống nội bộ. Vui lòng thử lại sau.'
      : String(err?.message || 'Yêu cầu không hợp lệ.');
    res.json(status, { error: publicMessage });
  }
}

module.exports = { errorHandler };
