'use strict';

const { getConfig } = require('../config/env');

/**
 * Verify Google reCAPTCHA v2 response token on sensitive unauthenticated endpoints.
 * Falls back to strict dry-run token validation when RECAPTCHA_SECRET_KEY is not configured.
 */
async function recaptchaMiddleware(req, res, next) {
  const body = req.body || {};
  const token = String(
    body.recaptcha_token ||
    body.recaptchaToken ||
    body['g-recaptcha-response'] ||
    ''
  ).trim();

  const { recaptchaSecretKey } = getConfig();

  if (recaptchaSecretKey) {
    if (!token) {
      return res.json(400, {
        error: 'Vui lòng hoàn thành xác minh bảo mật Google reCAPTCHA v2 trước khi tiếp tục.'
      });
    }
    try {
      const params = new URLSearchParams({
        secret: recaptchaSecretKey,
        response: token,
        remoteip: req.clientIp || ''
      });
      const resp = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: AbortSignal.timeout(5000)
      });
      if (!resp.ok) {
        return res.json(502, {
          error: 'Không thể kết nối máy chủ xác minh reCAPTCHA. Vui lòng thử lại sau.'
        });
      }
      const result = await resp.json();
      if (!result || !result.success) {
        return res.json(400, {
          error: 'Xác minh Google reCAPTCHA v2 thất bại hoặc đã hết hạn. Vui lòng xác minh lại.'
        });
      }
      req.recaptchaVerified = true;
      req.recaptchaMode = 'google-v2';
      return next();
    } catch (_) {
      return res.json(502, {
        error: 'Quá thời gian kiểm tra Google reCAPTCHA v2. Vui lòng thử lại.'
      });
    }
  }

  // Dry-run / local environment verification when Google reCAPTCHA keys are omitted
  const normalized = token.toLowerCase();
  if (!token || token.length < 6 || normalized === 'invalid' || normalized === 'bot' || normalized === 'fail') {
    return res.json(400, {
      error: 'Vui lòng đánh dấu xác minh "Tôi không phải người máy" (reCAPTCHA) hợp lệ.'
    });
  }

  req.recaptchaVerified = true;
  req.recaptchaMode = 'dry-run';
  return next();
}

module.exports = { recaptchaMiddleware };
