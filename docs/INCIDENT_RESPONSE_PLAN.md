# Quy trình Ứng cứu & Xử lý Sự cố Bảo mật (Incident Response Plan — IRP)

**Áp dụng cho:** Hệ thống **HTB Land** (Đội ngũ Quản trị & Trung tâm Vận hành An ninh — Admin SOC).  
**Chuẩn tham chiếu:** NIST SP 800-61 Rev.2 & ISO/IEC 27035.

---

## 1. Phân loại Mức độ Sự cố & Cam kết Thời gian Xử lý (SLA)

| Mức độ | Mô tả & Ví dụ điển hình | Thời gian tiếp nhận (Acknowledge) | Thời gian cô lập (Contain) | Thời gian khắc phục mục tiêu (Resolve) |
| :--- | :--- | :---: | :---: | :---: |
| **CRITICAL (Khẩn cấp)** | Chiếm quyền tài khoản Admin, rò rỉ CSDL/dữ liệu cá nhân, mã độc/ransomware, tấn công DDoS làm gián đoạn dịch vụ | **≤ 15 phút** | **≤ 1 giờ** | **≤ 4 giờ** |
| **HIGH (Cao)** | Đột biến tấn công WAF (`ATTACK_BURST`), dò mật khẩu quy mô lớn (`BRUTE_FORCE`), lỗ hổng nghiêm trọng (SQLi/XSS/IDOR), tài khoản môi giới bị chiếm đoạt | **≤ 1 giờ** | **≤ 4 giờ** | **≤ 24 giờ** |
| **MEDIUM (Trung bình)** | Nghi ngờ lừa đảo / Phishing, tin đăng giả mạo tinh vi, cảnh báo quá hạn rà soát quyền / quá hạn mật khẩu 90 ngày | **≤ 4 giờ** | **≤ 24 giờ** | **≤ 72 giờ** |
| **LOW (Thấp)** | Quét cổng/dò đường dẫn đơn lẻ đã bị WAF chặn, lỗi cấu hình nhỏ không ảnh hưởng dữ liệu | **≤ 24 giờ** | **≤ 72 giờ** | **≤ 7 ngày** |

---

## 2. Kênh Tiếp nhận & Báo cáo Sự cố

1. **Tự động từ hệ thống SIEM / WAF:**
   - Mọi sự kiện tấn công (`SQL_INJECTION`, `XSS_ATTEMPT`, `PATH_TRAVERSAL`, `COMMAND_INJECTION`, `SSRF_ATTEMPT`, `CSRF_MISMATCH`, `BRUTE_FORCE`, `DDOS_RATE_LIMIT`, `IP_AUTO_BANNED`) được ghi tập trung vào bảng `security_events` và cảnh báo tự động qua `detectAnomalies()` trong tab **Quản trị & SOC → An ninh SOC**.
2. **Báo cáo chủ động từ người dùng / nhân sự:**
   - Gửi trực tiếp qua mục **An toàn Web → Báo cáo Sự cố Bảo mật** (`POST /api/security/incidents`).
   - Sự cố lập tức xuất hiện trong bảng **Báo cáo Sự cố An ninh (Security Incidents)** và mục **Cảnh báo bất thường SIEM** trên Admin SOC.

---

## 3. Quy trình Xử lý 6 Bước (NIST Lifecycle)

```mermaid
flowchart LR
  A["1. Chuẩn bị<br/>(Preparation)"] --> B["2. Phát hiện & Tiếp nhận<br/>(Detection)"]
  B --> C["3. Phân loại & Cô lập<br/>(Containment)"]
  C --> D["4. Khắc phục & Loại trừ<br/>(Eradication)"]
  D --> E["5. Phục hồi dịch vụ<br/>(Recovery)"]
  E --> F["6. Rút kinh nghiệm<br/>(Post-Incident)"]
```

### Bước 1: Chuẩn bị (Preparation)
- Duy trì bật toàn bộ 5 nhóm rule WAF, Rate Limiter, Auto-Ban IP và sao lưu định kỳ SHA-256.
- Đảm bảo danh sách liên hệ khẩn cấp (Trưởng nhóm IT/SOC, Quản trị hạ tầng Render/Cloudflare, Phụ trách pháp lý) luôn sẵn sàng.

### Bước 2: Phát hiện & Tiếp nhận (Detection & Triage)
- Quản trị viên kiểm tra **Cảnh báo bất thường SIEM**, **Nhật ký Sự kiện WAF**, **Nhật ký Hoạt động (`audit_logs`)** và bảng **Báo cáo Sự cố (`security_incidents`)**.
- Xác nhận sự cố thật hay cảnh báo giả (False Positive), gán mức độ ưu tiên (`CRITICAL` / `HIGH` / `MEDIUM` / `LOW`) và mở phiếu theo dõi sự cố.

