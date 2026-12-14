/* ============================================================================
   Page 2: Dedicated Catalog & Search Workspace (/mua-ban, /cho-thue, /danh-muc)
   Owner: web-app/public/js/pages/catalog.page.js
   Responsibilities:
     - Quiet Luxury Filter Bar + Collapsible Advanced Filters (District/Ward/Bedrooms/Direction/Legal)
     - Fixes API transaction_type query parameter so /mua-ban and /cho-thue filter accurately
     - Active Filter Chips with 1-click removal & Save Current Search
     - Full 2-column borderless gallery grid with zero-orphan Editorial Spread balancing
   ============================================================================ */
'use strict';

window.CatalogPage = (function () {
  const { esc, apiFetch } = window.SafeLandAPI;

  let initialized = false;
  let currentTx = '';
  let extraFilters = {};
  let searchDebounceTimer = null;

  function syncSearchClearBtn() {
    const inp = document.getElementById('catalogSearchInput');
    const clearBtn = document.getElementById('btnClearCatalogSearch');
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !(inp && inp.value.trim().length > 0));
    }
  }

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
    populateDistricts();
  }

  function populateDistricts(preferred = '') {
    const prov = document.getElementById('filterProvince')?.value || '';
    const distSel = document.getElementById('filterDistrict');
    if (!distSel) return;
    const prev = preferred || distSel.value;
    const locs = window.SafeLandState.meta.locations || [];
    const districts = [...new Set(locs.filter((l) => !prov || l.province === prov).map((l) => l.district))].sort((a, b) => a.localeCompare(b, 'vi'));
    distSel.innerHTML =
      '<option value="">Tất cả Quận/Huyện</option>' +
      districts.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    distSel.value = prev && districts.includes(prev) ? prev : '';
    populateWards();
  }

  function populateWards(preferred = '') {
    const prov = document.getElementById('filterProvince')?.value || '';
    const dist = document.getElementById('filterDistrict')?.value || '';
    const wardSel = document.getElementById('filterWard');
    if (!wardSel) return;
    const prev = preferred || wardSel.value;
    const locs = window.SafeLandState.meta.locations || [];
    const wards = [...new Set(locs.filter((l) => (!prov || l.province === prov) && (!dist || l.district === dist)).map((l) => l.ward))].sort((a, b) => a.localeCompare(b, 'vi'));
    wardSel.innerHTML =
      '<option value="">Tất cả Phường/Xã</option>' +
      wards.map((w) => `<option value="${esc(w)}">${esc(w)}</option>`).join('');
    wardSel.value = prev && wards.includes(prev) ? prev : '';
  }

  function collectFilters() {
    const params = { ...extraFilters };
    if (currentTx) params.transaction_type = currentTx;
    const q = document.getElementById('catalogSearchInput')?.value?.trim();
    if (q) params.q = q;
    const pType = document.getElementById('filterPropType')?.value;
    if (pType) params.property_type = pType;
    const prov = document.getElementById('filterProvince')?.value;
    if (prov) params.province = prov;
    const dist = document.getElementById('filterDistrict')?.value;
    if (dist) params.district = dist;
    const ward = document.getElementById('filterWard')?.value;
    if (ward) params.ward = ward;
    const bedrooms = document.getElementById('filterBedrooms')?.value;
    if (bedrooms) params.bedrooms = bedrooms;
    const direction = document.getElementById('filterDirection')?.value;
    if (direction) params.direction = direction;
    const legal = document.getElementById('filterLegal')?.value;
    if (legal) params.legal_status = legal;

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
    if (params.province) chips.push({ key: 'province', label: `Tỉnh/Thành: ${params.province}` });
    if (params.district) chips.push({ key: 'district', label: `Quận/Huyện: ${params.district}` });
    if (params.ward) chips.push({ key: 'ward', label: `Phường/Xã: ${params.ward}` });
    if (params.bedrooms) chips.push({ key: 'bedrooms', label: `${params.bedrooms}+ PN` });
    if (params.direction) chips.push({ key: 'direction', label: `Hướng: ${params.direction}` });
    if (params.legal_status) chips.push({ key: 'legal_status', label: `Pháp lý: ${params.legal_status}` });

    const priceSel = document.getElementById('filterPriceRange');
    if (priceSel && priceSel.value) {
      chips.push({ key: 'price', label: `Giá: ${priceSel.options[priceSel.selectedIndex]?.text || priceSel.value}` });
    } else if (params.min_price || params.max_price) {
      chips.push({ key: 'price', label: `Giá đã lưu` });
    }

    const areaSel = document.getElementById('filterAreaRange');
    if (areaSel && areaSel.value) {
      chips.push({ key: 'area', label: `Diện tích: ${areaSel.options[areaSel.selectedIndex]?.text || areaSel.value}` });
    } else if (params.min_area || params.max_area) {
      chips.push({ key: 'area', label: `Diện tích đã lưu` });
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
      const el = document.getElementById('catalogSearchInput');
      if (el) el.value = '';
      syncSearchClearBtn();
    } else if (key === 'property_type') {
      const el = document.getElementById('filterPropType');
      if (el) el.value = '';
    } else if (key === 'province') {
      const el = document.getElementById('filterProvince');
      if (el) el.value = '';
      populateDistricts();
    } else if (key === 'district') {
      const el = document.getElementById('filterDistrict');
      if (el) el.value = '';
      populateWards();
    } else if (key === 'ward') {
      const el = document.getElementById('filterWard');
      if (el) el.value = '';
    } else if (key === 'bedrooms') {
      const el = document.getElementById('filterBedrooms');
      if (el) el.value = '';
    } else if (key === 'direction') {
      const el = document.getElementById('filterDirection');
      if (el) el.value = '';
    } else if (key === 'legal_status') {
      const el = document.getElementById('filterLegal');
      if (el) el.value = '';
    } else if (key === 'price') {
      const el = document.getElementById('filterPriceRange');
      if (el) el.value = '';
      delete extraFilters.min_price;
      delete extraFilters.max_price;
    } else if (key === 'area') {
      const el = document.getElementById('filterAreaRange');
      if (el) el.value = '';
      delete extraFilters.min_area;
      delete extraFilters.max_area;
    }
    loadListings();
  }

  function resetAllFilters() {
    extraFilters = {};
    [
      'filterPropType', 'filterProvince', 'filterDistrict', 'filterWard',
      'filterPriceRange', 'filterAreaRange', 'filterBedrooms',
      'filterDirection', 'filterLegal', 'catalogSearchInput'
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    syncSearchClearBtn();
    populateDistricts();
    const sort = document.getElementById('filterSort');
    if (sort) sort.value = 'featured';
    loadListings();
  }

  function applySavedFilters(f = {}) {
    extraFilters = {};
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el && v !== undefined && v !== null) el.value = String(v);
    };
    setVal('catalogSearchInput', f.q || '');
    syncSearchClearBtn();
    setVal('filterPropType', f.property_type || '');
    setVal('filterProvince', f.province || '');
    populateDistricts(f.district || '');
    populateWards(f.ward || '');
    setVal('filterBedrooms', f.bedrooms || '');
    setVal('filterDirection', f.direction || '');
    setVal('filterLegal', f.legal_status || '');
    setVal('filterSort', f.sort || 'featured');
    if (f.min_price !== undefined || f.max_price !== undefined) {
      const joined = `${f.min_price || ''}-${f.max_price || ''}`;
      const priceSel = document.getElementById('filterPriceRange');
      if (priceSel && [...priceSel.options].some((o) => o.value === joined)) {
        priceSel.value = joined;
      } else {
        if (f.min_price) extraFilters.min_price = f.min_price;
        if (f.max_price) extraFilters.max_price = f.max_price;
      }
    }
    if (f.min_area !== undefined || f.max_area !== undefined) {
      const joinedA = `${f.min_area || ''}-${f.max_area || ''}`;
      const areaSel = document.getElementById('filterAreaRange');
      if (areaSel && [...areaSel.options].some((o) => o.value === joinedA)) {
        areaSel.value = joinedA;
      } else {
        if (f.min_area) extraFilters.min_area = f.min_area;
        if (f.max_area) extraFilters.max_area = f.max_area;
      }
    }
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
        params.q || params.property_type || params.province || params.district || params.ward ||
        params.bedrooms || params.direction || params.legal_status || params.min_price || params.min_area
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

    document.getElementById('btnRunSearch')?.addEventListener('click', () => {
      clearTimeout(searchDebounceTimer);
      loadListings();
    });
    document.getElementById('btnResetFilters')?.addEventListener('click', resetAllFilters);

    const searchInp = document.getElementById('catalogSearchInput');
    if (searchInp) {
      searchInp.addEventListener('input', () => {
        syncSearchClearBtn();
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => loadListings(), 280);
      });
      searchInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(searchDebounceTimer);
          loadListings();
        }
      });
    }

    document.getElementById('btnClearCatalogSearch')?.addEventListener('click', () => {
      const el = document.getElementById('catalogSearchInput');
      if (el) {
        el.value = '';
        el.focus();
      }
      syncSearchClearBtn();
      clearTimeout(searchDebounceTimer);
      loadListings();
    });

    document.getElementById('btnToggleAdvFilters')?.addEventListener('click', () => {
      const panel = document.getElementById('catalogAdvPanel');
      const btn = document.getElementById('btnToggleAdvFilters');
      if (!panel) return;
      const isHidden = panel.classList.toggle('hidden');
      if (btn) btn.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
    });

    document.getElementById('btnSaveCurrentSearch')?.addEventListener('click', () => {
      window.AppController.saveCurrentSearch(collectFilters());
    });

    document.getElementById('filterProvince')?.addEventListener('change', () => {
      populateDistricts();
      loadListings();
    });
    document.getElementById('filterDistrict')?.addEventListener('change', () => {
      populateWards();
      loadListings();
    });

    [
      'filterPropType', 'filterWard', 'filterPriceRange',
      'filterAreaRange', 'filterBedrooms', 'filterDirection',
      'filterLegal', 'filterSort'
    ].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => loadListings());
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

    if (window.SafeLandState.pendingSavedFilters) {
      const saved = window.SafeLandState.pendingSavedFilters;
      window.SafeLandState.pendingSavedFilters = null;
      applySavedFilters(saved);
    } else {
      const q = route.query || {};
      if (q.type !== undefined) {
        const propSel = document.getElementById('filterPropType');
        if (propSel) propSel.value = q.type;
      }
      if (q.province !== undefined) {
        const provSel = document.getElementById('filterProvince');
        if (provSel) provSel.value = q.province;
        populateDistricts();
      }
      if (q.q !== undefined) {
        const searchInput = document.getElementById('catalogSearchInput');
        if (searchInput) searchInput.value = q.q;
      }
    }

    syncSearchClearBtn();
    syncMasthead();
    await loadListings();
  }

  return { mount, loadListings, populateProvinces, resetAllFilters, collectFilters };
})();
