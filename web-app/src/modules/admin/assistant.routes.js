'use strict';

const https = require('node:https');
const { getDb, createNotification } = require('../../config/db');
const { cleanString, isValidPhone, toSafeNumber } = require('../../middlewares/validate.middleware');
const { logAudit } = require('../../utils/logger');

function fmtShortPrice(price, txType) {
  const n = Number(price) || 0;
  if (txType === 'rent') {
    return n >= 1000000 ? `${(n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1)} triệu/tháng` : `${n.toLocaleString('vi-VN')} đ/tháng`;
  }
  if (n >= 1000000000) return `${(n / 1000000000).toFixed(2).replace(/\.00$/, '')} tỷ`;
  return `${Math.round(n / 1000000)} triệu`;
}

function normalizeVi(str) {
  return String(str || '').toLowerCase().trim();
}

// Server-side Feng Shui helper for birth-year advisory
function calcFengShuiQuick(birthYear, isFemale = false) {
  const CAN = ['Canh', 'Tân', 'Nhâm', 'Quý', 'Giáp', 'Ất', 'Bính', 'Đinh', 'Mậu', 'Kỷ'];
  const CHI = ['Thân', 'Dậu', 'Tuất', 'Hợi', 'Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi'];
  const MENH = [
    'Kim (Hải Trung Kim)', 'Hỏa (Lư Trung Hỏa)', 'Mộc (Đại Lâm Mộc)', 'Thổ (Lộ Bàng Thổ)', 'Kim (Kiếm Phong Kim)',
    'Hỏa (Sơn Đầu Hỏa)', 'Thủy (Giản Hạ Thủy)', 'Thổ (Thành Đầu Thổ)', 'Kim (Bạch Lạp Kim)', 'Mộc (Dương Liễu Mộc)',
    'Thủy (Tuyền Trung Thủy)', 'Thổ (Ốc Thượng Thổ)', 'Hỏa (Tích Lịch Hỏa)', 'Mộc (Tùng Bách Mộc)', 'Thủy (Trường Lưu Thủy)',
    'Kim (Sa Trung Kim)', 'Hỏa (Sơn Hạ Hỏa)', 'Mộc (Bình Địa Mộc)', 'Thổ (Bích Thượng Thổ)', 'Kim (Kim Bạch Kim)',
    'Hỏa (Phú Đăng Hỏa)', 'Thủy (Thiên Hà Thủy)', 'Thổ (Đại Trạch Thổ)', 'Kim (Thoa Xuyến Kim)', 'Mộc (Tang Đố Mộc)',
    'Thủy (Đại Khê Thủy)', 'Thổ (Sa Trung Thổ)', 'Hỏa (Thiên Thượng Hỏa)', 'Mộc (Thạch Lựu Mộc)', 'Thủy (Đại Hải Thủy)'
  ];
  const QUAI = {
    1: { name: 'Khảm (Đông Tứ Mệnh)', dirs: ['Đông Nam', 'Đông', 'Nam', 'Bắc'] },
    2: { name: 'Khôn (Tây Tứ Mệnh)', dirs: ['Đông Bắc', 'Tây', 'Tây Bắc', 'Tây Nam'] },
    3: { name: 'Chấn (Đông Tứ Mệnh)', dirs: ['Nam', 'Bắc', 'Đông Nam', 'Đông'] },
    4: { name: 'Tốn (Đông Tứ Mệnh)', dirs: ['Bắc', 'Nam', 'Đông', 'Đông Nam'] },
    6: { name: 'Càn (Tây Tứ Mệnh)', dirs: ['Tây', 'Đông Bắc', 'Tây Nam', 'Tây Bắc'] },
    7: { name: 'Đoài (Tây Tứ Mệnh)', dirs: ['Tây Bắc', 'Tây Nam', 'Đông Bắc', 'Tây'] },
    8: { name: 'Cấn (Tây Tứ Mệnh)', dirs: ['Tây Nam', 'Tây Bắc', 'Tây', 'Đông Bắc'] },
    9: { name: 'Ly (Đông Tứ Mệnh)', dirs: ['Đông', 'Đông Nam', 'Bắc', 'Nam'] }
  };
  const sumDigits = (n) => {
    let s = String(n).split('').reduce((a, c) => a + Number(c), 0);
    while (s > 9) s = String(s).split('').reduce((a, c) => a + Number(c), 0);
    return s;
  };
  const dSum = sumDigits(birthYear);
  let q = birthYear < 2000 ? (!isFemale ? 11 - dSum : 4 + dSum) : (!isFemale ? 10 - dSum : 5 + dSum);
  while (q > 9) q = sumDigits(q);
  if (q <= 0) q = 9;
  if (q === 5) q = !isFemale ? 2 : 8;
  const cycleIdx = ((birthYear - 1924) % 60 + 60) % 60;
  return {
    canChi: `${CAN[birthYear % 10]} ${CHI[birthYear % 12]}`,
    menh: MENH[Math.floor(cycleIdx / 2)],
    quai: QUAI[q].name,
    goodDirs: QUAI[q].dirs
  };
}

function postJsonHttps(urlStr, headers, payload, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = https.request({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method: 'POST',
      family: 4,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        ...headers
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const txt = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`LLM HTTP ${res.statusCode}: ${txt.slice(0, 180)}`));
        }
        try {
          resolve(JSON.parse(txt));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('LLM timeout')); });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function getJsonHttps(urlStr, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.get({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      family: 4
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('GET timeout')); });
    req.on('error', reject);
  });
}

