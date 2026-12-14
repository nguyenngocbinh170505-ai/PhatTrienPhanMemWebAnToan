/* ============================================================================
   ThreeUI <SylvaHero /> (Living Green — exact authored source mount)
   Harmonized with BĐS An Toàn Taste Skill 2.5.1 System:
     - Palette: Architectural Obsidian-Pine (#1C201B / #252A23) + Gallery (#FFFFFF)
                + Obsidian Ink (#141413) + Single Oxblood Seal (#821318)
     - Typography: Source Serif 4 (Display 400/500) + Be Vietnam Pro (Body 400/500)
     - Real photography & live listing count synced from /api/properties
     - All 3D moss-root WebGL, flowers, ferns, pollen, butterfly & WebGL2
       liquid-metal dispersion shaders preserved verbatim from inner-green-3d.html
   ============================================================================ */
(function () {
  'use strict';

  const FRAME_SANDBOX = 'allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts';
  const SYLVA_SOURCE_URL = '/landing-pages/inner-green-3d.html';
  const SYLVA_TITLE = 'BĐS An Toàn — Nhà đất sổ đỏ gốc, xem trực tiếp chính chủ';
  const STYLE_ID = 'threeui-page-customizer';
  const FONT_ID = 'threeui-page-fonts';
  const FONT_WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];

  const BDS_THEME_FONTS = [
    'Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,500;0,8..60,600',
    'Be+Vietnam+Pro:wght@400;500;600'
  ];

  const BDS_TASTE_CSS = `
:root {
  --ink: #f7f7f5;
  --ink-soft: rgba(244, 244, 240, 0.78);
  --ink-faint: rgba(244, 244, 240, 0.56);
  --rule: rgba(255, 255, 255, 0.065);
  --card: #ffffff;
  --card-ink: #111110;
  --card-label: #5e5e58;
  --bds-accent: #1a3c2e;
  --bds-accent-hover: #122c21;
}

html, body {
  background: #181b17;
  font-family: 'Be Vietnam Pro', system-ui, -apple-system, sans-serif;
  font-weight: 400;
}

.hero {
  background:
    radial-gradient(64% 52% at 27% 84%, rgba(212, 224, 200, 0.08) 0%, rgba(212, 224, 200, 0) 72%),
    radial-gradient(70% 60% at 92% 8%, rgba(12, 14, 12, 0.36) 0%, rgba(12, 14, 12, 0) 68%),
    linear-gradient(180deg, #1a1d19 0%, #242922 58%, #2d332a 100%);
}

.hero::after {
  background:
    radial-gradient(70% 42% at 50% 116%, rgba(232, 238, 224, 0.32) 0%, rgba(232, 238, 224, 0.12) 44%, rgba(232, 238, 224, 0) 84%),
    linear-gradient(180deg, rgba(20, 20, 19, 0.24) 0%, rgba(20, 20, 19, 0) 24%, rgba(233, 233, 232, 0.05) 100%);
}

.ghost {
  font-family: 'Source Serif 4', Georgia, serif;
  font-weight: 500;
  font-size: calc(174 * var(--u));
  letter-spacing: calc(16 * var(--u));
  bottom: calc(-28 * var(--u));
  left: calc(36 * var(--u));
  color: rgba(255, 255, 255, 0.045);
}

/* Architectural Dock harmonized with BĐS An Toàn single oxblood seal */
.dock {
  background: rgba(20, 22, 19, 0.72);
  border-color: rgba(255, 255, 255, 0.13);
  border-radius: calc(8 * var(--u));
}

.dock-item {
  font-family: 'Be Vietnam Pro', system-ui, sans-serif;
  font-size: calc(11.5 * var(--u));
  font-weight: 500;
  letter-spacing: calc(0.55 * var(--u));
  border-radius: calc(5 * var(--u));
}

.dock-mark {
  background: var(--bds-accent);
  border-color: var(--bds-accent);
  color: #ffffff;
}

.dock-mark[data-near="true"] {
  background: var(--bds-accent-hover);
  border-color: var(--bds-accent-hover);
  color: #ffffff;
}

.dock-item.is-active {
  background: #ffffff;
  border-color: #ffffff;
  color: #141413;
}

.dock-item:focus:not(:focus-visible) {
  outline: none;
}

.dock-item:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.78);
  outline-offset: -2px;
}

.dock-item--enter {
  color: #ffffff;
  background: rgba(26, 60, 46, 0.44);
  border-color: rgba(179, 201, 191, 0.34);
}

.dock-item--enter[data-near="true"] {
  background: var(--bds-accent);
  border-color: var(--bds-accent);
  color: #ffffff;
}

/* Editorial Serif Display Headline (Vietnamese diacritics safe) */
.headline {
  font-family: 'Source Serif 4', Georgia, serif;
  font-weight: 400;
  font-size: calc(54 * var(--u));
  line-height: calc(62 * var(--u));
  letter-spacing: -0.024em;
  top: calc(196 * var(--u));
}

.headline span {
  padding-bottom: 0.06em;
}

.lede {
  left: calc(528 * var(--u));
  top: calc(202 * var(--u));
  width: calc(268 * var(--u));
  font-family: 'Be Vietnam Pro', system-ui, sans-serif;
  font-size: calc(15.5 * var(--u));
  line-height: calc(23.5 * var(--u));
  font-weight: 400;
  color: var(--ink-soft);
}

.liquid-stage {
  font-family: 'Be Vietnam Pro', system-ui, -apple-system, sans-serif;
}

.liquid-button--explore .lbl {
  font-weight: 500;
  letter-spacing: -0.01em;
}

/* Architectural Metrics */
.stat dt {
  font-family: 'Be Vietnam Pro', system-ui, sans-serif;
  font-size: calc(12.5 * var(--u));
  color: var(--ink-faint);
}

.stat dd {
  font-family: 'Source Serif 4', Georgia, serif;
  font-size: calc(21 * var(--u));
  font-weight: 500;
  letter-spacing: -0.015em;
  color: #ffffff;
  font-variant-numeric: tabular-nums;
}

/* Gallery Architectural Cards (crisp radius matching data-radius="sharp") */
.card {
  background: var(--card);
  border: 1px solid rgba(20, 20, 19, 0.14);
  border-radius: calc(10 * var(--u));
  box-shadow: 0 calc(18 * var(--u)) calc(42 * var(--u)) rgba(10, 12, 9, 0.34);
}

.card .portal {
  border-radius: calc(6 * var(--u));
}

.card .label {
  font-family: 'Be Vietnam Pro', system-ui, sans-serif;
  font-size: calc(11.5 * var(--u));
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: calc(0.9 * var(--u));
  color: var(--bds-accent);
}

.card h2 {
  font-family: 'Source Serif 4', Georgia, serif;
  font-weight: 500;
  font-size: calc(30 * var(--u));
  line-height: calc(36 * var(--u));
  letter-spacing: -0.02em;
  color: var(--card-ink);
}

.card .knob,
.knob--about {
  background: #ffffff;
  border: 1px solid rgba(17, 17, 16, 0.16);
  color: #111110;
  transition: background-color 180ms ease, border-color 180ms ease, color 180ms ease, transform 180ms ease;
}

.card .knob:hover,
.knob--about:hover {
  background: var(--bds-accent);
  border-color: var(--bds-accent);
  color: #ffffff;
}

.scroll {
  font-family: 'Be Vietnam Pro', system-ui, sans-serif;
  font-size: calc(11 * var(--u));
  letter-spacing: calc(1.4 * var(--u));
}

@media (max-width: 900px) {
  .dock {
    border-radius: max(10px, calc(12 * var(--u)));
  }
  .dock-item {
    border-radius: max(6px, calc(8 * var(--u)));
  }
  .headline {
    top: calc(134 * var(--u));
    font-size: calc(54 * var(--u));
    line-height: calc(62 * var(--u));
  }
  .lede {
    left: calc(34 * var(--u));
    top: calc(278 * var(--u));
    width: calc(460 * var(--u));
    font-size: calc(18.5 * var(--u));
    line-height: calc(27 * var(--u));
  }
  .stat dt {
    font-size: calc(15 * var(--u));
  }
  .stat dd {
    font-size: calc(22 * var(--u));
  }
  .card {
    border-radius: calc(14 * var(--u));
  }
  .card .portal {
    border-radius: calc(8 * var(--u));
  }
  .card--about h2,
  .card--stove h2 {
    font-size: calc(28 * var(--u));
    line-height: calc(34 * var(--u));
  }
  .ghost {
    font-size: calc(106 * var(--u));
    letter-spacing: calc(8 * var(--u));
    bottom: calc(656 * var(--u));
    left: calc(12 * var(--u));
  }
}
`;

  function n(value) { return Number(value.toFixed(3)); }
  function px(value) { return `${n(value)}px`; }
  function unit(value) { return `calc(${n(value)} * var(--u))`; }

  const SYLVA_TYPOGRAPHY = {
    headingFonts: [
      { value: 'source-serif-4', label: 'Source Serif 4', stack: "'Source Serif 4', Georgia, serif", google: 'Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,500;0,8..60,600' },
      { value: 'lexend', label: 'Lexend', stack: "'Lexend', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }
    ],
    bodyFonts: [
      { value: 'be-vietnam-pro', label: 'Be Vietnam Pro', stack: "'Be Vietnam Pro', system-ui, -apple-system, sans-serif", google: 'Be+Vietnam+Pro:wght@400;500;600' },
      { value: 'lexend', label: 'Lexend', stack: "'Lexend', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }
    ],
    headingWeights: ['400', '500', '600'],
    headingWeight: '400',
    bodyWeights: ['400', '500', '600'],
    bodyWeight: '400',
    primaryColor: '#242922',
    headingSize: [44, 54, 72],
    bodySize: [14, 15.5, 20],
    headingLetterSpacing: [-0.04, -0.024, 0.04],
    css: function () { return BDS_TASTE_CSS; }
  };

  let activeFrame = null;
  let cachedLiveTotal = null;

  function applyPageCustomization(frame, customCss, fonts) {
    if (!frame) return;
    let doc;
    try { doc = frame.contentDocument; } catch (_) { return; }
    if (!doc || !doc.head) return;

    const existingFonts = doc.getElementById(FONT_ID);
    if (fonts && fonts.length > 0) {
      const href = 'https://fonts.googleapis.com/css2?' + fonts.map(function (f) { return 'family=' + f; }).join('&') + '&display=swap';
      const link = existingFonts || doc.createElement('link');
      link.id = FONT_ID;
      link.rel = 'stylesheet';
      if (link.href !== href) link.href = href;
      if (!link.parentNode) doc.head.appendChild(link);
    } else if (existingFonts) {
      existingFonts.remove();
    }

    let style = doc.getElementById(STYLE_ID);
    if (!style) {
      style = doc.createElement('style');
      style.id = STYLE_ID;
      doc.head.appendChild(style);
    }
    if (style.textContent !== customCss) {
      style.textContent = customCss;
    }
  }

  function updateHeroCountInFrame(frame, total) {
    if (!frame || typeof total !== 'number') return;
    let doc;
    try { doc = frame.contentDocument; } catch (_) { return; }
    if (!doc) return;
    const statValue = doc.querySelector('.stat--a dd');
    if (statValue) {
      statValue.textContent = `${total} bất động sản`;
    }
  }

  function hydrateBdsTasteContent(frame) {
    let doc;
    try { doc = frame.contentDocument; } catch (_) { return; }
    if (!doc || !doc.body || doc.__bdsTasteHydrated) return;
    doc.__bdsTasteHydrated = true;

    doc.documentElement.lang = 'vi';
    doc.title = SYLVA_TITLE;

    // 1. Ghost architectural watermark
    const ghost = doc.querySelector('.ghost');
    if (ghost) ghost.textContent = 'BĐS AN TOÀN';

    // 2. Editorial Headline (Vietnamese, plain category + buyer value)
    const headlineLines = doc.querySelectorAll('.headline span i');
    if (headlineLines.length >= 2) {
      headlineLines[0].textContent = 'Nhà đất sổ đỏ gốc,';
      headlineLines[1].textContent = 'xem nhà chính chủ.';
    }

    // 3. Lede (plain verification facts, no fluff)
    const lede = doc.querySelector('.lede');
    if (lede) {
      lede.textContent = 'Đối chiếu giấy chứng nhận quyền sử dụng đất và định danh eKYC người bán trước khi mở lịch hẹn xem nhà.';
    }

    // 4. Primary WebGL2 Liquid-Metal CTA (verb + object)
    const exploreLbl = doc.querySelector('.liquid-button--explore .lbl');
    if (exploreLbl) exploreLbl.textContent = 'Xem danh mục nhà';

    const playBtn = doc.querySelector('.liquid-button--play');
    if (playBtn) {
      playBtn.setAttribute('aria-label', 'Xem hồ sơ và video nhà mẫu đã xác thực');
      playBtn.setAttribute('title', 'Xem hồ sơ & video nhà mẫu');
    }

    // 5. Real platform facts (live count + 63 provinces)
    const statADt = doc.querySelector('.stat--a dt');
    const statADd = doc.querySelector('.stat--a dd');
    if (statADt) statADt.textContent = 'Hồ sơ đang mở';
    if (statADd) statADd.textContent = `${cachedLiveTotal || 15} bất động sản`;

    const statBDt = doc.querySelector('.stat--b dt');
    const statBDd = doc.querySelector('.stat--b dd');
    if (statBDt) statBDt.textContent = 'Phạm vi tra cứu';
    if (statBDd) statBDd.textContent = '63 tỉnh thành';

    // 6. Card 1 (behind the 3D moss root): Legal verification + real villa photograph
    const aboutCard = doc.querySelector('.card--about');
    if (aboutCard) {
      const img = aboutCard.querySelector('.portal-media img');
      if (img) {
        img.src = '/images/properties/villa-dalat.jpg';
        img.alt = 'Biệt thự đồi thông Đà Lạt đã đối chiếu sổ đỏ gốc';
      }
      const lbl = aboutCard.querySelector('.label');
      const h2 = aboutCard.querySelector('h2');
      if (lbl) lbl.textContent = 'Pháp lý gốc';
      if (h2) h2.textContent = 'Sổ đỏ đối chiếu 100%.';
    }

    const aboutKnob = doc.querySelector('.knob--about');
    if (aboutKnob) {
      aboutKnob.setAttribute('aria-label', 'Xem quy chuẩn pháp lý và bảo mật');
      aboutKnob.setAttribute('title', 'Pháp lý & Bảo mật');
    }

    // 7. Card 2 (foreground): Featured verified garden villa
    const stoveCard = doc.querySelector('.card--stove');
    if (stoveCard) {
      const img = stoveCard.querySelector('.portal-media img');
      if (img) {
        img.src = '/images/properties/villa-thaodien.jpg';
        img.alt = 'Biệt thự sân vườn Thảo Điền mở lịch xem chính chủ';
      }
      const lbl = stoveCard.querySelector('.label');
      const h2 = stoveCard.querySelector('h2');
      const knob = stoveCard.querySelector('.knob');
      if (lbl) lbl.textContent = 'Hồ sơ nổi bật';
      if (h2) h2.textContent = 'Biệt thự sân vườn';
      if (knob) {
        knob.setAttribute('aria-label', 'Lọc danh mục biệt thự đã xác thực');
        knob.setAttribute('title', 'Lọc danh mục Biệt thự');
      }
    }

    // 8. Floating Specular Dock -> BĐS An Toàn Quick-Action Dock
    const dock = doc.querySelector('.dock');
    if (dock) {
      dock.setAttribute('aria-label', 'Lọc nhanh danh mục BĐS An Toàn');
      const dockItems = dock.querySelectorAll('.dock-item');
      if (dockItems[0]) {
        dockItems[0].setAttribute('aria-label', 'BĐS An Toàn — Tất cả nhà đất');
        dockItems[0].dataset.bdsAction = 'all';
        const svg = dockItems[0].querySelector('svg');
        if (svg) {
          svg.setAttribute('viewBox', '0 0 24 24');
          svg.innerHTML = '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" d="M4 11.5 12 4l8 7.5M6.5 9.5V20h11V9.5M10 20v-5.5h4V20"/>';
        }
      }
      const dockSpecs = [
        null,
        { label: 'Tất cả', action: 'all' },
        { label: 'Mua bán', action: 'buy' },
        { label: 'Cho thuê', action: 'rent' },
        { label: 'Đăng tin', action: 'agent' }
      ];
      for (let i = 1; i < dockSpecs.length; i++) {
        const el = dockItems[i];
        if (!el) continue;
        el.dataset.bdsAction = dockSpecs[i].action;
        const textSpan = el.querySelector('span:not(.glyph)');
        if (textSpan) textSpan.textContent = dockSpecs[i].label;
        el.setAttribute('aria-label', dockSpecs[i].label);
      }
    }

    // 9. Scroll Cue
    const scrollCue = doc.querySelector('.scroll');
    if (scrollCue) {
      const track = scrollCue.querySelector('.track');
      scrollCue.textContent = 'Danh mục';
      if (track) scrollCue.appendChild(track);
      scrollCue.setAttribute('aria-label', 'Cuộn xuống danh mục nhà đất');
    }
  }

  function scrollToCatalog() {
    const catalog = document.getElementById('catalogAnchor');
    if (catalog) {
      catalog.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function triggerParentNav(navKey) {
    const btn = document.querySelector(`#mainNav [data-nav="${navKey}"]`) || document.querySelector(`[data-nav="${navKey}"]`);
    if (btn) btn.click();
  }

  function openFeaturedPropertyTour() {
    const props = window.SafeLandState && Array.isArray(window.SafeLandState.properties)
      ? window.SafeLandState.properties
      : [];
    const withVideo = props.find(function (p) { return p && p.video_url; }) || props[0];
    if (withVideo && window.CustomerPortal && typeof window.CustomerPortal.openPropertyDetail === 'function') {
      window.CustomerPortal.openPropertyDetail(withVideo.id);
      return;
    }
    const firstCard = document.querySelector('#propertyGrid [data-open-property], #propertyGrid .prop-card');
    if (firstCard) {
      firstCard.click();
      return;
    }
    scrollToCatalog();
  }

  function bindHostActions(frame) {
    let doc;
    try { doc = frame.contentDocument; } catch (_) { return; }
    if (!doc || doc.__sylvaHostBridgeBound) return;
    doc.__sylvaHostBridgeBound = true;

    doc.addEventListener('click', function (event) {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;

      // Primary liquid-metal CTA or Discover scroll cue
      const exploreHit = target.closest('.liquid-button--explore, .scroll');
      if (exploreHit) {
        if (exploreHit.classList.contains('scroll')) event.preventDefault();
        window.setTimeout(scrollToCatalog, 240);
        return;
      }

      // Secondary liquid-metal Play button -> open real verified property with HD video tour
      if (target.closest('.liquid-button--play')) {
        window.setTimeout(openFeaturedPropertyTour, 240);
        return;
      }

      // Card 1 knob ("Pháp lý gốc") -> open Legal & Security view
      if (target.closest('.knob--about, .card--about')) {
        window.setTimeout(function () { triggerParentNav('security'); }, 180);
        return;
      }

      // Card 2 ("Biệt thự sân vườn") -> filter Biệt thự & scroll to catalog
      if (target.closest('.card--stove')) {
        window.setTimeout(function () {
          const propSelect = document.getElementById('filterPropType');
          if (propSelect) {
            propSelect.value = 'Biệt thự';
            document.getElementById('btnRunSearch')?.click();
          }
          scrollToCatalog();
        }, 180);
        return;
      }

      // Floating Specular Dock quick actions (preserving Sylva's native pollen burst!)
      const dockHit = target.closest('[data-bds-action]');
      if (dockHit) {
        const action = dockHit.dataset.bdsAction;
        window.setTimeout(function () {
          if (action === 'agent') {
            triggerParentNav('agent');
          } else if (action === 'buy') {
            triggerParentNav('buy');
            scrollToCatalog();
          } else if (action === 'rent') {
            triggerParentNav('rent');
            scrollToCatalog();
          } else if (action === 'all') {
            triggerParentNav('explore');
            document.getElementById('btnResetFilters')?.click();
            scrollToCatalog();
          }
        }, 220);
      }
    });
  }

  function mountSylvaHero(container) {
    if (!container) return null;

    let frame = container.querySelector('iframe.landing-page-frame__iframe');
    if (!frame) {
      frame = document.createElement('iframe');
      frame.className = 'landing-page-frame__iframe';
      frame.title = SYLVA_TITLE;
      frame.setAttribute('sandbox', FRAME_SANDBOX);
      frame.loading = 'eager';
      frame.src = SYLVA_SOURCE_URL;
      container.appendChild(frame);
    }

    activeFrame = frame;

    function triggerFrameLayoutRecalc() {
      try {
        if (frame.contentWindow) {
          frame.contentWindow.dispatchEvent(new frame.contentWindow.Event('resize'));
        }
      } catch (_) {
        // Ignore if frame not ready
      }
    }

    function onFrameReady() {
      applyPageCustomization(frame, BDS_TASTE_CSS, BDS_THEME_FONTS);
      hydrateBdsTasteContent(frame);
      bindHostActions(frame);
      if (typeof cachedLiveTotal === 'number') {
        updateHeroCountInFrame(frame, cachedLiveTotal);
      }
      // Recalculate dock spring widths & WebGL2 liquid-metal bounds for Vietnamese labels + loaded web fonts
      triggerFrameLayoutRecalc();
      try {
        if (frame.contentDocument && frame.contentDocument.fonts && frame.contentDocument.fonts.ready) {
          frame.contentDocument.fonts.ready.then(triggerFrameLayoutRecalc);
        }
      } catch (_) {
        // Ignore
      }
      container.dataset.state = 'ready';
    }

    frame.addEventListener('load', onFrameReady);

    try {
      if (frame.contentDocument && frame.contentDocument.readyState === 'complete' && frame.contentDocument.getElementById('hero')) {
        onFrameReady();
      }
    } catch (_) {
      // Wait for load event
    }

    return { frame: frame };
  }

  window.ThreeUI = window.ThreeUI || {};
  window.ThreeUI.SylvaHero = {
    variant: 'living-green',
    sourceUrl: SYLVA_SOURCE_URL,
    title: SYLVA_TITLE,
    recipe: SYLVA_TYPOGRAPHY,
    mount: mountSylvaHero,
    setLiveCount: function (total) {
      cachedLiveTotal = Number(total);
      if (activeFrame) updateHeroCountInFrame(activeFrame, cachedLiveTotal);
    }
  };

  function init() {
    const hosts = document.querySelectorAll('[data-threeui-component="SylvaHero"]');
    hosts.forEach(function (host) {
      mountSylvaHero(host);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
