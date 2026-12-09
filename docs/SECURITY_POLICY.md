# Chính sách An toàn Thông tin & Bảo vệ Dữ liệu — HTB Land

**Phiên bản:** 2.0 (2026)  
**Phạm vi áp dụng:** Toàn bộ hệ thống website, API, cơ sở dữ liệu, hạ tầng triển khai, đội ngũ quản trị (Admin), Kiểm duyệt viên, Kế toán, Môi giới và Khách hàng sử dụng nền tảng **HTB Land**.  
**Chu kỳ rà soát:** Tối thiểu 06 tháng/lần hoặc ngay sau khi có sự cố an ninh nghiêm trọng / thay đổi pháp lý.

---

## 1. Mục tiêu & Nguyên tắc Bảo mật Cốt lõi

Hệ thống **HTB Land** vận hành theo mô hình **Phòng thủ chiều sâu (Defense-in-Depth)** và tuân thủ bộ tiêu chuẩn **OWASP Top 10 / OWASP ASVS**:

1. **Bảo mật (Confidentiality):** Dữ liệu truyền tải mã hóa bằng **HTTPS (TLS 1.2/1.3 + HSTS)**; mật khẩu băm bằng `scrypt` kèm salt ngẫu nhiên 16 byte; mã OTP băm HMAC-SHA256; thông tin định danh (CCCD eKYC) được che mờ khi hiển thị.
2. **Toàn vẹn (Integrity):** Mọi truy vấn cơ sở dữ liệu sử dụng Prepared Statements; chống CSRF bằng Double-Submit Cookie; sao lưu cơ sở dữ liệu xác thực toàn vẹn bằng **SHA-256**; tài nguyên CDN bên ngoài kiểm chứng bằng **Subresource Integrity (SRI)**.
3. **Sẵn sàng (Availability):** Phòng chống DDoS đa lớp (CDN/Edge + Reverse Proxy + Rate Limiter cửa sổ trượt 3 tầng + Slowloris Timeouts + WAF Auto-Ban IP) kết hợp kế hoạch sao lưu & phục hồi dữ liệu.
4. **Đặc quyền tối thiểu (Least Privilege):** Mọi tài khoản chỉ được cấp đúng tập quyền nhỏ nhất cần thiết theo vai trò (RBAC) và phải được rà soát định kỳ 90 ngày/lần.

---

## 2. Phân loại Dữ liệu & Yêu cầu Bảo vệ

| Cấp độ dữ liệu | Ví dụ dữ liệu trên HTB Land | Yêu cầu bảo vệ bắt buộc |
| :--- | :--- | :--- |
| **Cấp 1 — Công khai** | Tin đăng BĐS đã duyệt, tin tức thị trường, dự án, chính sách bảo mật | Toàn vẹn dữ liệu, chống XSS/SQLi, phục vụ qua HTTPS & CDN Cache |
| **Cấp 2 — Nội bộ** | Tin đăng chờ duyệt, báo cáo vi phạm, thống kê lượt xem, cấu hình SEO | Chỉ truy cập khi đã xác thực đúng vai trò RBAC; ghi `audit_logs` khi thay đổi |
| **Cấp 3 — Nhạy cảm** | Email, số điện thoại khách hàng/môi giới, lịch hẹn, hội thoại tư vấn (leads/chat), lịch sử giao dịch ví | Chống IDOR tuyệt đối (chỉ chủ sở hữu & quản trị hợp lệ được xem); truyền tải TLS; che SĐT công khai |
| **Cấp 4 — Tuyệt mật** | `password_hash`, `mfa_secret`, `SESSION_SECRET`, `SMTP_PASS`, `GEMINI_API_KEY`, số CCCD eKYC, tệp sao lưu `.db`, khóa riêng TLS (`server.key`) | **Tuyệt đối không commit lên Git** (chặn bằng `.gitignore`); chỉ quản trị viên có MFA/2FA được thao tác backup; che CCCD dạng `001******122`; lưu biến môi trường bí mật trên PaaS/Vault |

---

## 3. Chính sách Tài khoản, Mật khẩu & Xác thực Đa nhân tố (MFA/2FA)

