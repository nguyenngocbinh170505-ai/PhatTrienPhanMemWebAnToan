'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { logAccess } = require('./utils/logger');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isTrustProxy() {
  if (process.env.TRUST_PROXY === 'false') return false;
  return process.env.TRUST_PROXY === 'true' || Boolean(process.env.RENDER || process.env.RAILWAY_ENVIRONMENT);
}

function getClientIp(req) {
  if (isTrustProxy()) {
    const cf = req.headers['cf-connecting-ip'];
    if (cf && typeof cf === 'string') return cf.trim();
    const xff = req.headers['x-forwarded-for'];
    if (xff && typeof xff === 'string') return xff.split(',')[0].trim();
  }
  return (req.socket?.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '');
}

function compilePattern(routePath) {
  const keys = [];
  const regexStr = routePath
    .replace(/\/+$/, '')
    .replace(/:([a-zA-Z0-9_]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { regex: new RegExp(`^${regexStr || '/'}$`), keys };
}

class AppRouter {
  constructor() {
    this.middlewares = [];
    this.routes = [];
    this.staticDir = null;
    this.indexFile = null;
    this.staticAliases = [];
  }

  use(fn) {
    this.middlewares.push(fn);
  }

  serveStatic(dirPath, options = {}) {
    this.staticDir = path.resolve(dirPath);
    this.indexFile = options.indexFile ? path.resolve(options.indexFile) : null;
    this.staticAliases = Array.isArray(options.aliases) ? options.aliases : [];
  }

  addRoute(method, routePath, ...handlers) {
    const { regex, keys } = compilePattern(routePath);
    this.routes.push({ method: method.toUpperCase(), path: routePath, regex, keys, handlers });
  }

  get(p, ...h) { this.addRoute('GET', p, ...h); }
  post(p, ...h) { this.addRoute('POST', p, ...h); }
  put(p, ...h) { this.addRoute('PUT', p, ...h); }
  patch(p, ...h) { this.addRoute('PATCH', p, ...h); }
  delete(p, ...h) { this.addRoute('DELETE', p, ...h); }

  async readBody(req, maxBytes = 5 * 1024 * 1024) {
    if (req.method === 'GET' || req.method === 'HEAD') return {};
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          reject(Object.assign(new Error('Payload quá lớn (tối đa 5MB)'), { statusCode: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        req.rawBody = raw;
        if (!raw) return resolve({});
        const ct = (req.headers['content-type'] || '').toLowerCase();
        if (ct.includes('application/json')) {
          try {
            return resolve(JSON.parse(raw));
          } catch {
            return reject(Object.assign(new Error('Dữ liệu JSON không hợp lệ'), { statusCode: 400 }));
          }
        }
        if (ct.includes('application/x-www-form-urlencoded')) {
          return resolve(Object.fromEntries(new URLSearchParams(raw)));
        }
        resolve({ raw });
      });
      req.on('error', reject);
    });
  }

  enhanceResponse(req, res) {
    res.setCookie = (name, value, opts = {}) => {
      const parts = [`${name}=${encodeURIComponent(value)}`];
      parts.push(`Path=${opts.path || '/'}`);
      if (opts.httpOnly !== false) parts.push('HttpOnly');
      parts.push(`SameSite=${opts.sameSite || 'Strict'}`);
      if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
      if (opts.secure || req.isSecure) parts.push('Secure');
      const prev = res.getHeader('Set-Cookie');
      if (!prev) res.setHeader('Set-Cookie', [parts.join('; ')]);
      else if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, parts.join('; ')]);
      else res.setHeader('Set-Cookie', [prev, parts.join('; ')]);
    };

    res.json = (statusCode, payload) => {
      if (res.writableEnded) return;
      if (typeof statusCode !== 'number') {
        payload = statusCode;
        statusCode = 200;
      }
      const body = Buffer.from(JSON.stringify(payload));
      res.statusCode = statusCode;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const acceptEnc = req.headers['accept-encoding'] || '';
      if (body.length > 1024 && acceptEnc.includes('gzip')) {
        const gz = zlib.gzipSync(body);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', gz.length);
        res.end(gz);
      } else {
        res.setHeader('Content-Length', body.length);
        res.end(body);
      }
    };

    res.sendText = (statusCode, text, contentType = 'text/plain; charset=utf-8') => {
      if (res.writableEnded) return;
      const buf = Buffer.from(text, 'utf8');
      res.statusCode = statusCode;
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', buf.length);
      res.end(buf);
    };
  }

  tryServeStatic(req, res, pathname) {
    if (!this.staticDir || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
    if ((pathname === '/' || pathname === '/index.html') && this.indexFile && fs.existsSync(this.indexFile)) {
      const data = fs.readFileSync(this.indexFile);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Length', data.length);
      res.setHeader('Cache-Control', 'no-cache');
      if (req.method === 'HEAD') { res.end(); return true; }
      res.end(data);
      return true;
    }
    let relPath = pathname;
    try {
      relPath = decodeURIComponent(relPath);
    } catch {
      return false;
    }
    for (const [prefix, targetPrefix] of this.staticAliases) {
      if (relPath.startsWith(prefix)) {
        relPath = targetPrefix + relPath.slice(prefix.length);
        break;
      }
    }
    const safePath = path.resolve(this.staticDir, '.' + relPath);
    if (!safePath.startsWith(this.staticDir)) return false;
    if (!fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) return false;

    const ext = path.extname(safePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';

    // Video / Audio streaming with HTTP 206 Partial Content (Range support for smooth seeking)
    if (ext === '.mp4' || ext === '.webm') {
      const stat = fs.statSync(safePath);
      const fileSize = stat.size;
      const range = req.headers.range;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-CDN-Ready', 'true');

      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (match) {
          const start = parseInt(match[1], 10);
          const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
          if (start >= fileSize || start > end) {
            res.statusCode = 416;
            res.setHeader('Content-Range', `bytes */${fileSize}`);
            res.end();
            return true;
          }
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
          res.setHeader('Content-Length', end - start + 1);
          if (req.method === 'HEAD') { res.end(); return true; }
          fs.createReadStream(safePath, { start, end }).pipe(res);
          return true;
        }
      }

      res.statusCode = 200;
      res.setHeader('Content-Length', fileSize);
      if (req.method === 'HEAD') { res.end(); return true; }
      fs.createReadStream(safePath).pipe(res);
      return true;
    }

    const data = fs.readFileSync(safePath);
    const etag = '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 16) + '"';

    res.setHeader('ETag', etag);
    res.setHeader('Content-Type', mime);
    // CDN-friendly caching (Slide 5: CDN & Caching) — ETag revalidation for HTML/JS/CSS, long cache for images/media
    if (ext === '.html' || ext === '.js' || ext === '.css') {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
    res.setHeader('X-CDN-Ready', 'true');

    if (req.headers['if-none-match'] === etag) {
      res.statusCode = 304;
      res.end();
      return true;
    }

    const acceptEnc = req.headers['accept-encoding'] || '';
    if (data.length > 1024 && acceptEnc.includes('gzip') && !['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
      const gz = zlib.gzipSync(data);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', gz.length);
      res.end(req.method === 'HEAD' ? undefined : gz);
    } else {
      res.setHeader('Content-Length', data.length);
      res.end(req.method === 'HEAD' ? undefined : data);
    }
    return true;
  }

  async handle(req, res) {
    const startedAt = Date.now();
    res.on('finish', () => {
      const reqPath = req.path || req.pathname || String(req.url || '/').split('?')[0];
      logAccess({
        method: req.method,
        path: reqPath,
        statusCode: res.statusCode,
        ip: req.ip || '127.0.0.1',
        userAgent: req.headers['user-agent'] || '',
        durationMs: Date.now() - startedAt,
        userEmail: req.user?.email || 'anonymous'
      });
    });
    const startTime = Date.now();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    req.isSecure = Boolean(req.socket?.encrypted || (isTrustProxy() && forwardedProto === 'https'));
    req.clientIp = getClientIp(req);
    req.cookies = parseCookies(req.headers.cookie);

    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    req.pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());
    req.params = {};
    req.startTime = startTime;

    this.enhanceResponse(req, res);

    try {
      req.body = await this.readBody(req);

      // Run global middlewares (Security Headers, Rate Limiter, WAF, Auth loader, CSRF)
      for (const mw of this.middlewares) {
        let proceed = false;
        await mw(req, res, () => { proceed = true; });
        if (res.writableEnded || !proceed) return;
      }

      // Match API & explicit routes
      const method = req.method.toUpperCase();
      for (const route of this.routes) {
        if (route.method !== method) continue;
        const m = req.pathname.match(route.regex);
        if (!m) continue;
        route.keys.forEach((k, i) => {
          req.params[k] = decodeURIComponent(m[i + 1]);
        });
        for (const handler of route.handlers) {
          let nextCalled = false;
          await handler(req, res, () => { nextCalled = true; });
          if (res.writableEnded) return;
          if (!nextCalled) break;
        }
        return;
      }

      // Serve static files
      if (this.tryServeStatic(req, res, parsedUrl.pathname)) return;

      // SPA fallback for Clean URLs (exclude /api/* and missing static asset extensions)
      if (!req.pathname.startsWith('/api/') && method === 'GET' && !path.extname(req.pathname)) {
        if (this.tryServeStatic(req, res, '/index.html')) return;
      }

      res.json(404, { error: 'Không tìm thấy tài nguyên yêu cầu' });
    } catch (err) {
      const code = err.statusCode || 500;
      if (code >= 500) {
        console.error('[Server Error]', err);
      }
      if (!res.writableEnded) {
        res.json(code, { error: code >= 500 ? 'Lỗi máy chủ nội bộ' : err.message });
      }
    }
  }
}

module.exports = { AppRouter, getClientIp, isTrustProxy };
