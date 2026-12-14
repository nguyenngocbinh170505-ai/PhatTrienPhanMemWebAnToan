/* ============================================================================
   BĐS An Toàn — Cinema Editorial Reveal Motion Engine
   - Composite-only GPU animations (clip-path, transform, opacity)
   - One entrance per container, organic tapering stagger (never metronome)
   - Never blocks interaction; disconnects per-node after reveal
   - Respects prefers-reduced-motion: reduce
   ============================================================================ */
(function () {
  'use strict';

  const prefersReduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let observer = null;

  function revealImmediately(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-lux]').forEach((el) => {
      el.classList.add('is-visible');
    });
  }

  function ensureObserver() {
    if (observer || prefersReduced || typeof IntersectionObserver === 'undefined') return observer;
    observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    );
    return observer;
  }

  function observe(root) {
    const scope = root || document;
    const nodes = scope.querySelectorAll('[data-lux]:not(.is-visible)');
    if (!nodes.length) return;

    if (prefersReduced || typeof IntersectionObserver === 'undefined') {
      revealImmediately(scope);
      return;
    }

    const obs = ensureObserver();
    const vh = window.innerHeight || 900;
    nodes.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < vh * 0.94 && rect.bottom > 0) {
        requestAnimationFrame(() => el.classList.add('is-visible'));
      } else {
        obs.observe(el);
      }
    });
  }

  function initHeaderElevation() {
    const nav = document.getElementById('navbar');
    if (!nav) return;
    let ticked = false;
    function sync() {
      ticked = false;
      nav.classList.toggle('is-scrolled', window.scrollY > 24);
    }
    window.addEventListener(
      'scroll',
      () => {
        if (ticked) return;
        ticked = true;
        requestAnimationFrame(sync);
      },
      { passive: true }
    );
    sync();
  }

  function boot() {
    initHeaderElevation();
    if (!prefersReduced) {
      document.documentElement.classList.add('js-lux-ready');
    }
    observe(document);
  }

  window.LuxuryMotion = {
    observe,
    revealImmediately
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
