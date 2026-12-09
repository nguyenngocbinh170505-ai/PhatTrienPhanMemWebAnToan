'use strict';

require('node:dns').setDefaultResultOrder('ipv4first');
require('./src/security/env').loadEnv();

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const { AppRouter } = require('./src/router');
const { initDatabase } = require('./src/db/database');
const { securityHeadersMiddleware } = require('./src/security/headers');
const { rateLimitMiddleware } = require('./src/security/rateLimit');
const { wafMiddleware } = require('./src/security/waf');
const { loadUserMiddleware } = require('./src/security/auth');
const { csrfMiddleware } = require('./src/security/csrf');
const { startBackupScheduler } = require('./src/security/backup');
const { ensureSelfSignedCert } = require('./scripts/generate-cert');

const { registerAuthRoutes } = require('./src/routes/auth');
const { registerPropertyRoutes } = require('./src/routes/properties');
const { registerAgentRoutes } = require('./src/routes/agent');
const { registerAdminRoutes } = require('./src/routes/admin');
const { registerSecurityRoutes } = require('./src/routes/security');
const { registerAssistantRoutes } = require('./src/routes/assistant');

const HTTP_PORT = Number(process.env.PORT || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
const FORCE_HTTPS = process.env.FORCE_HTTPS === 'true';
const IS_CLOUD_PAAS = Boolean(process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.DISABLE_LOCAL_HTTPS === 'true');

function buildApp() {
  initDatabase();
  startBackupScheduler();

  const app = new AppRouter();
  app.serveStatic(path.join(__dirname, 'public'));

  // Global Security Pipeline (ordered carefully!)
  // 1. Security Headers (HSTS, CSP, X-Frame-Options, nosniff)
  app.use(securityHeadersMiddleware);
  // 2. Anti-DDoS & Brute-force Sliding-Window Rate Limiter
  app.use(rateLimitMiddleware);
  // 3. Web Application Firewall (WAF: SQLi, XSS, Path Traversal, Cmd Injection, IP Blocklist)
  app.use(wafMiddleware);
  // 4. Load Authenticated Session User & RBAC Permissions
  app.use(loadUserMiddleware);
  // 5. CSRF Double-Submit Cookie Verification on mutations
  app.use(csrfMiddleware);

  // Register API & SEO routes
  registerAuthRoutes(app);
  registerPropertyRoutes(app);
  registerAgentRoutes(app);
  registerAdminRoutes(app);
  registerSecurityRoutes(app);
  registerAssistantRoutes(app);

  return app;
}

function startServers() {
  const app = buildApp();

  // Optional HTTP->HTTPS 301 auto-redirect when FORCE_HTTPS=true (Slide 2)
  const httpServer = http.createServer((req, res) => {
    if (FORCE_HTTPS && !req.headers['x-forwarded-proto']) {
      const host = (req.headers.host || 'localhost').split(':')[0];
      res.writeHead(301, { Location: `https://${host}:${HTTPS_PORT}${req.url}` });
      return res.end();
    }
    app.handle(req, res);
  });

  const HOST = IS_CLOUD_PAAS ? '0.0.0.0' : '0.0.0.0';
  httpServer.listen(HTTP_PORT, HOST, () => {
    console.log(`[HTB Land] HTTP  Server running at http://localhost:${HTTP_PORT}${FORCE_HTTPS ? ' (301 Redirect -> HTTPS)' : ''}`);
  });

  // HTTPS/TLS 1.2+ Server (skipped on Cloud PaaS where reverse proxy terminates TLS with Let's Encrypt)
  let httpsServer = null;
  if (!IS_CLOUD_PAAS) {
    const certInfo = ensureSelfSignedCert();
    if (certInfo.keyPath && certInfo.certPath) {
      try {
        const tlsOptions = {
          key: fs.readFileSync(certInfo.keyPath),
          cert: fs.readFileSync(certInfo.certPath),
          minVersion: 'TLSv1.2'
        };
        httpsServer = https.createServer(tlsOptions, (req, res) => app.handle(req, res));
        httpsServer.listen(HTTPS_PORT, () => {
          console.log(`[HTB Land] HTTPS Server running at https://localhost:${HTTPS_PORT} (TLSv1.2+ & HSTS enabled)`);
        });
      } catch (err) {
        console.warn('[HTB Land] HTTPS startup skipped:', err.message);
      }
    } else {
      console.warn('[HTB Land] OpenSSL not found; running HTTP only. Run deploy/setup-https-letsencrypt.sh in production.');
    }
  }

  return { app, httpServer, httpsServer };
}

if (require.main === module) {
  startServers();
}

module.exports = { buildApp, startServers };
