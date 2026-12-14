# Hướng dẫn Vận hành & Kiểm thử Bộ công cụ Bảo mật — BĐS An Toàn

Tài liệu này tổng hợp kiến trúc, cấu hình `.env`, danh sách `npm scripts` và kịch bản demo từng bước cho **7 Module Bảo mật tự động hóa** (Giai đoạn 1 → 7) của nền tảng **BĐS An Toàn (`realestate-secure-platform`)**.

---

## 1. Tổng hợp 7 Nhóm kịch bản & Tiện ích dùng chung

### Hạ tầng tiện ích dùng chung
| Thành phần | Đường dẫn tệp | Chức năng chính |
|---|---|---|
| Security Logger | `scripts/utils/logger.js` | Ghi nhật ký chuẩn ISO timestamp theo cấp `INFO` / `WARN` / `CRITICAL` ra console và `logs/security.log`. |
| Alert Notifier | `scripts/utils/notifier.js` | Gửi cảnh báo qua Telegram Bot API và Email SMTP (tự động chuyển sang `dry-run` nếu chưa điền token). |
| Listing Data Adapter | `scripts/utils/listing-adapter.js` | Lớp đọc/ghi tin đăng tách biệt (`mock` với `config/mock-listings.json` hoặc `sqlite` với `web-app/prisma/dev.db`). |
| Prisma / SQLite Bridge | `scripts/utils/prisma-bridge.js` | Cầu nối truy vấn bất động sản & tạo thông báo chủ tin (hỗ trợ cả `@prisma/client` lẫn `node:sqlite` zero-dep). |
| Express IP Blocker | `middlewares/ipBlocker.js` | Đọc `config/blocked-ips.json` (tự làm mới khi file đổi) và chặn `HTTP 403 Forbidden` cho IP vi phạm. |

