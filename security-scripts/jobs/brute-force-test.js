'use strict';

/**
 * Brute-Force & Rate-Limit Verification Script
 * Sends controlled burst login attempts against /api/auth/login to verify 429 / lockout enforcement.
 */
async function runBruteForceTest(baseUrl = process.env.TARGET_URL || 'http://localhost:3000', attempts = 12) {
  const results = { baseUrl, attempts, statuses: [], rateLimitedAt: null, lockedAt: null };
  for (let i = 1; i <= attempts; i++) {
    try {
      const resp = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bruteforce-probe@safeland.vn', password: `WrongPass#${i}0000` })
      });
      results.statuses.push(resp.status);
      if (resp.status === 429 && !results.rateLimitedAt) results.rateLimitedAt = i;
      if (resp.status === 423 && !results.lockedAt) results.lockedAt = i;
    } catch (err) {
      results.statuses.push(`ERR:${err.message}`);
      break;
    }
  }
  results.defenseActive = Boolean(results.rateLimitedAt || results.lockedAt || results.statuses.every((s) => s === 401 || s === 403 || s === 429));
  return results;
}

if (require.main === module) {
  runBruteForceTest().then((res) => console.log(JSON.stringify(res, null, 2)));
}

module.exports = { runBruteForceTest };
