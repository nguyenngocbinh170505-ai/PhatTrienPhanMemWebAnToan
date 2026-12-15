'use strict';

const path = require('node:path');
const logger = require('../utils/logger');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

const ALLOWED_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const BLOCKING_STATUS_CODES = new Set([429, 423]);

const RECOMMENDED_EXPRESS_RATE_LIMIT = [
  "const rateLimit = require('express-rate-limit');",
  '',
  'const loginBruteForceLimiter = rateLimit({',
  '  windowMs: 60 * 1000, // 1 phút',
  '  max: 5,              // Tối đa 5 lần thử sai / IP / phút',
  '  standardHeaders: true,',
  '  legacyHeaders: false,',
  '  message: {',
  "    error: 'Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau 60 giây.'",
  '  }',
  '});',
  '',
  "app.post('/api/auth/login', loginBruteForceLimiter, authController.login);"
].join('\n');

/**
 * Normalize hostname and strictly enforce loopback-only target restriction.
 * Refuses immediately if host is not localhost, 127.0.0.1, or ::1.
 * @param {string} rawUrl
 * @returns {{ url: URL, hostname: string }}
 */
function assertLoopbackTarget(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (err) {
    throw new Error(`URL mục tiêu không hợp lệ ("${rawUrl}"): ${err.message}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Giao thức không hợp lệ (${parsed.protocol}): chỉ chấp nhận http:// hoặc https://.`);
  }

  const normalizedHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!ALLOWED_LOOPBACK_HOSTS.has(normalizedHost)) {
    const msg = `CHẶN BẢO MẬT: Từ chối kiểm thử Brute-force tới "${parsed.hostname}" (${parsed.href}). Chỉ cho phép địa chỉ loopback cục bộ (localhost, 127.0.0.1, ::1).`;
    logger.critical('brute-force-test', msg, { rejectedHost: parsed.hostname, targetUrl: parsed.href });
    throw new Error(msg);
  }

  return {
    url: parsed,
    hostname: normalizedHost
  };
}

/**
 * Best-effort CSRF double-submit cookie bootstrap for local endpoints using CSRF middleware.
 * Never throws; returns empty headers if endpoint does not issue CSRF cookie.
 * @param {URL} parsedUrl
 * @param {number} timeoutMs
 * @returns {Promise<Record<string, string>>}
 */
async function bootstrapCsrfHeaders(parsedUrl, timeoutMs) {
  try {
    const resp = await fetch(`${parsedUrl.origin}/api/auth/me`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(3000, timeoutMs))
    });
    const setCookies = typeof resp.headers.getSetCookie === 'function'
      ? resp.headers.getSetCookie()
      : (resp.headers.get('set-cookie') ? [resp.headers.get('set-cookie')] : []);

    try { await resp.arrayBuffer(); } catch (_) {}

    for (const cookieStr of setCookies) {
      const m = String(cookieStr).match(/(?:^|;\s*)safeland_csrf=([^;\s]+)/i);
      if (m && m[1]) {
        const token = m[1];
        return {
          Cookie: `safeland_csrf=${token}`,
          'X-CSRF-Token': token
        };
      }
    }
  } catch (_) {
    // Target might not implement /api/auth/me (e.g., standalone mock endpoint)
  }
  return {};
}

/**
 * Execute sequential wrong-password login probes against a validated local loopback endpoint.
 * @param {{ url?: string, targetUrl?: string, email?: string, attempts?: number, timeoutMs?: number }} [options]
 * @returns {Promise<object>}
 */