async function fetchLiveWeatherIfAsked(message) {
  const q = normalizeVi(message);
  if (!/(thời tiết|nhiệt độ|trời mưa|nắng không|dự báo)/.test(q)) return null;
  let city = { name: 'Hà Nội', lat: 21.0285, lng: 105.8542 };
  if (/(hồ chí minh|sài gòn|tphcm|hcm|thủ đức)/.test(q)) city = { name: 'TP. Hồ Chí Minh', lat: 10.7769, lng: 106.7009 };
  else if (/(đà nẵng)/.test(q)) city = { name: 'Đà Nẵng', lat: 16.0544, lng: 108.2022 };
  else if (/(đà lạt)/.test(q)) city = { name: 'Đà Lạt', lat: 11.9404, lng: 108.4583 };
  else if (/(nha trang)/.test(q)) city = { name: 'Nha Trang', lat: 12.2388, lng: 109.1967 };
  else if (/(hải phòng)/.test(q)) city = { name: 'Hải Phòng', lat: 20.8449, lng: 106.6881 };

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=Asia%2FHo_Chi_Minh`;
    const data = await getJsonHttps(url, 4000);
    const cur = data?.current;
    if (!cur) return null;
    const code = cur.weather_code;
    const desc = code === 0 ? 'Trời quang đãng'
      : code <= 3 ? 'Có mây rải rác'
      : code <= 48 ? 'Có sương mù nhẹ'
      : code <= 67 ? 'Có mưa rào'
      : code <= 82 ? 'Mưa lớn từng đợt'
      : 'Có giông';
    return `${city.name}: ${desc}, nhiệt độ hiện tại ${cur.temperature_2m}°C (cảm giác như ${cur.apparent_temperature}°C), độ ẩm ${cur.relative_humidity_2m}%, gió ${cur.wind_speed_10m} km/h.`;
  } catch {
    return null;
  }
}

let cachedGeminiModels = { list: null, expiresAt: 0 };

async function discoverGeminiModels(geminiKey) {
  if (cachedGeminiModels.list && cachedGeminiModels.expiresAt > Date.now()) {
    return cachedGeminiModels.list;
  }
  const fallback = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.0-flash'];
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`;
    const data = await getJsonHttps(url, 5000);
    const models = (data?.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((name) => name && !name.includes('embedding') && !name.includes('vision-only') && !name.includes('tts') && !name.includes('image'));

    if (models.length > 0) {
      // Prioritize latest flash models first
      const score = (n) => {
        let s = 0;
        if (n.includes('flash')) s += 50;
        if (n.includes('latest')) s += 20;
        if (n.includes('2.5')) s += 15;
        if (n.includes('3')) s += 25;
        if (n.includes('lite')) s += 5;
        if (n.includes('exp') || n.includes('thinking')) s -= 10;
        return s;
      };
      models.sort((a, b) => score(b) - score(a));
      const picked = models.slice(0, 5);
      cachedGeminiModels = { list: picked, expiresAt: Date.now() + 60 * 60 * 1000 };
      return picked;
    }
  } catch (e) {
    console.warn('[Assistant] Model discovery failed:', e.message);
  }
  return fallback;
}

async function tryCallCloudLLM({ message, history, catalogSummary, contextProp, liveWeather }) {
  const cleanKey = (v) => String(v || '').trim().replace(/^["']|["']$/g, '').trim();
  const geminiKey = cleanKey(process.env.GEMINI_API_KEY);
  const groqKey = cleanKey(process.env.GROQ_API_KEY);
  const openaiKey = cleanKey(process.env.OPENAI_API_KEY);
  if (!geminiKey && !groqKey && !openaiKey) return null;

  const nowVn = new Date().toLocaleString('vi-VN', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
  const sysPrompt = [
    'Bạn là "Trợ lý tư vấn HTB Land" — một trợ lý AI đa năng, thông minh, thân thiện và am hiểu mọi lĩnh vực.',
    `Thời gian hiện tại (Việt Nam): ${nowVn}.`,
    liveWeather ? `Dữ liệu thời tiết thời gian thực vừa cập nhật: ${liveWeather}` : '',
    'Khả năng & Nguyên tắc trả lời:',
    '1. Khách hàng có thể hỏi BẤT CỨ ĐIỀU GÌ (thời tiết, kiến thức chung, toán học, lập trình, học tập, viết lách, dịch thuật, ẩm thực, du lịch, thời sự, đời sống, tài chính, pháp luật, phong thủy, bất động sản...). Hãy trả lời chính xác, tự nhiên, đầy đủ và hữu ích bằng tiếng Việt như một AI thực thụ.',
    '2. Khi câu hỏi KHÔNG liên quan đến bất động sản, hãy trả lời thẳng vào câu hỏi một cách tự nhiên, vui vẻ, KHÔNG ép buộc chèn quảng cáo nhà đất.',
    '3. Khi câu hỏi CÓ liên quan đến tìm mua/thuê nhà đất, đầu tư BĐS, giá nhà, vay mua nhà hoặc xem nhà trên HTB Land: hãy dựa trên danh sách BĐS thực tế dưới đây để tư vấn đúng mã tin, mức giá, vị trí và tên môi giới phụ trách. Nếu khách muốn gặp người bán/môi giới, hướng dẫn khách bấm nút "Kết nối Môi giới" ngay bên dưới.',
    contextProp ? `Ngữ cảnh trang hiện tại: Khách đang mở xem BĐS [${contextProp.code}] ${contextProp.title} — Giá ${fmtShortPrice(contextProp.price, contextProp.transaction_type)}, ${contextProp.area}m² tại ${contextProp.district}, ${contextProp.province} (Người đăng: ${contextProp.seller_name}).` : '',
    'Dữ liệu BĐS thực tế trên HTB Land (chỉ dùng khi khách hỏi về nhà đất):',
    catalogSummary
  ].filter(Boolean).join('\n');

  const recentTurns = Array.isArray(history) ? history.slice(-8) : [];

  if (geminiKey) {
    const contents = [];
    for (const h of recentTurns) {
      if (!h || !h.text) continue;
      const txt = String(h.text).trim().slice(0, 1200);
      if (!txt) continue;
      const role = h.role === 'assistant' ? 'model' : 'user';
      if (contents.length === 0 && role === 'model') continue;
      // Merge consecutive turns of the same role so Gemini strictly alternates user <-> model
      if (contents.length > 0 && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts[0].text += '\n' + txt;
      } else {
        contents.push({ role, parts: [{ text: txt }] });
      }
    }
    if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
      // Avoid duplicate if client already included current message, else merge cleanly
      if (contents[contents.length - 1].parts[0].text !== message) {
        contents[contents.length - 1].parts[0].text += '\n' + message;
      }
    } else {
      contents.push({ role: 'user', parts: [{ text: message }] });
    }

    const geminiModels = await discoverGeminiModels(geminiKey);
    const errors = [];
    for (const modelName of geminiModels) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const data = await postJsonHttps(url, {}, {
          systemInstruction: { parts: [{ text: sysPrompt }] },
          contents,
          generationConfig: { temperature: 0.65, maxOutputTokens: 1024 }
        }, 12000);
        const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
        if (reply) return { reply, engine: modelName };
      } catch (e) {
        errors.push(`${modelName}: ${e.message}`);
      }
    }
    if (errors.length) {
      const msg = errors.join(' | ');
      console.warn('[Assistant] Gemini error:', msg);
      return { llmError: msg };
    }
  }

  if (groqKey) {
    const messages = [{ role: 'system', content: sysPrompt }];
    for (const h of recentTurns) {
      if (!h || !h.text) continue;
      messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.text).slice(0, 1200) });
    }
    messages.push({ role: 'user', content: message });

    const data = await postJsonHttps('https://api.groq.com/openai/v1/chat/completions', {
      Authorization: `Bearer ${groqKey}`
    }, {
      model: 'llama-3.3-70b-versatile',
      messages,
      temperature: 0.65,
      max_tokens: 1024
    }, 12000);
    const reply = data?.choices?.[0]?.message?.content?.trim();
    if (reply) return { reply, engine: 'groq-llama3' };
  }

  if (openaiKey) {
    const messages = [{ role: 'system', content: sysPrompt }];
    for (const h of recentTurns) {
      if (!h || !h.text) continue;
      messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.text).slice(0, 1200) });
    }
    messages.push({ role: 'user', content: message });

    const data = await postJsonHttps('https://api.openai.com/v1/chat/completions', {
      Authorization: `Bearer ${openaiKey}`
    }, {
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages,
      temperature: 0.65,
      max_tokens: 1024
    }, 12000);
    const reply = data?.choices?.[0]?.message?.content?.trim();
    if (reply) return { reply, engine: 'openai-ai' };
  }

  return null;
}