- **Độ mạnh mật khẩu:** Bắt buộc dài **> 12 ký tự (tối thiểu 13 ký tự)**, gồm đủ chữ hoa, chữ thường, chữ số và ký tự đặc biệt.
- **Không tái sử dụng mật khẩu:** Hệ thống lưu `password_history` và chặn sử dụng lại **5 mật khẩu gần nhất**. Mỗi tài khoản quản trị phải dùng một mật khẩu duy nhất, không dùng chung với dịch vụ khác.
- **Chu kỳ đổi mật khẩu 90 ngày:** Quá 90 ngày chưa đổi mật khẩu, hệ thống **cưỡng chế khóa thao tác nghiệp vụ (HTTP `403 password_expired`)** và yêu cầu người dùng cập nhật mật khẩu mới ngay khi đăng nhập.
- **Chống Brute-force:** Khóa tạm tài khoản 15 phút sau 5 lần đăng nhập sai liên tiếp, kết hợp giới hạn tần suất (20 yêu cầu/phút/IP cho nhóm route xác thực).
- **Bắt buộc MFA/2FA (TOTP RFC 6238):**
  - Bắt buộc đối với **100% tài khoản quản trị & nhân sự nội bộ** (`admin`, `moderator`, `accountant`).
  - Hệ thống chặn tắt MFA với các vai trò trên và **tự động bật bắt buộc MFA** ngay tại thời điểm nâng quyền một tài khoản thường lên nhóm quản trị/nhân sự.
  - Ở môi trường Production (`NODE_ENV=production`), tuyệt đối không hiển thị mã gợi ý OTP (`demo_totp_hint`) hay nút đăng nhập nhanh.

---

## 4. Chính sách Phân quyền (RBAC) & Rà soát Định kỳ

| Vai trò | Phạm vi quyền tối thiểu (Least Privilege) | Rà soát định kỳ |
| :--- | :--- | :--- |
| `customer` | Xem tin, lưu yêu thích, lưu bộ lọc, đặt lịch/nhắn tin tư vấn, báo cáo vi phạm | Tự quản lý cá nhân |
| `agent` | Quyền `customer` + đăng/sửa/ẩn tin của chính mình, quản lý lead của mình, ví điện tử, gửi hồ sơ eKYC | Kiểm duyệt eKYC & tin đăng |
| `moderator` | Duyệt/từ chối tin đăng, xử lý báo cáo vi phạm, quản lý tin tức/danh mục, duyệt eKYC, xem nhật ký SOC (chỉ đọc) | **90 ngày/lần** bởi Admin |
| `accountant` | Đối soát doanh thu/nạp tiền, cấu hình bảng giá & mã khuyến mãi, xem nhật ký SOC (chỉ đọc); **không được xem danh sách user/CCCD, không được sửa WAF/Backup** | **90 ngày/lần** bởi Admin |
| `admin` | Toàn quyền quản trị hệ thống, RBAC, WAF, IP Blocklist, xử lý sự cố SOC và Sao lưu/Phục hồi | **90 ngày/lần** (kiểm tra chéo) |

- Mọi tài khoản nhân sự quá hạn 90 ngày chưa xác nhận rà soát (`last_access_review_at`) sẽ tự động phát sinh cảnh báo `ACCESS_REVIEW_OVERDUE` trên bảng SIEM Admin SOC.

---

## 5. Bảo vệ Dữ liệu Cá nhân (Tuân thủ Nghị định 13/2023/NĐ-CP)

1. **Minh bạch & Mục đích sử dụng:** Chỉ thu thập họ tên, email, số điện thoại và CCCD (với môi giới đăng ký eKYC) phục vụ xác thực danh tính, kết nối giao dịch BĐS và chống lừa đảo.
2. **Quyền của chủ thể dữ liệu:** Người dùng có quyền xem, cập nhật thông tin cá nhân, yêu cầu xóa tin đăng/bộ lọc đã lưu hoặc yêu cầu vô hiệu hóa tài khoản qua kênh hỗ trợ/báo cáo sự cố an ninh.
3. **Thông báo vi phạm dữ liệu cá nhân:** Khi phát hiện sự cố rò rỉ dữ liệu cá nhân, Đội SOC phải kích hoạt Quy trình Ứng cứu Sự cố (`docs/INCIDENT_RESPONSE_PLAN.md`), thông báo cho người bị ảnh hưởng và cơ quan chức năng có thẩm quyền theo đúng thời hạn pháp luật (trong vòng 72 giờ kể từ khi xảy ra vi phạm).

---

## 6. Trách nhiệm & Xử lý Vi phạm Chính sách

- **Nhân sự nội bộ & Đội IT:** Không chia sẻ mật khẩu/mã 2FA, không tắt WAF hoặc bỏ qua kiểm thử bảo mật (`npm run test:security`) trước khi merge mã nguồn vào nhánh `main`; báo cáo ngay khi phát hiện dấu hiệu bất thường.
- **Vi phạm chính sách:** Tùy mức độ sẽ bị thu hồi quyền truy cập ngay lập tức, khóa tài khoản vĩnh viễn, xử lý kỷ luật nội bộ hoặc chuyển cơ quan chức năng nếu gây thiệt hại dữ liệu/tài chính.
