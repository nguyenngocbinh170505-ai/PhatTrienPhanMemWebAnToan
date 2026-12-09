# SafeLand Pro — Website Quản lý & Đăng tin Bất động sản An toàn (Node.js)

Đồ án môn **Phát triển phần mềm web an toàn**, xây dựng bằng **Node.js thuần (`v22+/v24+` với `node:sqlite`, 0 external dependencies — 0 CVE)** đáp ứng đầy đủ **10 trụ cột An toàn Web + Bài tập 2.1 (HTTPS/Let's Encrypt)** cùng 3 phân hệ nghiệp vụ hoàn chỉnh.

## Chạy nhanh sau khi `git clone`

```bash
# Yêu cầu: Node.js >= 22 (khuyến nghị Node 24)
npm start
```

> Khi chạy `npm start`, hệ thống tự động:
> 1. Khởi tạo cơ sở dữ liệu SQLite (`data/safeland.db`) với **24 bất động sản** (đầy đủ ảnh thực tế, VR 360° HD và video thực tế MP4).
> 2. Tự sinh chứng chỉ TLS tự ký cục bộ (`certs/server.key`, `certs/server.crt`) nếu máy có OpenSSL.
> 3. Mở đồng thời **HTTP** (`http://localhost:3000`) và **HTTPS TLSv1.2+** (`https://localhost:3443`).

### Các lệnh hữu ích

| Lệnh | Chức năng |
| :--- | :--- |
| `npm start` | Chạy máy chủ kép HTTP (3000) & HTTPS (3443) |
| `npm run start:https` | Bật chế độ tự động chuyển hướng 301 HTTP → HTTPS |
| `npm run test:security` | Chạy bộ **14 bài kiểm thử bảo mật & nghiệp vụ tự động** |
| `npm run cert:gen` | Sinh lại chứng chỉ SSL/TLS cục bộ |
| `npm run backup` | Tạo bản sao lưu dữ liệu kèm mã băm SHA-256 |
| `node --no-warnings scripts/refresh-db.js` | Làm mới dữ liệu mẫu về trạng thái ban đầu |

## Tài khoản Demo (đã tích hợp nút điền nhanh trên giao diện Đăng nhập)

| Vai trò | Email | Mật khẩu | MFA / 2FA |
| :--- | :--- | :--- | :--- |
| Admin | `admin@safeland.vn` | `Admin@SafeLand2026!` | Bắt buộc (TOTP) |
| Kiểm duyệt viên | `mod@safeland.vn` | `Mod@SafeLand2026!` | Bắt buộc (TOTP) |
| Kế toán | `ketoan@safeland.vn` | `Ketoan@SafeLand2026!` | Bắt buộc (TOTP) |
| Môi giới 1 (Tích xanh) | `moigioi@safeland.vn` | `Agent@SafeLand2026!` | Tùy chọn |
| Môi giới 2 (Chờ eKYC) | `moigioi2@safeland.vn` | `Agent2@SafeLand2026!` | Tùy chọn |
| Khách hàng | `khachhang@safeland.vn` | `Khach@SafeLand2026!` | Tùy chọn |

## Quy ước làm việc nhóm trên Git

* Không bao giờ commit thư mục `certs/`, `data/`, `backups/` hay file `.env` (đã chặn sẵn trong `.gitignore`).
* Mỗi thành viên tạo nhánh riêng theo tính năng (`git checkout -b feat/ten-tinh-nang`) rồi mở Pull Request vào `main`.
* Trước khi tạo Pull Request, luôn chạy `npm run test:security` để đảm bảo **14/14 test bảo mật đều PASS**.
* Xem đầy đủ kiến trúc và checklist 10 trụ cột bảo mật tại `.agents/skills/secure-real-estate-web/SKILL.md`.
