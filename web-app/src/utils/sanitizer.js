'use strict';

/**
 * Stored XSS & Input Sanitizer Utility
 */
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHtml(str, maxLen = 4000) {
  return String(str ?? '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function cleanString(val, maxLen = 500) {
  if (val === undefined || val === null) return '';
  return String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function isValidPhone(phone) {
  return /^(0|\+84)[0-9]{8,10}$/.test(String(phone || '').replace(/[\s.-]/g, ''));
}

// Strong Password Policy (> 12 chars, letters + digits + special chars)
function validateStrongPassword(password) {
  const pwd = String(password || '');
  const errors = [];
  if (pwd.length <= 12) errors.push('Mật khẩu phải có độ dài lớn hơn 12 ký tự (tối thiểu 13 ký tự)');
  if (!/[a-z]/.test(pwd)) errors.push('Phải có ít nhất 1 chữ cái thường');
  if (!/[A-Z]/.test(pwd)) errors.push('Phải có ít nhất 1 chữ cái in hoa');
  if (!/[0-9]/.test(pwd)) errors.push('Phải có ít nhất 1 chữ số');
  if (!/[^A-Za-z0-9]/.test(pwd)) errors.push('Phải có ít nhất 1 ký tự đặc biệt (!@#$%^&*...)');
  return { valid: errors.length === 0, errors };
}

function toSafeNumber(val, fallback = 0, min = -Infinity, max = Infinity) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isValidSafeUrl(url) {
  if (!url) return true;
  const s = String(url).trim();
  if ((s.startsWith('/images/') || s.startsWith('/videos/') || s.startsWith('/uploads/') || s.startsWith('/assets/')) && !s.includes('..')) {
    return true;
  }
  if (s.startsWith('data:image/svg+xml') || s.startsWith('data:image/png') || s.startsWith('data:image/jpeg') || s.startsWith('data:image/webp')) {
    return true;
  }
  try {
    const u = new URL(s);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

module.exports = {
  escapeHtml,
  sanitizeHtml,
  cleanString,
  isValidEmail,
  isValidPhone,
  validateStrongPassword,
  toSafeNumber,
  isValidSafeUrl
};
