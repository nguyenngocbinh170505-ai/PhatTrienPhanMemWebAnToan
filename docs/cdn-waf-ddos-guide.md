# Hướng dẫn Triển khai CDN, WAF Cloud & Phòng chống DDoS — HTB Land

Tài liệu hướng dẫn cấu hình lớp phòng thủ mạng & tầng biên (Edge) kết hợp với tường lửa ứng dụng sẵn có của **HTB Land** để đạt chuẩn bảo vệ Giai đoạn 3 (WAF + Anti-DDoS + CDN).

---

## 1. Kiến trúc Phòng thủ 3 Tầng (Multi-Layer DDoS & WAF)

```mermaid
flowchart LR
  U["Người dùng / Botnet"] --> E["Tầng 1: CDN & Anti-DDoS Edge<br/>(Cloudflare / Vietnix AntiDDoS)"]
  E --> P["Tầng 2: Reverse Proxy<br/>(Nginx / Apache + TLS 1.3 + limit_req + ModSecurity)"]
  P --> A["Tầng 3: Ứng dụng HTB Land (Node.js)<br/>(Slowloris Timeouts + RateLimit 3 tầng + WAF 5 Rules + Auto-Ban IP)"]
```

- **Tầng 1 (Edge CDN / Anti-DDoS):** Hấp thụ tấn công L3/L4 (SYN Flood, UDP Flood, Amplification) và lọc phần lớn lưu lượng L7 độc hại trước khi chạm vào máy chủ gốc; phân tán tải tài nguyên tĩnh (ảnh BĐS, ảnh VR 360°, CSS/JS).
- **Tầng 2 (Reverse Proxy — Nginx/Apache):** Chấm dứt TLS 1.2/1.3 (Let's Encrypt), áp dụng HSTS, giới hạn số kết nối đồng thời (`limit_conn`) và tần suất request (`limit_req`), tùy chọn gắn ModSecurity với bộ luật **OWASP Core Rule Set (CRS)**.
- **Tầng 3 (Ứng dụng HTB Land):**
  - Chống Slowloris (`headersTimeout=15s`, `requestTimeout=30s`, `keepAliveTimeout=5s`, `maxHeadersCount=64` trong `server.js`).
  - Giới hạn kích thước body tối đa 5MB (`src/router.js`).
  - Rate Limiter cửa sổ trượt 3 tầng (`auth: 20 req/phút`, `api: 180 req/phút`, `global: 400 req/phút`).
  - WAF thời gian thực 5 nhóm rule (`SQLi`, `XSS`, `Path Traversal`, `Command Injection`, `SSRF`) lưu bền vững trong SQLite + **Auto-Ban IP** tự động khóa 1 giờ.

---

## 2. Cấu hình Cloudflare CDN, WAF & Anti-DDoS (Khuyến nghị)

### Bước 1: Kích hoạt Proxy & Ẩn IP Máy chủ Gốc (Origin Cloaking)
1. Trỏ DNS tên miền (`nguyenngocbinh1705.id.vn` hoặc domain production) về máy chủ/Render và bật **Proxy Status = Proxied (Đám mây cam)**.
2. Nếu triển khai trên VPS riêng (Nginx/Apache), cấu hình Firewall máy chủ (`ufw` / `iptables` / Security Group) **chỉ cho phép cổng 80/443 từ dải IP chính thức của Cloudflare**, chặn truy cập trực tiếp vào IP gốc để kẻ tấn công không thể bỏ qua CDN.

### Bước 2: Thiết lập SSL/TLS & HSTS đồng bộ
1. Vào **SSL/TLS → Overview**: chọn chế độ **Full (Strict)** (bắt buộc có chứng chỉ hợp lệ trên Origin — Render tự cấp hoặc Let's Encrypt từ `deploy/setup-https-letsencrypt.sh`).
2. Vào **SSL/TLS → Edge Certificates**:
   - Bật **Always Use HTTPS**.
   - Bật **Automatic HTTPS Rewrites** (chống Mixed Content).
   - Bật **HSTS** (`max-age=31536000`, `Include Subdomains`, `Preload`).
   - Đặt **Minimum TLS Version = TLS 1.2**.

### Bước 3: Bật Cloudflare WAF & Rate Limiting Rules
1. **Security → WAF → Managed Rules:** Bật **Cloudflare Managed Ruleset** và **Cloudflare OWASP Core Ruleset**.
2. **Security → WAF → Rate Limiting Rules:**
   - **Rule 1 (Chống Brute-force Đăng nhập/OTP):** Đường dẫn chứa `/api/auth/login`, `/api/auth/verify-mfa`, `/api/auth/register` → vượt quá `15 req / 1 phút` mỗi IP → hành động **Block** (hoặc **Managed Challenge**) trong 10 phút.
   - **Rule 2 (Chống Spam API):** Đường dẫn bắt đầu bằng `/api/` → vượt quá `120 req / 1 phút` mỗi IP → **Managed Challenge**.
3. **Security → DDoS:** Giữ **HTTP DDoS Attack Protection = High**, bật **Bot Fight Mode**. Khi xảy ra tấn công diện rộng, kích hoạt **Under Attack Mode** ngay tại trang Overview.

### Bước 4: Cấu hình Caching CDN tương thích HTB Land
HTB Land đã thiết lập sẵn các header tương thích CDN (`ETag`, `Gzip`, `Cache-Control`, `X-CDN-Ready: true`, hỗ trợ `HTTP 206 Range` cho video MP4):
- **Cache Rules:**
  - `/images/*` và `/videos/*` → Cache Everything, Edge TTL `7 days` (giảm 70–85% băng thông về Origin).
  - `/api/*` → **Bypass Cache** (đảm bảo dữ liệu BĐS, phiên đăng nhập và CSRF luôn thời gian thực).

### Bước 5: Đồng bộ IP thật của Client với HTB Land
Đảm bảo biến môi trường production trên Render/VPS đặt:
```env
NODE_ENV=production
TRUST_PROXY=true
FORCE_HTTPS=true
```
Khi `TRUST_PROXY=true`, `src/router.js` sẽ đọc chính xác `CF-Connecting-IP` (ưu tiên số 1) hoặc `X-Forwarded-For` để WAF IP Blocklist, Auto-Ban và Rate Limiter chặn đúng IP kẻ tấn công thay vì chặn nhầm IP của proxy.

---

## 3. Cấu hình Anti-DDoS & WAF Bổ sung trên Nginx (VPS / Self-Hosted)

Khi triển khai bằng `deploy/nginx-https.conf`, bổ sung các chỉ thị sau vào khối `http { ... }` và `server { ... }` của Nginx:

```nginx
# Trong khối http {} (/etc/nginx/nginx.conf)
limit_req_zone  $binary_remote_addr zone=htb_auth:10m rate=10r/m;
limit_req_zone  $binary_remote_addr zone=htb_api:10m  rate=30r/s;
limit_conn_zone $binary_remote_addr zone=htb_conn:10m;

# Trong khối server {} (deploy/nginx-https.conf)
client_body_timeout   10s;
client_header_timeout 10s;
keepalive_timeout     15s;
send_timeout          15s;
client_max_body_size  5m;

limit_conn htb_conn 30;

location ~ ^/api/auth/(login|register|verify-mfa) {
    limit_req zone=htb_auth burst=5 nodelay;
    limit_req_status 429;
    proxy_pass http://127.0.0.1:3000;
}

location /api/ {
    limit_req zone=htb_api burst=40 nodelay;
    limit_req_status 429;
    proxy_pass http://127.0.0.1:3000;
}
```

### Tích hợp ModSecurity + OWASP CRS (tùy chọn cho VPS)
1. Cài đặt `libnginx-mod-http-modsecurity` và bộ luật `coreruleset` (OWASP CRS v4).
2. Bật `modsecurity on;` trong Nginx với chế độ ban đầu `SecRuleEngine DetectionOnly` trong 48 giờ để lọc False Positive, sau đó chuyển sang `SecRuleEngine On`.

---

## 4. Phương án Vietnix Anti-DDoS (Dành cho Hạ tầng Trong nước)

Nếu triển khai hạ tầng tại Việt Nam (VPS/Firewall Vietnix Anti-DDoS):
1. Sử dụng tính năng lọc tự động Layer 3/4/7 của Vietnix Anti-DDoS ở chế độ **Always-On Mitigation**.
2. Cấu hình **Reverse Proxy / TCP Proxy** chuyển tiếp lưu lượng sạch về cổng `443` của Nginx, đính kèm header `X-Forwarded-For` và `X-Forwarded-Proto: https`.
3. Giữ `TRUST_PROXY=true` trên HTB Land để ghi nhận đúng IP người dùng thật vào SIEM (`audit_logs` & `security_events`).