### Bảng 7 Module Bảo mật (Giai đoạn 1 → 7)
| Giai đoạn | Module | Tệp nguồn & Cấu hình chính | Lệnh npm chạy | Mô tả cơ chế bảo vệ |
|---|---|---|---|---|
| **1/5** | Kiểm duyệt tệp & xử lý ảnh | `scripts/security/media-auditor.js`<br>`scripts/security/test-media-auditor.js`<br>`storage/quarantine/`, `storage/public/uploads/`, `storage/private/docs/` | `npm run audit:media`<br>`npm run audit:media:once`<br>`npm run test:media` | Kiểm tra **Magic Bytes** (`JPEG`, `PNG`, `WEBP`, `PDF`), chặn đổi đuôi giả mạo; dùng `sharp` xóa toàn bộ EXIF GPS & gắn watermark bán trong suốt. |
| **2/5** | Rà soát tin đăng lừa đảo | `scripts/security/listing-scanner.js`<br>`config/blacklist.json`<br>`config/mock-listings.json`<br>`scripts/security/test-listing-scanner.js` | `npm run scan:listings`<br>`npm run scan:listings:once`<br>`npm run test:listings` | Lập lịch bằng `node-cron` (`--once` chạy ngay) quét từ khóa lừa cọc, chuẩn hóa SĐT so với blacklist, kiểm tra URL ngoài `allowedDomains`, gắn `PENDING_REVIEW`. |
| **3/5** | Giám sát log & chặn IP realtime | `scripts/security/log-monitor.js`<br>`middlewares/ipBlocker.js`<br>`config/blocked-ips.json`<br>`scripts/security/simulate-attacks-log.js`<br>`scripts/security/test-log-monitor.js` | `npm run monitor:logs`<br>`npm run simulate:attacks`<br>`npm run test:log-monitor` | Tail `logs/access.log` theo byte offset; phát hiện SQLi/XSS query, bot scraping & spam form theo sliding window; tự ghi IP vào `config/blocked-ips.json` và chặn `403`. |
| **4/5** | FIM SHA-256 & Sao lưu AES-256-GCM | `scripts/security/fim-watcher.js`<br>`scripts/security/auto-backup.js`<br>`scripts/security/restore-backup.js`<br>`config/fim-baseline.json`<br>`backups/primary/`, `backups/secondary/`<br>`scripts/security/test-stage4.js` | `npm run fim:init`<br>`npm run fim:watch`<br>`npm run fim:check`<br>`npm run backup:run -- --once`<br>`npm run backup:restore -- <file.enc>`<br>`npm run test:stage4` | Giám sát SHA-256 realtime (`chokidar` + quét định kỳ) phát hiện sửa/xóa tệp hoặc chèn Web Shell; sao lưu nén gzip + mã hóa **`aes-256-gcm`** `[IV 12B][AuthTag 16B][Ciphertext]` lưu song song 2 nơi + phát hiện giả mạo 1-byte khi khôi phục. |
| **5/5** | Quét lỗ hổng npm & Brute-force test | `scripts/security/dep-scanner.js`<br>`scripts/security/brute-force-test.js`<br>`logs/audit-reports/`<br>`scripts/security/test-stage5.js` | `npm run security:deps`<br>`npm run test:bruteforce`<br>`npm run test:stage5` | Chạy `npm audit --json` qua `execFile` (`shell: false`), xuất báo cáo JSON/Markdown vào `logs/audit-reports/`, báo `CRITICAL` nếu có `high`/`critical`; kiểm thử Rate Limit (`429`/`423`) ép ràng buộc chỉ chạy trên `localhost`/`127.0.0.1`/`::1`. |
| **6/7** | Phát hiện bất thường giá BĐS | `scripts/security/price-anomaly-detector.js`<br>`web-app/src/utils/price-anomaly.js`<br>`scripts/utils/prisma-bridge.js`<br>`web-app/prisma/schema.prisma`<br>`scripts/security/test-price-anomaly.js` | `npm run scan:price-anomaly`<br>`npm run scan:price-anomaly:once`<br>`npm run test:price-anomaly` | Tính đơn giá/m² theo `(district, propertyType, transactionType)` kèm chuẩn hóa tên quận/huyện; tính $\mu$ và $\sigma$; gắn cờ `PRICE_ALERT` cả realtime (`/dang-tin`) lẫn batch cron khi giảm $\ge 45\%$ hoặc lệch dưới $2\sigma$. |
| **7/7** | Dọn dẹp rác, hết hạn & ẩn danh | `scripts/security/data-retention-cleaner.js`<br>`scripts/utils/prisma-bridge.js`<br>`scripts/security/test-data-retention.js` | `npm run cleanup:dry-run`<br>`npm run cleanup:retention`<br>`npm run test:retention` | Chạy `0 3 * * *` (`--once`, `--dry-run`): (A) xóa tệp mồ côi vượt grace period 24h; (B) hết hạn tin `> 45` ngày sang `EXPIRED` & nhắc gia hạn; (C) ẩn danh SĐT (`091****678`) giao dịch `> 90` ngày và xóa vĩnh viễn sổ đỏ cũ. |
| **9** | Quên mật khẩu chuẩn OWASP + Audit SIEM | `web-app/src/modules/auth/auth.service.js`<br>`web-app/src/middlewares/recaptcha.middleware.js`<br>`scripts/security/log-monitor.js`<br>`scripts/security/test-password-reset.js` | `npm run test:password-reset`<br>`npm run monitor:logs` | Token CSPRNG băm SHA-256 dùng 1 lần, Argon2id, chống User Enumeration & Host Header Injection (`APP_URL`), bắt buộc 2FA TOTP cho Admin, thu hồi mọi session cũ (`token_version`), giám sát `logs/audit.log`. |

---

## 2. Hướng dẫn thiết lập `.env`

Tạo tệp `.env` từ mẫu gốc trước khi chạy hệ thống hoặc demo:

```powershell
Copy-Item .env.example .env
```

### Sinh khóa mã hóa 32-byte (64 ký tự hex) cho `BACKUP_ENCRYPTION_KEY`
Module 4 (`auto-backup.js` và `restore-backup.js`) **từ chối chạy** nếu khóa thiếu hoặc không đúng 64 ký tự hex. Tạo khóa ngẫu nhiên chuẩn mật mã bằng lệnh:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Dán chuỗi 64 ký tự hex nhận được vào `.env`:

```dotenv
BACKUP_ENCRYPTION_KEY=<64-ky-tu-hex-vua-sinh>
```

