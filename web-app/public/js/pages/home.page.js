/* ============================================================================
   Page 1: Home Showcase (/)
   Owner: web-app/public/js/pages/home.page.js
   Responsibilities:
     - Renders Pavilion <SylvaHero /> 3D + Edition Strip
     - Displays 5 Curated Signature Residences (1 Editorial Spread 60/40 + 4 gallery plates = 0 orphans)
     - Connects quick links to /mua-ban and /cho-thue
     - Syncs live total listing count into SylvaHero
   ============================================================================ */
'use strict';

window.HomePage = (function () {
  const { esc, fmtPrice, apiFetch } = window.SafeLandAPI;

  const ARROW_ORB_SVG =
    '<span class="btn-orb" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8h9"></path><path d="M8.5 4l4 4-4 4"></path></svg></span>';

  let loadedOnce = false;

  function renderCardHtml(p, isLead, index) {
    const cover = (p.images && p.images[0]) || '/images/properties/apt-scandinavian.jpg';
    const bedText = p.bedrooms > 0 ? ` · ${p.bedrooms} PN` : '';
    const legalLabel = p.legal_status || 'Đã đối chiếu sổ đỏ';
    const delayMs = isLead ? 0 : (index % 2 === 1 ? 0 : 90);
    const isSaved = Boolean(window.SafeLandState.wishlistIds && window.SafeLandState.wishlistIds.has(p.id));
    const isCompared = Boolean(window.SafeLandState.compareIds && window.SafeLandState.compareIds.includes(p.id));
    const cardActionsHtml = `
      <div class="prop-card-actions">
        <button type="button" class="prop-action-btn ${isSaved ? 'is-saved' : ''}" data-action="toggle-wishlist" data-id="${p.id}" title="Lưu tin yêu thích" aria-label="Lưu tin yêu thích" aria-pressed="${isSaved ? 'true' : 'false'}">${isSaved ? '♥' : '♡'}</button>
        <button type="button" class="prop-action-btn ${isCompared ? 'is-compared' : ''}" data-action="toggle-compare" data-id="${p.id}" title="So sánh bất động sản" aria-label="So sánh bất động sản" aria-pressed="${isCompared ? 'true' : 'false'}">⇄</button>
      </div>
      <span class="prop-vr-pill">VR 360°</span>
    `;

    if (isLead) {
      return `
        <article class="prop-card prop-card--lead" data-action="open-detail" data-id="${p.id}" data-lux="curtain" style="--lux-delay:0ms">
          <div class="prop-media">
            <img src="${esc(cover)}" alt="${esc(p.title)}" />
            ${cardActionsHtml}
          </div>
          <div class="prop-body">
            <div>
              <div class="prop-meta-top">
                <span class="prop-legal-dot">${esc(legalLabel)}</span>
                <span class="prop-code">#${esc(p.code)}</span>
              </div>
              <h3 class="prop-title" style="margin-top:12px">${esc(p.title)}</h3>
              <div class="prop-loc" style="margin-top:8px">${esc(p.district)}, ${esc(p.province)} · ${esc(p.property_type)}</div>
              <p class="prop-lead-excerpt" style="margin-top:18px">${esc(p.description || '')}</p>
            </div>
            <div class="prop-foot">
              <div>
                <div class="prop-price">${esc(fmtPrice(p.price, p.transaction_type))}</div>
                <div class="prop-specs-inline">${esc(p.area)} m²${bedText}</div>
              </div>
              <span class="prop-lead-cta">
                <span>Xem hồ sơ nhà đất</span>
                <svg class="m-arrow" viewBox="0 0 12 12" aria-hidden="true"><path class="m-arrow__stem" d="M1 6h8"></path><path class="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5"></path></svg>
              </span>
            </div>
          </div>
        </article>
      `;
    }

    return `
      <article class="prop-card" data-action="open-detail" data-id="${p.id}" data-lux="curtain" style="--lux-delay:${delayMs}ms">
        <div class="prop-media">
          <img src="${esc(cover)}" alt="${esc(p.title)}" loading="lazy" />
          ${cardActionsHtml}
        </div>
        <div class="prop-body">
          <div class="prop-meta-top">
            <span class="prop-legal-dot">${esc(legalLabel)}</span>
            <span class="prop-code">#${esc(p.code)}</span>
          </div>
          <h3 class="prop-title">${esc(p.title)}</h3>
          <div class="prop-loc">${esc(p.district)}, ${esc(p.province)}</div>
          <div class="prop-foot">
            <span class="prop-price">${esc(fmtPrice(p.price, p.transaction_type))}</span>
            <span class="prop-specs-inline">${esc(p.area)} m²${bedText}</span>
          </div>
        </div>
      </article>
    `;
  }

  async function mount(forceReload = false) {
    const grid = document.getElementById('homeCuratedGrid');
    if (!grid) return;
    if (loadedOnce && !forceReload && grid.children.length > 0) {
      if (window.LuxuryMotion) window.LuxuryMotion.observe(document.getElementById('page-home'));
      return;
    }

    try {
      const data = await apiFetch('/api/properties?sort=featured');
      const items = data.items || [];
      window.SafeLandState.properties = items;
      loadedOnce = true;

      if (window.ThreeUI && window.ThreeUI.SylvaHero && typeof window.ThreeUI.SylvaHero.setLiveCount === 'function') {
        window.ThreeUI.SylvaHero.setLiveCount(data.total);
      }

      const summary = document.getElementById('homeCuratedSummary');
      if (summary) {
        summary.textContent = `5 hồ sơ tiêu biểu trích từ ${data.total} bất động sản đã đối chiếu sổ đỏ gốc và định danh eKYC chính chủ.`;
      }

      const countNote = document.getElementById('homeTotalCountNote');
      if (countNote) {
        countNote.textContent = `Hiện có ${data.total} bất động sản đang mở lịch xem nhà trực tiếp trên toàn quốc.`;
      }

      // 1 Editorial Spread + 4 gallery residences = 5 curated homes (zero orphan rows in 2-col grid!)
      const curated = items.slice(0, 5);
      grid.innerHTML = curated.map((p, idx) => renderCardHtml(p, idx === 0, idx)).join('');

      if (window.LuxuryMotion && typeof window.LuxuryMotion.observe === 'function') {
        window.LuxuryMotion.observe(document.getElementById('page-home'));
      }
    } catch (e) {
      grid.innerHTML = `<div class="card">Không thể tải danh mục tuyển chọn: ${esc(e.message)}</div>`;
    }
  }

  return { mount, renderCardHtml, ARROW_ORB_SVG };
})();
