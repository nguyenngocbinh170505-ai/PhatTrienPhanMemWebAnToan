'use strict';

// Vietnamese Feng Shui Engine (Can Chi, Ngũ Hành, Bát Trạch, Kim Lâu / Hoang Ốc / Tam Tai)
window.FengShuiTool = (function () {
  const CAN = ['Canh', 'Tân', 'Nhâm', 'Quý', 'Giáp', 'Ất', 'Bính', 'Đinh', 'Mậu', 'Kỷ'];
  const CHI = ['Thân', 'Dậu', 'Tuất', 'Hợi', 'Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi'];

  const MENH_BY_PAIR = [
    'Kim (Hải Trung Kim)', 'Hỏa (Lư Trung Hỏa)', 'Mộc (Đại Lâm Mộc)', 'Thổ (Lộ Bàng Thổ)', 'Kim (Kiếm Phong Kim)',
    'Hỏa (Sơn Đầu Hỏa)', 'Thủy (Giản Hạ Thủy)', 'Thổ (Thành Đầu Thổ)', 'Kim (Bạch Lạp Kim)', 'Mộc (Dương Liễu Mộc)',
    'Thủy (Tuyền Trung Thủy)', 'Thổ (Ốc Thượng Thổ)', 'Hỏa (Tích Lịch Hỏa)', 'Mộc (Tùng Bách Mộc)', 'Thủy (Trường Lưu Thủy)',
    'Kim (Sa Trung Kim)', 'Hỏa (Sơn Hạ Hỏa)', 'Mộc (Bình Địa Mộc)', 'Thổ (Bích Thượng Thổ)', 'Kim (Kim Bạch Kim)',
    'Hỏa (Phú Đăng Hỏa)', 'Thủy (Thiên Hà Thủy)', 'Thổ (Đại Trạch Thổ)', 'Kim (Thoa Xuyến Kim)', 'Mộc (Tang Đố Mộc)',
    'Thủy (Đại Khê Thủy)', 'Thổ (Sa Trung Thổ)', 'Hỏa (Thiên Thượng Hỏa)', 'Mộc (Thạch Lựu Mộc)', 'Thủy (Đại Hải Thủy)'
  ];

  const QUAI_INFO = {
    1: { name: 'Khảm (Thủy)', group: 'Đông Tứ Mệnh', good: ['Đông Nam (Sinh Khí)', 'Đông (Thiên Y)', 'Nam (Diên Niên)', 'Bắc (Phục Vị)'], bad: ['Tây Nam', 'Đông Bắc', 'Tây Bắc', 'Tây'] },
    2: { name: 'Khôn (Thổ)', group: 'Tây Tứ Mệnh', good: ['Đông Bắc (Sinh Khí)', 'Tây (Thiên Y)', 'Tây Bắc (Diên Niên)', 'Tây Nam (Phục Vị)'], bad: ['Bắc', 'Đông Nam', 'Đông', 'Nam'] },
    3: { name: 'Chấn (Mộc)', group: 'Đông Tứ Mệnh', good: ['Nam (Sinh Khí)', 'Bắc (Thiên Y)', 'Đông Nam (Diên Niên)', 'Đông (Phục Vị)'], bad: ['Tây', 'Tây Bắc', 'Đông Bắc', 'Tây Nam'] },
    4: { name: 'Tốn (Mộc)', group: 'Đông Tứ Mệnh', good: ['Bắc (Sinh Khí)', 'Nam (Thiên Y)', 'Đông (Diên Niên)', 'Đông Nam (Phục Vị)'], bad: ['Đông Bắc', 'Tây Nam', 'Tây', 'Tây Bắc'] },
    6: { name: 'Càn (Kim)', group: 'Tây Tứ Mệnh', good: ['Tây (Sinh Khí)', 'Đông Bắc (Thiên Y)', 'Tây Nam (Diên Niên)', 'Tây Bắc (Phục Vị)'], bad: ['Nam', 'Đông', 'Bắc', 'Đông Nam'] },
    7: { name: 'Đoài (Kim)', group: 'Tây Tứ Mệnh', good: ['Tây Bắc (Sinh Khí)', 'Tây Nam (Thiên Y)', 'Đông Bắc (Diên Niên)', 'Tây (Phục Vị)'], bad: ['Đông', 'Nam', 'Đông Nam', 'Bắc'] },
    8: { name: 'Cấn (Thổ)', group: 'Tây Tứ Mệnh', good: ['Tây Nam (Sinh Khí)', 'Tây Bắc (Thiên Y)', 'Tây (Diên Niên)', 'Đông Bắc (Phục Vị)'], bad: ['Đông Nam', 'Bắc', 'Nam', 'Đông'] },
    9: { name: 'Ly (Hỏa)', group: 'Đông Tứ Mệnh', good: ['Đông (Sinh Khí)', 'Đông Nam (Thiên Y)', 'Bắc (Diên Niên)', 'Nam (Phục Vị)'], bad: ['Tây Bắc', 'Tây', 'Tây Nam', 'Đông Bắc'] }
  };

  function sumDigits(n) {
    let s = String(n).split('').reduce((a, c) => a + Number(c), 0);
    while (s > 9) s = String(s).split('').reduce((a, c) => a + Number(c), 0);
    return s;
  }

  function calculate(birthYear, gender, buildYear, houseDir) {
    const can = CAN[birthYear % 10];
    const chi = CHI[birthYear % 12];
    const cycleIdx = ((birthYear - 1924) % 60 + 60) % 60;
    const menh = MENH_BY_PAIR[Math.floor(cycleIdx / 2)];

    const dSum = sumDigits(birthYear);
    let quai;
    if (birthYear < 2000) {
      quai = gender === 'male' ? (11 - dSum) : (4 + dSum);
    } else {
      quai = gender === 'male' ? (10 - dSum) : (5 + dSum);
    }
    while (quai > 9) quai = sumDigits(quai);
    if (quai <= 0) quai = 9;
    if (quai === 5) quai = gender === 'male' ? 2 : 8;

    const qInfo = QUAI_INFO[quai];
    const dirGood = qInfo.good.some((g) => g.startsWith(houseDir + ' '));

    // Tuổi mụ (Lunar age)
    const tuoiMu = buildYear - birthYear + 1;
    const kimLauMod = tuoiMu % 9;
    const isKimLau = [1, 3, 6, 8].includes(kimLauMod);
    const kimLauLabel = kimLauMod === 1 ? 'Kim Lâu Thân' : kimLauMod === 3 ? 'Kim Lâu Thê' : kimLauMod === 6 ? 'Kim Lâu Tử' : kimLauMod === 8 ? 'Kim Lâu Lục Súc' : 'Không phạm Kim Lâu';

    // Hoang Ốc (6 cung: 1 Nhất Cát, 2 Nhì Nghi, 3 Tam Địa Sát, 4 Tứ Tấn Tài, 5 Ngũ Thọ Tử, 6 Lục Hoang Ốc)
    const hoangOcMod = ((Math.floor(tuoiMu / 10) + (tuoiMu % 10) - 1) % 6 + 6) % 6 + 1;
    const isHoangOc = [3, 5, 6].includes(hoangOcMod);
    const hoangOcNames = ['', 'Nhất Cát (Tốt)', 'Nhì Nghi (Tốt)', 'Tam Địa Sát (Xấu)', 'Tứ Tấn Tài (Tốt)', 'Ngũ Thọ Tử (Xấu)', 'Lục Hoang Ốc (Xấu)'];

    // Tam Tai check by Tam Hợp groups
    const buildChi = CHI[buildYear % 12];
    const tamTaiMap = {
      'Thân': ['Dần', 'Mão', 'Thìn'], 'Tý': ['Dần', 'Mão', 'Thìn'], 'Thìn': ['Dần', 'Mão', 'Thìn'],
      'Dần': ['Thân', 'Dậu', 'Tuất'], 'Ngọ': ['Thân', 'Dậu', 'Tuất'], 'Tuất': ['Thân', 'Dậu', 'Tuất'],
      'Hợi': ['Tỵ', 'Ngọ', 'Mùi'], 'Mão': ['Tỵ', 'Ngọ', 'Mùi'], 'Mùi': ['Tỵ', 'Ngọ', 'Mùi'],
      'Tỵ': ['Hợi', 'Tý', 'Sửu'], 'Dậu': ['Hợi', 'Tý', 'Sửu'], 'Sửu': ['Hợi', 'Tý', 'Sửu']
    };
    const isTamTai = (tamTaiMap[chi] || []).includes(buildChi);

    return {
      canChi: `${can} ${chi}`,
      menh,
      quaiName: qInfo.name,
      quaiGroup: qInfo.group,
      goodDirs: qInfo.good,
      badDirs: qInfo.bad,
      houseDir,
      dirGood,
      tuoiMu,
      buildYear,
      isKimLau, kimLauLabel,
      isHoangOc, hoangOcLabel: hoangOcNames[hoangOcMod],
      isTamTai,
      overallBuildGood: !isKimLau && !isHoangOc && !isTamTai
    };
  }

  function render() {
    const birthYear = Number(document.getElementById('fsBirthYear')?.value || 1995);
    const gender = document.getElementById('fsGender')?.value || 'male';
    const buildYear = Number(document.getElementById('fsBuildYear')?.value || 2026);
    const houseDir = document.getElementById('fsHouseDir')?.value || 'Đông Nam';
    const r = calculate(birthYear, gender, buildYear, houseDir);
    const { esc } = window.SafeLandAPI;

    const root = document.getElementById('fengShuiResult');
    if (!root) return;
    root.innerHTML = `
      <div class="fs-result-box">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="pill-gold">Tuổi ${esc(r.canChi)} • ${esc(r.quaiGroup)}</span>
          <span class="tag ${r.dirGood ? 'tag-success' : 'tag-danger'}">Hướng ${esc(r.houseDir)}: ${r.dirGood ? 'HỢP MỆNH ✓' : 'KHÔNG HỢP ✕'}</span>
        </div>
        <h3 style="margin:12px 0 6px;color:#fff">Bản mệnh: ${esc(r.menh)}</h3>
        <div style="color:#c8ded8;font-size:0.88rem">Quái mệnh Bát Trạch: <strong>${esc(r.quaiName)}</strong></div>

        <div class="fs-dir-grid">
          <div class="fs-pill-good">
            <strong>4 Hướng Tốt (Cát):</strong><br/>
            ${r.goodDirs.map(esc).join('<br/>')}
          </div>
          <div class="fs-pill-bad">
            <strong>4 Hướng Nên Tránh (Hung):</strong><br/>
            ${r.badDirs.map(esc).join('<br/>')}
          </div>
        </div>

        <div style="margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.16);font-size:0.86rem">
          <strong>Kiểm tra tuổi làm nhà năm ${r.buildYear} (${r.tuoiMu} tuổi mụ):</strong>
          <ul style="margin:6px 0 0 18px;padding:0;line-height:1.7">
            <li>Kim Lâu: <strong style="color:${r.isKimLau ? '#fca5a5' : '#86efac'}">${esc(r.kimLauLabel)}</strong></li>
            <li>Hoang Ốc: <strong style="color:${r.isHoangOc ? '#fca5a5' : '#86efac'}">${esc(r.hoangOcLabel)}</strong></li>
            <li>Tam Tai: <strong style="color:${r.isTamTai ? '#fca5a5' : '#86efac'}">${r.isTamTai ? 'Phạm Tam Tai' : 'Không phạm Tam Tai'}</strong></li>
          </ul>
          <div style="margin-top:8px;font-weight:700;color:${r.overallBuildGood ? '#86efac' : '#fde68a'}">
            ${r.overallBuildGood ? '✓ Năm đại cát, rất thuận lợi để mua nhà / động thổ xây dựng!' : '⚠ Có yếu tố cần hóa giải (nên mượn tuổi làm nhà hoặc chọn hướng/tháng phù hợp).'}
          </div>
        </div>
      </div>
    `;
  }

  return { calculate, render };
})();
