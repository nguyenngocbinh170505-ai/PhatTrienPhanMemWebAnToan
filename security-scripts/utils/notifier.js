'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const ALERTS_LOG = path.join(REPO_ROOT, 'logs', 'security-alerts.log');

async function notifyAlert({ job, severity = 'HIGH', title, message, details = {} }) {
  const entry = {
    timestamp: new Date().toISOString(),
    source: 'security-scripts',
    job,
    severity,
    title,
    message,
    details
  };

  try {
    fs.mkdirSync(path.dirname(ALERTS_LOG), { recursive: true });
    fs.appendFileSync(ALERTS_LOG, JSON.stringify(entry) + '\n', 'utf8');
  } catch (err) {
    console.error('[Notifier] Could not write logs/security-alerts.log:', err.message);
  }

  // Optional Telegram Bot dispatch if configured
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (botToken && chatId) {
    try {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: `[${severity}] ${title}\n${message}` })
      });
    } catch (_) {}
  }

  return entry;
}

module.exports = { notifyAlert, ALERTS_LOG, REPO_ROOT };
