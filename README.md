# HTB Land — Website Quản lý & Đăng tin Bất động sản An toàn (Node.js)

🌐 **Website trực tuyến 24/7:** [https://htbland.nguyenngocbinh1705.id.vn](https://htbland.nguyenngocbinh1705.id.vn) *(tên miền phụ song song: [https://nguyenngocbinh1705.id.vn](https://nguyenngocbinh1705.id.vn))*

Đồ án **HTB Land** xây dựng bằng **Node.js thuần (`v22+/v24+` với `node:sqlite`, 0 external dependencies — 0 CVE)** đáp ứng đầy đủ **10 trụ cột An toàn Web** (HTTPS/TLS, HSTS, CSP, WAF thời gian thực, Anti-DDoS Rate Limit, Strong Password + Email OTP + MFA/2FA TOTP, RBAC Least Privilege, SIEM Audit Logs, Security Policy, Backup & Restore SHA-256) cùng **3 phân hệ nghiệp vụ** (Khách hàng, Môi giới, Quản trị & SOC).

## Chạy nhanh trên máy cục bộ

```bash
# Yêu cầu: Node.js >= 22 (khuyến nghị Node 24)
npm start
```

> Khi chạy `npm start`, hệ thống tự động:
> 1. Khởi tạo SQLite (`data/safeland.db`) với **48 bất động sản** đa dạng 9 loại hình trên 12 tỉnh/thành (đầy đủ 22 ảnh thực tế, 9 ảnh VR 360° HD WebGL và 7 video thực tế MP4 streaming HTTP 206).
> 2. Tự sinh chứng chỉ TLS cục bộ (`certs/server.key`, `certs/server.crt`) và mở đồng thời **HTTP (`3000`)** & **HTTPS TLSv1.2+ (`3443`)**.

### Cấu hình gửi Email OTP & Trợ lý tư vấn AI (tùy chọn)
Copy `.env.example` thành `.env` (tệp `.env` nằm trong `.gitignore`, tuyệt đối không đẩy lên Git):
* `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM`: Gmail + Mật khẩu ứng dụng (16 ký tự) để gửi Email OTP đăng ký thật.
* `GEMINI_API_KEY` *(hoặc `GROQ_API_KEY` / `OPENAI_API_KEY`)*: kích hoạt Trợ lý tư vấn AI đa lĩnh vực tự động dò model mới nhất (nếu để trống vẫn chạy AI chuyên ngành BĐS nội bộ + kết nối trực tiếp Môi giới).

### Các lệnh hữu ích

| Lệnh | Chức năng |
| :--- | :--- |
| `npm start` | Chạy máy chủ HTTP (3000) & HTTPS (3443) |
| `npm run start:https` | Bật chuyển hướng tự động 301 HTTP → HTTPS |
| `npm run audit:deps` | Kiểm tra tự động Node.js LTS, 0 dependencies ngoài, SRI & Mixed Content |
| `npm run test:security` | Chạy bộ **31 bài kiểm thử bảo mật & nghiệp vụ tự động** |
| `npm run cert:gen` | Sinh lại chứng chỉ SSL/TLS cục bộ |
| `npm run backup` | Tạo bản sao lưu SQLite kèm kiểm tra toàn vẹn SHA-256 |
| `node --no-warnings scripts/refresh-db.js` | Làm mới dữ liệu mẫu về trạng thái ban đầu |

## Tài khoản trải nghiệm nhanh

| Vai trò | Email | Mật khẩu | MFA / 2FA |
| :--- | :--- | :--- | :--- |
| Admin | `admin@safeland.vn` | `Admin@SafeLand2026!` | Bắt buộc (TOTP) |
| Kiểm duyệt viên | `mod@safeland.vn` | `Mod@SafeLand2026!` | Bắt buộc (TOTP) |
| Kế toán | `ketoan@safeland.vn` | `Ketoan@SafeLand2026!` | Bắt buộc (TOTP) |
| Môi giới 1 (Tích xanh) | `moigioi@safeland.vn` | `Agent@SafeLand2026!` | Tùy chọn |
| Môi giới 2 (Chờ eKYC) | `moigioi2@safeland.vn` | `Agent2@SafeLand2026!` | Tùy chọn |
| Khách hàng | `khachhang@safeland.vn` | `Khach@SafeLand2026!` | Tùy chọn |

## Bộ Tài liệu Quản trị, Vận hành An ninh & Hạ tầng (`docs/`)

| Tài liệu | Nội dung chính |
| :--- | :--- |
| `docs/SECURITY_POLICY.md` | Chính sách An toàn Thông tin, phân loại dữ liệu, RBAC, MFA & tuân thủ Nghị định 13/2023/NĐ-CP |
| `docs/INCIDENT_RESPONSE_PLAN.md` | Quy trình Ứng cứu Sự cố 6 bước (NIST), cam kết SLA theo mức độ & kịch bản ứng cứu nhanh (Playbooks) |
| `docs/CDN_WAF_DDOS_GUIDE.md` | Hướng dẫn triển khai phòng thủ 3 tầng: Cloudflare CDN/WAF/Anti-DDoS, Nginx `limit_req`/`limit_conn` & Vietnix |
| `docs/AUDIT_PENTEST_TRAINING_PLAN.md` | Kế hoạch Audit OWASP Top 10/ASVS, Pentest bên thứ 3 (1–2 lần/năm) & Đào tạo văn hóa bảo mật 12 tháng |

## Quy ước làm việc nhóm trên Git

* Không bao giờ commit thư mục `certs/`, `data/`, `backups/` hay tệp `.env` (đã chặn sẵn trong `.gitignore`).
* Mỗi thành viên tạo nhánh riêng (`git checkout -b feat/ten-tinh-nang`), chạy `npm run test:security` đảm bảo **31/31 PASS** trước khi tạo Pull Request vào `main`.
* Mọi bản merge vào `main` sẽ tự động deploy lên **https://htbland.nguyenngocbinh1705.id.vn** và **https://nguyenngocbinh1705.id.vn** qua Render Blueprint (`render.yaml`).