async function runBruteForceTest(options = {}) {
  const targetUrl = String(
    options.targetUrl
    || options.url
    || process.env.BRUTE_FORCE_TARGET_URL
    || 'http://localhost:3000/api/auth/login'
  ).trim();
  const email = String(
    options.email
    || process.env.BRUTE_FORCE_TEST_EMAIL
    || 'bruteforce-probe@localhost.local'
  ).trim();
  const rawAttempts = options.attempts !== undefined
    ? Number(options.attempts)
    : Number(process.env.BRUTE_FORCE_ATTEMPTS || 15);
  const attempts = Math.max(1, Math.min(200, Number.isFinite(rawAttempts) ? Math.floor(rawAttempts) : 15));
  const rawTimeout = options.timeoutMs !== undefined
    ? Number(options.timeoutMs)
    : Number(process.env.BRUTE_FORCE_TIMEOUT_MS || 8000);
  const timeoutMs = Math.max(500, Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : 8000);

  // Mandatory security check BEFORE any network request
  const { url: parsedUrl, hostname } = assertLoopbackTarget(targetUrl);

  logger.info('brute-force-test', `Bắt đầu kiểm thử chống dò mật khẩu cục bộ (${attempts} requests -> ${parsedUrl.href})`, {
    hostname,
    attempts
  });

  const csrfHeaders = await bootstrapCsrfHeaders(parsedUrl, timeoutMs);
  const timeline = [];
  let firstBlockedAt = null;
  let blockingStatus = null;
  let observedLimitHeader = null;

  for (let i = 1; i <= attempts; i += 1) {
    let resp;
    try {
      resp = await fetch(parsedUrl.href, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...csrfHeaders
        },
        body: JSON.stringify({
          email,
          password: `WrongPassProbe#${i}-SecurityTest!`
        }),
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (err) {
      const hint = `Không thể kết nối tới ${parsedUrl.href} (${err.message}). Hãy chắc chắn máy chủ local đang chạy ("npm start") hoặc truyền "--url http://127.0.0.1:<port>/login" cho mock endpoint.`;
      logger.warn('brute-force-test', hint, { attempt: i, targetUrl: parsedUrl.href });
      const connErr = new Error(hint);
      connErr.code = 'TARGET_UNREACHABLE';
      throw connErr;
    }

    const limitHeader = resp.headers.get('x-ratelimit-limit');
    if (limitHeader && !observedLimitHeader) {
      observedLimitHeader = Number(limitHeader) || limitHeader;
    }

    timeline.push({
      attempt: i,
      status: resp.status,
      rateLimitRemaining: resp.headers.get('x-ratelimit-remaining'),
      retryAfter: resp.headers.get('retry-after')
    });

    try { await resp.arrayBuffer(); } catch (_) {}

    if (BLOCKING_STATUS_CODES.has(resp.status) && firstBlockedAt === null) {
      firstBlockedAt = i;
      blockingStatus = resp.status;
    }
  }

  const passed = firstBlockedAt !== null;
  const verdict = passed ? 'PASS' : 'FAIL';
  const statusSummary = timeline.reduce((acc, item) => {
    const key = String(item.status);
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  const result = {
    verdict,
    passed,
    targetUrl: parsedUrl.href,
    hostname,
    email,
    attempts,
    firstBlockedAt,
    blockingStatus,
    statusSummary,
    observedRateLimitHeader: observedLimitHeader,
    timeline
  };

  if (passed) {
    logger.info(
      'brute-force-test',
      `[PASS] Hệ thống đã kích hoạt chống dò mật khẩu (${blockingStatus}) tại lần thử thứ ${firstBlockedAt}/${attempts}.`,
      { targetUrl: parsedUrl.href, statusSummary }
    );
  } else {
    result.recommendation = RECOMMENDED_EXPRESS_RATE_LIMIT;
    result.note = observedLimitHeader && attempts <= Number(observedLimitHeader)
      ? `Endpoint có X-RateLimit-Limit=${observedLimitHeader} req/window nên chưa chạm ngưỡng sau ${attempts} lần thử; hãy giảm ngưỡng auth limit hoặc thử lại với --attempts ${Number(observedLimitHeader) + 5}.`
      : 'Endpoint chưa trả về 429 Too Many Requests hoặc 423 Locked; cần bổ sung express-rate-limit ngay.';
    logger.warn(
      'brute-force-test',
      `[FAIL] Không thấy mã chặn 429/423 sau ${attempts} lần thử sai. Đề xuất cấu hình express-rate-limit.`,
      { targetUrl: parsedUrl.href, statusSummary }
    );
  }

  return result;
}

function parseCliArgs(argv) {
  const opts = {};
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--url' && args[i + 1]) opts.targetUrl = args[++i];
    else if (arg === '--email' && args[i + 1]) opts.email = args[++i];
    else if (arg === '--attempts' && args[i + 1]) opts.attempts = Number(args[++i]);
    else if (arg === '--timeout' && args[i + 1]) opts.timeoutMs = Number(args[++i]);
    else if (!arg.startsWith('-') && !opts.targetUrl) opts.targetUrl = arg;
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv);
  runBruteForceTest(opts)
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (!result.passed) {
        console.error('\n[KHUYẾN NGHỊ CẤU HÌNH express-rate-limit]\n' + RECOMMENDED_EXPRESS_RATE_LIMIT);
        process.exitCode = 2;
      }
    })
    .catch((err) => {
      console.error(`[ERROR] ${err.message}`);
      process.exitCode = 1;
    });
}

module.exports = {
  ALLOWED_LOOPBACK_HOSTS,
  BLOCKING_STATUS_CODES,
  RECOMMENDED_EXPRESS_RATE_LIMIT,
  assertLoopbackTarget,
  bootstrapCsrfHeaders,
  runBruteForceTest
};
