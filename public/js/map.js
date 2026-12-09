'use strict';

// Interactive Map Search (Leaflet + OpenStreetMap + Radius Circle + Nearby Amenities)
window.MapSearchModule = (function () {
  let map = null;
  let markersLayer = null;
  let radiusCircle = null;
  let centerLat = 21.045;
  let centerLng = 105.805;
  let radiusKm = 15;
  let useFallback = false;

  function init() {
    const container = document.getElementById('mapContainer');
    if (!container) return;

    if (typeof window.L === 'undefined') {
      useFallback = true;
      renderFallbackMap(window.SafeLandState.properties);
      return;
    }

    if (!map) {
      map = window.L.map('mapContainer').setView([centerLat, centerLng], 12);
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 18
      }).addTo(map);
      markersLayer = window.L.layerGroup().addTo(map);

      map.on('click', (e) => {
        centerLat = e.latlng.lat;
        centerLng = e.latlng.lng;
        drawRadius();
        searchByRadius();
      });
    } else {
      setTimeout(() => map.invalidateSize(), 120);
    }

    drawRadius();
    renderPropertiesOnMap(window.SafeLandState.properties);
  }

  function drawRadius() {
    if (!map || useFallback) return;
    if (radiusCircle) map.removeLayer(radiusCircle);
    radiusCircle = window.L.circle([centerLat, centerLng], {
      color: '#5c0e24',
      fillColor: '#a6763c',
      fillOpacity: 0.14,
      weight: 2,
      radius: radiusKm * 1000
    }).addTo(map);
  }

  function setCity(lat, lng) {
    centerLat = lat;
    centerLng = lng;
    if (map && !useFallback) {
      map.setView([lat, lng], 12);
      drawRadius();
    }
    searchByRadius();
  }

  function setRadius(km) {
    radiusKm = Number(km) || 15;
    document.getElementById('mapRadiusVal').textContent = String(radiusKm);
    drawRadius();
  }

  async function searchByRadius() {
    const { apiFetch } = window.SafeLandAPI;
    try {
      const data = await apiFetch(`/api/properties?lat=${centerLat}&lng=${centerLng}&radius_km=${radiusKm}`);
      renderPropertiesOnMap(data.items);
    } catch (e) {
      window.SafeLandAPI.showToast(e.message, 'error');
    }
  }

  function showAll() {
    renderPropertiesOnMap(window.SafeLandState.properties);
  }

  function renderPropertiesOnMap(items) {
    const { esc, fmtPrice } = window.SafeLandAPI;
    const listEl = document.getElementById('mapSidebarList');

    if (useFallback) {
      renderFallbackMap(items);
    } else if (map && markersLayer) {
      markersLayer.clearLayers();
      for (const p of items) {
        const marker = window.L.marker([p.lat, p.lng]).addTo(markersLayer);
        const nearbyHtml = (p.nearby || []).slice(0, 3).map((n) => `<li><strong>${esc(n.type)}:</strong> ${esc(n.name)} (${esc(n.distance)})</li>`).join('');
        marker.bindPopup(`
          <div style="min-width:220px;font-family:'Be Vietnam Pro',sans-serif">
            <div style="font-weight:800;color:#5c0e24;font-size:14px">${esc(fmtPrice(p.price, p.transaction_type))} • ${p.area}m²</div>
            <div style="font-weight:600;margin:4px 0;font-size:13px">${esc(p.title)}</div>
            <div style="font-size:11px;color:#6e6267">${esc(p.address)}</div>
            ${nearbyHtml ? `<ul style="margin:6px 0 6px 14px;padding:0;font-size:11px">${nearbyHtml}</ul>` : ''}
            <button class="btn btn-primary btn-sm" data-action="open-detail" data-id="${p.id}" style="width:100%;margin-top:4px">Xem chi tiết &amp; VR 360°</button>
          </div>
        `);
      }
    }

    if (!listEl) return;
    if (!items.length) {
      listEl.innerHTML = '<div class="muted">Không có bất động sản nào trong bán kính đã chọn. Hãy tăng bán kính hoặc chuyển khu vực thành phố.</div>';
      return;
    }

    listEl.innerHTML = items.map((p) => `
      <div class="map-list-item" data-action="focus-map-prop" data-lat="${p.lat}" data-lng="${p.lng}" data-id="${p.id}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
          <strong style="color:var(--primary)">${esc(fmtPrice(p.price, p.transaction_type))}</strong>
          <span class="tag ${p.transaction_type === 'buy' ? 'tag-buy' : 'tag-rent'}">${p.area} m²${p.distance_km !== undefined ? ` • ${p.distance_km}km` : ''}</span>
        </div>
        <div style="font-weight:600;font-size:0.88rem;margin:4px 0">${esc(p.title)}</div>
        <div class="muted" style="font-size:0.78rem">📍 ${esc(p.district)}, ${esc(p.province)}</div>
        <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px">
          ${(p.nearby || []).slice(0, 3).map((n) => `<span class="leg-chip" style="font-size:0.7rem">${esc(n.type)}: ${esc(n.distance)}</span>`).join('')}
        </div>
        <button class="btn btn-outline btn-sm" data-action="open-detail" data-id="${p.id}" style="margin-top:8px;width:100%">Chi tiết &amp; VR 360°</button>
      </div>
    `).join('');
  }

  function focusProperty(lat, lng) {
    if (map && !useFallback) {
      map.setView([lat, lng], 15);
    }
  }

  function renderFallbackMap(items) {
    const container = document.getElementById('mapContainer');
    if (!container) return;
    const { esc, fmtPrice } = window.SafeLandAPI;
    container.innerHTML = `
      <div style="padding:20px;height:100%;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(135deg,#dcebe6,#eaf2ef)">
        <div>
          <strong>Bản đồ Vector Chế độ Ngoại tuyến (Tâm: ${centerLat.toFixed(3)}, ${centerLng.toFixed(3)} • Bán kính ${radiusKm} km)</strong>
          <div class="muted">Hiển thị ${items.length} bất động sản kèm tọa độ GPS và tiện ích xung quanh.</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;overflow-y:auto;padding:10px 0">
          ${items.map((p) => `
            <button class="btn btn-primary btn-sm" data-action="open-detail" data-id="${p.id}">
              📍 ${esc(p.district)}: ${esc(fmtPrice(p.price, p.transaction_type))}
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }

  return { init, setCity, setRadius, searchByRadius, showAll, focusProperty };
})();
