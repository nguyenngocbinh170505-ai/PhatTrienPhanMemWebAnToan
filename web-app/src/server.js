'use strict';

require('node:dns').setDefaultResultOrder('ipv4first');
const { loadEnv } = require('./config/env');
const cfg = loadEnv();

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');

const { isTrustProxy } = require('./router');
const { ensureSelfSignedCert } = require('./config/security');
const { buildApp } = require('./app');

function applySlowlorisProtection(srv) {
  // Mitigate Slowloris / slow-body / header-flood DoS attacks
  srv.headersTimeout = 15 * 1000;
  srv.requestTimeout = 30 * 1000;
  srv.keepAliveTimeout = 5 * 1000;
  srv.maxHeadersCount = 64;
  return srv;
}

function startServers() {
  const app = buildApp();
  const HTTP_PORT = cfg.port;
  const HTTPS_PORT = cfg.httpsPort;
  const FORCE_HTTPS = cfg.forceHttps;
  const IS_CLOUD_PAAS = cfg.isCloudPaas;

  const httpServer = applySlowlorisProtection(http.createServer((req, res) => {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const isAlreadyHttps = Boolean(req.socket?.encrypted) || (isTrustProxy() && forwardedProto === 'https');
    if (FORCE_HTTPS && !isAlreadyHttps) {
      const host = String(req.headers.host || 'localhost').split(':')[0];
      const targetHost = isTrustProxy() || HTTPS_PORT === 443 ? host : `${host}:${HTTPS_PORT}`;
      res.writeHead(301, { Location: `https://${targetHost}${req.url}` });
      return res.end();
    }
    app.handle(req, res);
  }));

  httpServer.listen(HTTP_PORT, '0.0.0.0', () => {
    console.log(`[BĐS An Toàn] HTTP  Server running at http://localhost:${HTTP_PORT}${FORCE_HTTPS ? ' (301 Redirect -> HTTPS)' : ''}`);
  });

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
        httpsServer = applySlowlorisProtection(https.createServer(tlsOptions, (req, res) => app.handle(req, res)));
        httpsServer.listen(HTTPS_PORT, () => {
          console.log(`[BĐS An Toàn] HTTPS Server running at https://localhost:${HTTPS_PORT} (TLSv1.2+ & HSTS enabled)`);
        });
      } catch (err) {
        console.warn('[BĐS An Toàn] HTTPS startup skipped:', err.message);
      }
    }
  }

  return { app, httpServer, httpsServer };
}

if (require.main === module) {
  startServers();
}

module.exports = { buildApp, startServers };