### Bảng tóm tắt các biến môi trường chính
| Biến | Giá trị mẫu | Ý nghĩa |
|---|---|---|
| `SECURITY_LOG_FILE` | `logs/security.log` | Đường dẫn tệp nhật ký tập trung cho cả 5 module |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | *(để trống nếu chưa dùng)* | Kênh gửi cảnh báo Telegram; khi để trống `notifier.js` chạy `dry-run` an toàn |
| `MEDIA_WATERMARK_TEXT` | `BĐS An Toàn · Xác thực Sổ đỏ` | Chữ watermark đóng lên ảnh đã qua kiểm duyệt |
| `LISTING_SCAN_CRON` | `*/5 * * * *` | Chu kỳ quét tin đăng lừa đảo (mặc định 5 phút/lần) |
| `LISTING_ADAPTER_DRIVER` | `mock` *(hoặc `sqlite`)* | Nguồn dữ liệu cho `listing-scanner.js` |
| `LOG_MONITOR_WINDOW_SECONDS`, `LOG_MONITOR_SCRAPE_THRESHOLD`, `LOG_MONITOR_SPAM_THRESHOLD` | `60`, `30`, `5` | Cửa sổ trượt và ngưỡng phát hiện Scraping / Spam form |
| `FIM_WATCH_DIRS`, `FIM_BASELINE_FILE`, `FIM_PERIODIC_SCAN_SECONDS` | `web-app/src,middlewares,scripts/security`, `config/fim-baseline.json`, `60` | Danh sách thư mục giám sát SHA-256, tệp baseline và chu kỳ quét lại |
| `BACKUP_CRON`, `BACKUP_SOURCE_PATH`, `BACKUP_PRIMARY_DIR`, `BACKUP_SECONDARY_DIR`, `BACKUP_RETENTION_COUNT` | `0 2 * * *`, `web-app/prisma/dev.db`, `backups/primary`, `backups/secondary`, `7` | Lịch sao lưu 02:00 sáng, tệp/thư mục nguồn, 2 vị trí lưu trữ và số bản giữ lại tối đa |
| `AUDIT_REPORTS_DIR` | `logs/audit-reports` | Thư mục xuất báo cáo `npm audit` (`.json` & `.md`) |
| `BRUTE_FORCE_TARGET_URL`, `BRUTE_FORCE_TEST_EMAIL`, `BRUTE_FORCE_ATTEMPTS` | `http://localhost:3000/api/auth/login`, `bruteforce-probe@localhost.local`, `15` | Cấu hình kiểm thử Rate Limiting cục bộ |
| `PRICE_SCAN_CRON`, `PRICE_DROP_THRESHOLD`, `PRICE_MIN_SAMPLES`, `PRICE_DB_DRIVER` | `*/10 * * * *`, `0.45`, `3`, `sqlite` | Chu kỳ quét bất thường giá, ngưỡng giảm sàn (45%), số mẫu tối thiểu/nhóm và driver DB |
| `CLEANUP_CRON`, `ORPHAN_GRACE_HOURS`, `LISTING_EXPIRE_DAYS`, `DATA_RETENTION_DAYS` | `0 3 * * *`, `24`, `45`, `90` | Lịch dọn dẹp 03:00 sáng, thời gian ân hạn tệp mới (giờ), ngưỡng hết hạn tin và ngưỡng ẩn danh dữ liệu (ngày) |

---

## 3. Kịch bản chạy Demo từng Module (Phục vụ kiểm thử & bảo vệ đồ án)

> **Lưu ý:** Nếu chưa bật máy chủ web cục bộ, hãy khởi động trước ở một cửa sổ terminal:
> ```powershell
> npm start
> ```
> Máy chủ sẽ lắng nghe HTTP tại `http://localhost:3000` và HTTPS tại `https://localhost:3443`.

### Demo Giai đoạn 1 — Kiểm duyệt tệp & Xóa EXIF (`media-auditor.js`)
```powershell
npm run test:media
# Hoặc quét thủ công một lần thư mục storage/quarantine/:
npm run audit:media:once
```
- **Kết quả kỳ vọng:** Tệp giả mạo đổi đuôi (`.txt` → `.jpg`/`.pdf`) bị từ chối với lý do `INVALID_MAGIC_BYTES` hoặc `EXTENSION_MISMATCH`, ghi log `WARN` và xóa khỏi `storage/quarantine/`; ảnh hợp lệ được xóa EXIF GPS, gắn watermark và xuất sang `storage/public/uploads/`.

### Demo Giai đoạn 2 — Rà soát tin đăng lừa đảo (`listing-scanner.js`)
```powershell
npm run scan:listings:once
npm run test:listings
```
- **Kết quả kỳ vọng:** Tin sạch giữ nguyên `ACTIVE`; các tin chứa từ khóa lừa cọc, số điện thoại trong `config/blacklist.json` hoặc domain ngoài `allowedDomains` chuyển ngay sang `PENDING_REVIEW` kèm mảng `flagReasons` chi tiết.

