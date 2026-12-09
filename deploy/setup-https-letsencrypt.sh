#!/usr/bin/env bash
# Bài tập 2.1 (Bonus Script): Tự động hóa cài đặt SSL Let's Encrypt, cấu hình Nginx Virtual Host HTTPS & kiểm tra Certbot Renew
# Usage: sudo bash deploy/setup-https-letsencrypt.sh yourdomain.vn admin@yourdomain.vn

set -euo pipefail

DOMAIN="${1:-safeland.example.vn}"
EMAIL="${2:-admin@safeland.example.vn}"
NGINX_CONF="/etc/nginx/sites-available/${DOMAIN}.conf"

echo "[1/6] Cập nhật gói hệ thống và cài đặt Nginx + Certbot..."
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx openssl curl

echo "[2/6] Tạo cấu hình Virtual Host tạm cho ACME challenge..."
cat > "${NGINX_CONF}" <<EOF
server {
    listen 80;
    server_name ${DOMAIN} www.${DOMAIN};
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

ln -sf "${NGINX_CONF}" "/etc/nginx/sites-enabled/${DOMAIN}.conf"
nginx -t && systemctl reload nginx

echo "[3/6] Xin cấp chứng chỉ SSL/TLS từ Let's Encrypt và cấu hình tự động chuyển hướng HTTPS + HSTS..."
certbot --nginx \
  -d "${DOMAIN}" \
  --non-interactive \
  --agree-tos \
  --email "${EMAIL}" \
  --redirect \
  --hsts \
  --staple-ocsp

echo "[4/6] Kiểm tra gia hạn tự động (certbot renew --dry-run)..."
certbot renew --dry-run

echo "[5/6] Kiểm tra kết nối TLS bằng openssl s_client & curl -I..."
echo | openssl s_client -servername "${DOMAIN}" -connect "${DOMAIN}:443" 2>/dev/null | openssl x509 -noout -subject -issuer -dates
curl -I "https://${DOMAIN}"

echo "[6/6] Hoàn tất cấu hình HTTPS cho ${DOMAIN}!"
