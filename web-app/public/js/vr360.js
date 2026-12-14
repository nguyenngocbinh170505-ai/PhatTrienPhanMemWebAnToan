'use strict';

// True WebGL Spherical Equirectangular 360° Real Estate VR Tour Viewer
// Zero external dependencies, strict CSP compliant, with multi-room teleport, smooth inertia, zoom & fullscreen.
window.VR360Viewer = (function () {
  let rafId = null;
  let gl = null;
  let program = null;
  let texture = null;
  let currentCanvas = null;
  let currentWrapper = null;

  let yaw = 0;
  let pitch = 0;
  let targetYaw = 0;
  let targetPitch = 0;
  let fov = 72;
  let targetFov = 72;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let autoSpin = true;
  let imageLoaded = false;
  let cleanupFns = [];

  const ROOM_SCENES = {
    'luxury-living': [
      { id: 'luxury-living', label: '🛋 Phòng khách chính', src: '/images/vr360/luxury-living.jpg' },
      { id: 'rooftop-balcony', label: '🌆 Ban công Panorama', src: '/images/vr360/rooftop-balcony.jpg' },
      { id: 'nordic-apt', label: '🛏 Phòng ngủ Master', src: '/images/vr360/nordic-apt.jpg' },
      { id: 'modern-bath', label: '🛁 Phòng tắm hiện đại', src: '/images/vr360/modern-bath.jpg' }
    ],
    'villa-garden': [
      { id: 'villa-garden', label: '🏊 Hồ bơi & Biệt thự', src: '/images/vr360/villa-garden.jpg' },
      { id: 'garden-terrace', label: '🌿 Sân vườn nhiệt đới', src: '/images/vr360/garden-terrace.jpg' },
      { id: 'luxury-living', label: '🛋 Phòng khách Lounge', src: '/images/vr360/luxury-living.jpg' },
      { id: 'modern-bath', label: '🛁 Phòng tắm Master', src: '/images/vr360/modern-bath.jpg' }
    ],
    'modern-office': [
      { id: 'modern-office', label: '🏢 Sảnh & Không gian chính', src: '/images/vr360/modern-office.jpg' },
      { id: 'rooftop-balcony', label: '🌆 Sân thượng & Mặt tiền', src: '/images/vr360/rooftop-balcony.jpg' },
      { id: 'luxury-living', label: '🛋 Khu tiếp khách VIP', src: '/images/vr360/luxury-living.jpg' }
    ],
    'nordic-apt': [
      { id: 'nordic-apt', label: '🛏 Phòng chính Bắc Âu', src: '/images/vr360/nordic-apt.jpg' },
      { id: 'luxury-living', label: '🛋 Không gian sinh hoạt', src: '/images/vr360/luxury-living.jpg' },
      { id: 'modern-bath', label: '🛁 Phòng tắm hiện đại', src: '/images/vr360/modern-bath.jpg' },
      { id: 'rooftop-balcony', label: '🌆 Tầm nhìn ban công', src: '/images/vr360/rooftop-balcony.jpg' }
    ],
    'coastal-view': [
      { id: 'coastal-view', label: '🌊 Ban công hướng biển', src: '/images/vr360/coastal-view.jpg' },
      { id: 'seaview-suite', label: '🛏 Phòng Suite view biển', src: '/images/vr360/seaview-suite.jpg' },
      { id: 'villa-garden', label: '🏊 Hồ bơi nghỉ dưỡng', src: '/images/vr360/villa-garden.jpg' },
      { id: 'rooftop-balcony', label: '🌅 Sân thượng đón gió', src: '/images/vr360/rooftop-balcony.jpg' }
    ]
  };

  const VERT_SRC = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const FRAG_SRC = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform float uYaw;
    uniform float uPitch;
    uniform float uFov;
    uniform float uAspect;

    const float PI = 3.14159265359;

    void main() {
      float halfFov = radians(uFov * 0.5);
      float tanHalf = tan(halfFov);

      // Ray in camera space
      vec3 ray = normalize(vec3(vUv.x * uAspect * tanHalf, vUv.y * tanHalf, 1.0));

      // Pitch rotation around X
      float cp = cos(uPitch);
      float sp = sin(uPitch);
      vec3 rPitch = vec3(ray.x, ray.y * cp - ray.z * sp, ray.y * sp + ray.z * cp);

      // Yaw rotation around Y
      float cy = cos(uYaw);
      float sy = sin(uYaw);
      vec3 dir = vec3(rPitch.x * cy + rPitch.z * sy, rPitch.y, -rPitch.x * sy + rPitch.z * cy);

      float lon = atan(dir.x, dir.z);
      float lat = asin(clamp(dir.y, -1.0, 1.0));

      float u = lon / (2.0 * PI) + 0.5;
      float v = 0.5 - lat / PI;

      gl_FragColor = texture2D(uTex, vec2(u, v));
    }
  `;

  function compileShader(context, type, src) {
    const sh = context.createShader(type);
    context.shaderSource(sh, src);
    context.compileShader(sh);
    if (!context.getShaderParameter(sh, context.COMPILE_STATUS)) {
      console.error('[VR360] Shader error:', context.getShaderInfoLog(sh));
      return null;
    }
    return sh;
  }

  function initWebGL(canvas) {
    const ctx = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: false }) ||
                canvas.getContext('experimental-webgl');
    if (!ctx) return null;

    const vs = compileShader(ctx, ctx.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(ctx, ctx.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return null;

    const prog = ctx.createProgram();
    ctx.attachShader(prog, vs);
    ctx.attachShader(prog, fs);
    ctx.linkProgram(prog);
    if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) return null;

    ctx.useProgram(prog);

    const buf = ctx.createBuffer();
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), ctx.STATIC_DRAW);

    const loc = ctx.getAttribLocation(prog, 'aPos');
    ctx.enableVertexAttribArray(loc);
    ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0);

    const tex = ctx.createTexture();
    ctx.bindTexture(ctx.TEXTURE_2D, tex);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.REPEAT);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR);

    gl = ctx;
    program = prog;
    texture = tex;
    return ctx;
  }

  function loadPanoramaImage(src, statusEl) {
    imageLoaded = false;
    if (statusEl) {
      statusEl.textContent = 'Đang tải ảnh toàn cảnh 360° HD...';
      statusEl.classList.remove('hidden');
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!gl || !texture) return;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      imageLoaded = true;
      if (statusEl) statusEl.classList.add('hidden');
    };
    img.onerror = () => {
      if (statusEl) statusEl.textContent = 'Không thể tải ảnh 360°.';
    };
    img.src = src;
  }

  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    for (const fn of cleanupFns) fn();
    cleanupFns = [];
    gl = null;
    program = null;
    texture = null;
    currentCanvas = null;
    currentWrapper = null;
  }

  function degToCompass(deg) {
    const dirs = ['B', 'ĐB', 'Đ', 'ĐN', 'N', 'TN', 'T', 'TB'];
    return dirs[Math.round(deg / 45) % 8];
  }

  function mount(wrapperId, themeName = 'luxury-living') {
    stop();
    const wrapper = document.getElementById(wrapperId);
    if (!wrapper) return;
    currentWrapper = wrapper;

    const scenes = ROOM_SCENES[themeName] || ROOM_SCENES['luxury-living'];
    yaw = 0; targetYaw = 0;
    pitch = -0.04; targetPitch = -0.04;
    fov = 72; targetFov = 72;
    autoSpin = true;

    wrapper.innerHTML = `
      <div class="vr-shell" id="vrShellBox">
        <canvas id="vrWebglCanvas" class="vr-canvas"></canvas>
        <div class="vr-loading" id="vrLoadingBadge">Đang tải ảnh toàn cảnh 360° HD...</div>
        <div class="vr-hud-top">
          <div class="vr-compass-pill" id="vrCompassHud">🌐 VR 360° THỰC TẾ • 0° B</div>
          <div class="vr-ctrl-group">
            <button type="button" class="vr-btn" id="vrBtnAuto" title="Tự động xoay 360°">⏸ Tự xoay</button>
            <button type="button" class="vr-btn" id="vrBtnZoomIn" title="Phóng to">＋</button>
            <button type="button" class="vr-btn" id="vrBtnZoomOut" title="Thu nhỏ">－</button>
            <button type="button" class="vr-btn" id="vrBtnFullscreen" title="Xem toàn màn hình">⛶</button>
          </div>
        </div>
        <div class="vr-rooms-bar" id="vrRoomsBar">
          ${scenes.map((s, i) => `
            <button type="button" class="vr-room-pill ${i === 0 ? 'active' : ''}" data-vr-src="${s.src}">
              ${s.label}
            </button>
          `).join('')}
        </div>
        <div class="vr-hint">Kéo chuột mọi hướng để quan sát 360° • Cuộn để phóng to/thu nhỏ</div>
      </div>
    `;

    const canvas = document.getElementById('vrWebglCanvas');
    const shell = document.getElementById('vrShellBox');
    const loadingEl = document.getElementById('vrLoadingBadge');
    const compassEl = document.getElementById('vrCompassHud');
    const btnAuto = document.getElementById('vrBtnAuto');
    currentCanvas = canvas;

    const ctx = initWebGL(canvas);
    if (!ctx) {
      loadingEl.textContent = 'Trình duyệt không hỗ trợ WebGL 360°.';
      return;
    }

    loadPanoramaImage(scenes[0].src, loadingEl);

    // Room switchers
    const roomsBar = document.getElementById('vrRoomsBar');
    roomsBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.vr-room-pill');
      if (!btn) return;
      roomsBar.querySelectorAll('.vr-room-pill').forEach((b) => b.classList.toggle('active', b === btn));
      loadPanoramaImage(btn.dataset.vrSrc, loadingEl);
    });

    // Controls
    btnAuto.onclick = () => {
      autoSpin = !autoSpin;
      btnAuto.textContent = autoSpin ? '⏸ Tự xoay' : '▶ Tự xoay';
    };
    document.getElementById('vrBtnZoomIn').onclick = () => { targetFov = Math.max(40, targetFov - 10); };
    document.getElementById('vrBtnZoomOut').onclick = () => { targetFov = Math.min(95, targetFov + 10); };
    document.getElementById('vrBtnFullscreen').onclick = () => {
      if (!document.fullscreenElement) shell.requestFullscreen?.();
      else document.exitFullscreen?.();
    };

    // Mouse & Touch interactive look-around
    const onDown = (x, y) => {
      dragging = true;
      autoSpin = false;
      btnAuto.textContent = '▶ Tự xoay';
      lastX = x;
      lastY = y;
    };
    const onMove = (x, y) => {
      if (!dragging) return;
      const dx = x - lastX;
      const dy = y - lastY;
      targetYaw -= dx * 0.0052;
      targetPitch = Math.max(-1.28, Math.min(1.28, targetPitch + dy * 0.0046));
      lastX = x;
      lastY = y;
    };
    const onUp = () => { dragging = false; };

    const handleMouseDown = (e) => onDown(e.clientX, e.clientY);
    const handleMouseMove = (e) => onMove(e.clientX, e.clientY);
    const handleMouseUp = () => onUp();
    const handleWheel = (e) => {
      e.preventDefault();
      targetFov = Math.max(40, Math.min(95, targetFov + e.deltaY * 0.04));
    };
    const handleTouchStart = (e) => { if (e.touches[0]) onDown(e.touches[0].clientX, e.touches[0].clientY); };
    const handleTouchMove = (e) => { if (e.touches[0]) onMove(e.touches[0].clientX, e.touches[0].clientY); };

    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('touchstart', handleTouchStart, { passive: true });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: true });
    canvas.addEventListener('touchend', handleMouseUp);

    cleanupFns.push(() => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    });

    const uYawLoc = gl.getUniformLocation(program, 'uYaw');
    const uPitchLoc = gl.getUniformLocation(program, 'uPitch');
    const uFovLoc = gl.getUniformLocation(program, 'uFov');
    const uAspectLoc = gl.getUniformLocation(program, 'uAspect');

    function renderLoop() {
      if (!document.getElementById('vrWebglCanvas') || !gl) {
        stop();
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(300, Math.floor(canvas.clientWidth * dpr));
      const ch = Math.max(200, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
        gl.viewport(0, 0, cw, ch);
      }

      if (autoSpin && !dragging) targetYaw += 0.0022;

      // Smooth exponential damping (inertia)
      yaw += (targetYaw - yaw) * 0.14;
      pitch += (targetPitch - pitch) * 0.14;
      fov += (targetFov - fov) * 0.14;

      if (imageLoaded) {
        gl.uniform1f(uYawLoc, yaw);
        gl.uniform1f(uPitchLoc, pitch);
        gl.uniform1f(uFovLoc, fov);
        gl.uniform1f(uAspectLoc, cw / ch);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      const deg = Math.round((((yaw * 180) / Math.PI) % 360 + 360) % 360);
      if (compassEl) {
        compassEl.textContent = `🌐 VR 360° THỰC TẾ • ${deg}° ${degToCompass(deg)}`;
      }

      rafId = requestAnimationFrame(renderLoop);
    }

    renderLoop();
  }

  return { mount, stop };
})();
