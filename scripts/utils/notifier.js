'use strict';

const path = require('node:path');
const logger = require('./logger');

const ENV_PATH = path.join(logger.REPO_ROOT, '.env');
try {
  require('dotenv').config({ path: ENV_PATH, quiet: true });
} catch (_) {
  // Ignore when .env is absent
}

function formatTelegramText(level, title, message, meta) {
  const lines = [
    `[${level}] ${title}`,
    message || ''
  ];
  if (meta && Object.keys(meta).length > 0) {
    lines.push(`Chi tiết: ${JSON.stringify(meta)}`);
  }
  lines.push(`Thời gian: ${new Date().toISOString()}`);
  return lines.filter(Boolean).join('\n');
}

async function dispatchTelegram(text) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return 'not-configured';

  try {
    const resp = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(8000)
    });
    if (!resp.ok) {
      return `failed_http_${resp.status}`;
    }
    return 'sent';
  } catch (err) {
    return `error_${err.message}`;
  }
}

async function dispatchEmail(level, title, text) {
  const host = String(process.env.SMTP_HOST || '').trim();
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '').trim();
  const to = String(process.env.ALERT_EMAIL_TO || process.env.SECURITY_ALERT_EMAIL || '').trim();
  if (!host || !user || !pass || !to) return 'not-configured';

  let nodemailer;
  try {
    nodemailer = require('nodemailer');
  } catch (_) {
    logger.info('notifier', 'SMTP configured but optional package "nodemailer" is not installed; skipping email dispatch.');
    return 'nodemailer-not-installed';
  }

  try {
    const port = Number(process.env.SMTP_PORT || 587);
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass }
    });
    await transporter.sendMail({
      from: user,
      to,
      subject: `[BĐS An Toàn][${level}] ${title}`,
      text
    });
    return 'sent';
  } catch (err) {
    return `error_${err.message}`;
  }
}

/**
 * Send a security alert via Telegram and/or Email.
 * Falls back cleanly to dry-run mode when credentials are not configured.
 * @param {{ level?: 'INFO'|'WARN'|'CRITICAL', title: string, message: string, meta?: object }} payload
 * @returns {Promise<{ ok: boolean, mode: 'live'|'dry-run', channels: { telegram: string, email: string }, alert: object }>}
 */
async function sendAlert({ level = 'WARN', title, message, meta = {} } = {}) {
  const normLevel = ['INFO', 'WARN', 'CRITICAL'].includes(String(level).toUpperCase())
    ? String(level).toUpperCase()
    : 'WARN';
  const safeTitle = String(title || 'Cảnh báo bảo mật');
  const safeMessage = String(message || '');
  const formattedText = formatTelegramText(normLevel, safeTitle, safeMessage, meta);

  const [tgResult, emailResult] = await Promise.all([
    dispatchTelegram(formattedText),
    dispatchEmail(normLevel, safeTitle, formattedText)
  ]);

  const anyConfigured = tgResult !== 'not-configured' || (emailResult !== 'not-configured' && emailResult !== 'nodemailer-not-installed');

  if (!anyConfigured) {
    const banner = [
      '┌─[DRY-RUN ALERT]──────────────────────────────────────────────',
      `│ Mức độ : ${normLevel}`,
      `│ Tiêu đề: ${safeTitle}`,
      `│ Nội dung: ${safeMessage}`,
      ...(meta && Object.keys(meta).length > 0 ? [`│ Metadata: ${JSON.stringify(meta)}`] : []),
      '└──────────────────────────────────────────────────────────────'
    ].join('\n');
    console.warn(banner);
    logger.log(normLevel, 'notifier', `[DRY-RUN] ${safeTitle} — ${safeMessage}`, meta);
    return {
      ok: true,
      mode: 'dry-run',
      channels: {
        telegram: 'dry-run',
        email: emailResult === 'nodemailer-not-installed' ? 'nodemailer-not-installed' : 'not-configured'
      },
      alert: { level: normLevel, title: safeTitle, message: safeMessage, meta }
    };
  }

  logger.info('notifier', `Dispatched alert: ${safeTitle}`, {
    level: normLevel,
    telegram: tgResult,
    email: emailResult
  });

  return {
    ok: tgResult === 'sent' || emailResult === 'sent',
    mode: 'live',
    channels: { telegram: tgResult, email: emailResult },
    alert: { level: normLevel, title: safeTitle, message: safeMessage, meta }
  };
}

module.exports = { sendAlert };
