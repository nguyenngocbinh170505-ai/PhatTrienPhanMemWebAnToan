'use strict';

const path = require('node:path');
const { AppRouter } = require('./router');
const { initDatabase } = require('./config/db');
const { corsMiddleware } = require('./config/cors');
const { securityHeadersMiddleware } = require('./config/security');
const { ipBlocker } = require('../../middlewares/ipBlocker');
const { rateLimitMiddleware } = require('./middlewares/rateLimit.middleware');
const { wafMiddleware } = require('./middlewares/waf.middleware');
const { loadUserMiddleware } = require('./middlewares/auth.middleware');
const { csrfMiddleware } = require('./middlewares/csrf.middleware');
const { ensureStorageDirs } = require('./middlewares/upload.middleware');
const { startBackupScheduler } = require('./utils/backup');
const { startLogRetentionScheduler } = require('./utils/logger');

const { registerAuthRoutes } = require('./modules/auth/auth.routes');
const { registerPropertyRoutes, registerAgentRoutes } = require('./modules/properties/properties.routes');
const { registerDocumentRoutes } = require('./modules/documents/documents.routes');
const { registerAppointmentRoutes } = require('./modules/appointments/appointments.routes');
const { registerAdminRoutes, registerSecurityRoutes, registerAssistantRoutes } = require('./modules/admin/admin.routes');

function buildApp() {
  initDatabase();
  ensureStorageDirs();
  startBackupScheduler();
  startLogRetentionScheduler();

  const app = new AppRouter();
  app.serveStatic(path.join(__dirname, '..', 'public'), {
    indexFile: path.join(__dirname, '..', 'views', 'layouts', 'main.html'),
    aliases: [
      ['/images/', '/assets/images/'],
      ['/videos/', '/assets/videos/'],
      ['/landing-pages/', '/assets/landing-pages/']
    ]
  });

  // Global Security Pipeline (ordered carefully!)
  // 1. Security Headers (HSTS, CSP Level 3, X-Frame-Options, nosniff)
  app.use(securityHeadersMiddleware);
  // 2. Strict CORS Allowlist
  app.use(corsMiddleware);
  // 2b. Real-Time Access Log Monitor File Blocklist (config/blocked-ips.json)
  app.use(ipBlocker);
  // 3. Anti-DDoS & Brute-force Sliding-Window Rate Limiter
  app.use(rateLimitMiddleware);
  // 4. Web Application Firewall (WAF: SQLi, XSS, Path Traversal, Cmd Injection, IP Blocklist)
  app.use(wafMiddleware);
  // 5. Load Authenticated Session User & Least-Privilege RBAC Permissions
  app.use(loadUserMiddleware);
  // 6. CSRF Double-Submit Cookie Verification on state-changing requests
  app.use(csrfMiddleware);

  // Register Feature Modules
  registerAuthRoutes(app);
  registerPropertyRoutes(app);
  registerAgentRoutes(app);
  registerDocumentRoutes(app);
  registerAppointmentRoutes(app);
  registerAdminRoutes(app);
  registerSecurityRoutes(app);
  registerAssistantRoutes(app);

  return app;
}

module.exports = { buildApp };