### Demo Giai đoạn 3 — Giám sát `access.log` & Chặn IP (`log-monitor.js` + `ipBlocker.js`)
```powershell
npm run test:log-monitor
# Hoặc chạy 2 terminal song song:
# Terminal 1: npm run monitor:logs
# Terminal 2: npm run simulate:attacks
```
- **Kết quả kỳ vọng:** Nhận diện SQLi trên query (`?minPrice=100' OR '1'='1`), bot cào (> 30 req/60s) và spam form (> 5 POST/60s), ghi IP tấn công vào `config/blocked-ips.json`, log `CRITICAL` và middleware `middlewares/ipBlocker.js` trả `HTTP 403 Forbidden`.

### Demo Giai đoạn 4 — FIM SHA-256 & Sao lưu / Khôi phục AES-256-GCM
```powershell
# Kiểm thử tự động toàn bộ Giai đoạn 4 (bao gồm giả lập chèn shell.js & sửa 1 byte tệp .enc):
npm run test:stage4

# Hoặc thao tác CLI từng bước:
npm run fim:init
npm run fim:check
npm run backup:run -- --once
npm run backup:restore -- backups/primary/<ten-tep>.enc --out backups/restored/dev-khoi-phuc.db
```
- **Kết quả kỳ vọng:**
  - `fim:watch` phát hiện ngay lập tức khi có tệp lạ (`shell.js`), tệp sửa đổi hoặc tệp bị xóa (`CRITICAL`).
  - `backup:run -- --once` xuất hai bản `.enc` có SHA-256 giống hệt nhau tại `backups/primary/` và `backups/secondary/`.
  - `backup:restore` giải mã khớp 100% SHA-256 bản gốc; nếu tệp `.enc` bị sửa dù chỉ **1 byte**, GCM từ chối giải mã và báo lỗi xác thực.

### Demo Giai đoạn 5 — Quét lỗ hổng thư viện & Kiểm thử Brute-force
```powershell
# 1. Quét lỗ hổng npm audit và xuất báo cáo vào logs/audit-reports/
npm run security:deps

# 2. Thử URL công cộng để chứng minh cơ chế chặn bảo mật (bị từ chối ngay):
npm run test:bruteforce -- --url https://example.com/login

# 3. Kiểm thử thực tế trên endpoint localhost đang chạy (RATE-AUTH-001 giới hạn 20 req/60s -> kích hoạt 429):
npm run test:bruteforce -- --url http://localhost:3000/api/auth/login --attempts 25

# 4. Chạy bộ test tự động toàn bộ Module 5:
npm run test:stage5
```

### Demo Giai đoạn 6 — Phát hiện bất thường giá BĐS (`price-anomaly-detector.js`)
```powershell
# Kiểm thử tự động trên dữ liệu mẫu (4 tin chuẩn 50-60tr/m² + 1 tin 20tr/m² + 1 tin gõ nhầm 5 triệu):
npm run test:price-anomaly

# Quét trực tiếp một lần trên cơ sở dữ liệu hiện tại:
npm run scan:price-anomaly -- --once
```

### Demo Giai đoạn 7 — Dọn dẹp rác, Hết hạn tin & Ẩn danh dữ liệu (`data-retention-cleaner.js`)
```powershell
# 1. Chạy thử an toàn (--dry-run): thống kê các mục SẼ xử lý nhưng không xóa tệp/sửa DB:
npm run cleanup:dry-run

# 2. Chạy dọn dẹp ngay một lần trên dữ liệu thực tế:
npm run cleanup:retention -- --once

# 3. Chạy kịch bản kiểm thử toàn diện (tệp >24h, tệp 1 phút, tin 50 ngày, giao dịch 100 ngày + PDF sổ đỏ):
npm run test:retention
```

