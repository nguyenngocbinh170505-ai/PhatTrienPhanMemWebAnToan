'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CERT_DIR = path.join(__dirname, '..', 'certs');
const KEY_PATH = path.join(CERT_DIR, 'server.key');
const CERT_PATH = path.join(CERT_DIR, 'server.crt');

function findOpenSSL() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
    'C:\\OpenSSL-Win64\\bin\\openssl.exe'
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch (_) {
      // try next
    }
  }
  return null;
}

function ensureSelfSignedCert() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  if (fs.existsSync(KEY_PATH) && fs.existsSync(CERT_PATH)) {
    return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: false };
  }

  const openssl = findOpenSSL();
  if (!openssl) {
    return { keyPath: null, certPath: null, generated: false, error: 'OpenSSL not found' };
  }

  const confPath = path.join(CERT_DIR, 'openssl.cnf');
  const conf = `[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
x509_extensions = v3_req

[dn]
C = VN
ST = Hanoi
L = Hanoi
O = SafeLand Pro Security Lab
OU = Web Security Course
CN = localhost

[v3_req]
subjectAltName = @alt_names
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth

[alt_names]
DNS.1 = localhost
IP.1 = 127.0.0.1
`;
  fs.writeFileSync(confPath, conf, 'utf8');

  execFileSync(openssl, [
    'req', '-x509', '-nodes',
    '-days', '365',
    '-newkey', 'rsa:2048',
    '-keyout', KEY_PATH,
    '-out', CERT_PATH,
    '-config', confPath
  ], { stdio: 'pipe' });

  return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: true };
}

if (require.main === module) {
  const res = ensureSelfSignedCert();
  if (res.error) {
    console.error('[TLS] Failed:', res.error);
    process.exit(1);
  }
  console.log(`[TLS] Certificate ready:\n  Key : ${res.keyPath}\n  Cert: ${res.certPath}`);
}

module.exports = { ensureSelfSignedCert, KEY_PATH, CERT_PATH };
