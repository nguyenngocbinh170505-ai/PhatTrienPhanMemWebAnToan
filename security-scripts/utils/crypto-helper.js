'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

function encryptAes256Gcm(srcPath, destPath, keyMaterial) {
  const key = crypto.createHash('sha256').update(String(keyMaterial)).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = fs.readFileSync(srcPath);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload = Buffer.concat([iv, authTag, encrypted]);
  fs.writeFileSync(destPath, payload);
  return sha256Buffer(payload);
}

function decryptAes256Gcm(encPath, destPath, keyMaterial) {
  const raw = fs.readFileSync(encPath);
  if (raw.length <= 28) throw new Error('Invalid AES-256-GCM payload');
  const key = crypto.createHash('sha256').update(String(keyMaterial)).digest();
  const iv = raw.subarray(0, 12);
  const authTag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  fs.writeFileSync(destPath, decrypted);
  return sha256Buffer(decrypted);
}

module.exports = {
  sha256Buffer,
  sha256File,
  encryptAes256Gcm,
  decryptAes256Gcm
};
