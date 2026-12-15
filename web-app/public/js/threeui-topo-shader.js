'use strict';

/**
 * ThreeUI Community TopoField WebGL GLSL Shader
 * Adapted from MengTo/threeui (MIT License: src/shaders/neuform-isolated/sources/topo-field.html)
 * Tuned to BĐS An Toàn oxblood-grey architectural palette (#161615 obsidian + #821318 oxblood ridge)
 * Zero external dependencies — CSP 'self' compliant, IntersectionObserver-gated, reduced-motion safe.
 */
window.ThreeUITopoShader = (function () {
  function init() {
    const canvas = document.getElementById('topoShaderCanvas');
    const band = canvas ? canvas.closest('.process-band') : null;
    const toggleBtn = document.getElementById('btnToggleTopoShader');
    if (!canvas || !band) return;

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'low-power'
    });
    if (!gl) {
      if (toggleBtn) toggleBtn.classList.add('hidden');
      return;
    }

    const vsSource = `
      attribute vec2 a_position;
      void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);
      }
    `;

    const fsSource = `
      precision highp float;
      uniform vec2 u_resolution;
      uniform float u_time;
      uniform float u_dpr;
      uniform vec2 u_mouse;

      vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

      float snoise(vec2 v) {
        const vec4 C = vec4(
          0.211324865405187,
          0.366025403784439,
          -0.577350269189626,
          0.024390243902439
        );
        vec2 i  = floor(v + dot(v, C.yy));
        vec2 x0 = v - i + dot(i, C.xx);
        vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
        vec4 x12 = x0.xyxy + C.xxzz;
        x12.xy -= i1;
        i = mod(i, 289.0);
        vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
        vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
        m = m * m;
        m = m * m;
        vec3 x = 2.0 * fract(p * C.www) - 1.0;
        vec3 h = abs(x) - 0.5;
        vec3 ox = floor(x + 0.5);
        vec3 a0 = x - ox;
        m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
        vec3 g;
        g.x  = a0.x  * x0.x  + h.x  * x0.y;
        g.yz = a0.yz * x12.xz + h.yz * x12.yw;
        return 130.0 * dot(m, g);
      }

      void main() {
        vec2 uv = gl_FragCoord.xy / u_resolution.xy;
        vec2 st = uv;
        st.x *= u_resolution.x / u_resolution.y;

        // Subtle 3D perspective tilt for cadastral terrain depth
        float persp = 1.0 + (1.0 - uv.y) * 0.24;
        vec2 pSt = (st - vec2(0.5 * u_resolution.x / u_resolution.y, 0.5)) * persp;
        vec2 pointerOffset = (u_mouse - 0.5) * vec2(0.28, 0.18);

        // 1px architectural survey grid
        float gridSize = 48.0 * u_dpr;
        vec2 gridSt = (gl_FragCoord.xy + pointerOffset * 28.0 * u_dpr) / gridSize;
        vec2 gridFract = fract(gridSt);
        float lineThickness = 1.0 / gridSize;
        float gridLines = step(1.0 - lineThickness, gridFract.x) + step(1.0 - lineThickness, gridFract.y);
        gridLines = clamp(gridLines, 0.0, 1.0) * 0.075;

        // Multi-octave topographic elevation contours (ThreeUI TopoField)
        vec2 drift = vec2(u_time * 0.014, u_time * 0.020);
        float h1 = snoise(pSt * 1.35 + drift + pointerOffset * 0.45);
        float h2 = snoise(pSt * 2.65 - drift * 0.65) * 0.32;
        float elevation = (h1 + h2) * 0.5 + 0.5;

        float numBands = 11.0;
        float bandVal = elevation * numBands;
        float tri = abs(fract(bandVal) - 0.5) * 2.0;
        float topoLines = smoothstep(0.032, 0.0, tri);

        // Major index contour every 3rd elevation band
        float majorBand = abs(fract(elevation * (numBands / 3.0)) - 0.5) * 2.0;
        float majorLines = smoothstep(0.026, 0.0, majorBand);

        // Pointer-proximal 3D oxblood ridge highlight
        vec2 aspectMouse = vec2(u_mouse.x * (u_resolution.x / u_resolution.y), u_mouse.y);
        float distMouse = length(st - aspectMouse);
        float ridgeGlow = smoothstep(0.68, 0.0, distMouse);

        // Palette: Obsidian #161615 + Mineral Silver + Oxblood #821318
        vec3 baseColor = vec3(0.086, 0.086, 0.082);
        vec3 silverInk = vec3(0.84, 0.84, 0.82);
        vec3 oxblood   = vec3(0.68, 0.14, 0.16);

        vec3 color = baseColor;
        color += silverInk * gridLines;
        color += silverInk * topoLines * 0.22;
        color += mix(silverInk * 0.16, oxblood * 0.72, 0.52 + ridgeGlow * 0.48) * majorLines;
        color += oxblood * ridgeGlow * topoLines * 0.42;

        // Soft top/bottom vignette so editorial typography stays high-contrast
        float edgeFade = smoothstep(0.0, 0.18, uv.y) * smoothstep(1.0, 0.82, uv.y);
        color = mix(baseColor, color, 0.35 + 0.65 * edgeFade);

        gl_FragColor = vec4(color, 1.0);
      }
    `;

    function compile(type, source) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    const vs = compile(gl.VERTEX_SHADER, vsSource);
    const fs = compile(gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return;

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const resLoc = gl.getUniformLocation(program, 'u_resolution');
    const timeLoc = gl.getUniformLocation(program, 'u_time');
    const dprLoc = gl.getUniformLocation(program, 'u_dpr');
    const mouseLoc = gl.getUniformLocation(program, 'u_mouse');

    const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let userPaused = prefersReduced;
    let isVisible = true;
    let rafId = null;
    let elapsed = 0;
    let lastTs = 0;

    let targetX = 0.68;
    let targetY = 0.45;
    let curX = targetX;
    let curY = targetY;

    function syncButtonLabel() {
      if (!toggleBtn) return;
      toggleBtn.setAttribute('aria-pressed', String(userPaused));
      const label = document.getElementById('topoSwitchLabel');
      if (label) {
        label.textContent = userPaused ? 'Nền địa hình 3D: Tắt' : 'Nền địa hình 3D: Bật';
      } else {
        toggleBtn.textContent = userPaused ? 'Chạy nền địa hình 3D' : 'Tạm dừng nền địa hình 3D';
      }
    }

    function resize() {
      const rect = band.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(resLoc, canvas.width, canvas.height);
      gl.uniform1f(dprLoc, dpr);
      drawFrame();
    }

    function drawFrame() {
      gl.uniform1f(timeLoc, elapsed);
      gl.uniform2f(mouseLoc, curX, curY);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function tick(ts) {
      if (!lastTs) lastTs = ts;
      const dt = Math.min((ts - lastTs) * 0.001, 0.05);
      lastTs = ts;

      elapsed += dt;
      curX += (targetX - curX) * 0.06;
      curY += (targetY - curY) * 0.06;
      drawFrame();

      if (!userPaused && isVisible && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    }

    function startLoop() {
      if (userPaused || !isVisible || document.hidden || rafId !== null) return;
      lastTs = 0;
      rafId = requestAnimationFrame(tick);
    }

    function stopLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    band.addEventListener('pointermove', (e) => {
      if (userPaused) return;
      const rect = band.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      targetX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      targetY = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    }, { passive: true });

    if (toggleBtn) {
      syncButtonLabel();
      toggleBtn.addEventListener('click', () => {
        userPaused = !userPaused;
        syncButtonLabel();
        if (userPaused) stopLoop();
        else startLoop();
      });
    }

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
        if (isVisible) startLoop();
        else stopLoop();
      }, { rootMargin: '120px' });
      io.observe(band);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else startLoop();
    });

    if ('ResizeObserver' in window) {
      new ResizeObserver(resize).observe(band);
    } else {
      window.addEventListener('resize', resize);
    }

    resize();
    if (!userPaused) startLoop();
  }

  return { init };
})();

document.addEventListener('DOMContentLoaded', () => {
  window.ThreeUITopoShader.init();
});
