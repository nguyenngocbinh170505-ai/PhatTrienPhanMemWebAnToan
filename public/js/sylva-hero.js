/* ============================================================================
   ThreeUI <SylvaHero /> (Living Green — exact authored source mount)
   Ported directly from:
     - src/shaders/landing-pages/LandingPages.tsx
     - src/shaders/landing-pages/pageTypography.ts
     - src/shaders/landing-pages/pageRecipes.ts (SYLVA_TYPOGRAPHY)
   Canonical document: /landing-pages/inner-green-3d.html
   ============================================================================ */
(function () {
  'use strict';

  const FRAME_SANDBOX = 'allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts';
  const SYLVA_SOURCE_URL = '/landing-pages/inner-green-3d.html';
  const SYLVA_TITLE = 'Sylva — Into the living world';
  const STYLE_ID = 'threeui-page-customizer';
  const FONT_ID = 'threeui-page-fonts';
  const FONT_WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];

  function n(value) { return Number(value.toFixed(3)); }
  function px(value) { return `${n(value)}px`; }
  function unit(value) { return `calc(${n(value)} * var(--u))`; }

  const SYLVA_TYPOGRAPHY = {
    headingFonts: [
      { value: 'lexend', label: 'Lexend', stack: "'Lexend', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
      { value: 'instrument-serif', label: 'Instrument Serif', stack: '"Instrument Serif", Georgia, serif', google: 'Instrument+Serif' },
      { value: 'newsreader', label: 'Newsreader', stack: '"Newsreader", Georgia, serif', google: 'Newsreader:wght@200..700' },
      { value: 'geist', label: 'Geist', stack: '"Geist", system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif', google: 'Geist:wght@100..900' }
    ],
    bodyFonts: [
      { value: 'lexend', label: 'Lexend', stack: "'Lexend', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
      { value: 'geist', label: 'Geist', stack: '"Geist", system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif', google: 'Geist:wght@100..900' },
      { value: 'newsreader', label: 'Newsreader', stack: '"Newsreader", Georgia, serif', google: 'Newsreader:wght@200..700' },
      { value: 'instrument-serif', label: 'Instrument Serif', stack: '"Instrument Serif", Georgia, serif', google: 'Instrument+Serif' }
    ],
    headingWeights: ['300', '400', '500', '600'],
    headingWeight: '400',
    bodyWeights: ['200', '300', '400', '500'],
    bodyWeight: '300',
    primaryColor: '#4a4d44',
    headingSize: [52, 82, 114],
    bodySize: [14, 19.5, 28],
    headingLetterSpacing: [-0.06, -0.025, 0.08],
    css: function (type) {
      return `
html, body { background: ${type.retone('#383b34')}; }
.hero {
  background:
    radial-gradient(64% 52% at 27% 84%, rgba(232,238,222,.085) 0%, rgba(232,238,222,0) 72%),
    radial-gradient(70% 60% at 92% 8%, rgba(24,28,20,.10) 0%, rgba(24,28,20,0) 68%),
    ${type.primary};
}
body { font-family: ${type.body}; font-weight: ${type.bodyWeight}; }
.headline, .card h2, .ghost {
  font-family: ${type.heading};
  font-weight: ${type.headingWeight};
}
.headline {
  font-size: ${unit(type.headingSize)};
  line-height: ${unit(type.headingSize * 84 / 82)};
  letter-spacing: ${type.headingLetterSpacing}em;
}
.card h2 {
  font-size: ${unit(type.headingSize * 38 / 82)};
  line-height: ${unit(type.headingSize * 43 / 82)};
}
.lede {
  font-size: ${unit(type.bodySize)};
  line-height: ${unit(type.bodySize * 29 / 19.5)};
  font-weight: ${type.bodyWeight};
}
.stat dt, .stat dd, .card .label, .dock-item, .scroll { font-family: ${type.body}; }
@media (max-width: 900px) {
  .headline {
    font-size: ${unit(type.headingSize * 62 / 82)};
    line-height: ${unit(type.headingSize * 66 / 82)};
  }
  .card--about h2, .card--stove h2 { font-size: ${unit(type.headingSize * 32 / 82)}; }
  .lede { font-size: ${px(type.bodySize)}; }
}
`;
    }
  };

  function hexToHsl(hex) {
    const clean = String(hex || '').replace('#', '').trim();
    const parts = [0, 2, 4].map(function (i) { return Number.parseInt(clean.slice(i, i + 2), 16) / 255; });
    const r = parts[0], g = parts[1], b = parts[2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return [0, 0, l];
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
  }

  function hslToHex(h, s, l) {
    const hue = ((h % 360) + 360) % 360;
    const sat = Math.max(0, Math.min(1, s));
    const lig = Math.max(0, Math.min(1, l));
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
    const m = lig - c / 2;
    const rgb = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + rgb.map(function (v) { return Math.round((v + m) * 255).toString(16).padStart(2, '0'); }).join('');
  }

  function buildCustomization(recipe, props) {
    if (!props || Object.keys(props).length === 0) return null;
    const headingOption = recipe.headingFonts.find(function (f) { return f.value === props.headingFont; }) || recipe.headingFonts[0];
    const bodyOption = recipe.bodyFonts.find(function (f) { return f.value === props.bodyFont; }) || recipe.bodyFonts[0];
    const primary = /^#[0-9a-f]{6}$/i.test(String(props.primaryColor || '')) ? props.primaryColor : recipe.primaryColor;
    const baseHsl = hexToHsl(recipe.primaryColor);
    const nextHsl = hexToHsl(primary);
    const retone = function (hex) {
      const hsl = hexToHsl(hex);
      return hslToHex(hsl[0] + (nextHsl[0] - baseHsl[0]), hsl[1] + (nextHsl[1] - baseHsl[1]), hsl[2] + (nextHsl[2] - baseHsl[2]));
    };
    const fonts = [];
    if (headingOption.google) fonts.push(headingOption.google);
    if (bodyOption.google && fonts.indexOf(bodyOption.google) === -1) fonts.push(bodyOption.google);
    return {
      fonts: fonts,
      css: recipe.css({
        heading: headingOption.stack,
        body: bodyOption.stack,
        headingWeight: FONT_WEIGHTS.indexOf(props.headingWeight) !== -1 ? props.headingWeight : recipe.headingWeight,
        bodyWeight: FONT_WEIGHTS.indexOf(props.bodyWeight) !== -1 ? props.bodyWeight : recipe.bodyWeight,
        primary: primary,
        retone: retone,
        headingSize: typeof props.headingSize === 'number' ? props.headingSize : recipe.headingSize[1],
        bodySize: typeof props.bodySize === 'number' ? props.bodySize : recipe.bodySize[1],
        headingLetterSpacing: typeof props.headingLetterSpacing === 'number' ? props.headingLetterSpacing : recipe.headingLetterSpacing[1]
      })
    };
  }

  function applyPageCustomization(frame, customization) {
    if (!frame || !customization) return;
    let doc;
    try { doc = frame.contentDocument; } catch (_) { return; }
    if (!doc || !doc.head) return;

    const existingFonts = doc.getElementById(FONT_ID);
    if (customization.fonts && customization.fonts.length > 0) {
      const href = 'https://fonts.googleapis.com/css2?' + customization.fonts.map(function (f) { return 'family=' + f; }).join('&') + '&display=swap';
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
    if (style.textContent !== customization.css) {
      style.textContent = customization.css;
    }
  }

  function bindHostScrollBridge(frame) {
    let doc;
    try { doc = frame.contentDocument; } catch (_) { return; }
    if (!doc || doc.__sylvaHostBridgeBound) return;
    doc.__sylvaHostBridgeBound = true;

    doc.addEventListener('click', function (event) {
      const target = event.target && event.target.closest
        ? event.target.closest('.liquid-button--explore, .scroll, .dock-item--enter')
        : null;
      if (!target) return;

      if (target.classList.contains('scroll')) {
        event.preventDefault();
      }

      // Let Sylva's native liquid-metal ripple or pollen burst animate before scrolling to the catalog
      window.setTimeout(function () {
        const catalog = document.getElementById('catalogAnchor');
        if (catalog) {
          catalog.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 260);
    });
  }

  function mountSylvaHero(container, props) {
    if (!container) return null;
    const customization = buildCustomization(SYLVA_TYPOGRAPHY, props);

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

    function onFrameReady() {
      applyPageCustomization(frame, customization);
      bindHostScrollBridge(frame);
      container.dataset.state = 'ready';
    }

    frame.addEventListener('load', onFrameReady);

    // If the iframe already finished loading before this script executed
    try {
      if (frame.contentDocument && frame.contentDocument.readyState === 'complete' && frame.contentDocument.getElementById('hero')) {
        onFrameReady();
      }
    } catch (_) {
      // Same-origin not yet ready; load listener will handle it
    }

    return {
      frame: frame,
      update: function (nextProps) {
        applyPageCustomization(frame, buildCustomization(SYLVA_TYPOGRAPHY, nextProps));
      }
    };
  }

  window.ThreeUI = window.ThreeUI || {};
  window.ThreeUI.SylvaHero = {
    variant: 'living-green',
    sourceUrl: SYLVA_SOURCE_URL,
    title: SYLVA_TITLE,
    recipe: SYLVA_TYPOGRAPHY,
    mount: mountSylvaHero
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
