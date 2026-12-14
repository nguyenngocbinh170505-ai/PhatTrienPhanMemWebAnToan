'use strict';

window.SafeLandState = {
  csrfToken: '',
  user: null,
  protocol: 'http',
  meta: { locations: [], projects: [], news: [], banners: [], pricing: [], seo: null },
  properties: [],
  wishlistIds: new Set(),
  compareIds: [],
  activeTxType: '',
  currentView: 'explore'
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtPrice(price, txType = 'buy') {
  const n = Number(price) || 0;
  if (txType === 'rent') {
    if (n >= 1000000) return `${(n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1)} triệu/tháng`;
    return `${n.toLocaleString('vi-VN')} đ/tháng`;
  }
  if (n >= 1000000000) return `${(n / 1000000000).toFixed(2).replace(/\.00$/, '')} tỷ`;
  if (n >= 1000000) return `${Math.round(n / 1000000)} triệu`;
  return `${n.toLocaleString('vi-VN')} đ`;
}

function fmtVnd(amount) {
  return `${Number(amount || 0).toLocaleString('vi-VN')} VNĐ`;
}

function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

function getCookie(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}

function showToast(message, type = 'info') {
  const stack = document.getElementById('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.dataset.closing = 'true';
    setTimeout(() => el.remove(), 240);
  }, 4200);
}

function openModal(htmlContent) {
  const backdrop = document.getElementById('modalBackdrop');
  const body = document.getElementById('modalBody');
  if (!backdrop || !body) return;
  delete backdrop.dataset.instant;
  body.innerHTML = htmlContent;
  backdrop.dataset.open = 'true';
  backdrop.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}

function closeModal(instant = false) {
  const backdrop = document.getElementById('modalBackdrop');
  if (!backdrop) return;
  if (instant) backdrop.dataset.instant = 'true';
  else delete backdrop.dataset.instant;
  backdrop.dataset.open = 'false';
  backdrop.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  if (window.VR360Viewer) window.VR360Viewer.stop();
  if (window.CustomerModule?.stopLeadChatPoll) window.CustomerModule.stopLeadChatPoll();
  window.SafeLandState.currentDetailPropertyId = null;
}

async function apiFetch(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const headers = { ...(opts.headers || {}) };
  if (opts.body && typeof opts.body === 'object') {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  // Automatically attach CSRF Double-Submit token for all state-changing requests
  if (method !== 'GET' && method !== 'HEAD') {
    const token = getCookie('safeland_csrf') || window.SafeLandState.csrfToken;
    if (token) headers['X-CSRF-Token'] = token;
  }

  const res = await fetch(url, { ...opts, method, headers, credentials: 'same-origin' });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }

  if (!res.ok) {
    const msg = data.error || `Lỗi máy chủ (${res.status})`;
    if (data.waf_blocked) {
      showToast(`Yêu cầu bị tường lửa WAF chặn: ${msg}`, 'error');
    } else if (res.status === 429) {
      showToast(`Giới hạn tần suất truy cập: ${msg}`, 'error');
    }
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

window.SafeLandAPI = { esc, fmtPrice, fmtVnd, fmtDate, showToast, openModal, closeModal, apiFetch };
