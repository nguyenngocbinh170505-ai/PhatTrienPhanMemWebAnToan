'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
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

// --- Pure Node.js ASN.1 DER X.509 v3 Self-Signed Certificate Generator (0 dependencies) ---
function derLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), derLength(buf.length), buf]);
}

function derSeq(items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTag(0x31, Buffer.concat(items));
}

function derInt(bufOrNum) {
  let buf = typeof bufOrNum === 'number'
    ? Buffer.from([bufOrNum])
    : Buffer.from(bufOrNum);
  // Strip leading zeros while keeping positive sign bit
  while (buf.length > 1 && buf[0] === 0x00 && (buf[1] & 0x80) === 0) {
    buf = buf.subarray(1);
  }
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return derTag(0x02, buf);
}

function derBitString(buf, unusedBits = 0) {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits]), buf]));
}

function derOctetString(buf) {
  return derTag(0x04, buf);
}

function derNull() {
  return Buffer.from([0x05, 0x00]);
}

function derBool(val) {
  return Buffer.from([0x01, 0x01, val ? 0xff : 0x00]);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    if (val === 0) {
      out.push(0);
      continue;
    }
    const enc = [];
    while (val > 0) {
      enc.unshift(val & 0x7f);
      val >>= 7;
    }
    for (let j = 0; j < enc.length - 1; j++) enc[j] |= 0x80;
    out.push(...enc);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derPrintable(str) {
  return derTag(0x13, Buffer.from(str, 'ascii'));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(date.getUTCFullYear()).slice(-2);
  const s = `${yy}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derTag(0x17, Buffer.from(s, 'ascii'));
}

function derName(attrs) {
  return derSeq(attrs.map(([oid, val, printable]) =>
    derSet([derSeq([derOid(oid), printable ? derPrintable(val) : derUtf8(val)])])
  ));
}

function toPem(label, derBuf) {
  const b64 = derBuf.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

function generateSelfSignedCertPureNode() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  const serialBytes = crypto.randomBytes(16);
  serialBytes[0] = (serialBytes[0] & 0x7f) | 0x01;

  // sha256WithRSAEncryption (1.2.840.113549.1.1.11)
  const sigAlg = derSeq([derOid('1.2.840.113549.1.1.11'), derNull()]);

  const subject = derName([
    ['2.5.4.6', 'VN', true],
    ['2.5.4.8', 'Hanoi', false],
    ['2.5.4.7', 'Hanoi', false],
    ['2.5.4.10', 'HTB Land Security Lab', false],
    ['2.5.4.11', 'Web Security Course', false],
    ['2.5.4.3', 'localhost', false]
  ]);

  const notBefore = new Date(Date.now() - 5 * 60 * 1000);
  const notAfter = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  const validity = derSeq([derUtcTime(notBefore), derUtcTime(notAfter)]);

  // X.509 v3 Extensions: BasicConstraints, KeyUsage, ExtKeyUsage (serverAuth), SAN (localhost, 127.0.0.1)
  const extBasicConstraints = derSeq([
    derOid('2.5.29.19'),
    derBool(true),
    derOctetString(derSeq([]))
  ]);
  const extKeyUsage = derSeq([
    derOid('2.5.29.15'),
    derBool(true),
    derOctetString(derBitString(Buffer.from([0xa0]), 5))
  ]);
  const extExtKeyUsage = derSeq([
    derOid('2.5.29.37'),
    derOctetString(derSeq([derOid('1.3.6.1.5.5.7.3.1')]))
  ]);
  const extSan = derSeq([
    derOid('2.5.29.17'),
    derOctetString(derSeq([
      derTag(0x82, Buffer.from('localhost', 'ascii')),
      derTag(0x87, Buffer.from([127, 0, 0, 1]))
    ]))
  ]);

  const extensions = derTag(0xa3, derSeq([extBasicConstraints, extKeyUsage, extExtKeyUsage, extSan]));

  const tbsCertificate = derSeq([
    derTag(0xa0, derInt(2)), // v3
    derInt(serialBytes),
    sigAlg,
    subject, // issuer === subject (self-signed)
    validity,
    subject,
    publicKey, // already ASN.1 DER SubjectPublicKeyInfo
    extensions
  ]);

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbsCertificate);
  const signature = signer.sign(privateKey);

  const certDer = derSeq([tbsCertificate, sigAlg, derBitString(signature, 0)]);
  const certPem = toPem('CERTIFICATE', certDer);

  fs.writeFileSync(KEY_PATH, privateKey, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(CERT_PATH, certPem, 'utf8');
  return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: true, engine: 'node-crypto' };
}

function ensureSelfSignedCert() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  if (fs.existsSync(KEY_PATH) && fs.existsSync(CERT_PATH)) {
    return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: false };
  }

  const openssl = findOpenSSL();
  if (!openssl) {
    return generateSelfSignedCertPureNode();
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
O = HTB Land Security Lab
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

  return { keyPath: KEY_PATH, certPath: CERT_PATH, generated: true, engine: 'openssl' };
}

if (require.main === module) {
  const res = ensureSelfSignedCert();
  if (res.error) {
    console.error('[TLS] Failed:', res.error);
    process.exit(1);
  }
  console.log(`[TLS] Certificate ready (${res.engine || 'cached'}):\n  Key : ${res.keyPath}\n  Cert: ${res.certPath}`);
}

module.exports = { ensureSelfSignedCert, generateSelfSignedCertPureNode, KEY_PATH, CERT_PATH };
