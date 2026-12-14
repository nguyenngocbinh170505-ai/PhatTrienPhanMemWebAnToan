/* ============================================================================
   Page 9: Market News, Major Projects & Feng Shui Tool (/cam-nang)
   Owner: web-app/public/js/pages/insights.page.js
   Responsibilities:
     - Renders Market & Legal News Grid + Read Article Modal (/api/news/:id)
     - Renders Verified Major Projects Review Cards
     - Renders Interactive Vietnamese Feng Shui Calculator (window.FengShuiTool)
   ============================================================================ */
'use strict';

window.InsightsPage = (function () {
  const { esc, fmtDate, openModal, showToast, apiFetch } = window.SafeLandAPI;
  let bound = false;
  let activeSubtab = 'news';

  function switchSubtab(tab) {
    activeSubtab = tab || 'news';
    document.querySelectorAll('[data-insights-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.insightsTab === activeSubtab);
    });
    ['news', 'projects', 'fengshui'].forEach((t) => {
      document.getElementById(`subtab-${t}`)?.classList.toggle('active', t === activeSubtab);
    });
  }

  async function openNewsModal(id) {
    try {
      const data = await apiFetch(`/api/news/${id}`);
      const n = data.item;
      openModal(`
        <div class="modal-wide">
          <span class="tag tag-slate">${esc(n.category)}</span>
          <h2 style="margin:10px 0 6px;padding-right:34px">${esc(n.title)}</h2>
          <div class="muted" style="margin-bottom:14px;font-size:0.85rem">Tác giả: ${esc(n.author)} · ${fmtDate(n.published_at)} · 👁 ${n.views} lượt xem</div>
          <img src="${esc(n.cover_image)}" alt="" style="width:100%;max-height:280px;object-fit:cover;border-radius:6px;margin-bottom:16px" />
          <p style="font-weight:600;line-height:1.65">${esc(n.summary)}</p>
          <div style="white-space:pre-line;line-height:1.8;color:var(--text-body)">${esc(n.content)}</div>
        </div>
      `);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderGrids() {
    const meta = window.SafeLandState.meta || {};
    const news = meta.news || [];
    const projects = meta.projects || [];
    const newsGrid = document.getElementById('newsGrid');
    const projGrid = document.getElementById('projectsGrid');

    if (newsGrid) {
      newsGrid.innerHTML = news.length ? news.map((n) => `
        <article class="news-card">
          <img src="${esc(n.cover_image)}" alt="${esc(n.title)}" loading="lazy" />
          <div class="news-card-body">
            <div><span class="tag tag-slate">${esc(n.category)}</span> <span class="muted" style="margin-left:6px;font-size:0.8rem">👁 ${n.views}</span></div>
            <h3 style="margin:0;font-size:1.12rem;font-weight:500">${esc(n.title)}</h3>
            <p class="muted" style="margin:0;font-size:0.9rem;line-height:1.55">${esc(n.summary)}</p>
            <button type="button" class="btn btn-outline btn-sm" style="margin-top:auto;align-self:flex-start" data-action="read-news" data-id="${n.id}">Đọc chi tiết →</button>
          </div>
        </article>
      `).join('') : '<div class="card">Chưa có bài viết nào.</div>';
    }

    if (projGrid) {
      projGrid.innerHTML = projects.length ? projects.map((pr) => `
        <article class="news-card">
          <img src="${esc(pr.cover_image)}" alt="${esc(pr.name)}" loading="lazy" />
          <div class="news-card-body">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <span class="chip-emerald">★ ${pr.rating}/5.0</span>
              <span class="tag tag-slate">${esc(pr.status)}</span>
            </div>
            <h3 style="margin:0;font-size:1.15rem;font-weight:500">${esc(pr.name)}</h3>
            <div class="muted" style="font-size:0.86rem">Chủ đầu tư: <strong>${esc(pr.developer)}</strong> · ${esc(pr.district)}, ${esc(pr.province)}</div>
            <div style="font-weight:600;color:var(--accent)">Giá tham khảo: ${esc(pr.price_range)}</div>
            <div class="muted" style="font-size:0.84rem">Quy mô: ${esc(pr.scale)}</div>
            <p style="margin:4px 0 0;font-size:0.9rem;line-height:1.6">${esc(pr.review_summary)}</p>
          </div>
        </article>
      `).join('') : '<div class="card">Chưa có dữ liệu dự án.</div>';
    }

    if (window.FengShuiTool && typeof window.FengShuiTool.render === 'function') {
      window.FengShuiTool.render();
    }
  }

  function bindOnce() {
    if (bound) return;
    bound = true;

    const root = document.getElementById('page-insights');
    if (root) {
      root.addEventListener('click', (e) => {
        const tabBtn = e.target.closest('[data-insights-tab]');
        if (tabBtn) {
          switchSubtab(tabBtn.dataset.insightsTab);
          return;
        }
        const readBtn = e.target.closest('[data-action="read-news"]');
        if (readBtn) {
          openNewsModal(Number(readBtn.dataset.id));
        }
      });
    }

    document.getElementById('btnCalcFengShui')?.addEventListener('click', () => {
      if (window.FengShuiTool) window.FengShuiTool.render();
    });
    ['fsBirthYear', 'fsGender', 'fsBuildYear', 'fsHouseDir'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        if (window.FengShuiTool) window.FengShuiTool.render();
      });
    });
  }

  async function mount(route = {}) {
    bindOnce();
    if (!(window.SafeLandState.meta.news || []).length) {
      try {
        window.SafeLandState.meta = await apiFetch('/api/meta');
      } catch (err) {
        showToast(`Không thể tải dữ liệu cẩm nang: ${err.message}`, 'error');
      }
    }
    const desiredTab = route.query?.tab;
    if (desiredTab && ['news', 'projects', 'fengshui'].includes(desiredTab)) {
      switchSubtab(desiredTab);
    }
    renderGrids();
  }

  return { mount, switchSubtab };
})();
