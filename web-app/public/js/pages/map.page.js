/* ============================================================================
   Page 8: Interactive Map Radius Search (/ban-do)
   Owner: web-app/public/js/pages/map.page.js
   Responsibilities:
     - Loads properties into SafeLandState if empty
     - Wires Leaflet + OpenStreetMap + Haversine radius toolbar & sidebar focus
   ============================================================================ */
'use strict';

window.MapPage = (function () {
  const { apiFetch, showToast } = window.SafeLandAPI;
  let bound = false;

  function bindOnce() {
    if (bound) return;
    bound = true;

    document.getElementById('mapCityPreset')?.addEventListener('change', (e) => {
      const [lat, lng] = String(e.target.value || '21.045,105.805').split(',').map(Number);
      if (window.MapSearchModule) window.MapSearchModule.setCity(lat, lng);
    });

    let radiusTimer = null;
    document.getElementById('mapRadiusSlider')?.addEventListener('input', (e) => {
      if (window.MapSearchModule) window.MapSearchModule.setRadius(e.target.value);
      clearTimeout(radiusTimer);
      radiusTimer = setTimeout(() => {
        if (window.MapSearchModule) window.MapSearchModule.searchByRadius();
      }, 250);
    });
    document.getElementById('mapRadiusSlider')?.addEventListener('change', (e) => {
      clearTimeout(radiusTimer);
      if (window.MapSearchModule) {
        window.MapSearchModule.setRadius(e.target.value);
        window.MapSearchModule.searchByRadius();
      }
    });

    document.getElementById('btnMapSearchRadius')?.addEventListener('click', () => {
      if (window.MapSearchModule) window.MapSearchModule.searchByRadius();
    });

    document.getElementById('btnMapResetRadius')?.addEventListener('click', () => {
      if (window.MapSearchModule) window.MapSearchModule.showAll();
    });

    document.getElementById('mapSidebarList')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="open-detail"]')) return;
      const item = e.target.closest('[data-action="focus-map-prop"]');
      if (item && window.MapSearchModule) {
        window.MapSearchModule.focusProperty(Number(item.dataset.lat), Number(item.dataset.lng));
      }
    });
  }

  async function mount() {
    bindOnce();
    try {
      if (!(window.SafeLandState.properties || []).length) {
        const data = await apiFetch('/api/properties?sort=featured');
        window.SafeLandState.properties = data.items || [];
      }
      if (window.MapSearchModule && typeof window.MapSearchModule.init === 'function') {
        window.MapSearchModule.init();
      }
    } catch (err) {
      showToast(`Không thể tải dữ liệu bản đồ: ${err.message}`, 'error');
    }
  }

  return { mount };
})();
