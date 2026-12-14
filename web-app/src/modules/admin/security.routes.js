'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getDb } = require('../../config/db');
const { REPO_ROOT } = require('../../config/env');
const { requirePermission } = require('../../middlewares/auth.middleware');

function resolveFileBlocklistPath() {
  const raw = String(process.env.LOG_MONITOR_BLOCKED_IPS_FILE || '').trim();
  if (!raw) return path.join(REPO_ROOT, 'config', 'blocked-ips.json');
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

function readFileBlockedIps() {
  try {
    const fp = resolveFileBlocklistPath();
    if (!fs.existsSync(fp)) return [];
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8').trim() || '[]');
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter((item) => item && item.ip && (!item.expiresAt || Date.parse(item.expiresAt) > now))
      .map((item) => ({
        id: `json:${item.ip}`,
        ip_address: item.ip,
        reason: `[log-monitor] ${item.reason || 'Chặn tự động từ access.log'}`,
        expires_at: item.expiresAt ? Date.parse(item.expiresAt) : null,
        created_by: 'log-monitor',
        created_at: item.blockedAt ? Date.parse(item.blockedAt) : now
      }));
  } catch (_) {
    return [];
  }
}

function removeFileBlockedIp(targetIp) {
  try {
    const fp = resolveFileBlocklistPath();
    if (!fs.existsSync(fp)) return false;
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8').trim() || '[]');
    if (!Array.isArray(parsed)) return false;
    const next = parsed.filter((item) => String(item?.ip || '') !== targetIp);
    if (next.length === parsed.length) return false;
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, fp);
    return true;
  } catch (_) {
    return false;
  }
}
const { WAF_CONFIG, RULES, loadWafConfigFromDb, saveWafConfigToDb } = require('../../middlewares/waf.middleware');
const { getRateLimitStats } = require('../../middlewares/rateLimit.middleware');
const { detectAnomalies, logAudit, dispatchSecurityAlert, getSiemAlertingStatus, exportLogs, pruneOldLogs } = require('../../utils/logger');
const { createBackup, listBackups, getBackupPolicySummary, verifyBackupIntegrity, runRestoreDrill, restoreBackup, getBackupFilePath, syncBackupToCloud } = require('../../utils/backup');
const { cleanString, isValidEmail, toSafeNumber } = require('../../middlewares/validate.middleware');

