'use strict';

window.AssistantWidget = (function () {
  const { esc, showToast, apiFetch } = window.SafeLandAPI;

  let isOpen = false;
  let isSending = false;
  let history = [];
  let agentsList = [];
  let lastHandoverTarget = null;

  function formatSafeMarkdown(rawText) {
    // 100% XSS-safe: escape HTML entities first, then apply lightweight bold/italic/linebreaks
    let safe = esc(rawText || '');
    safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    safe = safe.replace(/\n/g, '<br/>');
    return safe;
  }

  function init() {
    renderWidgetShell();
    bindWidgetEvents();
    loadAssistantStatus();
  }

  async function loadAssistantStatus() {
    try {
      const data = await apiFetch('/api/assistant/status');
      agentsList = data.agents || [];
      const badgeEl = document.getElementById('aiModeSub');
      if (badgeEl) {
        badgeEl.textContent = data.ai_mode === 'gemini-cloud'
          ? '● AI Gemini trực tuyến 24/7'
          : data.ai_mode === 'openai-cloud'
            ? '● AI GPT trực tuyến 24/7'
            : '● Trực tuyến 24/7 • AI & Kết nối Môi giới';
      }
    } catch {}
  }

  function renderWidgetShell() {
    const host = document.createElement('div');
    host.id = 'htbAssistantRoot';
    host.className = 'ai-widget-root';
    host.innerHTML = `
      <!-- Welcome Nudge Bubble -->
      <div class="ai-nudge" id="aiNudgeBubble">
        <button type="button" class="ai-nudge-close" id="aiNudgeClose" aria-label="Đóng gợi ý">✕</button>
        <div class="ai-nudge-text" id="aiNudgeTrigger">
          <strong>👋 Xin chào! Mình là Trợ lý tư vấn</strong>
          <span>Hỏi mình bất cứ điều gì về nhà đất, vay vốn, phong thủy hoặc gặp người bán ngay!</span>
        </div>
      </div>

      <!-- Expandable Chat Window -->
      <section class="ai-panel hidden" id="aiChatPanel" aria-label="Trợ lý tư vấn BĐS An Toàn">
        <header class="ai-header">
          <div class="ai-header-brand">
            <div class="ai-avatar">
              <svg viewBox="0 0 32 32" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M16 3l2.6 6.4L25 12l-6.4 2.6L16 21l-2.6-6.4L7 12l6.4-2.6L16 3z" stroke-linejoin="round"/>
                <circle cx="24" cy="23" r="3"/>
              </svg>
              <span class="ai-online-dot"></span>
            </div>
            <div>
              <div class="ai-title">Trợ lý tư vấn</div>
              <div class="ai-subtitle" id="aiModeSub">● Trực tuyến 24/7 • AI &amp; Kết nối Môi giới</div>
            </div>
          </div>
          <div class="ai-header-actions">
            <button type="button" class="ai-hdr-btn ai-hdr-connect" data-ai-action="open-handover" title="Kết nối trực tiếp với Môi giới / Người rao bán">🤝 Gặp Môi giới</button>
            <button type="button" class="ai-hdr-icon" data-ai-action="reset-chat" title="Làm mới cuộc trò chuyện">↻</button>
            <button type="button" class="ai-hdr-icon" data-ai-action="toggle-panel" title="Thu gọn">✕</button>
          </div>
        </header>

        <!-- Quick Prompt Chips -->
        <div class="ai-chips-bar">
          <button type="button" class="ai-chip" data-ai-prompt="Tìm căn hộ dưới 10 tỷ sổ đỏ">🏠 Căn hộ &lt; 10 tỷ</button>
          <button type="button" class="ai-chip" data-ai-prompt="Gợi ý biệt thự có hồ bơi sang trọng">🌴 Biệt thự hồ bơi</button>
          <button type="button" class="ai-chip" data-ai-prompt="Tìm căn hộ cho thuê dưới 25 triệu/tháng">🔑 Thuê nhà &lt; 25tr</button>
          <button type="button" class="ai-chip" data-ai-prompt="Nam sinh năm 1995 hợp hướng nhà nào?">☯ Phong thủy</button>
          <button type="button" class="ai-chip" data-ai-prompt="Tư vấn tính lãi vay ngân hàng mua nhà">🏦 Vay ngân hàng</button>
          <button type="button" class="ai-chip" data-ai-prompt="Thuế phí sang tên sổ đỏ và kinh nghiệm đặt cọc an toàn">📜 Pháp lý</button>
          <button type="button" class="ai-chip" data-ai-action="open-handover">🤝 Gặp người bán</button>
        </div>

        <!-- Messages Stream -->
        <div class="ai-messages" id="aiMessagesBox"></div>

        <!-- Input Bar -->
        <form class="ai-input-bar" id="aiInputForm">
          <input type="text" id="aiInputField" placeholder="Hỏi bất cứ điều gì hoặc tìm BĐS, gặp người bán..." autocomplete="off" maxlength="600" />
          <button type="submit" class="ai-send-btn" id="aiSendBtn" aria-label="Gửi tin nhắn">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M22 2L11 13" stroke-linecap="round"/>
              <path d="M22 2L15 22l-4-9-9-4 20-7z" stroke-linejoin="round"/>
            </svg>
          </button>
        </form>
      </section>

      <!-- Floating Launcher Button -->
      <button type="button" class="ai-fab" id="aiFabBtn" aria-label="Mở Trợ lý tư vấn">
        <span class="ai-fab-ring"></span>
        <span class="ai-fab-icon">
          <svg viewBox="0 0 32 32" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="M6 8a4 4 0 014-4h12a4 4 0 014 4v10a4 4 0 01-4 4h-7l-5 5v-5H10a4 4 0 01-4-4V8z" stroke-linejoin="round"/>
            <path d="M16 9l1.3 3.2L20.5 13.5l-3.2 1.3L16 18l-1.3-3.2-3.2-1.3 3.2-1.3L16 9z" stroke-linejoin="round"/>
          </svg>
        </span>
        <span class="ai-fab-label">Trợ lý tư vấn</span>
        <span class="ai-fab-dot"></span>
      </button>
    `;
    document.body.appendChild(host);
    appendWelcomeMessage();
  }

  function appendWelcomeMessage() {
    const box = document.getElementById('aiMessagesBox');
    if (!box) return;
    history = [];
    box.innerHTML = `
      <div class="ai-msg ai-msg-bot">
        <div class="ai-bubble">
          Xin chào! Mình là <strong>Trợ lý tư vấn BĐS An Toàn</strong> ✨<br/>
          Bạn có thể hỏi mình <strong>bất cứ điều gì</strong>: tìm nhà đất theo ngân sách, xem phong thủy tuổi, tính trả góp ngân hàng, thủ tục sổ đỏ — hoặc bấm <strong>🤝 Gặp Môi giới</strong> để gặp trực tiếp người rao bán nhé!
        </div>
      </div>
    `;
  }

  function scrollBottom() {
    const box = document.getElementById('aiMessagesBox');
    if (box) box.scrollTop = box.scrollHeight;
  }

  function appendUserBubble(text) {
    const box = document.getElementById('aiMessagesBox');
    if (!box) return;
    const div = document.createElement('div');
    div.className = 'ai-msg ai-msg-user';
    div.innerHTML = `<div class="ai-bubble">${esc(text)}</div>`;
    box.appendChild(div);
    scrollBottom();
  }

  function showTyping() {
    const box = document.getElementById('aiMessagesBox');
    if (!box) return null;
    const div = document.createElement('div');
    div.className = 'ai-msg ai-msg-bot';
    div.id = 'aiTypingRow';
    div.innerHTML = `
      <div class="ai-bubble ai-typing">
        <span></span><span></span><span></span>
      </div>
    `;
    box.appendChild(div);
    scrollBottom();
    return div;
  }

  function renderPropertyCardsHtml(cards) {
    if (!Array.isArray(cards) || !cards.length) return '';
    return `
      <div class="ai-prop-list">
        ${cards.map((p) => `
          <div class="ai-prop-card">
            <img src="${esc(p.image)}" alt="${esc(p.title)}" class="ai-prop-img" />
            <div class="ai-prop-info">
              <div class="ai-prop-top">
                <span class="ai-prop-code">${esc(p.code)}</span>
                <strong class="ai-prop-price">${esc(p.price_formatted)}</strong>
              </div>
              <div class="ai-prop-title">${esc(p.title)}</div>
              <div class="ai-prop-meta">📐 ${p.area}m² • 📍 ${esc(p.district)}, ${esc(p.province)}</div>
              <div class="ai-prop-seller">
                👤 ${esc(p.seller_name)} ${p.seller_ekyc === 'verified' ? '<span class="verified-tick">✓</span>' : ''}
              </div>
              <div class="ai-prop-btns">
                <button type="button" class="btn btn-outline btn-sm" data-ai-action="view-prop" data-id="${p.id}">👁 Xem chi tiết</button>
                <button type="button" class="btn btn-accent btn-sm" data-ai-action="connect-prop"
                  data-id="${p.id}"
                  data-code="${esc(p.code)}"
                  data-title="${esc(p.title)}"
                  data-seller-id="${p.seller_id}"
                  data-seller-name="${esc(p.seller_name)}"
                  data-seller-phone="${esc(p.seller_phone || '')}">🤝 Gặp người bán</button>
              </div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderHandoverFormCard(target) {
    const user = window.SafeLandState.user;
    const props = window.SafeLandState.properties || [];
    const targetPropId = target?.id || (props[0]?.id || '');
    const sellerLabel = target
      ? `${target.seller_name} (${target.code} — ${target.title.slice(0, 38)}...)`
      : (agentsList[0] ? `${agentsList[0].full_name} — Chuyên viên tư vấn` : 'Chuyên viên Môi giới BĐS An Toàn');

    return `
      <div class="ai-handover-card">
        <div class="ai-handover-hdr">
          <strong>🤝 Kết nối trực tiếp Môi giới / Người rao bán</strong>
          <div style="font-size:0.77rem;color:var(--muted);margin-top:2px">Phụ trách: <strong>${esc(sellerLabel)}</strong></div>
        </div>
        <form class="ai-handover-form" data-prop-id="${esc(String(targetPropId))}" data-seller-id="${esc(String(target?.seller_id || ''))}">
          <select name="lead_type" style="padding:7px 10px;font-size:0.8rem">
            <option value="inquiry">💬 Nhờ người bán / môi giới tư vấn ngay</option>
            <option value="appointment">📅 Đặt lịch hẹn đi xem thực tế</option>
          </select>
          <input name="customer_name" required placeholder="Họ và tên của bạn *" value="${esc(user?.full_name || '')}" style="padding:7px 10px;font-size:0.82rem" />
          <input name="customer_phone" required placeholder="Số điện thoại liên hệ (10 số) *" value="${esc(user?.phone || '')}" style="padding:7px 10px;font-size:0.82rem" />
          <input name="note" placeholder="Nội dung cần hỏi người bán (giá, sổ đỏ, lịch xem...)" value="${esc(target ? `Tôi muốn trao đổi trực tiếp về mã tin ${target.code}` : 'Tôi cần chuyên viên môi giới tư vấn chọn BĐS phù hợp')}" style="padding:7px 10px;font-size:0.82rem" />
          <div style="display:flex;gap:6px;margin-top:2px">
            <button type="submit" class="btn btn-primary btn-sm" style="flex:1">🚀 Kết nối &amp; Báo chuông Môi giới</button>
            ${target?.seller_phone ? `<button type="button" class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(target.seller_phone)}" data-name="${esc(target.seller_name)}">📞 Gọi</button>` : ''}
          </div>
        </form>
      </div>
    `;
  }

  function appendBotResponse({ reply, recommendations, show_handover, handover_target }) {
    const box = document.getElementById('aiMessagesBox');
    if (!box) return;
    if (handover_target) lastHandoverTarget = handover_target;

    const div = document.createElement('div');
    div.className = 'ai-msg ai-msg-bot';
    div.innerHTML = `
      <div class="ai-bubble">
        <div>${formatSafeMarkdown(reply)}</div>
        ${renderPropertyCardsHtml(recommendations)}
        ${show_handover ? renderHandoverFormCard(handover_target || lastHandoverTarget) : `
          <div class="ai-inline-actions">
            <button type="button" class="ai-mini-link" data-ai-action="open-handover">🤝 Kết nối gặp Môi giới / Người bán</button>
          </div>
        `}
      </div>
    `;
    box.appendChild(div);
    scrollBottom();
  }

  function appendStandaloneHandover(target = null) {
    const box = document.getElementById('aiMessagesBox');
    if (!box) return;
    const chosen = target || getActiveContextTarget() || lastHandoverTarget;
    const div = document.createElement('div');
    div.className = 'ai-msg ai-msg-bot';
    div.innerHTML = `
      <div class="ai-bubble">
        <div>Điền nhanh thông tin dưới đây, mình sẽ <strong>bắn thông báo chuông 🔔 tức thì</strong> tới người rao bán / môi giới phụ trách và mở kênh trao đổi trực tiếp cho bạn:</div>
        ${renderHandoverFormCard(chosen)}
      </div>
    `;
    box.appendChild(div);
    scrollBottom();
  }

  function getActiveContextTarget() {
    const activeProp = window.SafeLandState.currentDetailProperty;
    if (activeProp) {
      return {
        id: activeProp.id,
        code: activeProp.code,
        title: activeProp.title,
        seller_id: activeProp.seller_id,
        seller_name: activeProp.seller_name,
        seller_phone: ''
      };
    }
    const activeId = window.SafeLandState.currentDetailPropertyId;
    if (!activeId) return null;
    const p = (window.SafeLandState.properties || []).find((x) => x.id === activeId);
    if (!p) return null;
    return {
      id: p.id,
      code: p.code,
      title: p.title,
      seller_id: p.seller_id,
      seller_name: p.seller_name,
      seller_phone: ''
    };
  }

  async function sendMessage(text) {
    const cleaned = String(text || '').trim();
    if (!cleaned || isSending) return;
    isSending = true;

    if (!isOpen) togglePanel(true);
    const prevHistory = history.slice(-6);
    appendUserBubble(cleaned);
    history.push({ role: 'user', text: cleaned });

    const typingEl = showTyping();
    try {
      const res = await apiFetch('/api/assistant/chat', {
        method: 'POST',
        body: {
          message: cleaned,
          history: prevHistory,
          context_property_id: window.SafeLandState.currentDetailPropertyId || null
        }
      });
      if (typingEl) typingEl.remove();
      history.push({ role: 'assistant', text: res.reply });
      appendBotResponse(res);
    } catch (err) {
      if (typingEl) typingEl.remove();
      appendBotResponse({
        reply: `Xin lỗi, hiện tại kết nối đang bận (${err.message}). Bạn vẫn có thể bấm **🤝 Kết nối gặp Môi giới** bên dưới để trao đổi trực tiếp nhé!`,
        recommendations: [],
        show_handover: false
      });
    } finally {
      isSending = false;
    }
  }

  function togglePanel(forceState = null) {
    isOpen = forceState !== null ? forceState : !isOpen;
    const panel = document.getElementById('aiChatPanel');
    const nudge = document.getElementById('aiNudgeBubble');
    const fab = document.getElementById('aiFabBtn');
    if (panel) panel.classList.toggle('hidden', !isOpen);
    if (fab) fab.classList.toggle('ai-fab-active', isOpen);
    if (isOpen && nudge) nudge.classList.add('hidden');
    if (isOpen) {
      setTimeout(() => document.getElementById('aiInputField')?.focus(), 120);
      scrollBottom();
    }
  }

  function bindWidgetEvents() {
    const root = document.getElementById('htbAssistantRoot');
    if (!root) return;

    document.getElementById('aiFabBtn').onclick = () => togglePanel();
    document.getElementById('aiNudgeTrigger').onclick = () => togglePanel(true);
    document.getElementById('aiNudgeClose').onclick = (e) => {
      e.stopPropagation();
      document.getElementById('aiNudgeBubble')?.classList.add('hidden');
    };

    document.getElementById('aiInputForm').onsubmit = (e) => {
      e.preventDefault();
      const inp = document.getElementById('aiInputField');
      const val = inp.value;
      inp.value = '';
      sendMessage(val);
    };

    root.addEventListener('click', (e) => {
      const promptBtn = e.target.closest('[data-ai-prompt]');
      if (promptBtn) {
        sendMessage(promptBtn.dataset.aiPrompt);
        return;
      }

      const actBtn = e.target.closest('[data-ai-action]');
      if (!actBtn) return;
      const act = actBtn.dataset.aiAction;

      if (act === 'toggle-panel') {
        togglePanel(false);
      } else if (act === 'reset-chat') {
        appendWelcomeMessage();
      } else if (act === 'open-handover') {
        if (!isOpen) togglePanel(true);
        appendStandaloneHandover();
      } else if (act === 'view-prop') {
        const propId = Number(actBtn.dataset.id);
        window.AppRouter.navigate(`/bat-dong-san/${propId}`);
      } else if (act === 'connect-prop') {
        appendStandaloneHandover({
          id: Number(actBtn.dataset.id),
          code: actBtn.dataset.code,
          title: actBtn.dataset.title,
          seller_id: Number(actBtn.dataset.sellerId),
          seller_name: actBtn.dataset.sellerName,
          seller_phone: actBtn.dataset.sellerPhone
        });
      } else if (act === 'open-live-lead-chat') {
        const leadId = Number(actBtn.dataset.leadId);
        window.AppController.openLeadChat(leadId);
      }
    });

    root.addEventListener('submit', async (e) => {
      const form = e.target.closest('.ai-handover-form');
      if (!form) return;
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form).entries());
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Đang kết nối...'; }

      try {
        const res = await apiFetch('/api/assistant/connect-agent', {
          method: 'POST',
          body: {
            property_id: form.dataset.propId ? Number(form.dataset.propId) : undefined,
            seller_id: form.dataset.sellerId ? Number(form.dataset.sellerId) : undefined,
            lead_type: fd.lead_type,
            customer_name: fd.customer_name,
            customer_phone: fd.customer_phone,
            note: fd.note
          }
        });

        showToast(res.message, 'success');
        if (window.AppController && typeof window.AppController.syncNotifications === 'function') {
          window.AppController.syncNotifications();
        }

        const box = document.getElementById('aiMessagesBox');
        const confirmDiv = document.createElement('div');
        confirmDiv.className = 'ai-msg ai-msg-bot';
        confirmDiv.innerHTML = `
          <div class="ai-bubble" style="border-left:3px solid var(--accent)">
            <strong>✅ Đã kết nối tới ${esc(res.seller_name)}!</strong><br/>
            <span style="font-size:0.82rem">Mã BĐS: <strong>${esc(res.property_code)}</strong> — Người bán đã nhận thông báo chuông 🔔.</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
              ${res.can_open_live_chat
                ? `<button type="button" class="btn btn-primary btn-sm" data-ai-action="open-live-lead-chat" data-lead-id="${res.lead_id}">💬 Mở phòng chat 2 chiều ngay</button>`
                : `<button type="button" class="btn btn-primary btn-sm" id="aiLoginForChatBtn">🔐 Đăng nhập để chat 2 chiều</button>`}
              <button type="button" class="btn btn-outline btn-sm" data-action="call-phone" data-phone="${esc(res.seller_phone)}" data-name="${esc(res.seller_name)}">📞 Gọi ${esc(res.seller_phone)}</button>
            </div>
          </div>
        `;
        box.appendChild(confirmDiv);
        const loginBtn = confirmDiv.querySelector('#aiLoginForChatBtn');
        if (loginBtn) loginBtn.onclick = () => window.AppController.openAuthView('', 'login');
        scrollBottom();
        form.closest('.ai-handover-card')?.remove();
      } catch (err) {
        showToast(err.message, 'error');
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '🚀 Kết nối & Báo chuông Môi giới'; }
      }
    });
  }

  return { init, togglePanel, sendMessage };
})();
