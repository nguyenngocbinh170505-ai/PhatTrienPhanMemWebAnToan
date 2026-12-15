'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', '..', 'prisma');
const DB_PATH = path.join(DATA_DIR, 'dev.db');

let dbInstance = null;

function hashPasswordSync(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function getDb() {
  if (!dbInstance) {
    initDatabase();
  }
  seedSecurityModulesDemoData(dbInstance);
  return dbInstance;
}

function closeDatabase() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function reopenDatabase() {
  closeDatabase();
  return initDatabase();
}

function initDatabase() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  dbInstance = new DatabaseSync(DB_PATH);
  dbInstance.exec('PRAGMA journal_mode = WAL;');
  dbInstance.exec('PRAGMA foreign_keys = ON;');

  dbInstance.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer',
      avatar TEXT DEFAULT '',
      wallet_balance INTEGER NOT NULL DEFAULT 0,
      membership_plan TEXT NOT NULL DEFAULT 'free',
      ekyc_status TEXT NOT NULL DEFAULT 'none',
      ekyc_cccd TEXT DEFAULT '',
      ekyc_note TEXT DEFAULT '',
      mfa_enabled INTEGER NOT NULL DEFAULT 0,
      mfa_secret TEXT DEFAULT '',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER DEFAULT NULL,
      password_changed_at INTEGER NOT NULL,
      last_access_review_at INTEGER DEFAULT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      province TEXT NOT NULL,
      district TEXT NOT NULL,
      ward TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      developer TEXT NOT NULL,
      province TEXT NOT NULL,
      district TEXT NOT NULL,
      price_range TEXT NOT NULL,
      scale TEXT NOT NULL,
      status TEXT NOT NULL,
      rating REAL NOT NULL DEFAULT 4.5,
      review_summary TEXT NOT NULL,
      cover_image TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS properties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      seller_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      property_type TEXT NOT NULL,
      province TEXT NOT NULL,
      district TEXT NOT NULL,
      ward TEXT NOT NULL,
      address TEXT NOT NULL,
      price INTEGER NOT NULL,
      price_unit TEXT NOT NULL DEFAULT 'VND',
      area REAL NOT NULL,
      bedrooms INTEGER NOT NULL DEFAULT 0,
      bathrooms INTEGER NOT NULL DEFAULT 0,
      floors INTEGER NOT NULL DEFAULT 1,
      direction TEXT NOT NULL DEFAULT 'Đông Nam',
      legal_status TEXT NOT NULL DEFAULT 'Sổ đỏ / Sổ hồng',
      description TEXT NOT NULL,
      images_json TEXT NOT NULL DEFAULT '[]',
      video_url TEXT DEFAULT '',
      vr360_theme TEXT DEFAULT 'luxury-living',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      amenities_json TEXT NOT NULL DEFAULT '[]',
      nearby_json TEXT NOT NULL DEFAULT '[]',
      tier TEXT NOT NULL DEFAULT 'standard',
      sale_status TEXT NOT NULL DEFAULT 'available',
      moderation_status TEXT NOT NULL DEFAULT 'pending',
      moderation_note TEXT DEFAULT '',
      is_visible INTEGER NOT NULL DEFAULT 1,
      views_count INTEGER NOT NULL DEFAULT 0,
      phone_clicks INTEGER NOT NULL DEFAULT 0,
      saves_count INTEGER NOT NULL DEFAULT 0,
      pushed_at INTEGER NOT NULL,
      scheduled_push_at INTEGER DEFAULT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wishlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      property_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(user_id, property_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS saved_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      notify_email INTEGER NOT NULL DEFAULT 1,
      notify_web INTEGER NOT NULL DEFAULT 1,
      last_matched_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL,
      seller_id INTEGER NOT NULL,
      customer_id INTEGER DEFAULT NULL,
      lead_type TEXT NOT NULL DEFAULT 'inquiry',
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT DEFAULT '',
      message TEXT DEFAULT '',
      appointment_date TEXT DEFAULT '',
      appointment_time TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
      FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_code TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      method TEXT NOT NULL,
      amount INTEGER NOT NULL,
      discount INTEGER NOT NULL DEFAULT 0,
      promo_code TEXT DEFAULT '',
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      reconciled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pricing_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      price INTEGER NOT NULL,
      duration_days INTEGER NOT NULL,
      description TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS promo_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      discount_percent INTEGER NOT NULL,
      max_discount INTEGER NOT NULL DEFAULT 500000,
      usage_limit INTEGER NOT NULL DEFAULT 100,
      used_count INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL,
      reporter_name TEXT NOT NULL,
      reporter_email TEXT DEFAULT '',
      reason TEXT NOT NULL,
      details TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      resolution_note TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS news_articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      summary TEXT NOT NULL,
      content TEXT NOT NULL,
      cover_image TEXT NOT NULL,
      author TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      published_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS banners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      badge TEXT NOT NULL,
      target_url TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS seo_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      site_title TEXT NOT NULL,
      meta_description TEXT NOT NULL,
      meta_keywords TEXT NOT NULL,
      canonical_url TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER DEFAULT NULL,
      user_email TEXT DEFAULT 'anonymous',
      user_role TEXT DEFAULT 'guest',
      action TEXT NOT NULL,
      resource TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO',
      ip_address TEXT NOT NULL,
      user_agent TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      rule_matched TEXT NOT NULL,
      payload_sample TEXT DEFAULT '',
      action_taken TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocked_ips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip_address TEXT UNIQUE NOT NULL,
      reason TEXT NOT NULL,
      expires_at INTEGER DEFAULT NULL,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_name TEXT NOT NULL,
      reporter_email TEXT NOT NULL,
      incident_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'system',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link_view TEXT DEFAULT '',
      link_tab TEXT DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS lead_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      sender_id INTEGER DEFAULT NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS email_otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'register',
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      resend_after INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid_name TEXT UNIQUE NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256_hash TEXT NOT NULL,
      doc_category TEXT NOT NULL DEFAULT 'so_do',
      scan_status TEXT NOT NULL DEFAULT 'verified',
      storage_path TEXT NOT NULL,
      owner_id INTEGER NOT NULL,
      property_id INTEGER DEFAULT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS waf_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 1,
      rules_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  seedProjectsAndNewsIfEmpty(dbInstance);
  const userCount = dbInstance.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (userCount === 0) {
    seedInitialData(dbInstance);
  } else {
    // Backfill notifications for existing unread leads if notifications table was just created
    const notifCount = dbInstance.prepare('SELECT COUNT(*) AS c FROM notifications').get().c;
    if (notifCount === 0) {
      const openLeads = dbInstance.prepare(`
        SELECT l.*, p.code AS property_code, p.title AS property_title
        FROM leads l JOIN properties p ON p.id = l.property_id
        WHERE l.status = 'new'
        ORDER BY l.created_at DESC
      `).all();
      const insNotif = dbInstance.prepare(`
        INSERT INTO notifications (user_id, category, title, body, link_view, link_tab, is_read, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `);
      for (const l of openLeads) {
        const isAppt = l.lead_type === 'appointment';
        insNotif.run(
          l.seller_id,
          isAppt ? 'appointment' : 'inquiry',
          isAppt ? `📅 Lịch hẹn xem nhà mới — ${l.property_code}` : `💬 Tin nhắn tư vấn mới — ${l.property_code}`,
          `${l.customer_name} (${l.customer_phone})${isAppt && l.appointment_date ? ` hẹn xem ngày ${l.appointment_date} ${l.appointment_time}` : ''}: ${l.message || l.property_title}`,
          'agent',
          'leads',
          l.created_at
        );
      }
    }
  }
  seedSecurityModulesDemoData(dbInstance);
  return dbInstance;
}

function createNotification({ userId, category = 'system', title, body, linkView = '', linkTab = '' }) {
  if (!userId) return null;
  try {
    const db = getDb();
    const info = db.prepare(`
      INSERT INTO notifications (user_id, category, title, body, link_view, link_tab, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(userId, category, String(title).slice(0, 180), String(body).slice(0, 600), linkView, linkTab, Date.now());
    return info.lastInsertRowid;
  } catch (err) {
    console.error('[Notification] Insert error:', err.message);
    return null;
  }
}

const IMG = {
  duplexHotay: '/images/properties/duplex-hotay.jpg',
  villaThaoDien: '/images/properties/villa-thaodien.jpg',
  townhouseCauGiay: '/images/properties/townhouse-caugiay.jpg',
  aptScandinavian: '/images/properties/apt-scandinavian.jpg',
  coastalDanang: '/images/properties/coastal-danang.jpg',
  shophouseQ1: '/images/properties/shophouse-q1.jpg',
  penthouseRiver: '/images/properties/penthouse-river.jpg',
  villaDalat: '/images/properties/villa-dalat.jpg',
  kitchen: '/images/properties/interior-kitchen.jpg',
  bedroom: '/images/properties/interior-bedroom.jpg',
  villaNhaTrang: '/images/properties/villa-nhatrang.jpg',
  townhouseVinhomes: '/images/properties/townhouse-vinhomes.jpg',
  aptStudio: '/images/properties/apt-studio.jpg',
  landGreen: '/images/properties/land-green.jpg',
  officeGradeA: '/images/properties/office-grade-a.jpg',
  warehouseIndustrial: '/images/properties/warehouse-industrial.jpg',
  resortPhuQuoc: '/images/properties/resort-phuquoc.jpg',
  homestaySapa: '/images/properties/homestay-sapa.jpg',
  condotelHaLong: '/images/properties/condotel-halong.jpg',
  miniAptRental: '/images/properties/mini-apartment-rental.jpg',
  gardenCanTho: '/images/properties/garden-house-cantho.jpg',
  penthouseSkyPool: '/images/properties/penthouse-sky-pool.jpg'
};

function seedInitialData(db) {
  const now = Date.now();
  const day = 86400000;

  const users = [
    {
      email: 'admin@safeland.vn',
      full_name: 'Nguyễn Minh Quân (Admin)',
      phone: '0901000111',
      password: 'Admin@SafeLand2026!',
      role: 'admin',
      wallet: 0,
      plan: 'enterprise',
      ekyc: 'verified',
      cccd: '001095001122',
      mfa: 1,
      mfa_secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
    },
    {
      email: 'mod@safeland.vn',
      full_name: 'Trần Thu Hà (Kiểm duyệt)',
      phone: '0901000222',
      password: 'Mod@SafeLand2026!',
      role: 'moderator',
      wallet: 0,
      plan: 'staff',
      ekyc: 'verified',
      cccd: '001196002233',
      mfa: 1,
      mfa_secret: 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU'
    },
    {
      email: 'ketoan@safeland.vn',
      full_name: 'Lê Hoàng Nam (Kế toán)',
      phone: '0901000333',
      password: 'Ketoan@SafeLand2026!',
      role: 'accountant',
      wallet: 0,
      plan: 'staff',
      ekyc: 'verified',
      cccd: '001094003344',
      mfa: 1,
      mfa_secret: 'MFRGGZDFMZTWQ2LKMFRGGZDFMZTWQ2LK'
    },
    {
      email: 'moigioi@safeland.vn',
      full_name: 'Nguyễn Minh Tuấn (Môi giới Cao cấp)',
      phone: '0988668899',
      password: 'Agent@SafeLand2026!',
      role: 'agent',
      wallet: 15500000,
      plan: 'pro_agent',
      ekyc: 'verified',
      cccd: '079092008899',
      mfa: 0,
      mfa_secret: ''
    },
    {
      email: 'moigioi2@safeland.vn',
      full_name: 'Trần Thu Thảo (Chuyên viên BĐS)',
      phone: '0977554433',
      password: 'Agent2@SafeLand2026!',
      role: 'agent',
      wallet: 4200000,
      plan: 'starter',
      ekyc: 'pending',
      cccd: '048195007766',
      mfa: 0,
      mfa_secret: ''
    },
    {
      email: 'khachhang@safeland.vn',
      full_name: 'Phạm Quốc An (Khách hàng)',
      phone: '0912345678',
      password: 'Khach@SafeLand2026!',
      role: 'customer',
      wallet: 1000000,
      plan: 'free',
      ekyc: 'none',
      cccd: '',
      mfa: 0,
      mfa_secret: ''
    }
  ];

  const insUser = db.prepare(`
    INSERT INTO users (email, full_name, phone, password_hash, role, wallet_balance, membership_plan,
      ekyc_status, ekyc_cccd, mfa_enabled, mfa_secret, password_changed_at, last_access_review_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insPwdHist = db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)');

  for (const u of users) {
    const hash = hashPasswordSync(u.password);
    const info = insUser.run(
      u.email, u.full_name, u.phone, hash, u.role, u.wallet, u.plan,
      u.ekyc, u.cccd, u.mfa, u.mfa_secret, now - 10 * day, now - 5 * day, now - 45 * day
    );
    insPwdHist.run(info.lastInsertRowid, hash, now - 10 * day);
  }

  // Full 63 Vietnamese Provinces & Centrally-Governed Cities with accurate GPS coordinates
  const locations = [
    // Detailed districts for major markets
    ['Hà Nội', 'Cầu Giấy', 'Dịch Vọng Hậu', 21.0315, 105.7829],
    ['Hà Nội', 'Tây Hồ', 'Quảng An', 21.0648, 105.8226],
    ['Hà Nội', 'Nam Từ Liêm', 'Mỹ Đình 1', 21.0245, 105.7642],
    ['Hà Nội', 'Long Biên', 'Việt Hưng', 21.0598, 105.9082],
    ['Hà Nội', 'Ba Đình', 'Liễu Giai', 21.0342, 105.8141],
    ['Hà Nội', 'Gia Lâm', 'Đa Tốn', 20.9965, 105.9432],
    ['Hà Nội', 'Hoàn Kiếm', 'Tràng Tiền', 21.0246, 105.8548],
    ['Hà Nội', 'Đống Đa', 'Láng Hạ', 21.0155, 105.8132],
    ['Hà Nội', 'Thanh Xuân', 'Nhân Chính', 21.0038, 105.8045],
    ['Hà Nội', 'Hà Đông', 'Văn Quán', 20.9742, 105.7885],
    ['TP. Hồ Chí Minh', 'TP. Thủ Đức', 'Thảo Điền', 10.8038, 106.7335],
    ['TP. Hồ Chí Minh', 'TP. Thủ Đức', 'An Phú', 10.7995, 106.7485],
    ['TP. Hồ Chí Minh', 'Quận 7', 'Tân Phú', 10.7295, 106.7219],
    ['TP. Hồ Chí Minh', 'Quận 1', 'Bến Nghé', 10.7798, 106.7019],
    ['TP. Hồ Chí Minh', 'Bình Thạnh', 'Phường 22', 10.7950, 106.7218],
    ['TP. Hồ Chí Minh', 'Quận 3', 'Võ Thị Sáu', 10.7845, 106.6889],
    ['TP. Hồ Chí Minh', 'Phú Nhuận', 'Phường 9', 10.8015, 106.6782],
    ['TP. Hồ Chí Minh', 'Quận 4', 'Phường 6', 10.7618, 106.7012],
    ['TP. Hồ Chí Minh', 'Gò Vấp', 'Phường 10', 10.8292, 106.6725],
    ['Đà Nẵng', 'Sơn Trà', 'An Hải Bắc', 16.0715, 108.2345],
    ['Đà Nẵng', 'Ngũ Hành Sơn', 'Mỹ An', 16.0504, 108.2465],
    ['Đà Nẵng', 'Hải Châu', 'Thạch Thang', 16.0772, 108.2215],
    ['Hải Phòng', 'Hồng Bàng', 'Thượng Lý', 20.8655, 106.6632],
    ['Cần Thơ', 'Ninh Kiều', 'An Khánh', 10.0315, 105.7568],
    ['TP. Huế', 'Quận Thuận Hóa', 'Phú Hội', 16.4637, 107.5909],
    ['Lâm Đồng', 'TP. Đà Lạt', 'Phường 10', 11.9362, 108.4581],
    ['Khánh Hòa', 'TP. Nha Trang', 'Lộc Thọ', 12.2388, 109.1967],
    ['Bình Dương', 'TP. Thuận An', 'Lái Thiêu', 10.9084, 106.7012],
    ['Quảng Ninh', 'TP. Hạ Long', 'Bãi Cháy', 20.9598, 107.0432],
    ['Kiên Giang', 'TP. Phú Quốc', 'An Thới', 10.0252, 104.0125],
    ['Lào Cai', 'TX. Sa Pa', 'Cầu Mây', 22.3320, 103.8455],
    ['Bắc Ninh', 'TP. Từ Sơn', 'Đình Bảng', 21.1125, 105.9562],
    // Remaining 50 provinces covering all 63 Vietnam provinces/cities
    ['An Giang', 'TP. Long Xuyên', 'Mỹ Bình', 10.3864, 105.4352],
    ['Bà Rịa - Vũng Tàu', 'TP. Vũng Tàu', 'Phường 2', 10.3460, 107.0843],
    ['Bắc Giang', 'TP. Bắc Giang', 'Hoàng Văn Thụ', 21.2731, 106.1946],
    ['Bắc Kạn', 'TP. Bắc Kạn', 'Đức Xuân', 22.1470, 105.8348],
    ['Bạc Liêu', 'TP. Bạc Liêu', 'Phường 3', 9.2940, 105.7216],
    ['Bến Tre', 'TP. Bến Tre', 'Phường An Hội', 10.2434, 106.3756],
    ['Bình Định', 'TP. Quy Nhơn', 'Lê Lợi', 13.7830, 109.2197],
    ['Bình Phước', 'TP. Đồng Xoài', 'Tân Bình', 11.5350, 106.8832],
    ['Bình Thuận', 'TP. Phan Thiết', 'Phú Thủy', 10.9289, 108.1021],
    ['Cà Mau', 'TP. Cà Mau', 'Phường 5', 9.1768, 105.1524],
    ['Cao Bằng', 'TP. Cao Bằng', 'Hợp Giang', 22.6657, 106.2579],
    ['Đắk Lắk', 'TP. Buôn Ma Thuột', 'Tân Lợi', 12.6667, 108.0378],
    ['Đắk Nông', 'TP. Gia Nghĩa', 'Nghĩa Thành', 12.0033, 107.6907],
    ['Điện Biên', 'TP. Điện Biên Phủ', 'Mường Thanh', 21.3860, 103.0230],
    ['Đồng Nai', 'TP. Biên Hòa', 'Thống Nhất', 10.9574, 106.8427],
    ['Đồng Tháp', 'TP. Cao Lãnh', 'Phường 1', 10.4592, 105.6325],
    ['Gia Lai', 'TP. Pleiku', 'Hoa Lư', 13.9833, 108.0000],
    ['Hà Giang', 'TP. Hà Giang', 'Minh Khai', 22.8233, 104.9836],
    ['Hà Nam', 'TP. Phủ Lý', 'Lương Khánh Thiện', 20.5453, 105.9122],
    ['Hà Tĩnh', 'TP. Hà Tĩnh', 'Bắc Hà', 18.3428, 105.9057],
    ['Hải Dương', 'TP. Hải Dương', 'Trần Hưng Đạo', 20.9373, 106.3146],
    ['Hậu Giang', 'TP. Vị Thanh', 'Phường 1', 9.7845, 105.4701],
    ['Hòa Bình', 'TP. Hòa Bình', 'Phương Lâm', 20.8133, 105.3383],
    ['Hưng Yên', 'TP. Hưng Yên', 'Hiến Nam', 20.6464, 106.0511],
    ['Kon Tum', 'TP. Kon Tum', 'Quyết Thắng', 14.3545, 108.0076],
    ['Lai Châu', 'TP. Lai Châu', 'Tân Phong', 22.3964, 103.4582],
    ['Lạng Sơn', 'TP. Lạng Sơn', 'Chi Lăng', 21.8537, 106.7615],
    ['Long An', 'TP. Tân An', 'Phường 2', 10.5359, 106.4137],
    ['Nam Định', 'TP. Nam Định', 'Trần Hưng Đạo', 20.4388, 106.1621],
    ['Nghệ An', 'TP. Vinh', 'Hưng Bình', 18.6796, 105.6813],
    ['Ninh Bình', 'TP. Ninh Bình', 'Đông Thành', 20.2506, 105.9745],
    ['Ninh Thuận', 'TP. Phan Rang - Tháp Chàm', 'Mỹ Bình', 11.5752, 108.9890],
    ['Phú Thọ', 'TP. Việt Trì', 'Gia Cẩm', 21.3227, 105.4020],
    ['Phú Yên', 'TP. Tuy Hòa', 'Phường 7', 13.0955, 109.3209],
    ['Quảng Bình', 'TP. Đồng Hới', 'Hải Thành', 17.4689, 106.6223],
    ['Quảng Nam', 'TP. Tam Kỳ', 'An Mỹ', 15.5736, 108.4740],
    ['Quảng Ngãi', 'TP. Quảng Ngãi', 'Chánh Lộ', 15.1214, 108.8044],
    ['Quảng Trị', 'TP. Đông Hà', 'Phường 1', 16.8163, 107.1003],
    ['Sóc Trăng', 'TP. Sóc Trăng', 'Phường 2', 9.6037, 105.9800],
    ['Sơn La', 'TP. Sơn La', 'Chiềng Lề', 21.3256, 103.9188],
    ['Tây Ninh', 'TP. Tây Ninh', 'Phường 3', 11.3100, 106.0983],
    ['Thái Bình', 'TP. Thái Bình', 'Đề Thám', 20.4463, 106.3366],
    ['Thái Nguyên', 'TP. Thái Nguyên', 'Hoàng Văn Thụ', 21.5672, 105.8252],
    ['Thanh Hóa', 'TP. Thanh Hóa', 'Điện Biên', 19.8067, 105.7852],
    ['Tiền Giang', 'TP. Mỹ Tho', 'Phường 1', 10.3600, 106.3600],
    ['Trà Vinh', 'TP. Trà Vinh', 'Phường 1', 9.9347, 106.3452],
    ['Tuyên Quang', 'TP. Tuyên Quang', 'Phan Thiết', 21.8236, 105.2142],
    ['Vĩnh Long', 'TP. Vĩnh Long', 'Phường 1', 10.2537, 105.9722],
    ['Vĩnh Phúc', 'TP. Vĩnh Yên', 'Liên Bảo', 21.3089, 105.6049],
    ['Yên Bái', 'TP. Yên Bái', 'Đồng Tâm', 21.7168, 104.8986]
  ];
  const insLoc = db.prepare('INSERT INTO locations (province, district, ward, lat, lng) VALUES (?, ?, ?, ?, ?)');
  for (const loc of locations) insLoc.run(...loc);

  // Curated 18 Real Estate Listings aligned with "BĐS An Toàn" Stitch UI
  // (15 verified approved listings: Buy + Rent across major provinces & 3 flagged scam listings for SOC review)
  const props = [
    {
      code: 'BDS-88491', seller_id: 4,
      title: 'Căn hộ 3PN Vinhomes Metropolis Liễu Giai, tầng trung thoáng mát',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'Hà Nội', district: 'Ba Đình', ward: 'Liễu Giai',
      address: '29 Liễu Giai, Phường Ngọc Khánh, Quận Ba Đình, Hà Nội',
      price: 6200000000, area: 98, bedrooms: 3, bathrooms: 2, floors: 18,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ 3 phòng ngủ tầng trung tại Vinhomes Metropolis Liễu Giai, tầm nhìn hồ Tây và trung tâm quận Ba Đình thoáng mát. Nội thất hoàn thiện liền tường cao cấp, đầy đủ tiện ích trường Vinschool, trung tâm thương mại và an ninh đa lớp 24/7. Pháp lý sổ hồng chính chủ đã được đối chiếu bản gốc.',
      images: [IMG.aptScandinavian, IMG.kitchen, IMG.bedroom, IMG.duplexHotay],
      video_url: '/videos/apartment-terrace.mp4',
      vr360_theme: 'nordic-apt',
      lat: 21.0342, lng: 105.8141,
      amenities: ['Sổ hồng chính chủ', 'Bể bơi bốn mùa', 'An ninh 24/7', 'Trường Vinschool'],
      nearby: [
        { type: 'Siêu thị', name: 'Lotte Center Liễu Giai', distance: '0.2 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Thu Cúc', distance: '1.1 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', modNote: '', views: 1420, clicks: 94, saves: 68
    },
    {
      code: 'BDS-88492', seller_id: 4,
      title: 'Biệt thự đơn lập Thảo Điền mặt tiền đường nội bộ, sân vườn rộng, pháp lý Sổ đỏ chính chủ',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'Thảo Điền',
      address: 'Đường Xuân Thủy, Phường Thảo Điền, TP. Thủ Đức (Quận 2 cũ), TP. Hồ Chí Minh',
      price: 42500000000, area: 120, bedrooms: 4, bathrooms: 5, floors: 3,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự đơn lập tọa lạc tại khu dân cư an ninh khép kín phường Thảo Điền, đường nội bộ rộng 10m có vỉa hè cây xanh, cách ga Metro Thảo Điền chỉ 5 phút di chuyển. Kết cấu gồm 1 trệt, 2 lầu và sân thượng, tối ưu ánh sáng tự nhiên và thông gió chéo.\n\nTầng trệt bố trí phòng khách trần cao thoáng đãng kết nối trực tiếp với sân vườn và hồ cá Koi, khu vực bếp đảo hiện đại cùng 1 phòng ngủ dành cho người lớn tuổi. Tầng 1 và tầng 2 gồm 3 phòng ngủ khép kín, phòng làm việc riêng biệt và phòng sinh hoạt chung.\n\nTài sản đã được đội ngũ pháp lý của BĐS An Toàn kiểm tra quy hoạch 1/500, xác nhận không tranh chấp, không thế chấp ngân hàng và sẵn sàng công chứng sang tên ngay.',
      images: [IMG.villaThaoDien, IMG.kitchen, IMG.bedroom, IMG.penthouseRiver],
      video_url: '/videos/luxury-pool-villa.mp4',
      vr360_theme: 'luxury-living',
      lat: 10.8038, lng: 106.7335,
      amenities: ['Sổ đỏ đã đối chiếu gốc', 'Khu compound an ninh', 'Hồ cá Koi & Sân vườn', 'Gần Metro Thảo Điền'],
      nearby: [
        { type: 'Metro', name: 'Ga Metro số 1 Thảo Điền', distance: '0.6 km' },
        { type: 'Trường học', name: 'Trường Quốc tế BIS', distance: '0.8 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', modNote: '', views: 1980, clicks: 132, saves: 96
    },
    {
      code: 'BDS-88493', seller_id: 4,
      title: 'Căn hộ 2PN Empire City Thủ Thiêm, view sông Sài Gòn',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'An Phú',
      address: 'Khu đô thị mới Thủ Thiêm, TP. Thủ Đức, TP. Hồ Chí Minh',
      price: 4850000000, area: 86, bedrooms: 2, bathrooms: 2, floors: 22,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ 2 phòng ngủ tại Empire City Thủ Thiêm sở hữu tầm nhìn trực diện sông Sài Gòn và trung tâm Quận 1. Bàn giao nội thất chuẩn châu Âu, sổ hồng riêng từng căn, sang tên công chứng nhanh chóng.',
      images: [IMG.penthouseRiver, IMG.kitchen, IMG.bedroom, IMG.aptScandinavian],
      video_url: '/videos/apartment-interior.mp4',
      vr360_theme: 'luxury-living',
      lat: 10.7745, lng: 106.7165,
      amenities: ['View sông Sài Gòn', 'Hồ bơi vô cực', 'Phòng Gym chuẩn 5 sao', 'Pháp lý minh bạch'],
      nearby: [
        { type: 'Hạ tầng', name: 'Cầu Ba Son kết nối Q1', distance: '0.7 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', modNote: '', views: 1650, clicks: 112, saves: 84
    },
    {
      code: 'BDS-88494', seller_id: 4,
      title: 'Nhà phố liền kề Khu đô thị Sala, hoàn thiện nội thất cao cấp',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'An Phú',
      address: 'Đường Nguyễn Cơ Thạch, KĐT Sala, Quận 2, TP. Hồ Chí Minh',
      price: 12500000000, area: 110, bedrooms: 4, bathrooms: 4, floors: 4,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà phố liền kề KĐT Sala Đại Quang Minh thiết kế 4 tầng hiện đại, đã hoàn thiện nội thất gỗ óc chó cao cấp, đường trước nhà rộng 15m vỉa hè thoáng, sổ hồng hoàn công đầy đủ.',
      images: [IMG.townhouseVinhomes, IMG.kitchen, IMG.bedroom, IMG.townhouseCauGiay],
      video_url: '/videos/modern-townhouse.mp4',
      vr360_theme: 'luxury-living',
      lat: 10.7722, lng: 106.7230,
      amenities: ['Đã hoàn công', 'Công viên Sala', 'Đường 15m có vỉa hè', 'Bảo vệ 24/7'],
      nearby: [
        { type: 'Siêu thị', name: 'Thiso Mall Sala', distance: '0.3 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', modNote: '', views: 1310, clicks: 89, saves: 61
    },
    {
      code: 'BDS-88495', seller_id: 4,
      title: 'Biệt thự ven biển Sơn Trà, thiết kế tối giản, sổ hồng lâu dài',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'Đà Nẵng', district: 'Sơn Trà', ward: 'An Hải Bắc',
      address: 'Đường Võ Nguyên Giáp, Quận Sơn Trà, Đà Nẵng',
      price: 18900000000, area: 240, bedrooms: 4, bathrooms: 5, floors: 3,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự nghỉ dưỡng ven biển Sơn Trà phong cách kiến trúc tối giản, hồ bơi riêng ngoài trời, cách bãi biển Mỹ Khê chỉ 250m. Sổ hồng sở hữu lâu dài, không tranh chấp.',
      images: [IMG.coastalDanang, IMG.villaNhaTrang, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/coastal-resort.mp4',
      vr360_theme: 'coastal-view',
      lat: 16.0715, lng: 108.2345,
      amenities: ['Hồ bơi riêng', 'Cách biển 250m', 'Sổ hồng lâu dài', 'Nội thất tối giản'],
      nearby: [
        { type: 'Du lịch', name: 'Bãi biển Mỹ Khê', distance: '0.25 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', modNote: '', views: 1180, clicks: 76, saves: 55
    },
    {
      code: 'BDS-88496', seller_id: 4,
      title: 'Đất nền thổ cư 100% mặt tiền đường 16m, hạ tầng hoàn chỉnh',
      transaction_type: 'buy', property_type: 'Đất nền',
      province: 'Bình Dương', district: 'TP. Thủ Dầu Một', ward: 'Phú Cường',
      address: 'Trục đại lộ trung tâm, TP. Thuận An, Bình Dương',
      price: 2450000000, area: 100, bedrooms: 0, bathrooms: 0, floors: 0,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Lô đất nền thổ cư 100% vuông vức 5x20m, mặt tiền đường nhựa 16m có cây xanh, điện âm nước máy hoàn chỉnh. Đã kiểm tra quy hoạch xây dựng tự do, sổ đỏ riêng từng nền.',
      images: [IMG.landGreen, IMG.townhouseVinhomes, IMG.gardenCanTho, IMG.shophouseQ1],
      video_url: '/videos/modern-townhouse.mp4',
      vr360_theme: 'luxury-living',
      lat: 10.9465, lng: 106.7185,
      amenities: ['Thổ cư 100%', 'Đường nhựa 16m', 'Điện âm nước máy', 'Sổ đỏ riêng'],
      nearby: [
        { type: 'Siêu thị', name: 'AEON Mall Bình Dương', distance: '1.8 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', modNote: '', views: 1090, clicks: 84, saves: 49
    },
    {
      code: 'BDS-88497', seller_id: 4,
      title: 'Shophouse Phú Mỹ Hưng mặt tiền Nguyễn Lương Bằng, đang có hợp đồng thuê',
      transaction_type: 'buy', property_type: 'Shophouse',
      province: 'TP. Hồ Chí Minh', district: 'Quận 7', ward: 'Tân Phú',
      address: 'Đại lộ Nguyễn Lương Bằng, Phú Mỹ Hưng, Quận 7, TP. Hồ Chí Minh',
      price: 14200000000, area: 125, bedrooms: 3, bathrooms: 4, floors: 4,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Shophouse mặt tiền đại lộ tài chính Nguyễn Lương Bằng, lưu lượng giao thông sầm uất, hiện đang có hợp đồng thuê thương hiệu ổn định 55 triệu/tháng. Sổ hồng đầy đủ, giao dịch công chứng ngay.',
      images: [IMG.shophouseQ1, IMG.officeGradeA, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/city-shophouse.mp4',
      vr360_theme: 'luxury-living',
      lat: 10.7295, lng: 106.7219,
      amenities: ['Hợp đồng thuê sẵn', 'Mặt tiền đại lộ', 'Pháp lý Sổ hồng', 'Khu đô thị Phú Mỹ Hưng'],
      nearby: [
        { type: 'Siêu thị', name: 'Crescent Mall', distance: '0.5 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện FV', distance: '0.4 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', modNote: '', views: 1245, clicks: 91, saves: 63
    },
    {
      code: 'BDS-88498', seller_id: 4,
      title: 'Căn hộ Duplex Hồ Tây view hồ toàn cảnh, sổ đỏ lâu dài',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'Hà Nội', district: 'Tây Hồ', ward: 'Quảng An',
      address: 'Đường Xuân Diệu, Phường Quảng An, Quận Tây Hồ, Hà Nội',
      price: 11800000000, area: 135, bedrooms: 3, bathrooms: 3, floors: 16,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ Duplex thông tầng view trực diện mặt nước Hồ Tây, ban công kính tràn rộng rãi, nội thất nhập khẩu châu Âu. Pháp lý sổ đỏ sở hữu lâu dài đã xác thực.',
      images: [IMG.duplexHotay, IMG.penthouseSkyPool, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/apartment-terrace.mp4',
      vr360_theme: 'luxury-living',
      lat: 21.0648, lng: 105.8226,
      amenities: ['View trọn Hồ Tây', 'Duplex thông tầng', 'An ninh thẻ từ', 'Sổ đỏ lâu dài'],
      nearby: [
        { type: 'Trường học', name: 'Trường Quốc tế UNIS', distance: '2.1 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', modNote: '', views: 980, clicks: 67, saves: 52
    },
    {
      code: 'BDS-88499', seller_id: 4,
      title: 'Nhà phố Cầu Giấy phân lô ô tô tránh, sổ đỏ chính chủ',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'Hà Nội', district: 'Cầu Giấy', ward: 'Dịch Vọng Hậu',
      address: 'Phố Duy Tân, Phường Dịch Vọng Hậu, Quận Cầu Giấy, Hà Nội',
      price: 16500000000, area: 82, bedrooms: 4, bathrooms: 4, floors: 5,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà phố khu phân lô phố Duy Tân, đường trước nhà 2 ô tô tránh nhau, có thang máy nhập khẩu, phù hợp vừa ở vừa làm văn phòng công ty. Sổ đỏ vuông vắn chính chủ.',
      images: [IMG.townhouseCauGiay, IMG.officeGradeA, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/modern-townhouse.mp4',
      vr360_theme: 'luxury-living',
      lat: 21.0315, lng: 105.7829,
      amenities: ['Thang máy riêng', 'Ô tô tránh', 'Khu phân lô văn phòng', 'Sổ đỏ chính chủ'],
      nearby: [
        { type: 'Trường học', name: 'ĐH Quốc Gia Hà Nội', distance: '0.8 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', modNote: '', views: 870, clicks: 58, saves: 41
    },
    {
      code: 'BDS-88500', seller_id: 4,
      title: 'Căn hộ hạng sang trung tâm Quận 1 full nội thất cho thuê',
      transaction_type: 'rent', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'Quận 1', ward: 'Bến Nghé',
      address: 'Đường Tôn Đức Thắng, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
      price: 38000000, area: 95, bedrooms: 2, bathrooms: 2, floors: 24,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Cho thuê căn hộ 2 phòng ngủ tầng cao ven sông trung tâm Quận 1, nội thất hoàn thiện mới 100%, hợp đồng thuê minh bạch trực tiếp chính chủ, không qua trung gian.',
      images: [IMG.penthouseSkyPool, IMG.aptStudio, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/apartment-interior.mp4',
      vr360_theme: 'luxury-living',
      lat: 10.7798, lng: 106.7019,
      amenities: ['Full nội thất cao cấp', 'Hợp đồng chính chủ', 'View sông Sài Gòn', 'Bể bơi & Gym'],
      nearby: [
        { type: 'Metro', name: 'Ga Ba Son', distance: '0.3 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', modNote: '', views: 790, clicks: 64, saves: 39
    },
    {
      code: 'BDS-88501', seller_id: 4,
      title: 'Căn hộ 2PN Metropolis Liễu Giai cho thuê dài hạn, đầy đủ tiện nghi',
      transaction_type: 'rent', property_type: 'Căn hộ',
      province: 'Hà Nội', district: 'Ba Đình', ward: 'Liễu Giai',
      address: '29 Liễu Giai, Quận Ba Đình, Hà Nội',
      price: 28000000, area: 88, bedrooms: 2, bathrooms: 2, floors: 15,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ 2 phòng ngủ đầy đủ nội thất tại Vinhomes Metropolis, phù hợp chuyên gia nước ngoài hoặc gia đình trẻ. Ký hợp đồng trực tiếp chủ nhà đã xác thực eKYC.',
      images: [IMG.aptStudio, IMG.aptScandinavian, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/apartment-interior.mp4',
      vr360_theme: 'nordic-apt',
      lat: 21.0338, lng: 105.8145,
      amenities: ['Nội thất đầy đủ', 'Chính chủ eKYC', 'Bể bơi bốn mùa', 'An ninh 24/7'],
      nearby: [
        { type: 'Siêu thị', name: 'Vincom Center Metropolis', distance: '0.1 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', modNote: '', views: 640, clicks: 45, saves: 29
    },
    {
      code: 'BDS-88502', seller_id: 4,
      title: 'Biệt thự sân vườn Thảo Điền cho thuê làm văn phòng hoặc để ở',
      transaction_type: 'rent', property_type: 'Biệt thự',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'Thảo Điền',
      address: 'Đường Nguyễn Văn Hưởng, Thảo Điền, TP. Thủ Đức, TP. Hồ Chí Minh',
      price: 65000000, area: 180, bedrooms: 4, bathrooms: 4, floors: 3,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự sân vườn rộng thoáng tại khu biệt thự Nguyễn Văn Hưởng, đường xe hơi ra vào dễ dàng, chỗ đậu 3 ô tô. Hợp đồng dài hạn từ 2 năm trở lên.',
      images: [IMG.gardenCanTho, IMG.villaThaoDien, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/villa-garden-pool.mp4',
      vr360_theme: 'luxury-living',
      lat: 10.8065, lng: 106.7310,
      amenities: ['Sân vườn rộng', 'Đậu 3 ô tô', 'Phù hợp văn phòng', 'Hợp đồng dài hạn'],
      nearby: [
        { type: 'Trường học', name: 'European International School', distance: '0.5 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', modNote: '', views: 590, clicks: 41, saves: 24
    },
    {
      code: 'BDS-88503', seller_id: 4,
      title: 'Căn hộ view biển Mỹ Khê nội thất chuẩn khách sạn cho thuê',
      transaction_type: 'rent', property_type: 'Căn hộ',
      province: 'Đà Nẵng', district: 'Sơn Trà', ward: 'An Hải Bắc',
      address: 'Đường Phạm Văn Đồng, Quận Sơn Trà, Đà Nẵng',
      price: 22000000, area: 78, bedrooms: 2, bathrooms: 2, floors: 19,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ 2 phòng ngủ ban công hướng biển Mỹ Khê, đầy đủ máy giặt, bếp từ, internet tốc độ cao. Khu căn hộ an ninh 24/7, hợp đồng thuê rõ ràng.',
      images: [IMG.condotelHaLong, IMG.coastalDanang, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/coastal-resort.mp4',
      vr360_theme: 'coastal-view',
      lat: 16.0702, lng: 108.2395,
      amenities: ['View biển Mỹ Khê', 'Đầy đủ nội thất', 'An ninh 24/7', 'Gần trung tâm'],
      nearby: [
        { type: 'Du lịch', name: 'Công viên Biển Đông', distance: '0.4 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', modNote: '', views: 510, clicks: 38, saves: 22
    },
    {
      code: 'BDS-88504', seller_id: 4,
      title: 'Biệt thự đồi thông Đà Lạt sổ đỏ riêng, kiến trúc hiện đại',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'Lâm Đồng', district: 'TP. Đà Lạt', ward: 'Phường 10',
      address: 'Đường Mimosa, Phường 10, TP. Đà Lạt, Lâm Đồng',
      price: 15800000000, area: 260, bedrooms: 4, bathrooms: 4, floors: 2,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự nghỉ dưỡng bao quanh bởi rừng thông xanh mát, thiết kế kính đón nắng sớm Đà Lạt, có sân BBQ và gara ô tô riêng. Sổ đỏ đất xây dựng toàn phần đã đối chiếu.',
      images: [IMG.villaDalat, IMG.homestaySapa, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/villa-garden-pool.mp4',
      vr360_theme: 'luxury-living',
      lat: 11.9362, lng: 108.4581,
      amenities: ['View đồi thông', 'Sổ đỏ xây dựng 100%', 'Sân BBQ', 'Gara ô tô'],
      nearby: [
        { type: 'Du lịch', name: 'Hồ Xuân Hương', distance: '2.4 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', modNote: '', views: 720, clicks: 49, saves: 36
    },
    {
      code: 'BDS-88505', seller_id: 4,
      title: 'Biệt thự biển Nha Trang hồ bơi riêng, pháp lý hoàn chỉnh',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'Khánh Hòa', district: 'TP. Nha Trang', ward: 'Vĩnh Hải',
      address: 'Khu biệt thự biển An Viên, TP. Nha Trang, Khánh Hòa',
      price: 19500000000, area: 210, bedrooms: 4, bathrooms: 4, floors: 3,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự biển khu đô thị khép kín An Viên Nha Trang, có hồ bơi riêng và bến du thuyền kề bên. Sổ đỏ sở hữu lâu dài, sẵn sàng bàn giao ngay.',
      images: [IMG.villaNhaTrang, IMG.resortPhuQuoc, IMG.kitchen, IMG.bedroom],
      video_url: '/videos/luxury-pool-villa.mp4',
      vr360_theme: 'coastal-view',
      lat: 12.2388, lng: 109.1967,
      amenities: ['Hồ bơi riêng', 'Khu compound biển', 'Sổ đỏ lâu dài', 'An ninh 24/7'],
      nearby: [
        { type: 'Du lịch', name: 'Cáp treo Vinpearl', distance: '0.8 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', modNote: '', views: 680, clicks: 44, saves: 31
    },
    // 3 Flagged Scam / High-Risk Listings for SOC Threat Dashboard Moderation (exact Stitch UI items)
    {
      code: 'BDS-FLAG-01', seller_id: 5,
      title: 'Căn hộ Vinhomes Grand Park giá 850tr',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'An Phú',
      address: 'Nguyễn Xiển, TP. Thủ Đức, TP. Hồ Chí Minh',
      price: 850000000, area: 65, bedrooms: 2, bathrooms: 2, floors: 12,
      direction: 'Nam', legal_status: 'Đang chờ sổ',
      description: 'Bán gấp căn hộ 2PN giá cực rẻ, yêu cầu chuyển khoản giữ chỗ ngay trong ngày.',
      images: [IMG.miniAptRental],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 10.8425, lng: 106.8285,
      amenities: ['Đang chờ kiểm duyệt'],
      nearby: [],
      tier: 'standard', sale_status: 'available', mod: 'pending',
      modNote: 'Rủi ro cao (92%): Giá thấp bất thường (-65%), ảnh trùng lặp tin rác.',
      views: 12, clicks: 0, saves: 0
    },
    {
      code: 'BDS-FLAG-02', seller_id: 5,
      title: 'Đất nền Bình Chánh sổ hồng riêng',
      transaction_type: 'buy', property_type: 'Đất nền',
      province: 'TP. Hồ Chí Minh', district: 'Quận 7', ward: 'Tân Phú',
      address: 'Khu vực Bình Chánh, TP. Hồ Chí Minh',
      price: 1150000000, area: 90, bedrooms: 0, bathrooms: 0, floors: 0,
      direction: 'Đông', legal_status: 'Đang chờ sổ',
      description: 'Đất nền giá đầu tư, liên hệ qua số điện thoại ngoài nền tảng để nhận chiết khấu.',
      images: [IMG.landGreen],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 10.7105, lng: 106.6120,
      amenities: ['Đang chờ kiểm duyệt'],
      nearby: [],
      tier: 'standard', sale_status: 'available', mod: 'pending',
      modNote: 'Cảnh báo (76%): Số điện thoại nằm trong danh sách báo cáo lừa đảo.',
      views: 8, clicks: 0, saves: 0
    },
    {
      code: 'BDS-FLAG-03', seller_id: 5,
      title: 'Nhà phố Quận 7 cho thuê gấp',
      transaction_type: 'rent', property_type: 'Nhà phố',
      province: 'TP. Hồ Chí Minh', district: 'Quận 7', ward: 'Tân Phú',
      address: 'Đường Huỳnh Tấn Phát, Quận 7, TP. Hồ Chí Minh',
      price: 9000000, area: 110, bedrooms: 3, bathrooms: 3, floors: 3,
      direction: 'Tây', legal_status: 'Hợp đồng mua bán',
      description: 'Nhà nguyên căn cho thuê gấp giá rẻ, xem thêm hình ảnh qua liên kết ngoài.',
      images: [IMG.townhouseCauGiay],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 10.7350, lng: 106.7320,
      amenities: ['Đang chờ kiểm duyệt'],
      nearby: [],
      tier: 'standard', sale_status: 'available', mod: 'pending',
      modNote: 'Cảnh báo (68%): Chứa liên kết rút gọn chuyển hướng đáng ngờ.',
      views: 6, clicks: 0, saves: 0
    }
  ];

  const insProp = db.prepare(`
    INSERT INTO properties (
      code, seller_id, title, transaction_type, property_type, province, district, ward, address,
      price, area, bedrooms, bathrooms, floors, direction, legal_status, description,
      images_json, video_url, vr360_theme, lat, lng, amenities_json, nearby_json,
      tier, sale_status, moderation_status, moderation_note, views_count, phone_clicks, saves_count,
      pushed_at, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  props.forEach((p, idx) => {
    const vidUrl = p.video_url || '/videos/apartment-interior.mp4';
    insProp.run(
      p.code, p.seller_id, p.title, p.transaction_type, p.property_type, p.province, p.district, p.ward, p.address,
      p.price, p.area, p.bedrooms, p.bathrooms, p.floors, p.direction, p.legal_status, p.description,
      JSON.stringify(p.images), vidUrl, p.vr360_theme, p.lat, p.lng,
      JSON.stringify(p.amenities), JSON.stringify(p.nearby),
      p.tier, p.sale_status, p.mod, p.modNote || '', p.views, p.clicks, p.saves,
      now - idx * 3600000, now + 30 * day, now - (18 - idx) * day, now - idx * 3600000
    );
  });

  // Pricing Plans (kept concise for backend compatibility)
  const plans = [
    ['tier_standard', 'Tin Thường (30 ngày)', 'listing_tier', 0, 30, 'Hiển thị chuẩn trên danh sách tìm kiếm trong 30 ngày'],
    ['tier_vip', 'Tin VIP (15 ngày)', 'listing_tier', 450000, 15, 'Ưu tiên hiển thị trên tin thường sau kiểm duyệt pháp lý'],
    ['tier_featured', 'Tin Nổi Bật (15 ngày)', 'listing_tier', 950000, 15, 'Ưu tiên vị trí đầu trang chủ BĐS An Toàn'],
    ['push_once', 'Đẩy tin lên đầu', 'push', 50000, 1, 'Làm mới thời gian hiển thị tin đăng'],
    ['member_pro', 'Gói Môi Giới Xác Thực Pro', 'membership', 1500000, 30, 'Ưu tiên kiểm duyệt hồ sơ Sổ đỏ & giảm 20% phí dịch vụ']
  ];
  const insPlan = db.prepare('INSERT INTO pricing_plans (code, name, category, price, duration_days, description) VALUES (?, ?, ?, ?, ?, ?)');
  for (const pl of plans) insPlan.run(...pl);

  const insPromo = db.prepare('INSERT INTO promo_codes (code, discount_percent, max_discount, usage_limit, used_count, expires_at) VALUES (?, ?, ?, ?, ?, ?)');
  insPromo.run('ANTOAN2026', 15, 300000, 100, 5, now + 60 * day);

  // Sample Leads & Appointments
  const insLead = db.prepare(`
    INSERT INTO leads (property_id, seller_id, customer_id, lead_type, customer_name, customer_phone, customer_email, message, appointment_date, appointment_time, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insLead.run(2, 4, 6, 'appointment', 'Phạm Quốc An', '0912345678', 'khachhang@safeland.vn', 'Yêu cầu xem sổ đỏ gốc và khảo sát biệt thự Thảo Điền sáng thứ 7.', '2026-12-12', '09:30', 'new', now - 2 * day);
  insLead.run(1, 4, null, 'inquiry', 'Nguyễn Thảo Vy', '0938221144', 'thaovy@gmail.com', 'Căn hộ Metropolis Liễu Giai đã có sổ hồng sẵn sàng công chứng chưa?', '', '', 'contacted', now - 1 * day);

  // Sample Wallet Transactions
  const insTx = db.prepare(`
    INSERT INTO wallet_transactions (invoice_code, user_id, type, method, amount, discount, promo_code, description, status, reconciled, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insTx.run('INV-20261201-001', 4, 'deposit', 'VietQR Ngân hàng', 10000000, 0, '', 'Nạp tiền vào ví BĐS An Toàn qua VietQR', 'completed', 1, now - 8 * day);
  insTx.run('INV-20261203-002', 4, 'purchase', 'Ví điện tử BĐS An Toàn', -950000, 0, '', 'Nâng cấp Tin Nổi Bật cho mã tin BDS-88492', 'completed', 1, now - 6 * day);

  // Sample Violation Report
  db.prepare(`
    INSERT INTO reports (property_id, reporter_name, reporter_email, reason, details, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(16, 'Lê Minh Khôi', 'minhkhoi@gmail.com', 'Tin đăng lừa đảo / Giá bất thường', 'Giá rao 850 triệu cho căn 2PN thấp bất thường (-65%), nghi ngờ lừa chuyển khoản giữ chỗ.', 'open', now - 6 * 3600000);

  // SEO Config
  db.prepare(`
    INSERT INTO seo_config (id, site_title, meta_description, meta_keywords, canonical_url, updated_at)
    VALUES (1, ?, ?, ?, ?, ?)
  `).run(
    'BĐS An Toàn — Tìm kiếm Bất động sản Minh bạch & Đã xác thực',
    '100% tin đăng được kiểm duyệt pháp lý, xác thực Sổ đỏ chính chủ và bảo vệ dữ liệu giao dịch theo chuẩn an ninh mạng OWASP.',
    'bất động sản an toàn, sổ đỏ chính chủ, mua bán nhà đất, cho thuê, bảo mật web OWASP',
    'https://htbland.nguyenngocbinh1705.id.vn',
    now
  );

  // Seed SOC SIEM & Audit Logs aligned with Stitch Admin Security Dashboard
  const insAudit = db.prepare(`
    INSERT INTO audit_logs (user_id, user_email, user_role, action, resource, severity, ip_address, user_agent, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insAudit.run(1, 'admin@safeland.vn', 'admin', 'SYSTEM_BOOT', '/server', 'INFO', '127.0.0.1', 'BDSAnToan-Node/24', 'Khởi tạo hệ thống BĐS An Toàn: TLS 1.2/1.3, HSTS, CSP L3, WAF, Rate Limiter, RBAC & SIEM', now - 3600000);
  insAudit.run(1, 'admin@safeland.vn', 'admin', 'EKYC_APPROVE', '/api/admin/users/4/ekyc', 'INFO', '14.232.104.55', 'Chrome 124 / Windows 11', 'Đã duyệt xác thực eKYC & chứng chỉ hành nghề cho moigioi@safeland.vn', now - 2400000);
  insAudit.run(2, 'mod@safeland.vn', 'moderator', 'LISTING_APPROVED', '/api/admin/properties/2/moderate', 'INFO', '14.232.104.55', 'Chrome 124 / Windows 11', 'Duyệt hiển thị tin đăng BDS-88492 (Đã xác thực Sổ đỏ)', now - 1800000);
  insAudit.run(5, 'moigioi2@safeland.vn', 'agent', 'SUSPICIOUS_LISTING_FLAGGED', '/api/agent/listings/16', 'HIGH', '113.161.72.19', 'Mozilla/5.0', 'Hệ thống tự động gắn cờ rủi ro cao (92%) cho tin BDS-FLAG-01', now - 900000);

  const insSec = db.prepare(`
    INSERT INTO security_events (event_type, severity, ip_address, method, path, rule_matched, payload_sample, action_taken, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insSec.run('SQL_INJECTION', 'CRITICAL', '185.220.101.44', 'GET', '/api/properties?q=%27%20OR%201=1--', 'WAF-SQLI-001', "' OR 1=1--", 'IP Blacklist (24h)', now - 4200000);
  insSec.run('XSS_ATTEMPT', 'HIGH', '45.155.205.91', 'POST', '/api/properties/2/leads', 'WAF-XSS-002', '<script>alert(document.cookie)</script>', 'BLOCKED_403', now - 3100000);
  insSec.run('DDOS_RATE_LIMIT', 'HIGH', '103.149.28.12', 'GET', '/api/properties', 'RATE-API-002', 'Scraping 190/180 requests trong 60s', 'RATE_LIMITED_429', now - 2100000);
  insSec.run('SQL_INJECTION', 'CRITICAL', '91.240.118.168', 'GET', '/api/properties?q=UNION+SELECT', 'WAF-SQLI-001', 'UNION SELECT * FROM users', 'IP Blacklist (Vĩnh viễn)', now - 1200000);

  // Seed Wishlist & Saved Search for demo customer
  db.prepare('INSERT INTO wishlists (user_id, property_id, created_at) VALUES (?, ?, ?)').run(6, 1, now - 2 * day);
  db.prepare('INSERT INTO wishlists (user_id, property_id, created_at) VALUES (?, ?, ?)').run(6, 2, now - 1 * day);
  db.prepare(`
    INSERT INTO saved_searches (user_id, name, filters_json, notify_email, notify_web, last_matched_count, created_at)
    VALUES (?, ?, ?, 1, 1, 2, ?)
  `).run(6, 'Căn hộ Hà Nội dưới 15 tỷ (Sổ đỏ)', JSON.stringify({ transaction_type: 'buy', property_type: 'Căn hộ', province: 'Hà Nội', max_price: 15000000000, legal_status: 'Sổ đỏ / Sổ hồng' }), now - 2 * day);
}

function seedProjectsAndNewsIfEmpty(db) {
  const now = Date.now();
  const day = 86400000;

  const projCount = db.prepare('SELECT COUNT(*) AS c FROM projects').get().c;
  if (projCount === 0) {
    const projects = [
      [
        'Vinhomes Smart Sanctuary Tây Hồ',
        'Vingroup',
        'Hà Nội',
        'Tây Hồ',
        '85 - 135 triệu/m²',
        '18.5 ha • 6 tòa tháp căn hộ & 80 biệt thự ven hồ',
        'Đang bàn giao',
        4.9,
        'Vị trí kim cương view trực diện Hồ Tây, hạ tầng đồng bộ, hệ thống an ninh đa lớp chuẩn quốc tế, tiềm năng tăng giá bền vững.',
        IMG.duplexHotay,
        21.0652, 105.8235
      ],
      [
        'The Global Riverside Thảo Điền',
        'Masterise Homes',
        'TP. Hồ Chí Minh',
        'TP. Thủ Đức',
        '105 - 155 triệu/m²',
        '12.2 ha • 4 tháp hạng sang ven sông Sài Gòn',
        'Mở bán giai đoạn 2',
        4.9,
        'Không gian sống chuẩn resort ngay trung tâm Thảo Điền, kết nối tuyến Metro số 1 chỉ 5 phút đi bộ, pháp lý minh bạch.',
        IMG.penthouseRiver,
        10.8045, 106.7340
      ],
      [
        'Sun Marina Peninsula Đà Nẵng',
        'Sun Group',
        'Đà Nẵng',
        'Sơn Trà',
        '65 - 95 triệu/m²',
        '9.8 ha • Tổ hợp căn hộ biển & Shophouse',
        'Đang thi công',
        4.7,
        'Tầm nhìn kép hướng sông Hàn và biển Mỹ Khê, thiết kế hiện đại, tỷ suất khai thác cho thuê du lịch đạt 8-10%/năm.',
        IMG.coastalDanang,
        16.0720, 108.2360
      ],
      [
        'Pine Crest Sanctuary Đà Lạt',
        'Ecopark Highland',
        'Lâm Đồng',
        'TP. Đà Lạt',
        '48 - 72 triệu/m²',
        '15.4 ha • 65 biệt thự đồi thông phong cách Đông Dương',
        'Sẵn sàng bàn giao',
        4.8,
        'Bao bọc bởi rừng thông nguyên sinh, thiết kế Indochine tinh tế, sổ đỏ sở hữu lâu dài, lý tưởng nghỉ dưỡng và đầu tư dòng tiền.',
        IMG.villaDalat,
        11.9365, 108.4590
      ],
      [
        'Sun Grand City Marina Hạ Long',
        'Sun Group',
        'Quảng Ninh',
        'TP. Hạ Long',
        '72 - 118 triệu/m²',
        '14.6 ha • Tổ hợp tháp Condotel di sản & Bến du thuyền quốc tế',
        'Đang bàn giao',
        4.9,
        'Tầm nhìn độc bản hướng thẳng kỳ quan Vịnh Hạ Long, tích hợp cảng tàu khách quốc tế và công viên Sun World kề bên.',
        IMG.condotelHaLong,
        20.9598, 107.0432
      ],
      [
        'Meyhomes Capital Phú Quốc',
        'Tân Á Đại Thành',
        'Kiên Giang',
        'TP. Phú Quốc',
        '60 - 98 triệu/m²',
        '266 ha • Đại đô thị biển sở hữu lâu dài tại Bãi Trường',
        'Mở bán phân khu mới',
        4.8,
        'Quỹ đất ở đô thị sổ đỏ lâu dài hiếm hoi tại đảo Ngọc Phú Quốc, quy hoạch thông minh cùng chuỗi resort ven biển.',
        IMG.resortPhuQuoc,
        10.0252, 104.0125
      ]
    ];
    const insProj = db.prepare(`
      INSERT INTO projects (name, developer, province, district, price_range, scale, status, rating, review_summary, cover_image, lat, lng, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of projects) insProj.run(...p, now - 20 * day);
  }

  const newsCount = db.prepare('SELECT COUNT(*) AS c FROM news_articles').get().c;
  if (newsCount === 0) {
    const news = [
      [
        'Luật Đất đai sửa đổi 2024–2026: 5 điểm mới người mua nhà bắt buộc phải biết',
        'Luật đất đai',
        'Phân tích chi tiết quy định bỏ khung giá đất, bảng giá đất tiệm cận thị trường và minh bạch hóa giao dịch công chứng.',
        'Luật Đất đai mới đánh dấu bước chuyển lớn về tính minh bạch của thị trường bất động sản Việt Nam. Người mua nhà cần đặc biệt lưu ý: (1) Bảng giá đất cập nhật hàng năm theo giá thị trường; (2) Quy định chặt chẽ hơn về điều kiện mở bán dự án hình thành trong tương lai; (3) Mở rộng quyền tiếp cận thông tin quy hoạch trực tuyến; (4) Bảo vệ quyền lợi người mua khi chủ đầu tư chậm bàn giao sổ hồng; (5) Bắt buộc thanh toán qua ngân hàng với giao dịch của tổ chức kinh doanh BĐS.',
        IMG.townhouseVinhomes,
        'Ban Biên Tập Pháp Lý', 1840
      ],
      [
        'Quy hoạch tuyến Vành đai 4 Hà Nội & Metro số 1 TP.HCM tác động mạnh đến giá căn hộ',
        'Quy hoạch',
        'Hạ tầng giao thông trọng điểm hoàn thiện tạo cú hích tăng giá 15-22% tại các khu đô thị vệ tinh dọc tuyến.',
        'Theo báo cáo thị trường quý IV, các khu vực hưởng lợi trực tiếp từ tuyến Metro số 1 (Thảo Điền, An Phú, Thủ Đức) và trục Vành đai 4 Hà Nội ghi nhận lượng tìm kiếm tăng 42% so với cùng kỳ. Nhà đầu tư nên kiểm tra kỹ bản đồ quy hoạch phân khu 1/2000 và pháp lý từng dự án trước khi xuống tiền.',
        IMG.landGreen,
        'Chuyên Gia Quy Hoạch', 1420
      ],
      [
        'Báo cáo thị trường BĐS Quý IV: Phân khúc ở thực và nhà phố dòng tiền dẫn dắt thanh khoản',
        'Thị trường',
        'Lãi suất vay mua nhà duy trì mức hấp dẫn 6.2%–7.5%/năm giúp người mua ở thực quay trở lại mạnh mẽ.',
        'Nguồn cung căn hộ trung – cao cấp có pháp lý hoàn chỉnh và sản phẩm nhà phố cho thuê tạo dòng tiền đều đặn đang chiếm hơn 68% tổng giao dịch. Các chuyên gia khuyến nghị người mua nên giữ tỷ lệ vay dưới 50% giá trị tài sản và sử dụng công cụ tính toán khoản vay để dự phòng biến động lãi suất thả nổi.',
        IMG.shophouseQ1,
        'Phòng Nghiên Cứu BĐS An Toàn', 1190
      ],
      [
        'Xu hướng sống xanh & Bất động sản nghỉ dưỡng cao nguyên lên ngôi năm 2026',
        'Thị trường',
        'Các dòng biệt thự ven biển Nha Trang, Đà Nẵng và biệt thự đồi thông Đà Lạt ghi nhận sức cầu vượt trội từ nhóm khách hàng cao cấp.',
        'Sau giai đoạn thanh lọc mạnh, dòng tiền thông minh ưu tiên các bất động sản nghỉ dưỡng đã có sổ đỏ sở hữu lâu dài, hạ tầng kết nối sân bay thuận tiện và có khả năng khai thác dòng tiền thực tế ổn định quanh năm.',
        IMG.villaNhaTrang,
        'Chuyên Gia BĐS Nghỉ Dưỡng', 960
      ]
    ];
    const insNews = db.prepare(`
      INSERT INTO news_articles (title, category, summary, content, cover_image, author, views, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    news.forEach((n, i) => insNews.run(...n, now - (i + 2) * day));
  }
}

/**
 * Idempotently seed representative demo records for all 7 Security Script Tasks
 * (Media Auditor, Listing Scanner, Log Monitor & IP Blocker, FIM & Backup,
 * Dep-Scanner & Brute-Force, Price Anomaly Detector, Data Retention Cleaner)
 * so both local and deployed environments showcase every case cleanly on boot.
 * @param {import('node:sqlite').DatabaseSync} db
 */
function seedSecurityModulesDemoData(db) {
  try {
    const agent = db.prepare("SELECT id FROM users WHERE email = 'moigioi@safeland.vn'").get()
      || db.prepare('SELECT id FROM users WHERE id = 4').get();
    if (!agent) return;

    const sellerId = agent.id;
    const now = Date.now();
    const day = 86400000;
    const repoRoot = path.resolve(__dirname, '..', '..', '..');

    // Task 1: Media Auditor (verified PDF in private vault + rejected spoof/mismatch events)
    const docDir = path.join(repoRoot, 'storage', 'verified', 'documents');
    fs.mkdirSync(docDir, { recursive: true });
    const pdfName = 'demo-m1-so-do-verified.pdf';
    const pdfPath = path.join(docDir, pdfName);
    const pdfBuf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog /Title (So do chinh chu HTB LAND Demo) >> endobj\n%%EOF\n', 'utf8');
    if (!fs.existsSync(pdfPath)) fs.writeFileSync(pdfPath, pdfBuf);
    const pdfSha = crypto.createHash('sha256').update(pdfBuf).digest('hex');

    if (!db.prepare('SELECT id FROM documents WHERE uuid_name = ?').get(pdfName)) {
      db.prepare(`
        INSERT INTO documents (uuid_name, original_name, mime_type, size_bytes, sha256_hash, doc_category, scan_status, storage_path, owner_id, property_id, created_at)
        VALUES (?, ?, 'application/pdf', ?, ?, 'so_do', 'verified', ?, ?, NULL, ?)
      `).run(pdfName, '[M1-PASS] So-do-chinh-chu-xac-thuc-SHA256.pdf', pdfBuf.length, pdfSha, pdfPath, sellerId, now - 7200000);
    }

    const ensureSecEvent = (ev) => {
      if (db.prepare('SELECT id FROM security_events WHERE rule_matched = ? LIMIT 1').get(ev.rule)) return;
      db.prepare(`
        INSERT INTO security_events (event_type, severity, ip_address, method, path, rule_matched, payload_sample, action_taken, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(ev.type, ev.severity, ev.ip, ev.method, ev.path, ev.rule, ev.sample, ev.action, ev.createdAt);
    };

    ensureSecEvent({
      type: 'MEDIA_MAGIC_BYTES_REJECTED',
      severity: 'HIGH',
      ip: '203.0.113.21',
      method: 'POST',
      path: '/api/agent/upload-image',
      rule: 'M1-INVALID_MAGIC_BYTES',
      sample: '01-anh-gia-mao-magic-bytes.jpg (header text giả mạo JPEG)',
      action: 'REJECTED_AND_PURGED',
      createdAt: now - 300000
    });
    ensureSecEvent({
      type: 'MEDIA_EXTENSION_MISMATCH',
      severity: 'MEDIUM',
      ip: '203.0.113.22',
      method: 'POST',
      path: '/storage/quarantine/02-anh-jpg-doi-duoi-png.png',
      rule: 'M1-EXTENSION_MISMATCH',
      sample: 'Đuôi .png nhưng chữ ký nhị phân là image/jpeg',
      action: 'REJECTED_AND_PURGED',
      createdAt: now - 240000
    });

    // Helper for Tasks 2, 6, 7 demo properties
    const ensureProperty = (p) => {
      const existing = db.prepare('SELECT id FROM properties WHERE code = ?').get(p.code);
      if (existing) return existing.id;
      const res = db.prepare(`
        INSERT INTO properties (
          code, seller_id, title, transaction_type, property_type, province, district, ward, address,
          price, price_unit, area, bedrooms, bathrooms, floors, direction, legal_status,
          description, images_json, video_url, vr360_theme, lat, lng,
          amenities_json, nearby_json, tier, sale_status, moderation_status, moderation_note, is_visible,
          views_count, phone_clicks, saves_count, pushed_at, scheduled_push_at, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, 'buy', ?, ?, ?, ?, ?, ?, 'VND', ?, 2, 2, 1, 'Đông Nam', 'Sổ hồng riêng', ?, ?, '', 'luxury-living', ?, ?, ?, '[]', 'standard', ?, ?, ?, ?, 10, 2, 1, ?, NULL, ?, ?, ?)
      `).run(
        p.code, sellerId, p.title, p.propertyType, p.province, p.district, p.ward, p.address,
        p.price, p.area, p.description, JSON.stringify(p.images), p.lat, p.lng,
        JSON.stringify(['Sổ hồng chính chủ', 'An ninh 24/7']), p.saleStatus, p.modStatus, p.modNote, p.isVisible,
        p.createdAt, p.expiresAt, p.createdAt, now
      );
      return Number(res.lastInsertRowid);
    };

    // Task 2: Listing Scam Scanner (1 clean + 3 scam cases)
    const m2CleanId = ensureProperty({
      code: 'DEMO-M2-CLEAN-01',
      title: '[M2-Sạch] Căn hộ The Sun Avenue 2PN sổ hồng chính chủ',
      propertyType: 'Căn hộ',
      province: 'TP. Hồ Chí Minh',
      district: 'TP. Thủ Đức',
      ward: 'An Phú',
      address: '28 Mai Chí Thọ, Phường An Phú, TP. Thủ Đức',
      price: 4200000000,
      area: 76,
      description: 'Căn hộ 2 phòng ngủ đầy đủ nội thất, sổ hồng chính chủ, tham khảo tại https://htbland.vn/the-sun-avenue.',
      images: [IMG.aptScandinavian, IMG.kitchen],
      lat: 10.785,
      lng: 106.742,
      saleStatus: 'available',
      modStatus: 'approved',
      modNote: '[listing-scanner] Sạch: không chứa từ khóa lừa đảo, SĐT và tên miền htbland.vn hợp lệ.',
      isVisible: 1,
      createdAt: now - 3600000,
      expiresAt: now + 30 * day
    });

    ensureProperty({
      code: 'DEMO-M2-SCAM-KW-02',
      title: '[M2-Lừa đảo Từ khóa] Nhà phố Quận 7 giá rẻ hơn thị trường 50%',
      propertyType: 'Nhà phố',
      province: 'TP. Hồ Chí Minh',
      district: 'Quận 7',
      ward: 'Tân Phong',
      address: 'Nguyễn Thị Thập, Quận 7, TP. Hồ Chí Minh',
      price: 3200000000,
      area: 85,
      description: 'Cần chuyển cọc giữ chỗ gấp 50 triệu, nhận cọc trước xem nhà sau.',
      images: [IMG.townhouseVinhomes],
      lat: 10.735,
      lng: 106.712,
      saleStatus: 'available',
      modStatus: 'pending',
      modNote: '[listing-scanner] PENDING_REVIEW: Từ khóa nhạy cảm lừa đảo: "chuyển cọc giữ chỗ gấp"; "giá rẻ hơn thị trường 50%"; "nhận cọc trước xem nhà sau"',
      isVisible: 0,
      createdAt: now - 3300000,
      expiresAt: now + 30 * day
    });

    ensureProperty({
      code: 'DEMO-M2-SCAM-PH-03',
      title: '[M2-SĐT Blacklist] Đất nền Thủ Đức gọi ngay 0900.000-999',
      propertyType: 'Đất nền',
      province: 'TP. Hồ Chí Minh',
      district: 'TP. Thủ Đức',
      ward: 'Hiệp Bình Phước',
      address: 'Quốc lộ 13, TP. Thủ Đức, TP. Hồ Chí Minh',
      price: 2800000000,
      area: 100,
      description: 'Liên hệ gấp số 0900.000-999 hoặc +84 888 999 000 để giữ suất ưu đãi.',
      images: [IMG.landGreen],
      lat: 10.845,
      lng: 106.718,
      saleStatus: 'available',
      modStatus: 'pending',
      modNote: '[listing-scanner] PENDING_REVIEW: Số điện thoại trong blacklist: 0900000999 (khớp "0900.000-999"); 0888999000',
      isVisible: 0,
      createdAt: now - 3000000,
      expiresAt: now + 30 * day
    });

    ensureProperty({
      code: 'DEMO-M2-SCAM-URL-04',
      title: '[M2-Link lạ] Biệt thự mini xem sổ tại bit.ly/dat-coc-nha-re',
      propertyType: 'Biệt thự',
      province: 'TP. Hồ Chí Minh',
      district: 'Quận 7',
      ward: 'Phú Mỹ Hưng',
      address: 'Nguyễn Văn Linh, Quận 7, TP. Hồ Chí Minh',
      price: 6500000000,
      area: 140,
      description: 'Xem sổ đỏ online tại https://bit.ly/dat-coc-nha-re hoặc https://scam-deposit-now.example/uu-dai',
      images: [IMG.villaThaoDien],
      lat: 10.728,
      lng: 106.705,
      saleStatus: 'available',
      modStatus: 'pending',
      modNote: '[listing-scanner] PENDING_REVIEW: Liên kết rút gọn lạ bị cấm: bit.ly; Liên kết ngoài danh sách tên miền an toàn: scam-deposit-now.example',
      isVisible: 0,
      createdAt: now - 2700000,
      expiresAt: now + 30 * day
    });

    // Task 3: Log Monitor & IP Blocker (RFC-5737 TEST-NET-3 IPs only, never localhost)
    const exp7d = now + 7 * day;
    const blockedSamples = [
      {
        ip: '203.0.113.55',
        rule: 'M3-SQLI_BOOLEAN_BYPASS',
        evType: 'SQL_INJECTION',
        method: 'GET',
        path: "/api/properties?minPrice=100'%20OR%20'1'='1",
        sample: "?minPrice=100' OR '1'='1",
        createdBy: 'log-monitor',
        reason: "[Module 3 - SQLI_BOOLEAN_BYPASS] Phát hiện SQL Injection trên bộ lọc (?minPrice=100' OR '1'='1)"
      },
      {
        ip: '203.0.113.66',
        rule: 'M3-XSS_SCRIPT_TAG',
        evType: 'XSS_ATTEMPT',
        method: 'GET',
        path: '/api/properties?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
        sample: '?q=<script>alert(1)</script>',
        createdBy: 'log-monitor',
        reason: '[Module 3 - XSS_SCRIPT_TAG] Phát hiện tấn công chèn mã độc XSS trên thanh tìm kiếm'
      },
      {
        ip: '203.0.113.77',
        rule: 'M3-PATH_TRAVERSAL',
        evType: 'PATH_TRAVERSAL',
        method: 'GET',
        path: '/api/documents/../../etc/passwd',
        sample: '../../etc/passwd',
        createdBy: 'log-monitor',
        reason: '[Module 3 - PATH_TRAVERSAL] Phát hiện dò đọc tệp hệ thống trái phép (../../etc/passwd)'
      },
      {
        ip: '203.0.113.88',
        rule: 'M3-SCRAPING_BOT_BURST',
        evType: 'DDOS_RATE_LIMIT',
        method: 'GET',
        path: '/api/properties/105/reveal-phone',
        sample: '35 requests/60s from Scrapy bot',
        createdBy: 'log-monitor',
        reason: '[Module 3 - SCRAPING_BOT_BURST] Bot cào dữ liệu vượt ngưỡng (35 > 30 request/60s vào /api/properties/:id/reveal-phone)'
      },
      {
        ip: '203.0.113.99',
        rule: 'M3-FORM_SPAM_BURST',
        evType: 'DDOS_RATE_LIMIT',
        method: 'POST',
        path: '/api/appointments',
        sample: '7 POST bursts/60s to /api/appointments',
        createdBy: 'log-monitor',
        reason: '[Module 3 - FORM_SPAM_BURST] Spam form đặt lịch xem nhà vượt ngưỡng (7 > 5 POST/60s vào /api/appointments)'
      },
      {
        ip: '203.0.113.44',
        rule: 'M5-BRUTE_FORCE_LOGIN',
        evType: 'BRUTE_FORCE',
        method: 'POST',
        path: '/api/auth/login',
        sample: '15 lần đăng nhập sai liên tiếp /api/auth/login',
        createdBy: 'brute-force-guard',
        reason: '[Module 5 - BRUTE_FORCE_LOGIN] Khóa IP tự động do dò mật khẩu liên tiếp (15/5 lần sai)'
      }
    ];
    for (const b of blockedSamples) {
      if (!db.prepare('SELECT id FROM blocked_ips WHERE ip_address = ?').get(b.ip)) {
        db.prepare('INSERT INTO blocked_ips (ip_address, reason, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(b.ip, b.reason, exp7d, b.createdBy, now);
      }
      ensureSecEvent({
        type: b.evType,
        severity: 'CRITICAL',
        ip: b.ip,
        method: b.method,
        path: b.path,
        rule: b.rule,
        sample: b.sample,
        action: 'AUTO_BLOCKED_24H',
        createdAt: now - 180000
      });
    }

    // Tasks 4 & 5: SOC Security Incidents (FIM, AES-256-GCM Backup, Brute-Force Drill, Dep-Scanner)
    const ensureIncident = (inc) => {
      if (db.prepare('SELECT id FROM security_incidents WHERE incident_type = ? LIMIT 1').get(inc.type)) return;
      db.prepare(`
        INSERT INTO security_incidents (reporter_name, reporter_email, incident_type, severity, description, status, created_at)
        VALUES (?, 'soc@htbland.vn', ?, ?, ?, ?, ?)
      `).run(inc.reporter, inc.type, inc.severity, inc.description, inc.status, inc.createdAt);
    };

    ensureIncident({
      reporter: 'FIM Watcher (Module 4)',
      type: 'FIM_INTEGRITY_ALERT',
      severity: 'CRITICAL',
      status: 'resolved',
      description: '[Module 4 - FIM] Phát hiện tệp lạ shell-demo.js & chỉnh sửa trái phép trong web-app/src (lệch SHA-256). Đã cô lập và khôi phục sạch 37/37 tệp.',
      createdAt: now - 150000
    });
    ensureIncident({
      reporter: 'Backup Restore Auditor (Module 4)',
      type: 'BACKUP_GCM_TAMPER',
      severity: 'HIGH',
      status: 'open',
      description: '[Module 4 - AES-256-GCM] Tệp sao lưu 06-backup-bi-sua-1-byte.enc bị chỉnh sửa 1 byte — xác thực GCM AuthTag thất bại, đã từ chối khôi phục. Bản sạch lưu kép tại backups/primary & backups/secondary.',
      createdAt: now - 120000
    });
    ensureIncident({
      reporter: 'Brute-Force Tester (Module 5)',
      type: 'BRUTE_FORCE_DRILL',
      severity: 'MEDIUM',
      status: 'resolved',
      description: '[Module 5 - Brute-Force] Kiểm thử nội bộ PASS (kích hoạt HTTP 429 Too Many Requests tại request #21/25). Đã chặn an toàn khi thử trỏ ra domain công cộng https://example.com.',
      createdAt: now - 90000
    });
    ensureIncident({
      reporter: 'Dependency Scanner (Module 5)',
      type: 'DEP_AUDIT_REPORT',
      severity: 'LOW',
      status: 'resolved',
      description: '[Module 5 - Dep-Scanner] Hoàn tất quét npm audit: 0 lỗ hổng HIGH/CRITICAL, 2 moderate. Báo cáo JSON/Markdown đã lưu tại logs/audit-reports/.',
      createdAt: now - 60000
    });

    // Task 6: Price Anomaly Detector (4 normal Cầu Giấy peers + 2 PRICE_ALERT)
    const cgPeers = [
      { code: 'DEMO-PRICE-OK-01', title: '[Mẫu chuẩn 52tr/m²] Căn hộ Hoàng Đạo Thúy 100m² (5,2 tỷ)', price: 5200000000, area: 100 },
      { code: 'DEMO-PRICE-OK-02', title: '[Mẫu chuẩn 55tr/m²] Căn hộ Mandarin Garden 90m² (4,95 tỷ)', price: 4950000000, area: 90 },
      { code: 'DEMO-PRICE-OK-03', title: '[Mẫu chuẩn 58tr/m²] Căn hộ Discovery Complex 110m² (6,38 tỷ)', price: 6380000000, area: 110 },
      { code: 'DEMO-PRICE-OK-04', title: '[Mẫu chuẩn 55tr/m²] Căn hộ Indochina Plaza 100m² (5,5 tỷ)', price: 5500000000, area: 100 }
    ];
    for (const cg of cgPeers) {
      ensureProperty({
        code: cg.code,
        title: cg.title,
        propertyType: 'Căn hộ',
        province: 'Hà Nội',
        district: 'Quận Cầu Giấy',
        ward: 'Dịch Vọng',
        address: 'Đường Xuân Thủy, Cầu Giấy, Hà Nội',
        price: cg.price,
        area: cg.area,
        description: 'Hồ sơ kiểm thử nghiệm thu Giai đoạn 6 (mặt bằng giá Cầu Giấy).',
        images: [IMG.townhouseCauGiay, IMG.aptScandinavian],
        lat: 21.036,
        lng: 105.788,
        saleStatus: 'available',
        modStatus: 'approved',
        modNote: '',
        isVisible: 1,
        createdAt: now - 5400000,
        expiresAt: now + 30 * day
      });
    }

    ensureProperty({
      code: 'DEMO-PRICE-BAIT-05',
      title: '[Mồi câu 20tr/m²] Căn hộ Cầu Giấy cắt lỗ sốc 100m² (2 tỷ)',
      propertyType: 'Căn hộ',
      province: 'Hà Nội',
      district: 'Quận Cầu Giấy',
      ward: 'Dịch Vọng',
      address: 'Trần Duy Hưng, Cầu Giấy, Hà Nội',
      price: 2000000000,
      area: 100,
      description: 'Tin mẫu kiểm tra thuật toán phát hiện giá mồi câu (20 tr/m²).',
      images: [IMG.townhouseCauGiay],
      lat: 21.012,
      lng: 105.798,
      saleStatus: 'available',
      modStatus: 'PRICE_ALERT',
      modNote: '[price-anomaly-detector] Giá thấp bất thường so với mặt bằng khu vực (nghi vấn tin mồi câu) | Đơn giá: 20.00 tr/m² vs TB khu vực: 55.00 tr/m² (lệch -63.6%)',
      isVisible: 0,
      createdAt: now - 4800000,
      expiresAt: now + 30 * day
    });

    ensureProperty({
      code: 'DEMO-PRICE-TYPO-06',
      title: '[Nhầm đơn vị 5tr] Căn hộ Cầu Giấy chính chủ 100m² (5 triệu)',
      propertyType: 'Căn hộ',
      province: 'Hà Nội',
      district: 'Quận Cầu Giấy',
      ward: 'Trung Hòa',
      address: 'Hoàng Đạo Thúy, Cầu Giấy, Hà Nội',
      price: 5000000,
      area: 100,
      description: 'Tin mẫu kiểm tra phát hiện nhập nhầm đơn vị 5 triệu thay vì 5 tỷ.',
      images: [IMG.townhouseCauGiay],
      lat: 21.008,
      lng: 105.802,
      saleStatus: 'available',
      modStatus: 'PRICE_ALERT',
      modNote: '[price-anomaly-detector] Nghi vấn nhập nhầm đơn vị (tỷ thành triệu) | Đơn giá: 0.05 tr/m² vs TB khu vực: 48.00 tr/m² (lệch -99.9%)',
      isVisible: 0,
      createdAt: now - 4500000,
      expiresAt: now + 30 * day
    });

    // Task 7: Data Retention Cleaner (expired 50d listing, fresh lead, 100d masked lead, audit log)
    ensureProperty({
      code: 'DEMO-M7-EXPIRED-01',
      title: '[M7-Hết hạn 50 ngày] Căn hộ Masteri Thảo Điền 2PN (tự động EXPIRED)',
      propertyType: 'Căn hộ',
      province: 'TP. Hồ Chí Minh',
      district: 'TP. Thủ Đức',
      ward: 'Thảo Điền',
      address: '159 Xa Lộ Hà Nội, Thảo Điền, TP. Thủ Đức',
      price: 4800000000,
      area: 72,
      description: 'Tin đăng hoạt động quá ngưỡng LISTING_EXPIRE_DAYS=45 ngày, tự động chuyển EXPIRED.',
      images: [IMG.penthouseRiver],
      lat: 10.802,
      lng: 106.744,
      saleStatus: 'expired',
      modStatus: 'EXPIRED',
      modNote: '[data-retention-cleaner] Tự động chuyển EXPIRED do hoạt động quá 45 ngày (50 ngày). Đã gửi thông báo nhắc gia hạn.',
      isVisible: 0,
      createdAt: now - 50 * day,
      expiresAt: now - 5 * day
    });

    const ensureLead = (lead) => {
      if (db.prepare('SELECT id FROM leads WHERE customer_name = ? LIMIT 1').get(lead.name)) return;
      db.prepare(`
        INSERT INTO leads (property_id, seller_id, customer_id, lead_type, customer_name, customer_phone, customer_email, message, appointment_date, appointment_time, status, created_at)
        VALUES (?, ?, NULL, 'appointment', ?, ?, ?, ?, '2026-12-20', '10:00', ?, ?)
      `).run(m2CleanId, sellerId, lead.name, lead.phone, lead.email, lead.message, lead.status, lead.createdAt);
    };

    ensureLead({
      name: '[M7-Mới] Lê Minh Khang (Lịch hẹn đang xử lý)',
      phone: '0909123456',
      email: 'khang.le@example.vn',
      message: 'Khách đặt lịch xem căn hộ cuối tuần (trong hạn lưu trữ).',
      status: 'new',
      createdAt: now - 2 * day
    });
    ensureLead({
      name: '[M7-Ẩn danh 100 ngày] Nguyễn Văn Cũ (Đã mask PII)',
      phone: '091****678',
      email: 'anonymized@redacted.local',
      message: '[data-retention-cleaner] Đã ẩn danh SĐT 0912345678 -> 091****678 & xóa vĩnh viễn tệp sổ đỏ cũ quá 90 ngày.',
      status: 'closed',
      createdAt: now - 100 * day
    });

    if (!db.prepare("SELECT id FROM audit_logs WHERE action = 'DATA_RETENTION_CLEANUP' LIMIT 1").get()) {
      db.prepare(`
        INSERT INTO audit_logs (user_id, user_email, user_role, action, resource, severity, ip_address, user_agent, details, created_at)
        VALUES (1, 'admin@safeland.vn', 'admin', 'DATA_RETENTION_CLEANUP', 'data-retention-cleaner', 'INFO', '127.0.0.1', 'HTB-Security-Cron/2.0', ?, ?)
      `).run(
        '[Module 7 - Data Retention] Quét dọn định kỳ: ORPHAN_GRACE_HOURS=24h, LISTING_EXPIRE_DAYS=45d (DEMO-M7-EXPIRED-01 -> EXPIRED), DATA_RETENTION_DAYS=90d (mask 091****678 & xóa sổ đỏ quá hạn).',
        now - 30000
      );
    }
  } catch (err) {
    console.error('[SeedSecurityDemo] Non-fatal error:', err.message);
  }
}

module.exports = { getDb, initDatabase, closeDatabase, reopenDatabase, createNotification, DB_PATH, DATA_DIR, hashPasswordSync, IMG };