### Bước 3: Phân loại & Cô lập (Containment)
- **Tấn công từ IP/Botnet:** Kiểm tra danh sách chặn tự động (`blocked_ips`) hoặc thêm thủ công IP/dải IP vào IP Blocklist trên Admin SOC; bật chế độ **Under Attack Mode** trên Cloudflare nếu là DDoS tầng mạng/HTTP.
- **Lộ tài khoản quản trị / nhân sự:** Vào tab **Người dùng, RBAC & eKYC** → **Khóa tài khoản (`is_active = 0`)**, xoay vòng biến môi trường `SESSION_SECRET` để vô hiệu hóa ngay lập tức toàn bộ cookie phiên đăng nhập đang tồn tại.
- **Tin đăng lừa đảo / Phishing:** Gỡ bỏ tin ngay lập tức trong tab **Kiểm duyệt & Báo cáo**, thu hồi tích xanh eKYC nếu môi giới vi phạm.

### Bước 4: Khắc phục & Loại trừ (Eradication)
- Xác định nguyên nhân gốc (Root Cause Analysis) từ `audit_logs` và `security_events`.
- Vá lỗ hổng mã nguồn / cập nhật rule WAF / xoay vòng toàn bộ khóa bí mật (`SESSION_SECRET`, `SMTP_PASS`, `GEMINI_API_KEY`, khóa TOTP của tài khoản bị ảnh hưởng).
- Chạy lại toàn bộ bộ kiểm thử tự động `npm run test:security` đảm bảo **100% PASS** trước khi triển khai bản vá.

### Bước 5: Phục hồi (Recovery)
- Nếu cơ sở dữ liệu bị thay đổi trái phép hoặc hỏng: vào **Admin SOC → Sao lưu & Phục hồi Dữ liệu**, bấm **✓ Kiểm tra SHA-256** trên bản sao lưu sạch gần nhất (hoặc tải lên bản sao lưu ngoại tuyến) và thực hiện **↺ Phục hồi** (hệ thống tự tạo bản snapshot `pre-restore` phục vụ điều tra pháp y số).
- Theo dõi chặt lưu lượng & log SIEM trong 24–72 giờ sau phục hồi để chắc chắn tấn công không tái diễn.
- Bấm **✓ Đã xử lý** trên mục tương ứng trong bảng **Báo cáo Sự cố An ninh** để đóng phiếu và ghi `INCIDENT_RESOLVED` vào `audit_logs`.

### Bước 6: Rút kinh nghiệm (Lessons Learned)
- Trong vòng **05 ngày làm việc** sau sự cố `HIGH`/`CRITICAL`, lập **Báo cáo sau sự cố (Post-Mortem)** gồm: dòng thời gian (timeline), nguyên nhân gốc, thiệt hại, hiệu quả SLA, và danh sách hành động phòng ngừa (cập nhật rule WAF, bổ sung test case vào `scripts/security-test.js`, cập nhật tài liệu đào tạo).

---

## 4. Kịch bản Ứng cứu Nhanh (Playbooks)

| Sự cố | Hành động ứng cứu ngay lập tức (≤ 15 phút) |
| :--- | :--- |
| **SQLi / XSS / Path Traversal / Cmd Injection lặp lại** | Kiểm tra `security_events` → xác nhận WAF đã chặn `403` & Auto-Ban đã khóa IP → kiểm tra xem có payload lọt qua không → bổ sung rule WAF & test case mới. |
| **Tài khoản Admin/Staff nghi bị lộ mật khẩu** | Khóa tài khoản ngay → xoay `SESSION_SECRET` trên Render/server → đổi mật khẩu mới (>12 ký tự) + khởi tạo lại khóa bí mật TOTP 2FA → kiểm tra toàn bộ `audit_logs` của tài khoản trong 7 ngày gần nhất. |
| **Tấn công DDoS làm chậm/sập web** | Bật **Cloudflare Under Attack Mode** → kích hoạt Rate Limit tầng Edge & Nginx (`limit_req`/`limit_conn`) → lọc theo quốc gia/ASN bất thường → đảm bảo Origin Server chỉ chấp nhận kết nối từ dải IP Cloudflare. |
| **Rò rỉ / phá hủy dữ liệu CSDL** | Cô lập dịch vụ → xác minh toàn vẹn SHA-256 bản backup ngoại tuyến sạch gần nhất → phục hồi dữ liệu → đánh giá phạm vi dữ liệu cá nhân bị ảnh hưởng và thông báo theo Nghị định 13/2023/NĐ-CP trong vòng 72 giờ. |
