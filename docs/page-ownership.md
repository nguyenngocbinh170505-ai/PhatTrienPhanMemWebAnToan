# Bảng Phân công & Sở hữu Giao diện theo 7 Trang (`BĐS An Toàn`)

Tài liệu này định nghĩa ranh giới bố cục, mã nguồn, API và trách nhiệm bảo mật cho **7 trang độc lập** trên cùng một App Shell dùng chung, giúp các thành viên trong nhóm làm việc song song mà không gây xung đột Git.

## 1. Khung vỏ dùng chung (App Shell — Bảo trì tập trung)

| Thành phần | Tệp mã nguồn | Trách nhiệm |
|---|---|---|
| **Server Clean URL Fallback** | `web-app/src/router.js` | Phục vụ `views/layouts/main.html` cho mọi Clean URL không có đuôi file tĩnh, trả `404` cho asset thiếu & `/api/*` không hợp lệ |
| **App Shell HTML** | `web-app/views/layouts/main.html` | Header kính mờ, Footer, Universal Modal, Toast Stack, 6 vùng mount trang tĩnh (`0` inline script/style) |
| **Design System & Keycap 3D** | `web-app/public/css/styles.css`, `web-app/public/css/uiverse-elements.css` | Token Quiet Luxury Đá vôi (`#F1F1EE`) & Rêu Ngọc Đậm (`#1A3C2E`), hệ nút Phím cơ 3D có hover |
| **Client Clean URL Router** | `web-app/public/js/router.js` | Ánh xạ History API (`/`, `/mua-ban`, `/cho-thue`, `/bat-dong-san/:id`, `/dang-tin`, `/phap-ly`, `/dang-nhap`, `/dang-ky`, `/admin`) & cầu nối hash cũ |
| **Animation Engine & Shell** | `web-app/public/js/luxury-motion.js`, `web-app/public/js/app.js`, `web-app/public/js/api.js` | Cinema Editorial Reveal (`IntersectionObserver`), quản lý phiên đăng nhập, thông báo chuông, CSRF header & lazy-load Admin |

---

## 2. Bảng phân việc chi tiết theo 7 Trang Độc lập

| Trang | Đường dẫn sạch (URL) | Tệp View | Tệp CSS riêng | Tệp JS riêng | API Backend sử dụng | Yêu cầu bảo mật bắt buộc |
|---|---|---|---|---|---|---|
| **1. Trang chủ (Showcase)** | `/` | `web-app/views/properties/home.html` | `web-app/public/css/pages/home.css` | `web-app/public/js/pages/home.page.js` (+ `sylva-hero.js`, `threeui-topo-shader.js`) | `GET /api/properties?sort=featured` | CSP `SAMEORIGIN` cục bộ chỉ cho iframe `inner-green-3d.html`, `0` Mixed Content, `0` DOM Admin |
| **2. Danh mục Mua bán / Cho thuê** | `/mua-ban`, `/cho-thue`, `/danh-muc` | `web-app/views/properties/catalog.html` | `web-app/public/css/pages/catalog.css` | `web-app/public/js/pages/catalog.page.js` | `GET /api/properties`, `GET /api/meta` | Truy vấn tham số hóa chống SQLi, lọc WAF trên query string, escape HTML chống Reflected/Stored XSS |
| **3. Chi tiết Bất động sản** | `/bat-dong-san/:id` | `web-app/views/properties/detail.html` | `web-app/public/css/pages/detail.css` | `web-app/public/js/pages/detail.page.js` | `GET /api/properties/:id`, `POST /api/properties/:id/reveal-phone`, `POST /api/properties/:id/leads`, `GET /videos/*.mp4` | Che mờ SĐT gốc trước khi bấm, CSRF Token trên form đặt lịch, Rate Limit chống spam lịch hẹn, HTTP 206 video streaming |
| **4. Kênh Môi giới & Đăng tin** | `/dang-tin` | `web-app/views/properties/agent.html` | `web-app/public/css/pages/agent.css` | `web-app/public/js/pages/agent.page.js` | `/api/agent/listings`, `/api/agent/uploads`, `/api/agent/leads`, `/api/documents/upload` | RBAC `agent:listings`, kiểm tra Magic Bytes nhị phân, xóa EXIF GPS, lưu ngoài `public/` (`storage/verified/`), chống IDOR `owner.middleware.js` |
| **5. Đăng nhập / Đăng ký / MFA** | `/dang-nhap`, `/dang-ky` | `web-app/views/auth/auth-portal.html` | `web-app/public/css/pages/auth.css` | `web-app/public/js/pages/auth.page.js` | `/api/auth/login`, `/api/auth/verify-mfa`, `/api/auth/register/send-otp`, `/api/auth/register`, `/api/auth/recovery-request` | Chính sách mật khẩu mạnh (`>12` ký tự), khóa tạm 423/429 chống Brute-force, MFA TOTP RFC 6238, Cookie `HttpOnly` + `SameSite=Strict` |
| **6. Pháp lý & Bảo mật** | `/phap-ly` | `web-app/views/security/policy.html` | `web-app/public/css/pages/security.css` | `web-app/public/js/pages/security.page.js` | `GET /api/security/policy`, `POST /api/security/incidents` | Công bố minh bạch NĐ 13/2023/NĐ-CP, SLA Ứng cứu sự cố (IRP), kiểm chứng tài liệu `docs/*.md`, CSRF trên gửi báo cáo sự cố |
| **7. Quản trị SOC Admin** | `/admin` | `web-app/views/admin/soc-dashboard.html` | `web-app/public/css/pages/admin.css` | `web-app/public/js/pages/admin.page.js` | `/api/admin/*`, `/api/admin/security/*` | **Chỉ lazy-load & mount khi đã xác thực quyền `admin:panel`**, bắt buộc 2FA TOTP, Least Privilege (Kế toán không vào được mục bảo mật/kiểm duyệt), nhật ký SIEM JSONL |

---

## 3. Quy tắc phối hợp Git theo trang
1. Mỗi thành viên chỉ sửa cặp tệp `css/pages/<trang>.css`, `js/pages/<trang>.page.js` và `views/.../<trang>.html` được phân công.
2. Không viết inline `<style>` hoặc inline `<script>` trong HTML để giữ `npm run audit:deps` luôn **6/6 PASS**.
3. Sau khi sửa tệp thuộc `web-app/src/`, chạy `npm run sec:fim:init` để cập nhật mã băm FIM SHA-256 trước khi chạy `npm run test:security`.
