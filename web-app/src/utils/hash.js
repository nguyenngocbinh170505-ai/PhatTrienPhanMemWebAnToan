'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

const ARGON2_PARAMS = {
  memory: 16384,
  passes: 2,
  parallelism: 1,
  tagLength: 32
};

function hashPassword(password) {
  const pwd = String(password || '');
  if (typeof crypto.argon2Sync === 'function') {
    const salt = crypto.randomBytes(16);
    const derived = crypto.argon2Sync('argon2id', {
      message: Buffer.from(pwd, 'utf8'),
      nonce: salt,
      parallelism: ARGON2_PARAMS.parallelism,
      tagLength: ARGON2_PARAMS.tagLength,
      memory: ARGON2_PARAMS.memory,
      passes: ARGON2_PARAMS.passes
    });
    return `$argon2id$v=19$m=${ARGON2_PARAMS.memory},t=${ARGON2_PARAMS.passes},p=${ARGON2_PARAMS.parallelism}$${salt.toString('base64')}$${derived.toString('base64')}`;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pwd, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const pwd = String(password || '');

  if (storedHash.startsWith('$argon2id$')) {
    if (typeof crypto.argon2Sync !== 'function') return false;
    const parts = storedHash.split('$');
    if (parts.length !== 6) return false;
    const params = {};
    for (const kv of parts[3].split(',')) {
      const [k, v] = kv.split('=');
      params[k] = Number(v);
    }
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (!salt.length || !expected.length || !params.m || !params.t || !params.p) return false;
    try {
      const derived = crypto.argon2Sync('argon2id', {
        message: Buffer.from(pwd, 'utf8'),
        nonce: salt,
        parallelism: params.p,
        tagLength: expected.length,
        memory: params.m,
        passes: params.t
      });
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  if (!storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(pwd, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

function randomUuid() {
  return crypto.randomUUID();
}

module.exports = {
  hashPassword,
  verifyPassword,
  sha256Hex,
  sha256Buffer,
  sha256File,
  randomUuid
};
