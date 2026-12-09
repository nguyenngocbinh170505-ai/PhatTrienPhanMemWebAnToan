---
name: secure-real-estate-web
description: >-
  Hướng dẫn vận hành, kiến trúc, tiêu chuẩn bảo mật 10 trụ cột và quy trình kiểm thử
  cho Website Quản lý & Đăng tin Bất động sản An toàn SafeLand Pro (Node.js).
  Kích hoạt skill này khi phát triển tính năng mới, kiểm thử an toàn web, trình bày đồ án/thi môn
  Phát triển phần mềm web an toàn, hoặc cấu hình HTTPS/WAF/MFA/RBAC/SIEM/Backup.
---

# SafeLand Pro — Website Quản lý & Đăng tin Bất động sản An toàn (Node.js)

Skill này mô tả đầy đủ kiến trúc, tiêu chuẩn bảo mật bắt buộc theo 10 slide môn **Phát triển phần mềm web an toàn** + **Bài tập 2.1 (HTTPS/Let's Encrypt)** và 3 phân hệ nghiệp vụ của hệ thống **SafeLand Pro**.

## 1. Khởi chạy & Kiểm thử nhanh

1. **Sinh chứng chỉ TLS cục bộ (tự động chạy khi start):**
   `npm run cert:gen`
2. **Khởi chạy máy chủ kép HTTP (3000) & HTTPS TLSv1.2+ (3443):**
   `npm start`
   * Hoặc bật ép chuyển hướng 301 HTTP → HTTPS: `npm run start:https`
3. **Chạy bộ kiểm thử bảo mật & nghiệp vụ tự động (SQLi, XSS, CSRF, DDoS, MFA, RBAC, Backup):**
   `npm run test:security`
4. **Sao lưu thủ công từ CLI (kèm SHA-256):**
   `npm run backup`

## 2. Tài khoản Demo theo Ma trận Phân quyền RBAC

| Vai trò | Email | Mật khẩu mạnh (>12 ký tự) | MFA / 2FA |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@safeland.vn` | `Admin@SafeLand2026!` | Bắt buộc (TOTP RFC 6238) |
| **Kiểm duyệt viên** | `mod@safeland.vn` | `Mod@SafeLand2026!` | Bắt buộc (TOTP RFC 6238) |
| **Kế toán** | `ketoan@safeland.vn` | `Ketoan@SafeLand2026!` | Bắt buộc (TOTP RFC 6238) |
| **Môi giới Pro (Tích xanh)** | `moigioi@safeland.vn` | `Agent@SafeLand2026!` | Tùy chọn |
| **Môi giới (Chờ eKYC)** | `moigioi2@safeland.vn` | `Agent2@SafeLand2026!` | Tùy chọn |
| **Khách hàng** | `khachhang@safeland.vn` | `Khach@SafeLand2026!` | Tùy chọn |

> Ở môi trường học tập/demo (`NODE_ENV !== 'production'`), giao diện đăng nhập hiển thị gợi ý mã TOTP 6 số hiện hành để thuận tiện trình bày trực tiếp khi thi mà vẫn xác thực thật theo thuật toán RFC 6238.

## 3. Kiến trúc 3 Phân hệ Nghiệp vụ

1. **Phân hệ Khách hàng (`public/js/customer.js`, `map.js`, `vr360.js`, `fengshui.js`, `src/routes/properties.js`):**
   * Tìm kiếm & Bộ lọc đa tiêu chí: từ khóa, mua bán/cho thuê, loại hình, Tỉnh/Quận/Phường phân cấp, khoảng giá, diện tích, số phòng ngủ, hướng nhà, tình trạng pháp lý.
   * Tìm kiếm trên bản đồ (Map Search): Leaflet + OpenStreetMap (có chế độ vector dự phòng), khoanh vùng theo bán kính (km), hiển thị tiện ích xung quanh (trường học, bệnh viện, siêu thị, hạ tầng giao thông).
   * Trang chi tiết BĐS: Thư viện ảnh, Video HTTPS, **Toàn cảnh VR 360° tương tác**, thông số kỹ thuật, **Công cụ tính khoản vay ngân hàng**, hiện số điện thoại (ghi nhận metric), nhắn tin/đặt lịch hẹn xem nhà, báo cáo tin vi phạm và gợi ý BĐS tương tự.
   * Cá nhân hóa: Wishlist, So sánh 2–3 BĐS cạnh nhau, Lưu bộ lọc & nhận thông báo tin mới khớp nhu cầu.
   * Tin tức thị trường, Quy hoạch, Luật đất đai, Review dự án lớn & Công cụ **Xem Phong Thủy** (Bát Trạch, Ngũ Hành, Kim Lâu/Hoang Ốc/Tam Tai).

2. **Phân hệ Người bán / Môi giới (`public/js/agent.js`, `src/routes/agent.js`):**
   * Quản lý tin đăng CRUD: đăng mới, sửa, ẩn/hiện, cập nhật trạng thái (Đang bán, Đã cọc, Đã bán/thuê).
   * Hiển thị & Đẩy tin: nâng cấp Tin thường / VIP / Nổi bật, đẩy tin ngay, hẹn giờ đẩy tin, gia hạn tin, áp dụng mã giảm giá (`SAFELAND2026`, `SAFELAND20`, `VIPNEW50`).
   * Quản lý Lead & Lịch hẹn xem nhà theo luồng trạng thái.
   * Ví điện tử (VietQR, MoMo, Thẻ), gói Hội viên Pro, lịch sử giao dịch, xuất hóa đơn in/PDF và gửi hồ sơ **eKYC CCCD** xin cấp Tích xanh.
   * Thống kê hiệu quả tin đăng (lượt xem, lượt bấm xem SĐT, lượt lưu, tỷ lệ chuyển đổi).

3. **Phân hệ Quản trị & Security Operations Center (`public/js/admin.js`, `src/routes/admin.js`, `src/routes/security.js`):**
   * Kiểm duyệt tin đăng, cảnh báo tin trùng lặp, xử lý báo cáo vi phạm.
   * Quản lý người dùng, phân quyền RBAC Least Privilege, rà soát quyền định kỳ và duyệt eKYC Tích xanh.
   * Quản lý dữ liệu gốc (địa giới, dự án, tin tức, banner), Bảng giá VIP, Mã khuyến mãi, Đối soát giao dịch nạp tiền.
   * Cấu hình SEO + `/sitemap.xml` + `/robots.txt` và **Trung tâm An ninh SOC** (WAF Rules, IP Blocklist, Phòng Lab mô phỏng tấn công trực tiếp, SIEM Audit Logs, Cảnh báo bất thường, Sao lưu & Phục hồi SHA-256).

## 4. Quy tắc Bảo mật Bắt buộc khi Chỉnh sửa Code

Xem chi tiết ánh xạ đầy đủ 10 trụ cột bảo mật + Bài tập 2.1 tại [references/security-checklist.md](./references/security-checklist.md). Khi bổ sung code mới, luôn tuân thủ:

* **Tuyệt đối không dùng string concatenation trong SQL** — chỉ dùng `db.prepare('... ? ...').run/get/all(...)` với `node:sqlite`.
* **Tuyệt đối không dùng inline JS (`onclick=...`)** — giữ nguyên `Content-Security-Policy` chặt chẽ (chống XSS) và escape mọi chuỗi đầu ra bằng `esc()`.
* **Mọi route thay đổi trạng thái (POST/PUT/PATCH/DELETE)** phải đi qua CSRF middleware (`X-CSRF-Token`) và kiểm tra quyền chi tiết `requirePermission('...')`.
* **Mọi tài nguyên ngoài phải dùng HTTPS** — ngăn chặn hoàn toàn Mixed Content.
* **Mọi thao tác nhạy cảm** phải ghi nhận qua `logAudit(...)` vào hệ thống SIEM.
