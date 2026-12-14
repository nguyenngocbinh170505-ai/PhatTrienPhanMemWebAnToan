'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const DEFAULT_BLACKLIST_FILE = path.join(REPO_ROOT, 'config', 'blacklist.json');

const SHORTENER_DOMAINS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'cutt.ly',
  'rebrand.ly',
  'rb.gy',
  'is.gd',
  'ow.ly',
  'shorturl.at',
  's.id',
  'v.gd'
]);

function resolveBlacklistPath(customPath) {
  const raw = String(customPath || process.env.LISTING_BLACKLIST_FILE || '').trim();
  if (!raw) return DEFAULT_BLACKLIST_FILE;
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

/**
 * Load fraud blacklist configuration (phones, scam keywords, allowedDomains).
 * @param {string} [customPath]
 * @returns {{ phones: string[], keywords: string[], allowedDomains: string[] }}
 */
function loadBlacklist(customPath) {
  const filePath = resolveBlacklistPath(customPath);
  if (!fs.existsSync(filePath)) {
    return { phones: [], keywords: [], allowedDomains: [] };
  }
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return {
    phones: Array.isArray(data.phones) ? data.phones : [],
    keywords: Array.isArray(data.keywords) ? data.keywords : [],
    allowedDomains: Array.isArray(data.allowedDomains) ? data.allowedDomains : []
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collapseSpaces(text) {
  return String(text || '')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize Vietnamese phone strings by stripping punctuation/whitespace and +84 prefix.
 * @param {string} raw
 * @returns {string}
 */
function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('84') && digits.length >= 10) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

/**
 * Extract phone numbers from listing text and return raw + normalized digit forms.
 * @param {string} text
 * @returns {Array<{ raw: string, normalized: string }>}
 */
function extractPhones(text) {
  const matches = String(text || '').match(/(?:\+?84|0)(?:[\s.\-()]*\d){8,10}/g) || [];
  return matches.map((raw) => ({
    raw: raw.trim(),
    normalized: normalizePhone(raw)
  }));
}

/**
 * Extract URLs and bare shortener links from listing copy without false-matching decimals or abbreviations.
 * @param {string} text
 * @returns {Array<{ raw: string, hostname: string, cleanHost: string, isShortener: boolean }>}
 */
function extractUrls(text) {
  const pattern = /(?:https?:\/\/[^\s<>"')\]}]+|\bwww\.[^\s<>"')\]}]+|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,12}\/[^\s<>"')\]}]+)/gi;
  const rawHits = String(text || '').match(pattern) || [];
  const results = [];
  const seen = new Set();

  for (const hit of rawHits) {
    const cleaned = hit.replace(/[.,;:!?)]+$/, '');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);

    const candidate = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    try {
      const parsed = new URL(candidate);
      const hostname = parsed.hostname.toLowerCase();
      const cleanHost = hostname.replace(/^www\./, '');
      if (!hostname.includes('.')) continue;
      results.push({
        raw: cleaned,
        hostname,
        cleanHost,
        isShortener: SHORTENER_DOMAINS.has(cleanHost)
      });
    } catch (_) {
      // Ignore unparseable URL tokens
    }
  }

  return results;
}

function isDomainAllowed(hostname, allowedDomains) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  if (!host || SHORTENER_DOMAINS.has(host)) return false;

  return allowedDomains.some((entry) => {
    const allowed = String(entry || '').trim().toLowerCase().replace(/^www\./, '');
    if (!allowed) return false;
    return host === allowed || host.endsWith(`.${allowed}`);
  });
}

function findKeywordMatches(haystack, keywords) {
  const normalizedText = collapseSpaces(haystack);
  const reasons = [];

  for (const kw of keywords) {
    const words = collapseSpaces(kw).split(' ').filter(Boolean);
    if (words.length === 0) continue;
    const rx = new RegExp(words.map(escapeRegExp).join('\\s+'), 'i');
    if (rx.test(normalizedText)) {
      reasons.push(`Từ khóa nhạy cảm lừa đảo: "${kw}"`);
    }
  }

  return reasons;
}

function findBlacklistedPhoneMatches(haystack, blockedPhones) {
  const extracted = extractPhones(haystack);
  const compactDigits = normalizePhone(haystack);
  const reasons = [];

  for (const blocked of blockedPhones) {
    const normBlocked = normalizePhone(blocked);
    if (!normBlocked) continue;

    const matchedItem = extracted.find((p) => p.normalized === normBlocked);
    if (matchedItem) {
      reasons.push(`Số điện thoại trong blacklist: ${normBlocked} (khớp "${matchedItem.raw}")`);
    } else if (compactDigits.includes(normBlocked)) {
      reasons.push(`Số điện thoại trong blacklist: ${normBlocked}`);
    }
  }

  return reasons;
}

function findUrlViolations(haystack, allowedDomains) {
  const urls = extractUrls(haystack);
  const reasons = [];

  for (const u of urls) {
    if (u.isShortener) {
      reasons.push(`Liên kết rút gọn lạ bị cấm: ${u.cleanHost} (${u.raw})`);
    } else if (!isDomainAllowed(u.cleanHost, allowedDomains)) {
      reasons.push(`Liên kết ngoài danh sách tên miền an toàn: ${u.cleanHost} (${u.raw})`);
    }
  }

  return reasons;
}

/**
 * Analyze a listing against keyword, phone blacklist, and domain allowlist rules.
 * @param {object} listing
 * @param {{ phones: string[], keywords: string[], allowedDomains: string[] }} [blacklist]
 * @returns {{ violated: boolean, flagReasons: string[] }}
 */
function analyzeListing(listing, blacklist = loadBlacklist()) {
  const combinedCopy = `${listing.title || ''}\n${listing.description || ''}`;
  const fullContactText = `${combinedCopy}\n${listing.contactPhone || ''}`;

  const flagReasons = [
    ...findKeywordMatches(combinedCopy, blacklist.keywords || []),
    ...findBlacklistedPhoneMatches(fullContactText, blacklist.phones || []),
    ...findUrlViolations(combinedCopy, blacklist.allowedDomains || [])
  ];

  return {
    violated: flagReasons.length > 0,
    flagReasons
  };
}

module.exports = {
  SHORTENER_DOMAINS,
  DEFAULT_BLACKLIST_FILE,
  resolveBlacklistPath,
  loadBlacklist,
  normalizePhone,
  extractPhones,
  extractUrls,
  isDomainAllowed,
  analyzeListing
};
