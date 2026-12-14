/* ============================================================================
   Page 2: Dedicated Catalog & Search Workspace (/mua-ban, /cho-thue, /danh-muc)
   Owner: web-app/public/js/pages/catalog.page.js
   Responsibilities:
     - Zero Hero 3D — opens directly into Editorial Page Header & Quiet Luxury Filter Bar
     - Active Filter Chips with 1-click removal
     - Full 2-column borderless gallery grid with zero-orphan Editorial Spread balancing
   ============================================================================ */
'use strict';

window.CatalogPage = (function () {
  const { esc, apiFetch } = window.SafeLandAPI;

  let initialized = false;
  let currentTx = '';

  function populateProvinces() {
    const sel = document.getElementById('filterProvince');
    if (!sel) return;
    const prev = sel.value;
    const locs = window.SafeLandState.meta.locations || [];
    const provinces = [...new Set(locs.map((l) => l.province))].sort((a, b) => a.localeCompare(b, 'vi'));
    sel.innerHTML =
      '<option value="">Toàn quốc</option>' +
      provinces.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    if (prev && provinces.includes(prev)) sel.value = prev;
  }

  function collectFilters() {
    const params = {};
    if (currentTx) params.tx = currentTx;
    const q = document.getElementById('navQuickSearch')?.value?.trim();
    if (q) params.q = q;
    const pType = document.getElementById('filterPropType')?.value;
    if (pType) params.property_type = pType;
    const prov = document.getElementById('filterProvince')?.value;
    if (prov) params.province = prov;
    const priceRange = document.getElementById('filterPriceRange')?.value;
    if (priceRange && priceRange.includes('-')) {
      const [minP, maxP] = priceRange.split('-');
      if (minP) params.min_price = minP;
      if (maxP) params.max_price = maxP;
    }
    const areaRange = document.getElementById('filterAreaRange')?.value;
    if (areaRange && areaRange.includes('-')) {
      const [minA, maxA] = areaRange.split('-');
      if (minA) params.min_area = minA;
      if (maxA) params.max_area = maxA;
    }
    const sort = document.getElementById('filterSort')?.value || 'featured';
    if (sort) params.sort = sort;
    return params;
  }

  function renderActiveChips(params) {
    const wrap = document.getElementById('catalogActiveChips');
    if (!wrap) return;
    const chips = [];
    if (params.q) chips.push({ key: 'q', label: `Từ khóa: “${params.q}”` });
    if (params.property_type) chips.push({ key: 'property_type', label: `Loại hình: ${params.property_type}` });
    if (params.province) chips.push({ key: 'province', label: `Khu vực: ${params.province}` });
    const priceSel = document.getElementById('filterPriceRange');
    if (priceSel && priceSel.value) {
      chips.push({ key: 'price', label: `Giá: ${priceSel.options[priceSel.selectedIndex]?.text || priceSel.value}` });
    }
    const areaSel = document.getElementById('filterAreaRange');
    if (areaSel && areaSel.value) {
      chips.push({ key: 'area', label: `Diện tích: ${areaSel.options[areaSel.selectedIndex]?.text || areaSel.value}` });
    }

    if (!chips.length) {
      wrap.innerHTML = '';
      return;
    }

    wrap.innerHTML =
      chips.map((c) => `
        <span class="filter-chip">
          <span>${esc(c.label)}</span>
          <button type="button" data-action="remove-chip" data-chip="${esc(c.key)}" aria-label="Gỡ bộ lọc ${esc(c.label)}">✕</button>
        </span>
      `).join('') +
      '<button type="button" class="btn-link-editorial" data-action="catalog-reset-all">Xóa tất cả</button>';
  }

  function clearSingleChip(key) {
    if (key === 'q') {
      const el = document.getElementById('navQuickSearch');
      if (el) el.value = '';
    } else if (key === 'property_type') {
      const el = document.getElementById('filterPropType');
      if (el) el.value = '';
    } else if (key === 'province') {
      const el = document.getElementById('filterProvince');
      if (el) el.value = '';
    } else if (key === 'price') {
      const el = document.getElementById('filterPriceRange');
      if (el) el.value = '';
    } else if (key === 'area') {
      const el = document.getElementById('filterAreaRange');
      if (el) el.value = '';
    }
    loadListings();
  }

  function resetAllFilters() {
    ['filterPropType', 'filterProvince', 'filterPriceRange', 'filterAreaRange', 'navQuickSearch'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    const sort = document.getElementById('filterSort');
    if (sort) sort.value = 'featured';
    loadListings();
  }

  function syncMasthead() {
    const kicker = document.getElementById('catalogKicker');
    const title = document.getElementById('catalogHeading');
    const sub = document.getElementById('catalogSubhead');

    if (currentTx === 'buy') {
      if (kicker) kicker.textContent = 'Danh mục chuyển nhượng · Sổ đỏ bản gốc';
      if (title) title.textContent = 'Nhà đất mua bán đã đối chiếu sổ đỏ';
      if (sub) sub.textContent = 'Toàn bộ căn hộ, nhà phố và biệt thự mua bán đều đã đối chiếu giấy chứng nhận và định danh chủ sở hữu.';
    } else if (currentTx === 'rent') {
      if (kicker) kicker.textContent = 'Danh mục cho thuê · Ký trực tiếp chính chủ';
      if (title) title.textContent = 'Nhà đất cho thuê chính chủ';
      if (sub) sub.textContent = 'Hợp đồng minh bạch, không kê giá ảo và đặt lịch xem nhà trực tiếp với người phụ trách đã xác thực eKYC.';
    } else {
      if (kicker) kicker.textContent = 'Toàn bộ danh mục xác thực · 63 tỉnh thành';
      if (title) title.textContent = 'Danh mục bất động sản đã kiểm định pháp lý';
      if (sub) sub.textContent = 'Lọc nhanh theo loại hình, khu vực, khoảng giá và diện tích trên danh mục đã hoàn tất đối chiếu sổ đỏ.';
    }

    document.querySelectorAll('.catalog-tx-pill').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.catalogTx || '') === currentTx);
    });
  }

  async function loadListings() {
    const grid = document.getElementById('catalogPropertyGrid');
    const countEl = document.getElementById('catalogCountLabel');
    if (!grid) return;

    const params = collectFilters();
    renderActiveChips(params);
    grid.classList.add('is-updating');

    try {
      const qs = new URLSearchParams(params).toString();
      const data = await apiFetch(`/api/properties${qs ? '?' + qs : ''}`);
      const items = data.items || [];
      window.SafeLandState.properties = items;

      if (countEl) {
        countEl.textContent = `Hiển thị ${items.length} / ${data.total} hồ sơ khớp điều kiện lọc`;
      }

      if (!items.length) {
        grid.innerHTML = `
          <div class="card" style="grid-column:1/-1;text-align:center;padding:52px 24px">
            <h3 style="margin-top:0">Chưa có bất động sản khớp điều kiện lọc</h3>
            <p class="muted">Thử mở rộng khu vực, loại hình hoặc khoảng giá để xem các hồ sơ đang mở khác.</p>
            <button type="button" class="btn btn-outline btn-sm" data-action="catalog-reset-all">Xem toàn bộ danh mục</button>
          </div>
        `;
        grid.classList.remove('is-updating');
        return;
      }

      const hasActiveFilter = Boolean(
        params.q || params.property_type || params.province || params.min_price || params.min_area
      );

      // Zero-orphan Editorial Spread balancing for 2-column gallery grid
      const leadIndices = new Set();
      if (!hasActiveFilter && items.length >= 4) {
        if (items.length >= 11 && items.length % 2 === 1) {
          leadIndices.add(0);
          leadIndices.add(Math.floor(items.length / 2));
          leadIndices.add(items.length - 1);
        } else if (items.length % 2 === 1) {
          leadIndices.add(0);
        } else if (items.length >= 8) {
          leadIndices.add(0);
          leadIndices.add(Math.floor(items.length / 2));
        }
      }

      grid.innerHTML = items
        .map((p, idx) => window.HomePage.renderCardHtml(p, leadIndices.has(idx), idx))
        .join('');

      grid.classList.remove('is-updating');
      if (window.LuxuryMotion && typeof window.LuxuryMotion.observe === 'function') {
        window.LuxuryMotion.observe(document.getElementById('page-catalog'));
      }
    } catch (e) {
      grid.classList.remove('is-updating');
      grid.innerHTML = `<div class="card">Không thể tải dữ liệu danh mục: ${esc(e.message)}</div>`;
    }
  }

  function bindOnce() {
    if (initialized) return;
    initialized = true;

    const btnRun = document.getElementById('btnRunSearch');
    if (btnRun) btnRun.addEventListener('click', () => loadListings());

    const btnReset = document.getElementById('btnResetFilters');
    if (btnReset) btnReset.addEventListener('click', resetAllFilters);

    ['filterPropType', 'filterProvince', 'filterPriceRange', 'filterAreaRange', 'filterSort'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', () => loadListings());
    });

    const pageEl = document.getElementById('page-catalog');
    if (pageEl) {
      pageEl.addEventListener('click', (e) => {
        const txBtn = e.target.closest('.catalog-tx-pill');
        if (txBtn) {
          const nextTx = txBtn.dataset.catalogTx || '';
          const path = nextTx === 'buy' ? '/mua-ban' : nextTx === 'rent' ? '/cho-thue' : '/danh-muc';
          window.AppRouter.navigate(path);
          return;
        }
        const chipRm = e.target.closest('[data-action="remove-chip"]');
        if (chipRm) {
          clearSingleChip(chipRm.dataset.chip);
          return;
        }
        if (e.target.closest('[data-action="catalog-reset-all"]')) {
          resetAllFilters();
        }
      });
    }
  }

  async function mount(route) {
    bindOnce();
    populateProvinces();
    currentTx = route.tx || '';
    window.SafeLandState.activeTxType = currentTx;

    const q = route.query || {};
    if (q.type !== undefined) {
      const propSel = document.getElementById('filterPropType');
      if (propSel) propSel.value = q.type;
    }
    if (q.province !== undefined) {
      const provSel = document.getElementById('filterProvince');
      if (provSel) provSel.value = q.province;
    }
    if (q.q !== undefined) {
      const searchInput = document.getElementById('navQuickSearch');
      if (searchInput) searchInput.value = q.q;
    }

    syncMasthead();
    await loadListings();
  }

  return { mount, loadListings, populateProvinces, resetAllFilters };
})();
