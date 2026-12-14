'use strict';

/**
 * Security Detection Regex Rules (SQLi, XSS, Path Traversal, Scam/Phishing Listings)
 */
module.exports = {
  sqli: [
    /(\bunion\b[\s\S]{1,32}\bselect\b)/i,
    /(\bor\b\s+['"]?\d+['"]?\s*=\s*['"]?\d+['"]?)/i,
    /(;\s*(drop|delete|truncate|alter|update)\s+\w+)/i,
    /(--|#|\/\*)\s*$/
  ],
  xss: [
    /<script[\s\S]*?>/i,
    /\bon(?:error|load|click|mouseover|focus)\s*=/i,
    /javascript\s*:/i,
    /<iframe[\s\S]*?>/i
  ],
  pathTraversal: [
    /\.\.[\/\\]/,
    /%2e%2e[%2f%5c]/i,
    /\/etc\/passwd/i,
    /\.env\b/i
  ],
  scamKeywords: [
    /chuyển\s+cọc\s+trước\s+100%/i,
    /cam\s+kết\s+lãi\s+suất\s+\d{2,3}%/i,
    /nhắn\s+telegram\s+nhận\s+hoa\s+hồng/i,
    /bit\.ly\/|tinyurl\.com\//i
  ]
};
