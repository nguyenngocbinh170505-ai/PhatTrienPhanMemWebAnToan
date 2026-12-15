'use strict';

const { getConfig } = require('./env');

/**
 * Strict CORS Allowlist Middleware
 * Only allows explicitly configured origins; rejects untrusted cross-origin credentialed requests.
 */
function corsMiddleware(req, res, next) {
  const origin = req.headers.origin;
  if (!origin) return next();

  const { allowedOrigins } = getConfig();
  const hostOriginHttp = req.headers.host ? `http://${req.headers.host}` : '';
  const hostOriginHttps = req.headers.host ? `https://${req.headers.host}` : '';
  const isAllowed =
    allowedOrigins.includes(origin) ||
    origin === hostOriginHttp ||
    origin === hostOriginHttps;

  if (isAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(isAllowed ? 204 : 403);
    return res.end();
  }

  next();
}

module.exports = { corsMiddleware };
