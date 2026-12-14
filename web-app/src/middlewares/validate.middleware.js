'use strict';

const sanitizer = require('../utils/sanitizer');

/**
 * Schema Validation Middleware (zero-dependency Zod-style validator)
 */
function validateBody(rules) {
  return (req, res, next) => {
    const body = req.body || {};
    const errors = [];
    for (const [field, spec] of Object.entries(rules || {})) {
      const val = body[field];
      if (spec.required && (val === undefined || val === null || String(val).trim() === '')) {
        errors.push(`Trường '${field}' là bắt buộc.`);
        continue;
      }
      if (val === undefined || val === null || val === '') continue;
      if (spec.type === 'email' && !sanitizer.isValidEmail(val)) {
        errors.push(`Trường '${field}' phải là địa chỉ email hợp lệ.`);
      }
      if (spec.type === 'phone' && !sanitizer.isValidPhone(val)) {
        errors.push(`Trường '${field}' phải là số điện thoại Việt Nam hợp lệ.`);
      }
      if (spec.minLen && String(val).trim().length < spec.minLen) {
        errors.push(`Trường '${field}' cần ít nhất ${spec.minLen} ký tự.`);
      }
      if (spec.maxLen && String(val).length > spec.maxLen) {
        errors.push(`Trường '${field}' vượt quá ${spec.maxLen} ký tự.`);
      }
    }
    if (errors.length > 0) {
      return res.json(400, { error: errors[0], details: errors });
    }
    next();
  };
}

module.exports = {
  ...sanitizer,
  validateBody
};
