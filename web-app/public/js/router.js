/* ============================================================================
   BĐS An Toàn — Clean URL SPA Router (History API + Legacy Hash Bridge)
   Maps:
     /                    -> home
     /mua-ban             -> catalog (tx: 'buy')
     /cho-thue            -> catalog (tx: 'rent')
     /danh-muc            -> catalog (tx: '')
     /bat-dong-san/:id    -> detail  (id)
     /dang-tin            -> agent
     /phap-ly             -> security
     /dang-nhap           -> auth (mode: 'login')
     /dang-ky             -> auth (mode: 'register')
     /admin               -> admin (RBAC admin:panel guarded, lazy-loaded)
   ============================================================================ */
'use strict';

window.AppRouter = (function () {
  const PAGE_TITLES = {
    home: 'HTB LAND — Nhà đất sổ đỏ gốc, xem trực tiếp với chính chủ',
    buy: 'Mua bán nhà đất đã đối chiếu sổ đỏ · HTB LAND',
    rent: 'Nhà đất cho thuê chính chủ · HTB LAND',
    catalog: 'Danh mục bất động sản đã xác thực · HTB LAND',
    detail: 'Hồ sơ chi tiết bất động sản · HTB LAND',
    agent: 'Kênh đăng tin & hồ sơ sổ đỏ · HTB LAND',
    map: 'Bản đồ tìm theo bán kính · HTB LAND',
    insights: 'Cẩm nang thị trường, Dự án & Phong thủy · HTB LAND',
    security: 'Pháp lý & Bảo vệ dữ liệu cá nhân · HTB LAND',
    auth: 'Đăng nhập & Xác thực tài khoản · HTB LAND',
    forgot: 'Quên mật khẩu · HTB LAND',
    reset: 'Đặt lại mật khẩu · HTB LAND',
    admin: 'Trung tâm Quản trị & Giám sát SOC · HTB LAND'
  };

  let onRouteChange = null;
  let currentRoute = null;

  function parseLocation(urlInput) {
    const u = urlInput
      ? new URL(urlInput, window.location.origin)
      : new URL(window.location.href);

    // Legacy hash compatibility (#login, #register, #explore, #buy, #rent, #agent, #security)
    const hash = (u.hash || '').toLowerCase();
    if (u.pathname === '/' && hash) {
      if (hash === '#login') return { page: 'auth', mode: 'login', path: '/dang-nhap', query: {}, replace: true };
      if (hash === '#register') return { page: 'auth', mode: 'register', path: '/dang-ky', query: {}, replace: true };
      if (hash === '#forgot' || hash === '#recovery') return { page: 'auth', mode: 'forgot', path: '/quen-mat-khau', query: {}, replace: true };
      if (hash === '#reset') return { page: 'auth', mode: 'reset', path: '/reset-password', query: {}, replace: true };
      if (hash === '#buy') return { page: 'catalog', tx: 'buy', path: '/mua-ban', query: {}, replace: true };
      if (hash === '#rent') return { page: 'catalog', tx: 'rent', path: '/cho-thue', query: {}, replace: true };
      if (hash === '#agent') return { page: 'agent', path: '/dang-tin', query: {}, replace: true };
      if (hash === '#map') return { page: 'map', path: '/ban-do', query: {}, replace: true };
      if (hash === '#insights') return { page: 'insights', path: '/cam-nang', query: {}, replace: true };
      if (hash === '#security') return { page: 'security', path: '/phap-ly', query: {}, replace: true };
      if (hash === '#admin') return { page: 'admin', path: '/admin', query: {}, replace: true };
    }

    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    const query = Object.fromEntries(u.searchParams.entries());

    if (pathname === '/' || pathname === '/trang-chu') {
      return { page: 'home', path: '/', query };
    }
    if (pathname === '/mua-ban') {
      return { page: 'catalog', tx: 'buy', path: pathname + u.search, query };
    }
    if (pathname === '/cho-thue') {
      return { page: 'catalog', tx: 'rent', path: pathname + u.search, query };
    }
    if (pathname === '/danh-muc') {
      return { page: 'catalog', tx: query.tx || '', path: pathname + u.search, query };
    }
    const detailMatch = /^\/bat-dong-san\/(\d+)$/.exec(pathname);
    if (detailMatch) {
      return { page: 'detail', id: Number(detailMatch[1]), path: pathname, query };
    }
    if (pathname === '/dang-tin') {
      return { page: 'agent', path: '/dang-tin', query };
    }
    if (pathname === '/ban-do') {
      return { page: 'map', path: '/ban-do', query };
    }
    if (pathname === '/cam-nang') {
      return { page: 'insights', path: '/cam-nang', query };
    }
    if (pathname === '/phap-ly') {
      return { page: 'security', path: '/phap-ly', query };
    }
    if (pathname === '/dang-nhap') {
      return { page: 'auth', mode: 'login', path: '/dang-nhap', query };
    }
    if (pathname === '/dang-ky') {
      return { page: 'auth', mode: 'register', path: '/dang-ky', query };
    }
    if (pathname === '/quen-mat-khau' || pathname === '/forgot-password') {
      return { page: 'auth', mode: 'forgot', path: '/quen-mat-khau', query };
    }
    if (pathname === '/reset-password' || pathname === '/dat-lai-mat-khau') {
      return { page: 'auth', mode: 'reset', path: pathname + u.search, query };
    }
    if (pathname === '/admin') {
      return { page: 'admin', path: '/admin', query };
    }

    return { page: 'home', path: '/', query: {}, replace: true };
  }

  function updateTitle(route) {
    if (route.page === 'auth') {
      document.title = route.mode === 'register'
        ? 'Đăng ký tài khoản xác thực · HTB LAND'
        : route.mode === 'forgot'
          ? PAGE_TITLES.forgot
          : route.mode === 'reset'
            ? PAGE_TITLES.reset
            : PAGE_TITLES.auth;
    } else if (route.page === 'catalog') {
      document.title = route.tx === 'buy'
        ? PAGE_TITLES.buy
        : route.tx === 'rent'
          ? PAGE_TITLES.rent
          : PAGE_TITLES.catalog;
    } else {
      document.title = PAGE_TITLES[route.page] || PAGE_TITLES.home;
    }
  }

  function dispatch(route, opts = {}) {
    currentRoute = route;
    updateTitle(route);
    if (typeof onRouteChange === 'function') {
      onRouteChange(route, opts);
    }
  }

  function navigate(targetPath, opts = {}) {
    const route = parseLocation(targetPath);
    const desired = route.path || '/';
    const currentFull = window.location.pathname + window.location.search;
    if (opts.replace || route.replace) {
      window.history.replaceState({ page: route.page }, '', desired);
    } else if (currentFull !== desired) {
      window.history.pushState({ page: route.page }, '', desired);
    }
    dispatch(route, opts);
  }

  function init(handler) {
    onRouteChange = handler;
    window.addEventListener('popstate', () => {
      const route = parseLocation();
      dispatch(route, { fromPopState: true });
    });
    const initial = parseLocation();
    if (initial.replace) {
      window.history.replaceState({ page: initial.page }, '', initial.path);
    }
    dispatch(initial, { initial: true });
  }

  function getCurrent() {
    return currentRoute || parseLocation();
  }

  return { init, navigate, parseLocation, getCurrent };
})();
