# BĐS An Toàn (`realestate-secure-platform`)

Nền tảng quản lý, tra cứu và giao dịch **Bất động sản An toàn** được tổ chức theo kiến trúc bảo mật 2 phân hệ độc lập (`web-app/` + `security-scripts/`), đáp ứng đầy đủ lộ trình **4 Giai đoạn An toàn Web** (HTTPS/HSTS, CSP Level 3, WAF, Anti-DDoS, MFA/2FA TOTP, RBAC Least Privilege, Anti-IDOR, Storage Cách ly ngoài `public/`, SIEM Logging JSONL, FIM SHA-256 và Sao lưu mã hóa AES-256-GCM).

## Cấu trúc thư mục

```text
realestate-secure-platform/
├── docs/                                # Chính sách & tài liệu bảo mật (Giai đoạn 4)
│   ├── security-policy.md               # Chính sách bảo mật thông tin & phân quyền
│   ├── incident-response.md             # Quy trình báo cáo và xử lý sự cố (IRP 6 bước)
│   ├── cdn-waf-ddos-guide.md            # Hướng dẫn triển khai CDN, WAF & Anti-DDoS
│   └── audit-pentest-training-plan.md   # Kế hoạch Audit OWASP, Pentest & Đào tạo
│
├── nginx/                               # Lớp bảo mật biên (HTTPS, HSTS, WAF cơ bản)
│   ├── nginx.conf                       # Chuyển hướng HTTP->HTTPS, giới hạn tốc độ & IP
│   └── certs/                           # Chứng chỉ SSL/TLS (không đưa lên Git)
│
├── web-app/                             # PHÂN HỆ 1: Website Bất động sản an toàn
│   ├── prisma/                          # Lược đồ DB (PostgreSQL / SQLite local), seed & migrations
│   ├── public/                          # Tài nguyên công khai (css/, js/, assets/)
│   ├── views/                           # Giao diện (layouts/, auth/, properties/, admin/)
│   ├── src/
│   │   ├── config/                      # env.js, db.js, cors.js, security.js
│   │   ├── middlewares/                 # auth, rbac, owner (IDOR), rateLimit, validate, upload, waf, csrf, error
│   │   ├── modules/                     # auth/, properties/, documents/, appointments/, admin/
│   │   ├── utils/                       # hash.js, totp.js, sanitizer.js, logger.js, backup.js, mailer.js
│   │   ├── app.js                       # Khởi tạo ứng dụng & chuỗi middleware bảo mật
│   │   └── server.js                    # Điểm chạy máy chủ HTTP/HTTPS (TLS 1.2+)
│   ├── tests/                           # Bộ kiểm thử bảo mật tự động (33 test cases)
│   ├── .env.example
│   └── package.json
│
├── security-scripts/                    # PHÂN HỆ 2: Bộ kịch bản tự động hóa (Node.js CLI & Cron)
│   ├── bin/cli.js                       # Giao diện dòng lệnh bảo mật hợp nhất
│   ├── config/                          # regex-rules.js, blacklist.json, fim-baseline.json
│   ├── jobs/                            # media-auditor, listing-scanner, log-monitor, fim-watcher, auto-backup, dep-scanner, brute-force-test
│   ├── utils/                           # crypto-helper.js, magic-bytes.js, notifier.js
│   ├── scheduler.js                     # Bộ lập lịch chạy định kỳ các job phòng thủ
│   └── package.json
│
├── storage/                             # Lưu tệp người dùng NGOÀI web-app/public
│   ├── quarantine/                      # Vùng cách ly chờ quét Magic Bytes & xóa EXIF
│   └── verified/                        # images/ & documents/ (sổ đỏ tải qua API kiểm tra quyền)
│
├── logs/                                # Nhật ký JSONL dùng chung (access.log, audit.log, security-alerts.log)
├── backups/                             # Bản sao lưu DB mã hóa AES-256-GCM (daily/, weekly/)
├── .env.example
├── .gitignore
├── docker-compose.yml
├── package.json
└── README.md
```

## Hướng dẫn khởi chạy & kiểm thử nhanh

```bash
# 1. Khởi chạy Website BĐS An Toàn (HTTP :3000 & HTTPS :3443)
npm start

# 2. Chạy bộ kiểm thử bảo mật toàn diện (33 test cases: WAF, CSP, MFA, RBAC, IDOR, FIM, Backup AES-256)
npm run test:security

# 3. Kiểm tra Dependency, Node LTS, Inline Script/Style, SRI & Mixed Content
npm run audit:deps

# 4. Chạy bộ CLI bảo mật (Phân hệ 2)
npm run sec:all
npm run sec:fim:check
npm run sec:backup
npm run sec:listings
npm run sec:logs
npm run sec:media
```

## Triển khai đồng bộ bằng Docker Compose

```bash
cp .env.example .env
docker compose up -d
```