### Demo Giai đoạn 9 — Quên mật khẩu chuẩn OWASP & Giám sát `audit.log`
```powershell
# Kiểm thử tự động đầy đủ 6 kịch bản OWASP + Referrer-Policy: no-referrer + log-monitor:
npm run test:password-reset
```
- **Kết quả kỳ vọng (6 kịch bản nghiệm thu):**
  1. Chống User Enumeration: Email tồn tại và không tồn tại đều trả `HTTP 200` với thông điệp trung tính giống hệt nhau.
  2. Chống Host Header Injection: Kèm `Host: evil-attacker.com` → liên kết reset gửi đi vẫn dùng `APP_URL`.
  3. Bảo mật Token: DB chỉ lưu bản băm SHA-256 (`password_reset_tokens.token_hash`), token cũ vô hiệu hóa khi xin mới, chỉ dùng được đúng 1 lần.
  4. Chính sách mật khẩu & 2FA Admin: Từ chối mật khẩu `<= 12` ký tự hoặc trùng mật khẩu cũ (`400`), băm `argon2id`; Admin bật 2FA bị chặn `403` nếu thiếu/sai TOTP và giữ nguyên cấu hình 2FA sau khi đổi mật khẩu.
  5. Hủy toàn bộ phiên cũ: Cookie session trước khi reset bị trả `401 Unauthorized` ngay sau khi đặt lại mật khẩu.
  6. Audit Log & Alerting: `logs/audit.log` ghi đủ JSONL và `log-monitor.js` chặn IP spam vào `config/blocked-ips.json` kèm cảnh báo `CRITICAL`.

---

## 4. Rà soát toàn bộ `npm scripts` trong `package.json`

| Nhóm | Lệnh npm | Mục đích |
|---|---|---|
| **Web App & DB** | `npm start`, `npm run start:https`, `npm run db:seed` | Khởi chạy server HTTP (`3000`) / HTTPS (`3443`), nạp dữ liệu mẫu |
| **Kiểm thử ứng dụng** | `npm run test:security`, `npm run audit:deps` | Bộ test bảo mật ứng dụng web (34/34 test) & kiểm tra zero-deps / SRI / Mixed Content |
| **Giai đoạn 1 (Media)** | `npm run audit:media`, `npm run audit:media:once`, `npm run test:media` | Chạy realtime watcher, quét 1 lần và test Magic Bytes / EXIF / Watermark |
| **Giai đoạn 2 (Tin đăng)** | `npm run scan:listings`, `npm run scan:listings:once`, `npm run test:listings` | Lập lịch cron hoặc quét 1 lần tin đăng lừa đảo + kiểm thử |
| **Giai đoạn 3 (Access Log)** | `npm run monitor:logs`, `npm run simulate:attacks`, `npm run test:log-monitor` | Theo dõi `access.log`, giả lập tấn công và kiểm thử middleware `403` |
| **Giai đoạn 4 (FIM & Backup)** | `npm run fim:init`, `npm run fim:watch`, `npm run fim:check`, `npm run backup:run`, `npm run backup:restore`, `npm run test:stage4` | Baseline SHA-256, theo dõi realtime, sao lưu AES-256-GCM 2 vùng & khôi phục |
| **Giai đoạn 5 (Audit & Brute-force)** | `npm run security:deps`, `npm run test:bruteforce`, `npm run test:stage5` | Quét lỗ hổng `npm audit`, kiểm thử chống dò mật khẩu loopback & test tổng hợp |
| **Giai đoạn 6 (Bất thường giá BĐS)** | `npm run scan:price-anomaly`, `npm run scan:price-anomaly:once`, `npm run test:price-anomaly` | Giám sát đơn giá/m² theo khu vực ($\mu$, $\sigma$), gắn cờ `PRICE_ALERT` & cảnh báo người đăng |
| **Giai đoạn 7 (Dọn dẹp & Ẩn danh)** | `npm run cleanup:dry-run`, `npm run cleanup:retention`, `npm run test:retention` | Xóa tệp mồ côi (`>24h`), hết hạn tin quá ngày (`EXPIRED`) & mask SĐT / xóa sổ đỏ giao dịch cũ (`>90d`) |
| **Giai đoạn 9 (Quên mật khẩu OWASP)** | `npm run test:password-reset`, `npm run monitor:logs` | Kiểm thử 6 kịch bản Quên mật khẩu OWASP, 2FA Admin, thu hồi session & giám sát `logs/audit.log` |
| **CLI hợp nhất cũ (`security-scripts/`)** | `npm run sec:cli`, `npm run sec:all`, `npm run sec:fim:init`, `npm run sec:fim:check`, `npm run sec:schedule` | Bộ lệnh điều phối tổng trong `security-scripts/` |