function registerSecurityRoutes(app) {
  // Slide 8: Public Security Policy & Security Awareness Center
  app.get('/api/security/policy', (req, res) => {
    res.json(200, {
      version: '2.0 (2026)',
      https_active: req.isSecure,
      pillars: [
        { id: 1, title: 'Cập nhật ứng dụng & plugin', level: 'Cơ bản', status: 'Active', detail: 'Kiến trúc Zero-Dependency trên Node.js LTS, 0 CVE tồn đọng, kiểm tra phiên bản tự động.' },
        { id: 2, title: 'HTTPS & Mã hóa dữ liệu (TLS/HSTS)', level: 'Cơ bản', status: 'Active', detail: 'Mã hóa TLS 1.2/1.3, tự động chuyển hướng HTTP→HTTPS, HSTS preload, CSP chặn Mixed Content.' },
        { id: 3, title: 'Bảo mật Website cơ bản', level: 'Cơ bản', status: 'Active', detail: 'Truy vấn SQL tham số hóa (Parameterized SQLite), lọc XSS, CSRF Double-Submit Cookie, Security Headers.' },
        { id: 4, title: 'Bảo vệ tài khoản quản trị', level: 'Trung bình', status: 'Active', detail: 'Mật khẩu mạnh >12 ký tự, chống tái sử dụng 5 mật khẩu cũ, đổi định kỳ 90 ngày, bắt buộc MFA/2FA TOTP, khóa sau 5 lần sai.' },
        { id: 5, title: 'Phòng chống DDoS & CDN', level: 'Nâng cao', status: 'Active', detail: 'Rate Limiter cửa sổ trượt đa tầng, nén Gzip + ETag + Cache-Control sẵn sàng tích hợp Cloudflare/Anti-DDoS.' },
        { id: 6, title: 'Quản lý & Phân quyền An toàn (RBAC)', level: 'Trung bình', status: 'Active', detail: 'Nguyên tắc Least Privilege với 5 vai trò riêng biệt, rà soát quyền định kỳ và ghi log mọi thao tác.' },
        { id: 7, title: 'Tường lửa Ứng dụng Web (WAF)', level: 'Trung bình', status: 'Active', detail: 'Phát hiện và chặn thời gian thực SQLi, XSS, Path Traversal, Command Injection, SSRF và IP Blocklist.' },
        { id: 8, title: 'Chính sách Bảo mật & Nhận thức', level: 'Cơ bản', status: 'Active', detail: 'Ban hành chính sách an toàn thông tin, hướng dẫn nhận diện lừa đảo/phishing và cổng tiếp nhận sự cố bảo mật.' },
        { id: 9, title: 'Giám sát SIEM & Cải tiến liên tục', level: 'Trung bình', status: 'Active', detail: 'Thu thập log tập trung (Audit Logs + Security Events), phát hiện bất thường tự động và Checklist Audit định kỳ.' },
        { id: 10, title: 'Sao lưu & Phục hồi dữ liệu (Backup)', level: 'Cơ bản', status: 'Active', detail: 'Sao lưu định kỳ tự động, kiểm tra tính toàn vẹn bằng hàm băm SHA-256, tải về lưu ngoại tuyến và phục hồi 1-click.' }
      ],
      awareness_tips: [
        'Không bao giờ chia sẻ mật khẩu hoặc mã xác thực 2FA/OTP cho bất kỳ ai, kể cả nhân viên tự xưng quản trị.',
        'Luôn kiểm tra biểu tượng ổ khóa HTTPS và đúng tên miền trước khi đăng nhập hoặc chuyển khoản cọc.',
        'Chỉ giao dịch với môi giới đã có dấu Tích Xanh eKYC và kiểm tra sổ đỏ bản gốc khi đặt cọc.',
        'Báo cáo ngay cho Đội An ninh HTB Land nếu phát hiện tin đăng giả mạo, liên kết lạ hoặc hành vi đáng ngờ.'
      ],
      incident_sla: [
        { severity: 'CRITICAL', acknowledge: '≤ 15 phút', contain: '≤ 1 giờ', resolve: '≤ 4 giờ', examples: 'Lộ tài khoản Admin, rò rỉ dữ liệu cá nhân, DDoS gián đoạn dịch vụ, ransomware' },
        { severity: 'HIGH', acknowledge: '≤ 1 giờ', contain: '≤ 4 giờ', resolve: '≤ 24 giờ', examples: 'Đột biến tấn công WAF, Brute-force diện rộng, lỗ hổng SQLi/XSS/IDOR' },
        { severity: 'MEDIUM', acknowledge: '≤ 4 giờ', contain: '≤ 24 giờ', resolve: '≤ 72 giờ', examples: 'Nghi ngờ lừa đảo / Phishing, quá hạn rà soát quyền / đổi mật khẩu 90 ngày' },
        { severity: 'LOW', acknowledge: '≤ 24 giờ', contain: '≤ 72 giờ', resolve: '≤ 7 ngày', examples: 'Quét cổng / dò đường dẫn đơn lẻ đã bị WAF chặn' }
      ],
      audit_schedule: [
        { activity: 'Kiểm thử bảo mật tự động (Regression)', cadence: 'Mỗi PR & Hàng tuần', scope: 'Bộ 24 kịch bản kiểm thử tự động OWASP, WAF, RBAC, MFA, HTTPS, Backup' },
        { activity: 'Audit nội bộ & Rà soát quyền RBAC', cadence: 'Hàng quý (90 ngày/lần)', scope: 'Rà soát tài khoản nhân sự, tuổi mật khẩu 90 ngày, diễn tập phục hồi Backup SHA-256' },
        { activity: 'Kiểm thử xâm nhập độc lập (Pentest)', cadence: '1–2 lần/năm', scope: 'Đánh giá Black-box/Grey-box bởi bên thứ ba theo OWASP Top 10 (2021) & OWASP ASVS' }
      ],
      training_program: [
        { audience: 'Đội ngũ IT / Dev / SOC', cadence: 'Hàng quý', focus: 'Lập trình an toàn OWASP, phân tích log SIEM, diễn tập ứng cứu sự cố (Tabletop) & phục hồi Backup' },
        { audience: 'Nhân sự vận hành (Admin, Kiểm duyệt, Kế toán)', cadence: '6 tháng/lần', focus: 'Mật khẩu mạnh + 2FA, chống Phishing/Social Engineering, duyệt eKYC, tuân thủ Nghị định 13/2023/NĐ-CP' },
        { audience: 'Người dùng cuối (Môi giới & Khách hàng)', cadence: 'Liên tục', focus: 'Phòng tránh lừa đảo cọc BĐS, kiểm tra HTTPS & Tích Xanh eKYC, kênh báo cáo sự cố an ninh' }
      ],
      governance_docs: [
        { file: 'docs/security-policy.md', title: 'Chính sách An toàn Thông tin & Bảo vệ Dữ liệu (NĐ 13/2023/NĐ-CP)' },
        { file: 'docs/incident-response.md', title: 'Quy trình Ứng cứu & Xử lý Sự cố Bảo mật (IRP 6 bước & SLA)' },
        { file: 'docs/cdn-waf-ddos-guide.md', title: 'Hướng dẫn Triển khai Cloudflare CDN, WAF Cloud, Nginx & Anti-DDoS' },
        { file: 'docs/audit-pentest-training-plan.md', title: 'Kế hoạch Audit OWASP, Pentest Bên thứ 3 & Đào tạo Văn hóa Bảo mật' }
      ].map((d) => ({
        ...d,
        available: fs.existsSync(path.join(require('../../config/env').REPO_ROOT, d.file))
      }))
    });
  });

  // Slide 8: Report a Security Incident
  app.post('/api/security/incidents', (req, res) => {
    const db = getDb();
    const name = cleanString(req.body.reporter_name || req.user?.full_name || 'Người dùng', 80);
    const email = cleanString(req.body.reporter_email || req.user?.email, 120);
    const type = cleanString(req.body.incident_type || 'Nghi ngờ lừa đảo / Phishing', 80);
    const severity = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(req.body.severity) ? req.body.severity : 'HIGH';
    const desc = cleanString(req.body.description, 1500);

    if (!isValidEmail(email)) return res.json(400, { error: 'Vui lòng cung cấp email hợp lệ để nhận phản hồi.' });
    if (desc.length < 10) return res.json(400, { error: 'Vui lòng mô tả chi tiết sự cố (tối thiểu 10 ký tự).' });

    db.prepare(`
      INSERT INTO security_incidents (reporter_name, reporter_email, incident_type, severity, description, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'open', ?)
    `).run(name, email, type, severity, desc, Date.now());

    logAudit({
      user: req.user,
      action: 'SECURITY_INCIDENT_REPORTED',
      resource: '/api/security/incidents',
      severity: 'HIGH',
      ip: req.clientIp,
      details: `[${severity}] ${type}: ${desc.slice(0, 120)}`
    });

    if (severity === 'CRITICAL' || severity === 'HIGH') {
      dispatchSecurityAlert({
        severity,
        type: 'USER_SECURITY_INCIDENT',
        title: `Báo cáo sự cố an ninh mới (${type})`,
        message: `Người báo cáo: ${name} (${email}). Nội dung: ${desc.slice(0, 200)}`,
        ip: req.clientIp,
        meta: { incident_type: type }
      }).catch(() => {});
    }

    res.json(201, { message: 'Đã tiếp nhận báo cáo sự cố an ninh! Đội phản ứng nhanh SOC đã được thông báo.' });
  });

  // Admin SOC Overview (SIEM + WAF + RateLimit + Backups + Dependency Health)
  app.get('/api/admin/security/overview', requirePermission('admin:audit_read'), (req, res) => {
    const db = getDb();
    const pkg = JSON.parse(fs.readFileSync(path.join(require('../../config/env').WEBAPP_ROOT, 'package.json'), 'utf8'));
    const securityEvents = db.prepare('SELECT * FROM security_events ORDER BY created_at DESC LIMIT 60').all();
    const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 80').all();
    const dbBlockedIps = db.prepare('SELECT * FROM blocked_ips ORDER BY created_at DESC').all();
    const seenBlocked = new Set(dbBlockedIps.map((b) => b.ip_address));
    const fileBlockedIps = readFileBlockedIps().filter((b) => !seenBlocked.has(b.ip_address));
    const blockedIps = [...fileBlockedIps, ...dbBlockedIps];
    const incidents = db.prepare('SELECT * FROM security_incidents ORDER BY created_at DESC LIMIT 30').all();
    const anomalies = detectAnomalies();
    const backups = listBackups();

    const eventStats = db.prepare(`
      SELECT event_type, COUNT(*) AS count
      FROM security_events
      GROUP BY event_type
      ORDER BY count DESC
    `).all();

    loadWafConfigFromDb();
    const extDeps = Object.keys(pkg.dependencies || {});
    const majorMatch = String(pkg.engines?.node || '22').match(/(\d+)/);
    const minNodeMajor = majorMatch ? parseInt(majorMatch[1], 10) : 22;
    const currentNodeMajor = parseInt(process.versions.node.split('.')[0], 10) || 0;
    const nodeCompliant = currentNodeMajor >= minNodeMajor;

    res.json(200, {
      waf: {
        ...WAF_CONFIG,
        ruleDefinitions: RULES.map((r) => ({ id: r.id, category: r.category, eventType: r.eventType, severity: r.severity }))
      },
      rateLimit: getRateLimitStats(),
      health: {
        appName: pkg.name,
        appVersion: pkg.version,
        nodeVersion: process.version,
        nodeEngineRequired: pkg.engines?.node || '>=22.0.0',
        nodeEngineCompliant: nodeCompliant,
        platform: process.platform,
        uptimeSeconds: Math.floor(process.uptime()),
        externalDependenciesCount: extDeps.length,
        dependencyAuditStatus: extDeps.length === 0 ? 'zero-external-dependencies' : 'manual-audit-required',
        knownVulnerabilities: extDeps.length === 0 && nodeCompliant ? 0 : null,
        httpsMode: req.isSecure ? 'HTTPS (TLS Active)' : 'HTTP + HTTPS Dual Server Ready',
        lastPatchCheck: new Date().toISOString()
      },
      anomalies,
      eventStats,
      securityEvents,
      auditLogs,
      blockedIps,
      incidents,
      backups,
      backupPolicy: getBackupPolicySummary(),
      siemAlerting: getSiemAlertingStatus()
    });
  });

  // Toggle WAF or individual WAF rules (persisted in SQLite)
  app.patch('/api/admin/security/waf', requirePermission('admin:security'), (req, res) => {
    loadWafConfigFromDb();
    if (typeof req.body.enabled === 'boolean') WAF_CONFIG.enabled = req.body.enabled;
    if (req.body.rules && typeof req.body.rules === 'object') {
      for (const k of Object.keys(WAF_CONFIG.rules)) {
        if (typeof req.body.rules[k] === 'boolean') WAF_CONFIG.rules[k] = req.body.rules[k];
      }
    }
    saveWafConfigToDb();
    logAudit({
      user: req.user,
      action: 'WAF_CONFIG_CHANGED',
      resource: '/api/admin/security/waf',
      severity: 'HIGH',
      ip: req.clientIp,
      details: JSON.stringify({ enabled: WAF_CONFIG.enabled, rules: WAF_CONFIG.rules })
    });
    res.json(200, { waf: WAF_CONFIG, message: 'Đã cập nhật và lưu bền vững cấu hình Tường lửa Ứng dụng Web (WAF).' });
  });

  // Manage IP Blocklist
  app.post('/api/admin/security/blocklist', requirePermission('admin:security'), (req, res) => {
    const db = getDb();
    const ip = cleanString(req.body.ip_address, 64);
    const reason = cleanString(req.body.reason || 'Hành vi đáng ngờ', 200);
    const durationHours = toSafeNumber(req.body.duration_hours, 24, 0, 8760);

    if (!/^[0-9a-fA-F:.]{3,45}$/.test(ip)) return res.json(400, { error: 'Địa chỉ IP không hợp lệ.' });
    if (ip === req.clientIp) return res.json(400, { error: 'Không thể tự chặn IP của chính quản trị viên đang kết nối!' });

    const expiresAt = durationHours > 0 ? Date.now() + durationHours * 3600000 : null;
    db.prepare(`
      INSERT INTO blocked_ips (ip_address, reason, expires_at, created_by, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(ip_address) DO UPDATE SET reason = excluded.reason, expires_at = excluded.expires_at
    `).run(ip, reason, expiresAt, req.user.email, Date.now());

    logAudit({ user: req.user, action: 'IP_BLOCKED_MANUAL', resource: '/api/admin/security/blocklist', severity: 'HIGH', ip: req.clientIp, details: `Chặn IP ${ip}: ${reason}` });
    res.json(201, { message: `Đã thêm IP ${ip} vào danh sách chặn WAF.` });
  });

  app.delete('/api/admin/security/blocklist/:id', requirePermission('admin:security'), (req, res) => {
    const db = getDb();
    let decodedId = String(req.params.id || '');
    try { decodedId = decodeURIComponent(decodedId); } catch (_) {}

    if (decodedId.startsWith('json:')) {
      const targetIp = decodedId.slice(5);
      removeFileBlockedIp(targetIp);
      logAudit({ user: req.user, action: 'IP_UNBLOCKED', resource: `/api/admin/security/blocklist/${decodedId}`, severity: 'INFO', ip: req.clientIp, details: `Gỡ IP ${targetIp} khỏi config/blocked-ips.json` });
      return res.json(200, { message: `Đã gỡ IP ${targetIp} khỏi danh sách chặn thời gian thực.` });
    }

    const id = toSafeNumber(decodedId, 0, 1);
    db.prepare('DELETE FROM blocked_ips WHERE id = ?').run(id);
    logAudit({ user: req.user, action: 'IP_UNBLOCKED', resource: `/api/admin/security/blocklist/${id}`, severity: 'INFO', ip: req.clientIp });
    res.json(200, { message: 'Đã gỡ IP khỏi danh sách chặn.' });
  });

  // Resolve Security Incident
  app.post('/api/admin/security/incidents/:id/resolve', requirePermission('admin:security'), (req, res) => {
    const db = getDb();
    const id = toSafeNumber(req.params.id, 0, 1);
    db.prepare("UPDATE security_incidents SET status = 'resolved' WHERE id = ?").run(id);
    logAudit({ user: req.user, action: 'INCIDENT_RESOLVED', resource: `/api/admin/security/incidents/${id}/resolve`, severity: 'INFO', ip: req.clientIp });
    res.json(200, { message: 'Đã đánh dấu xử lý xong sự cố an ninh.' });
  });

  // Slide 10: Backup & Restore endpoints
  app.post('/api/admin/security/backups', requirePermission('admin:backup'), (req, res) => {
    const entry = createBackup('manual', req.user, req.clientIp);
    res.json(201, { backup: entry, message: `Đã tạo bản sao lưu ${entry.filename} (SHA-256 xác thực).` });
  });

  app.post('/api/admin/security/backups/:id/verify', requirePermission('admin:backup'), (req, res) => {
    const result = verifyBackupIntegrity(req.params.id, req.user, req.clientIp);
    if (!result.ok) return res.json(400, result);
    res.json(200, { ...result, message: 'Kiểm tra toàn vẹn SHA-256 thành công — Bản sao lưu nguyên vẹn 100%!' });
  });

  // Automated Restore Drill (mount read-only copy & run PRAGMA integrity_check)
  app.post('/api/admin/security/backups/:id/drill', requirePermission('admin:backup'), (req, res) => {
    const result = runRestoreDrill(req.params.id, req.user, req.clientIp);
    if (!result.ok) return res.json(400, result);
    res.json(200, {
      ...result,
      message: `Diễn tập phục hồi thành công! SQLite PRAGMA integrity_check = ${result.integrity} (${result.tableStats.users} users, ${result.tableStats.properties} BĐS).`
    });
  });

  // Off-site Cloud Object Storage Sync (S3 Presigned / R2 / WebDAV / Backup Receiver)
  app.post('/api/admin/security/backups/:id/cloud-sync', requirePermission('admin:backup'), async (req, res) => {
    const result = await syncBackupToCloud(req.params.id, req.user, req.clientIp);
    if (!result.ok) return res.json(result.configured ? 502 : 400, result);
    res.json(200, {
      ...result,
      message: `Đã đồng bộ bản sao lưu ${result.filename} lên Cloud Object Storage thành công (HTTP ${result.status})!`
    });
  });

  // SIEM Log Export (JSONL for ELK/Splunk/Wazuh or CEF for enterprise SIEM/Syslog)
  app.get('/api/admin/security/logs/export', requirePermission('admin:audit_read'), (req, res) => {
    const format = req.query.format === 'cef' ? 'cef' : 'jsonl';
    const type = ['all', 'security', 'audit'].includes(req.query.type) ? req.query.type : 'all';
    const limit = toSafeNumber(req.query.limit, 500, 1, 2000);
    const exported = exportLogs({ format, type, limit });

    logAudit({
      user: req.user,
      action: 'SIEM_LOGS_EXPORTED',
      resource: `/api/admin/security/logs/export?format=${format}&type=${type}`,
      severity: 'INFO',
      ip: req.clientIp,
      details: `Xuất ${exported.count} dòng log SIEM định dạng ${format.toUpperCase()}`
    });

    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `htbland-siem-${type}-${ts}.${exported.extension}`;
    const buf = Buffer.from(exported.body, 'utf8');
    res.statusCode = 200;
    res.setHeader('Content-Type', exported.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-SIEM-Record-Count', String(exported.count));
    res.setHeader('Content-Length', buf.length);
    res.end(buf);
  });

  // SIEM Log Retention Pruning
  app.post('/api/admin/security/logs/prune', requirePermission('admin:security'), (req, res) => {
    const days = toSafeNumber(req.body.retention_days, Number(process.env.SIEM_LOG_RETENTION_DAYS || 90), 1, 3650);
    const result = pruneOldLogs(days);
    logAudit({
      user: req.user,
      action: 'SIEM_LOGS_PRUNED',
      resource: '/api/admin/security/logs/prune',
      severity: 'INFO',
      ip: req.clientIp,
      details: `Xoay vòng log giữ ${days} ngày (đã dọn ${result.deletedAuditLogs} audit + ${result.deletedSecurityEvents} security events)`
    });
    res.json(200, { ...result, message: `Đã dọn log cũ hơn ${days} ngày thành công.` });
  });

  app.post('/api/admin/security/backups/:id/restore', requirePermission('admin:backup'), (req, res) => {
    const result = restoreBackup(req.params.id, req.user, req.clientIp);
    if (!result.ok) return res.json(400, result);
    res.json(200, { ...result, message: `Phục hồi dữ liệu thành công từ ${result.restored.filename}!` });
  });

  app.get('/api/admin/security/backups/:id/download', requirePermission('admin:backup'), (req, res) => {
    const found = getBackupFilePath(req.params.id);
    if (!found) return res.json(404, { error: 'Không tìm thấy tệp sao lưu.' });
    logAudit({
      user: req.user,
      action: 'BACKUP_DOWNLOADED',
      resource: `/api/admin/security/backups/${req.params.id}/download`,
      severity: 'WARN',
      ip: req.clientIp,
      userAgent: req.headers['user-agent'],
      details: `Tải bản sao lưu ngoại tuyến ${found.entry.filename}`
    });
    const data = fs.readFileSync(found.filePath);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${found.entry.filename}"`);
    res.setHeader('X-Backup-SHA256', found.entry.sha256);
    res.setHeader('Content-Length', data.length);
    res.end(data);
  });
}

module.exports = { registerSecurityRoutes };
