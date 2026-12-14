/* ============================================================================
   Page 6: Legal & Data Protection Center (/phap-ly)
   Owner: web-app/public/js/pages/security.page.js
   Responsibilities:
     - Renders NĐ 13/2023/NĐ-CP Data Protection & Security Architecture Policy
     - Sticky left Table of Contents + 5 Quiet Luxury hairline chapters
     - Live Incident SLA & Governance Docs verification from /api/security/policy
   ============================================================================ */
'use strict';

window.SecurityPage = (function () {
  const { esc, apiFetch } = window.SafeLandAPI;

  async function mount() {
    const root = document.getElementById('securityPolicyRoot');
    if (!root) return;

    try {
      const data = await apiFetch('/api/security/policy');
      root.innerHTML = `
        <header class="policy-hero-head" data-lux="rise">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span class="chip-emerald">Nghị định 13/2023/NĐ-CP &amp; OWASP</span>
            <span class="tag tag-slate mono">Phiên bản ${esc(data.version)}</span>
          </div>
          <h1>Chính sách pháp lý và bảo vệ dữ liệu cá nhân</h1>
          <p class="muted" style="margin:0;max-width:66ch">Cách BĐS An Toàn thu thập, đối chiếu giấy chứng nhận quyền sử dụng đất, lưu trữ hồ sơ eKYC và giới hạn quyền truy cập dữ liệu người mua nhà.</p>
        </header>

        <div class="policy-layout">
          <aside class="policy-toc">
            <div class="policy-toc-card">
              <div style="font-size:0.75rem;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:10px">Mục lục</div>
              <a class="policy-toc-link active" href="#pol-sec-1">1. Thu thập và xử lý dữ liệu</a>
              <a class="policy-toc-link" href="#pol-sec-2">2. Mã hóa và sao lưu</a>
              <a class="policy-toc-link" href="#pol-sec-3">3. Kiểm định ảnh và phòng thủ tấn công</a>
              <a class="policy-toc-link" href="#pol-sec-4">4. Phân quyền truy cập</a>
              <a class="policy-toc-link" href="#pol-sec-5">5. Cam kết SLA và tài liệu công khai</a>
            </div>

            <div class="policy-dark-cta">
              <span style="font-size:0.75rem;color:#B3C9BF;font-weight:600;letter-spacing:0.06em;text-transform:uppercase">Tiếp nhận phản ánh 24/7</span>
              <h4>Phát hiện tin đăng sai sự thật?</h4>
              <p>Gửi mã tin hoặc dấu hiệu giả mạo sổ đỏ để đội ngũ pháp lý tạm khóa và xác minh ngay.</p>
              <button type="button" class="btn btn-accent btn-block btn-sm" data-action="open-incident-modal">Báo tin bất thường</button>
            </div>
          </aside>

          <div>
            <section class="policy-section-card" id="pol-sec-1" data-lux="rise">
              <div class="policy-num-kicker">MỤC 01</div>
              <h3 style="margin:0 0 10px;font-size:1.4rem;font-weight:400">Thu thập và xử lý dữ liệu</h3>
              <p class="muted" style="margin:0 0 18px">Chúng tôi chỉ yêu cầu thông tin cần thiết để xác minh giao dịch nhà đất và kết nối lịch hẹn, tuân thủ Nghị định 13/2023/NĐ-CP.</p>
              <div class="policy-tri-grid">
                <div class="spec-tile"><strong style="font-size:0.9rem">Lịch hẹn xem nhà</strong><div class="muted" style="font-size:0.84rem;margin-top:6px">Họ tên, SĐT và khung giờ xem chỉ chuyển riêng tới người phụ trách căn nhà.</div></div>
                <div class="spec-tile"><strong style="font-size:0.9rem">Hồ sơ eKYC người đăng</strong><div class="muted" style="font-size:0.84rem;margin-top:6px">Số CCCD được che mờ khi hiển thị, chỉ phục vụ đối chiếu danh tính.</div></div>
                <div class="spec-tile"><strong style="font-size:0.9rem">Ảnh nhà và Sổ đỏ</strong><div class="muted" style="font-size:0.84rem;margin-top:6px">Kiểm tra Magic Bytes, xóa EXIF GPS, lưu cách ly ngoài thư mục public.</div></div>
              </div>
            </section>

            <section class="policy-section-card" id="pol-sec-2" data-lux="rise">
              <div class="policy-num-kicker">MỤC 02</div>
              <h3 style="margin:0 0 10px;font-size:1.4rem;font-weight:400">Mã hóa &amp; Lưu trữ An toàn</h3>
              <ul style="margin:0;padding-left:18px;line-height:1.85;color:var(--text-body)">
                <li><strong>Mã hóa đường truyền HTTPS/TLS 1.2+ &amp; HSTS:</strong> Tự động chuyển hướng 301 HTTP → HTTPS, bật HSTS preload 1 năm và CSP Level 3 chống Mixed Content.</li>
                <li><strong>Bảo mật phiên đăng nhập:</strong> Cookie <code>HttpOnly</code>, <code>Secure</code>, <code>SameSite=Strict</code> kết hợp CSRF Double-Submit Cookie.</li>
                <li><strong>Sao lưu GFS &amp; Mã hóa AES-256-GCM:</strong> Sao lưu phân tầng ngày/tuần/tháng, nhân bản đa nơi, xác thực toàn vẹn SHA-256 và diễn tập phục hồi tự động.</li>
              </ul>
            </section>

            <section class="policy-section-card" id="pol-sec-3" data-lux="rise">
              <div class="policy-num-kicker">MỤC 03</div>
              <h3 style="margin:0 0 10px;font-size:1.4rem;font-weight:400">Bảo vệ Hình ảnh, Chống Tấn công WAF &amp; Anti-DDoS</h3>
              <ul style="margin:0;padding-left:18px;line-height:1.85;color:var(--text-body)">
                <li><strong>Tường lửa WAF 5 lớp:</strong> Chặn SQL Injection, XSS, Path Traversal, Command Injection, SSRF và tự động khóa IP tấn công lặp lại (Auto-Ban 1 giờ).</li>
                <li><strong>Phòng chống DDoS &amp; Slowloris:</strong> Rate Limiting 3 tầng + Slowloris HTTP timeouts + cấu hình Nginx Reverse Proxy &amp; Cloudflare Edge.</li>
              </ul>
            </section>

            <section class="policy-section-card" id="pol-sec-4" data-lux="rise">
              <div class="policy-num-kicker">MỤC 04</div>
              <h3 style="margin:0 0 10px;font-size:1.4rem;font-weight:400">Phân quyền (RBAC Least Privilege) &amp; Bảo vệ Tài khoản</h3>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Vai trò</th><th>Phạm vi quyền tối thiểu</th><th>Cơ chế bảo vệ</th></tr></thead>
                  <tbody>
                    <tr><td><strong>Khách hàng</strong></td><td>Tìm kiếm BĐS, đặt lịch xem nhà, báo cáo tin vi phạm</td><td>Phân tách hoàn toàn với hệ thống quản trị nội bộ</td></tr>
                    <tr><td><strong>Môi giới</strong></td><td>Đăng tin, tải ảnh Magic Bytes, quản lý lịch hẹn của mình</td><td>Chống IDOR nghiêm ngặt trên từng tin đăng &amp; tài liệu sổ đỏ</td></tr>
                    <tr><td><strong>Quản trị viên</strong></td><td>Quản trị phân quyền, kiểm duyệt tin đăng, giám sát SOC &amp; sao lưu</td><td>Bắt buộc MFA/2FA TOTP, đổi mật khẩu 90 ngày, rà soát định kỳ</td></tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section class="policy-section-card" id="pol-sec-5" data-lux="rise">
              <div class="policy-num-kicker">MỤC 05</div>
              <h3 style="margin:0 0 12px;font-size:1.4rem;font-weight:400">Cam kết SLA &amp; Tài liệu Quản trị Công khai</h3>
              <div class="table-wrap" style="margin-bottom:18px">
                <table>
                  <thead><tr><th>Mức độ sự cố</th><th>Tiếp nhận</th><th>Cô lập</th><th>Khắc phục mục tiêu</th></tr></thead>
                  <tbody>
                    ${(data.incident_sla || []).map((s) => `
                      <tr>
                        <td><span class="tag ${s.severity === 'CRITICAL' || s.severity === 'HIGH' ? 'tag-danger' : s.severity === 'MEDIUM' ? 'tag-warn' : 'tag-slate'}">${esc(s.severity)}</span></td>
                        <td class="mono">${esc(s.acknowledge)}</td>
                        <td class="mono">${esc(s.contain)}</td>
                        <td class="mono">${esc(s.resolve)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>

              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px">
                ${(data.governance_docs || []).map((doc) => `
                  <div class="spec-tile">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                      <span class="mono" style="font-size:0.74rem;font-weight:700">${esc(doc.file)}</span>
                      <span class="tag ${doc.available ? 'tag-success' : 'tag-warn'}">${doc.available ? '✓ Đạt' : 'Thiếu'}</span>
                    </div>
                    <div class="muted" style="font-size:0.78rem;margin-top:6px">${esc(doc.title)}</div>
                  </div>
                `).join('')}
              </div>
            </section>
          </div>
        </div>
      `;

      if (window.LuxuryMotion && typeof window.LuxuryMotion.observe === 'function') {
        window.LuxuryMotion.observe(root);
      }
    } catch (e) {
      root.innerHTML = `<div class="card">Lỗi tải chính sách bảo mật: ${esc(e.message)}</div>`;
    }
  }

  return { mount };
})();