// Parse natural-language Vietnamese criteria and match real properties from SQLite
function analyzeAndMatchProperties(message, allProps, contextProp) {
  const q = normalizeVi(message);
  let txType = null;
  if (/\b(thuê|cho thuê|phòng trọ|thuê nhà|thuê căn)\b/.test(q)) txType = 'rent';
  else if (/\b(mua|bán|đầu tư|sở hữu|sổ đỏ)\b/.test(q) && !/\bthuê\b/.test(q)) txType = 'buy';

  let propType = null;
  if (/(phòng trọ|chung cư mini|ccmn|trọ|gác xép)/.test(q)) propType = 'Phòng trọ / CCMN';
  else if (/(văn phòng|office|sàn văn phòng)/.test(q)) propType = 'Văn phòng';
  else if (/(kho xưởng|nhà xưởng|logistics|kho bãi|kcn)/.test(q)) propType = 'Kho xưởng';
  else if (/(condotel|homestay|farmstay|resort|nghỉ dưỡng)/.test(q)) propType = 'Condotel / Nghỉ dưỡng';
  else if (/(căn hộ|chung cư|duplex|penthouse|sky villa|studio)/.test(q)) propType = 'Căn hộ';
  else if (/(biệt thự|villa|nhà vườn)/.test(q)) propType = 'Biệt thự';
  else if (/(shophouse|mặt bằng|showroom|kinh doanh)/.test(q)) propType = 'Shophouse';
  else if (/(nhà phố|liền kề|nhà mặt tiền|nhà riêng)/.test(q)) propType = 'Nhà phố';
  else if (/(đất nền|lô đất|đất biển|đất thổ cư|\bđất\b)/.test(q)) propType = 'Đất nền';

  const locMap = [
    { kw: ['hà nội', 'hn'], field: 'province', val: 'Hà Nội' },
    { kw: ['hoàn kiếm', 'hồ gươm', 'tràng tiền', 'hàng bài'], field: 'district', val: 'Hoàn Kiếm' },
    { kw: ['đống đa', 'láng hạ'], field: 'district', val: 'Đống Đa' },
    { kw: ['thanh xuân', 'nhân chính', 'ngã tư sở'], field: 'district', val: 'Thanh Xuân' },
    { kw: ['hà đông', 'văn quán'], field: 'district', val: 'Hà Đông' },
    { kw: ['tây hồ', 'hồ tây', 'quảng an'], field: 'district', val: 'Tây Hồ' },
    { kw: ['cầu giấy', 'duy tân'], field: 'district', val: 'Cầu Giấy' },
    { kw: ['long biên', 'việt hưng', 'riverside'], field: 'district', val: 'Long Biên' },
    { kw: ['mỹ đình', 'nam từ liêm'], field: 'district', val: 'Nam Từ Liêm' },
    { kw: ['ba đình', 'liễu giai'], field: 'district', val: 'Ba Đình' },
    { kw: ['gia lâm', 'ocean park'], field: 'district', val: 'Gia Lâm' },
    { kw: ['hồ chí minh', 'tp.hcm', 'tphcm', 'sài gòn', 'hcm'], field: 'province', val: 'TP. Hồ Chí Minh' },
    { kw: ['thảo điền', 'thủ đức', 'an phú'], field: 'district', val: 'TP. Thủ Đức' },
    { kw: ['quận 1', 'bến nghé'], field: 'district', val: 'Quận 1' },
    { kw: ['quận 3'], field: 'district', val: 'Quận 3' },
    { kw: ['quận 4', 'bến vân đồn'], field: 'district', val: 'Quận 4' },
    { kw: ['quận 7', 'phú mỹ hưng'], field: 'district', val: 'Quận 7' },
    { kw: ['phú nhuận'], field: 'district', val: 'Phú Nhuận' },
    { kw: ['gò vấp'], field: 'district', val: 'Gò Vấp' },
    { kw: ['bình thạnh', 'landmark'], field: 'district', val: 'Bình Thạnh' },
    { kw: ['đà nẵng', 'sông hàn', 'mỹ khê', 'sơn trà'], field: 'province', val: 'Đà Nẵng' },
    { kw: ['đà lạt', 'lâm đồng', 'đồi thông'], field: 'province', val: 'Lâm Đồng' },
    { kw: ['nha trang', 'khánh hòa', 'trần phú'], field: 'province', val: 'Khánh Hòa' },
    { kw: ['hải phòng'], field: 'province', val: 'Hải Phòng' },
    { kw: ['bình dương', 'thuận an', 'lái thiêu'], field: 'province', val: 'Bình Dương' },
    { kw: ['hạ long', 'quảng ninh', 'bãi cháy'], field: 'province', val: 'Quảng Ninh' },
    { kw: ['phú quốc', 'kiên giang', 'bãi trường'], field: 'province', val: 'Kiên Giang' },
    { kw: ['sa pa', 'sapa', 'lào cai', 'mường hoa'], field: 'province', val: 'Lào Cai' },
    { kw: ['cần thơ', 'ninh kiều'], field: 'province', val: 'Cần Thơ' },
    { kw: ['bắc ninh', 'từ sơn', 'vsip'], field: 'province', val: 'Bắc Ninh' }
  ];

  let matchedLoc = null;
  for (const l of locMap) {
    if (l.kw.some((k) => q.includes(k))) { matchedLoc = l; break; }
  }

  // Budget extraction (e.g. "dưới 10 tỷ", "5 tỷ", "25 triệu")
  let maxBudget = null;
  let minBudget = null;
  const tyMatch = q.match(/(\d+(?:[.,]\d+)?)\s*tỷ/);
  const trMatch = q.match(/(\d+(?:[.,]\d+)?)\s*(?:triệu|tr\b)/);
  if (tyMatch) {
    const val = parseFloat(tyMatch[1].replace(',', '.')) * 1000000000;
    if (/(trên|từ|hơn)/.test(q) && !/(dưới|tối đa|đổ lại)/.test(q)) minBudget = val * 0.9;
    else if (/(dưới|tối đa|đổ lại|nhỏ hơn)/.test(q)) maxBudget = val;
    else { minBudget = val * 0.65; maxBudget = val * 1.35; }
    if (!txType) txType = 'buy';
  } else if (trMatch) {
    const val = parseFloat(trMatch[1].replace(',', '.')) * 1000000;
    if (/(dưới|tối đa|đổ lại)/.test(q)) maxBudget = val;
    else { maxBudget = val * 1.4; }
    if (!txType && val < 300000000) txType = 'rent';
  }

  // Bedrooms extraction
  let bedrooms = null;
  const bedMatch = q.match(/(\d)\s*(?:pn|phòng ngủ)/);
  if (bedMatch) bedrooms = parseInt(bedMatch[1], 10);

  // Direction extraction
  const dirs = ['Đông Nam', 'Đông Bắc', 'Tây Nam', 'Tây Bắc', 'Đông', 'Tây', 'Nam', 'Bắc'];
  let matchedDir = null;
  for (const d of dirs) {
    if (q.includes(d.toLowerCase())) { matchedDir = d; break; }
  }

  const wantsCheapest = /(rẻ nhất|giá thấp nhất|tiết kiệm|tốt nhất|mềm nhất)/.test(q);
  const wantsLuxury = /(cao cấp|sang trọng|đắt nhất|hạng sang|vip|hồ bơi)/.test(q);
  const hasSearchSignal = Boolean(
    txType || propType || matchedLoc || maxBudget || minBudget || bedrooms || matchedDir ||
    wantsCheapest || wantsLuxury || /(tìm|gợi ý|tư vấn mua|căn nào|bất động sản nào|nhà nào|danh sách)/.test(q)
  );

  let scored = allProps.map((p) => {
    let score = 0;
    if (txType && p.transaction_type === txType) score += 5;
    else if (txType && p.transaction_type !== txType) score -= 6;

    if (propType && p.property_type === propType) score += 6;
    else if (propType && p.property_type !== propType) score -= 4;

    if (matchedLoc) {
      if (p[matchedLoc.field] === matchedLoc.val) score += 8;
      else score -= 5;
    }

    if (maxBudget !== null) {
      if (p.price <= maxBudget) score += 5;
      else score -= 6;
    }
    if (minBudget !== null) {
      if (p.price >= minBudget) score += 3;
      else score -= 3;
    }
    if (bedrooms !== null) {
      if (p.bedrooms === bedrooms) score += 4;
      else if (p.bedrooms >= bedrooms) score += 2;
    }
    if (matchedDir && p.direction === matchedDir) score += 5;
    if (q.includes('hồ bơi') && (p.title + ' ' + p.description).toLowerCase().includes('hồ bơi')) score += 4;
    if (q.includes('biển') && (p.title + ' ' + p.description).toLowerCase().includes('biển')) score += 4;
    if (q.includes('metro') && (p.title + ' ' + p.description).toLowerCase().includes('metro')) score += 4;
    if (p.tier === 'featured') score += 0.6;
    else if (p.tier === 'vip') score += 0.3;

    return { prop: p, score };
  });

  if (wantsCheapest) {
    scored.sort((a, b) => (b.score - a.score) || (a.prop.price - b.prop.price));
  } else if (wantsLuxury) {
    scored.sort((a, b) => (b.score - a.score) || (b.prop.price - a.prop.price));
  } else {
    scored.sort((a, b) => b.score - a.score);
  }

  const recommendations = hasSearchSignal
    ? scored.filter((s) => s.score > 0).slice(0, 3).map((s) => s.prop)
    : [];

  // Fallback if user asked to search but strict combo had 0 >0 matches
  if (hasSearchSignal && recommendations.length === 0) {
    if (contextProp) recommendations.push(contextProp);
    else recommendations.push(...scored.slice(0, 2).map((s) => s.prop));
  }

  return {
    hasSearchSignal,
    criteria: { txType, propType, matchedLoc, maxBudget, minBudget, bedrooms, matchedDir, wantsCheapest, wantsLuxury },
    recommendations
  };
}

function buildBuiltinSmartReply({ message, searchResult, allProps, projects, contextProp }) {
  const q = normalizeVi(message);
  const recs = searchResult.recommendations;

  // 1. Handover / Connect to Agent or Seller intent
  const wantsAgent = /(môi giới|mô giới|người bán|chủ nhà|người rao|gặp trực tiếp|kết nối|gọi điện|liên hệ|đặt lịch|xem nhà|thương lượng)/.test(q);
  if (wantsAgent) {
    const target = contextProp || recs[0] || allProps[0];
    return {
      showHandover: true,
      reply: target
        ? `Mình sẵn sàng kết nối bạn trực tiếp với **${target.seller_name}** (người phụ trách mã tin **${target.code}** — *${target.title}*). Bạn có thể điền tên & số điện thoại vào khung **Kết nối nhanh** ngay bên dưới để gửi yêu cầu và mở phòng chat trực tiếp với người rao bán, hoặc gọi thẳng số **${target.seller_phone}** nhé!`
        : 'Mình đã mở khung **Kết nối trực tiếp với Chuyên viên Môi giới** bên dưới. Bạn chỉ cần để lại Số điện thoại hoặc lời nhắn, môi giới xác thực eKYC của HTB Land sẽ nhận thông báo chuông tức thì và phản hồi ngay!'
    };
  }

  // 2. Feng Shui / Birth Year intent
  const yearMatch = q.match(/\b(19[4-9]\d|20[01]\d)\b/);
  if (/(phong thủy|phong thuỷ|hợp hướng|mệnh|tuổi|xây nhà|làm nhà|bát trạch)/.test(q) && yearMatch) {
    const by = parseInt(yearMatch[1], 10);
    const isFemale = /\b(nữ|chị|cô|bà)\b/.test(q);
    const fs = calcFengShuiQuick(by, isFemale);
    const matchingProps = allProps.filter((p) => fs.goodDirs.includes(p.direction)).slice(0, 3);
    searchResult.recommendations = matchingProps;
    return {
      showHandover: false,
      reply: `Theo phong thủy Bát Trạch cho gia chủ **${isFemale ? 'Nữ' : 'Nam'} sinh năm ${by} (${fs.canChi})**:\n• **Bản mệnh:** ${fs.menh}\n• **Cung mệnh:** ${fs.quai}\n• **4 hướng nhà đại cát:** **${fs.goodDirs.join(', ')}**.\n\nMình chọn ngay ${matchingProps.length} bất động sản trên HTB Land có hướng hợp tuổi của bạn ở bên dưới để bạn tham khảo nhé!`
    };
  }

  // 3. Loan / Financial calculation intent
  if (/(vay|ngân hàng|lãi suất|trả góp|tài chính|vốn)/.test(q)) {
    let capital = null;
    const capMatch = q.match(/(\d+(?:[.,]\d+)?)\s*tỷ/);
    if (capMatch) capital = parseFloat(capMatch[1].replace(',', '.')) * 1000000000;
    const refProp = contextProp || recs[0] || allProps[0];
    const price = capital && /(vốn|có sẵn)/.test(q) ? Math.round(capital / 0.35) : refProp.price;
    const loanAmt = Math.round(price * 0.7);
    const r = 0.072 / 12;
    const n = 240; // 20 years
    const monthly = Math.round((loanAmt * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));

    if (capital && /(vốn|có sẵn)/.test(q)) {
      searchResult.recommendations = allProps.filter((p) => p.transaction_type === 'buy' && p.price <= price * 1.1).slice(0, 3);
    }

    return {
      showHandover: false,
      reply: capital && /(vốn|có sẵn)/.test(q)
        ? `Với nguồn vốn tự có khoảng **${fmtShortPrice(capital, 'buy')}**, nguyên tắc an toàn tài chính là vay tối đa 60–65% giá trị tài sản — tức bạn có thể chọn BĐS tầm giá **${fmtShortPrice(price, 'buy')}**.\n• Với lãi suất ưu đãi ~7.2%/năm trong 20 năm, khoản gốc + lãi hàng tháng ước tính khoảng **${monthly.toLocaleString('vi-VN')} VNĐ/tháng**.\nMình gợi ý các bất động sản phù hợp tầm tài chính này ngay bên dưới nhé!`
        : `Về phương án **vay mua bất động sản** trên HTB Land (tham chiếu mức lãi suất ~7.2%/năm, kỳ hạn 20 năm, vay 70% giá trị căn **${refProp.code} — ${fmtShortPrice(refProp.price, refProp.transaction_type)}**):\n• **Vốn tự có (30%):** ~${fmtShortPrice(refProp.price * 0.3, 'buy')}\n• **Số tiền vay (70%):** ~${fmtShortPrice(loanAmt, 'buy')}\n• **Trả góp ước tính:** **~${monthly.toLocaleString('vi-VN')} VNĐ/tháng**.\nBạn cũng có thể mở chi tiết từng BĐS để kéo thanh trượt tính lãi suất theo ý muốn hoặc bấm **Kết nối Môi giới** để nhận bảng tính ngân hàng chi tiết!`
    };
  }

  // 4. Legal / Red Book / Taxes / Deposit safety intent
  if (/(pháp lý|sổ đỏ|sổ hồng|hợp đồng mua bán|sang tên|thuế|công chứng|đặt cọc|lừa đảo)/.test(q)) {
    return {
      showHandover: false,
      reply: `Mình tóm tắt các lưu ý **pháp lý & giao dịch an toàn** quan trọng nhất:\n• **Sổ đỏ / Sổ hồng:** Giá trị pháp lý cao nhất, sang tên tại Văn phòng Công chứng.\n• **Thuế & phí sang tên tiêu chuẩn:** Thuế TNCN **2%** (thường bên bán chịu) + Lệ phí trước bạ **0.5%** (bên mua chịu) + phí thẩm định hồ sơ ~0.15%.\n• **Nguyên tắc đặt cọc an toàn:** Luôn kiểm tra bản gốc Sổ đỏ/CCCD chính chủ, tra cứu quy hoạch tại quận/huyện, chỉ làm việc với môi giới có huy hiệu **✓ Tích xanh eKYC** trên HTB Land và thanh toán qua ngân hàng có nội dung rõ ràng.`
    };
  }

  // 5. Projects / Urban planning intent
  if (/(dự án|quy hoạch|vinhomes|masterise|sun marina|metro|vành đai)/.test(q)) {
    const pList = projects.slice(0, 3).map((pr) => `• **${pr.name}** (${pr.district}, ${pr.province}): ${pr.price_range} — *${pr.status}* (★ ${pr.rating}/5)`).join('\n');
    return {
      showHandover: false,
      reply: `Hiện trên HTB Land đang theo dõi các **dự án trọng điểm** hưởng lợi lớn từ hạ tầng Metro & Vành đai:\n${pList}\n\nBạn có thể mở mục **Tin tức & Phong thủy → Review Dự án lớn** để xem đánh giá chi tiết, hoặc nhắn mình khu vực bạn muốn đầu tư để mình lọc sản phẩm tốt nhất nhé!`
    };
  }

  // 6. Security / Platform usage / Posting / VIP packages
  if (/(đăng tin|phí vip|nạp tiền|tích xanh|ekyc|bảo mật|2fa|vr 360|bản đồ)/.test(q)) {
    return {
      showHandover: false,
      reply: `Hướng dẫn nhanh trên nền tảng **HTB Land**:\n• **Khách tìm nhà:** Xem thực tế qua **Toàn cảnh VR 360°**, **Video HD**, khoanh vùng bán kính trên **Bản đồ thông minh**, và so sánh tối đa 3 BĐS cạnh nhau.\n• **Người bán / Môi giới:** Đăng ký tài khoản Môi giới (tặng 500.000đ vào ví trải nghiệm), xác thực CCCD để nhận **✓ Tích xanh eKYC**, hỗ trợ gói Tin Thường (0đ), Tin VIP Vàng (450.000đ) và Tin Nổi Bật (950.000đ).\n• **An toàn đa lớp:** Bảo vệ bằng HTTPS/TLS, WAF chống SQLi/XSS, xác thực Email OTP & 2FA TOTP.`
    };
  }

  // 7. Property Search match reply
  if (searchResult.hasSearchSignal && recs.length > 0) {
    const lines = recs.map((p) => `• **[${p.code}] ${p.title}** — **${fmtShortPrice(p.price, p.transaction_type)}** (${p.area}m², ${p.district}, ${p.province})`).join('\n');
    return {
      showHandover: false,
      reply: `Mình tìm thấy **${recs.length} bất động sản phù hợp nhất** với nhu cầu của bạn trên HTB Land:\n${lines}\n\nBạn có thể bấm trực tiếp vào thẻ BĐS bên dưới để xem **VR 360° / Video thực tế**, hoặc bấm **🤝 Kết nối Môi giới** để trao đổi trực tiếp với người rao bán nhé!`
    };
  }

  // 8. Greeting or Open-ended / Anything-else question (Math, Time, General Q&A)
  if (/^(hi|hello|xin chào|chào|alo|ê|bạn ơi|shop ơi)\b/.test(q)) {
    searchResult.recommendations = [];
    return {
      showHandover: false,
      reply: `Xin chào bạn! Mình là **Trợ lý tư vấn AI của HTB Land**.\nBạn có thể hỏi mình **bất cứ chủ đề nào** (tư vấn nhà đất, tài chính vay ngân hàng, phong thủy, pháp lý, tính toán, kiến thức đời sống...) hoặc bấm **🤝 Kết nối Môi giới** để gặp trực tiếp người rao bán nhé!`
    };
  }

  // Safe arithmetic calculator if user asks math expression (e.g. "125 * 48 bằng mấy")
  const mathCandidate = q.replace(/bằng mấy|bằng bao nhiêu|tính giúp|tính|là bao nhiêu|\?|=/g, '').replace(/x/g, '*').replace(/:/g, '/').trim();
  if (/^[\d\s()+*/.,-]+$/.test(mathCandidate) && /[+*/-]/.test(mathCandidate) && /\d/.test(mathCandidate)) {
    try {
      const normalizedExpr = mathCandidate.replace(/,/g, '.');
      const val = Function(`"use strict"; return (${normalizedExpr});`)();
      if (Number.isFinite(val)) {
        searchResult.recommendations = [];
        return {
          showHandover: false,
          reply: `Kết quả phép tính **${mathCandidate}** = **${Number(val.toFixed(6)).toLocaleString('vi-VN')}** nhé!`
        };
      }
    } catch {}
  }

  if (/(mấy giờ|ngày mấy|hôm nay ngày|thứ mấy)/.test(q)) {
    searchResult.recommendations = [];
    const nowStr = new Date().toLocaleString('vi-VN', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
    return {
      showHandover: false,
      reply: `Hiện tại là **${nowStr}** (giờ Việt Nam). Chúc bạn một ngày làm việc thật hiệu quả nhé!`
    };
  }

  if (/(bạn là ai|tên gì|làm được gì|giúp được gì)/.test(q)) {
    searchResult.recommendations = [];
    return {
      showHandover: false,
      reply: `Mình là **Trợ lý tư vấn AI của HTB Land**! Mình có thể giải đáp các câu hỏi đa lĩnh vực của bạn, tra cứu trực tiếp dữ liệu bất động sản đang bán/cho thuê, tính lãi vay, xem phong thủy Bát Trạch và kết nối trực tiếp bạn với người rao bán / chuyên viên môi giới.`
    };
  }

  // Do not force property cards on non-real-estate open questions
  searchResult.recommendations = [];
  const hasCloudKey = Boolean((process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY || '').trim());
  return {
    showHandover: false,
    reply: hasCloudKey
      ? `Xin lỗi bạn, kết nối tới mô hình AI đám mây vừa bị gián đoạn tạm thời hoặc chạm giới hạn lượt gọi/phút của gói miễn phí. Bạn thử gửi lại câu hỏi sau vài giây (hoặc kiểm tra lại mã khóa \`GEMINI_API_KEY\` trên máy chủ không chứa khoảng trắng thừa) nhé!`
      : `Mình đã ghi nhận câu hỏi *"${message.slice(0, 100)}"* của bạn! Hiện tại máy chủ chưa gắn khóa **GEMINI_API_KEY** nên mình đang chạy ở chế độ **AI chuyên ngành Bất động sản nội bộ**.`
  };
}

function hydrateMiniCard(p) {
  let img = '/images/properties/duplex-hotay.jpg';
  try {
    const arr = JSON.parse(p.images_json || '[]');
    if (arr[0]) img = arr[0];
  } catch {}
  return {
    id: p.id,
    code: p.code,
    title: p.title,
    price_formatted: fmtShortPrice(p.price, p.transaction_type),
    transaction_type: p.transaction_type,
    property_type: p.property_type,
    area: p.area,
    bedrooms: p.bedrooms,
    direction: p.direction,
    district: p.district,
    province: p.province,
    legal_status: p.legal_status,
    image: img,
    seller_id: p.seller_id,
    seller_name: p.seller_name,
    seller_phone: p.seller_phone,
    seller_ekyc: p.seller_ekyc
  };
}

function registerAssistantRoutes(app) {
  // Status endpoint so frontend knows assistant capabilities & available verified agents
  app.get('/api/assistant/status', (req, res) => {
    const db = getDb();
    const agents = db.prepare(`
      SELECT u.id, u.full_name, u.phone, u.email, u.ekyc_status,
             COUNT(p.id) AS listings_count
      FROM users u
      LEFT JOIN properties p ON p.seller_id = u.id AND p.moderation_status = 'approved'
      WHERE u.role = 'agent' AND u.is_active = 1
      GROUP BY u.id
      ORDER BY CASE WHEN u.ekyc_status = 'verified' THEN 0 ELSE 1 END, listings_count DESC
    `).all();

    res.json(200, {
      assistant_name: 'Trợ lý tư vấn HTB Land',
      ai_mode: process.env.GEMINI_API_KEY ? 'gemini-cloud' : process.env.OPENAI_API_KEY ? 'openai-cloud' : 'htb-smart-rag',
      agents
    });
  });

  // Main AI Chat Advisory endpoint
  app.post('/api/assistant/chat', async (req, res) => {
    const db = getDb();
    const message = cleanString(req.body.message, 1000);
    if (!message) return res.json(400, { error: 'Vui lòng nhập câu hỏi cần tư vấn.' });

    const contextPropId = req.body.context_property_id ? toSafeNumber(req.body.context_property_id, 0, 0) : 0;

    const allProps = db.prepare(`
      SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone, u.ekyc_status AS seller_ekyc
      FROM properties p
      JOIN users u ON u.id = p.seller_id
      WHERE p.moderation_status = 'approved' AND p.is_visible = 1
      ORDER BY CASE p.tier WHEN 'featured' THEN 3 WHEN 'vip' THEN 2 ELSE 1 END DESC, p.views_count DESC
    `).all();

    const projects = db.prepare('SELECT * FROM projects ORDER BY rating DESC').all();
    const contextProp = contextPropId ? allProps.find((p) => p.id === contextPropId) || null : null;

    const searchResult = analyzeAndMatchProperties(message, allProps, contextProp);

    const catalogSummary = allProps.slice(0, 18).map((p) =>
      `- [${p.code}] ${p.title} | ${p.transaction_type === 'buy' ? 'Bán' : 'Thuê'}: ${fmtShortPrice(p.price, p.transaction_type)} | ${p.area}m², ${p.bedrooms}PN, hướng ${p.direction}, ${p.legal_status} | Khu vực: ${p.district}, ${p.province} | Người đăng: ${p.seller_name} (${p.seller_phone})`
    ).join('\n');

    let replyText = '';
    let engine = 'htb-smart-rag';
    let llmDiag = null;
    let showHandover = /(môi giới|mô giới|người bán|chủ nhà|người rao|gặp trực tiếp|kết nối|gọi điện|liên hệ|đặt lịch|xem nhà|thương lượng)/.test(normalizeVi(message));
    const liveWeather = await fetchLiveWeatherIfAsked(message);
    if (liveWeather) {
      // Do not attach random property cards when user only asked about weather
      const isAlsoRealEstate = /(mua|thuê|bán|căn hộ|nhà phố|biệt thự|đất|shophouse|tỷ|triệu)/.test(normalizeVi(message));
      if (!isAlsoRealEstate) searchResult.recommendations = [];
    }

    try {
      const llmRes = await tryCallCloudLLM({
        message,
        history: req.body.history,
        catalogSummary,
        contextProp,
        liveWeather
      });
      if (llmRes && llmRes.reply) {
        replyText = llmRes.reply;
        engine = llmRes.engine;
      } else if (llmRes && llmRes.llmError) {
        llmDiag = String(llmRes.llmError).slice(0, 160);
      }
    } catch (err) {
      llmDiag = String(err.message).slice(0, 160);
      console.warn('[Assistant] Cloud LLM fallback to built-in RAG:', err.message);
    }

    if (!replyText && liveWeather) {
      searchResult.recommendations = [];
      replyText = `🌤 **Cập nhật thời tiết trực tiếp:**\n${liveWeather}\nChúc bạn có lịch trình di chuyển thuận lợi nhé!`;
    }

    if (!replyText) {
      const built = buildBuiltinSmartReply({
        message,
        searchResult,
        allProps,
        projects,
        contextProp
      });
      replyText = built.reply;
      if (built.showHandover) showHandover = true;
    }

    const cards = (searchResult.recommendations || []).slice(0, 3).map(hydrateMiniCard);
    const targetForHandover = contextProp ? hydrateMiniCard(contextProp) : (cards[0] || (allProps[0] ? hydrateMiniCard(allProps[0]) : null));

    res.json(200, {
      reply: replyText,
      engine,
      llm_diag: llmDiag || undefined,
      recommendations: cards,
      show_handover: showHandover,
      handover_target: targetForHandover
    });
  });

  // Direct Handover from AI Assistant -> Creates Lead + Initial Chat Message + Real-time Bell Notification for Agent/Seller
  app.post('/api/assistant/connect-agent', (req, res) => {
    const db = getDb();
    const propIdInput = req.body.property_id ? toSafeNumber(req.body.property_id, 0, 0) : 0;
    const sellerIdInput = req.body.seller_id ? toSafeNumber(req.body.seller_id, 0, 0) : 0;

    let prop = null;
    if (propIdInput > 0) {
      prop = db.prepare(`
        SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone
        FROM properties p JOIN users u ON u.id = p.seller_id
        WHERE p.id = ?
      `).get(propIdInput);
    }
    if (!prop && sellerIdInput > 0) {
      prop = db.prepare(`
        SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone
        FROM properties p JOIN users u ON u.id = p.seller_id
        WHERE p.seller_id = ? AND p.moderation_status = 'approved'
        ORDER BY p.views_count DESC LIMIT 1
      `).get(sellerIdInput);
    }
    if (!prop) {
      prop = db.prepare(`
        SELECT p.*, u.full_name AS seller_name, u.phone AS seller_phone
        FROM properties p JOIN users u ON u.id = p.seller_id
        WHERE p.moderation_status = 'approved'
        ORDER BY CASE WHEN u.ekyc_status = 'verified' THEN 0 ELSE 1 END, p.views_count DESC LIMIT 1
      `).get();
    }

    if (!prop) return res.json(404, { error: 'Hiện chưa có bất động sản để kết nối.' });

    const name = cleanString(req.body.customer_name || req.user?.full_name, 100);
    const phone = cleanString(req.body.customer_phone || req.user?.phone, 20);
    const email = cleanString(req.body.customer_email || req.user?.email, 120);
    const note = cleanString(req.body.note || 'Khách hàng yêu cầu tư vấn trực tiếp từ Trợ lý tư vấn AI.', 800);
    const leadType = req.body.lead_type === 'appointment' ? 'appointment' : 'inquiry';
    const apptDate = cleanString(req.body.appointment_date, 20);
    const apptTime = cleanString(req.body.appointment_time || '09:30', 10);

    if (name.length < 2) return res.json(400, { error: 'Vui lòng nhập họ tên của bạn để môi giới tiện xưng hô.' });
    if (!isValidPhone(phone)) return res.json(400, { error: 'Vui lòng nhập số điện thoại hợp lệ (10 số Việt Nam).' });

    const now = Date.now();
    const info = db.prepare(`
      INSERT INTO leads (property_id, seller_id, customer_id, lead_type, customer_name, customer_phone, customer_email, message, appointment_date, appointment_time, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)
    `).run(prop.id, prop.seller_id, req.user?.id || null, leadType, name, phone, email, note, apptDate, apptTime, now);

    const leadId = Number(info.lastInsertRowid);

    // Also create first message in lead_messages so 2-way chat has full context
    db.prepare(`
      INSERT INTO lead_messages (lead_id, sender_id, sender_name, sender_role, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(leadId, req.user?.id || null, name, req.user?.role || 'customer', `[Kết nối qua Trợ lý tư vấn] ${note}`, now);

    // Notify Agent / Seller instantly on their Notification Bell
    createNotification({
      userId: prop.seller_id,
      category: 'chat',
      title: `🤝 Khách yêu cầu tư vấn từ Trợ lý AI — ${prop.code}`,
      body: `${name} (${phone}) muốn trao đổi trực tiếp về "${prop.title}": "${note}"`,
      linkView: 'chat',
      linkTab: String(leadId)
    });

    if (req.user && req.user.id !== prop.seller_id) {
      createNotification({
        userId: req.user.id,
        category: 'confirmation',
        title: `✓ Đã kết nối với ${prop.seller_name} (${prop.code})`,
        body: `Yêu cầu tư vấn của bạn đã được chuyển tới ${prop.seller_name}. Bấm "Mở chat" để trò chuyện trực tiếp!`,
        linkView: 'chat',
        linkTab: String(leadId)
      });
    }

    logAudit({
      user: req.user,
      action: 'ASSISTANT_AGENT_HANDOVER',
      resource: `/api/assistant/connect-agent`,
      severity: 'INFO',
      ip: req.clientIp,
      details: `Kết nối khách ${name} (${phone}) tới môi giới ID=${prop.seller_id} cho tin ${prop.code}`
    });

    res.json(201, {
      lead_id: leadId,
      property_id: prop.id,
      property_code: prop.code,
      property_title: prop.title,
      seller_name: prop.seller_name,
      seller_phone: prop.seller_phone,
      can_open_live_chat: Boolean(req.user),
      message: `Đã kết nối thành công tới ${prop.seller_name}! Người bán đã nhận được thông báo ngay lập tức.`
    });
  });
}

module.exports = { registerAssistantRoutes };
