'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'safeland.db');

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

    CREATE TABLE IF NOT EXISTS media_uploads (
      filename TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      created_at INTEGER NOT NULL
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

    CREATE TABLE IF NOT EXISTS waf_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 1,
      rules_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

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
  ensureTeamStaffAccounts(dbInstance);
  return dbInstance;
}

const TEAM_STAFF_ACCOUNTS = [
  {
    email: 'ngothang04012005@gmail.com',
    full_name: 'Ngô Thắng (Admin)',
    phone: '0901000401',
    password: 'Binh17052005@',
    role: 'admin',
    plan: 'enterprise',
    cccd: '001205004011',
    mfa_secret: 'NBSWY3DPEBWWK3TGNBSWY3DPEBWWK3TG'
  },
  {
    email: 'tranhaz123456@gmail.com',
    full_name: 'Đặng Trần Hà (Kiểm duyệt)',
    phone: '0901000402',
    password: 'Binh17052005@',
    role: 'moderator',
    plan: 'staff',
    cccd: '001205004022',
    mfa_secret: 'ONSWG4TFOQQG233EONSWG4TFOQQG233E'
  },
  {
    email: 'nguyenngocbinh170505@gmail.com',
    full_name: 'Nguyễn Ngọc Bình (Kế toán)',
    phone: '0901000403',
    password: 'Binh17052005@',
    role: 'accountant',
    plan: 'staff',
    cccd: '001205004033',
    mfa_secret: 'MNXW24DFNV2GK3TGMNXW24DFNV2GK3TG'
  }
];

function ensureTeamStaffAccounts(db) {
  const now = Date.now();
  const insUser = db.prepare(`
    INSERT INTO users (email, full_name, phone, password_hash, role, wallet_balance, membership_plan,
      ekyc_status, ekyc_cccd, mfa_enabled, mfa_secret, password_changed_at, last_access_review_at, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, 'verified', ?, 1, ?, ?, ?, 1, ?)
  `);
  const insPwdHist = db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)');

  for (const acc of TEAM_STAFF_ACCOUNTS) {
    const existing = db.prepare('SELECT id, role, mfa_enabled, mfa_secret FROM users WHERE email = ?').get(acc.email);
    if (!existing) {
      const hash = hashPasswordSync(acc.password);
      const info = insUser.run(
        acc.email, acc.full_name, acc.phone, hash, acc.role, acc.plan,
        acc.cccd, acc.mfa_secret, now, now, now
      );
      insPwdHist.run(info.lastInsertRowid, hash, now);
    } else if (existing.role !== acc.role || !existing.mfa_enabled || !existing.mfa_secret) {
      const hash = hashPasswordSync(acc.password);
      db.prepare(`
        UPDATE users
        SET role = ?, full_name = ?, membership_plan = ?, ekyc_status = 'verified',
            password_hash = ?, password_changed_at = ?, mfa_enabled = 1,
            mfa_secret = ?, is_active = 1, failed_login_attempts = 0, locked_until = NULL
        WHERE id = ?
      `).run(acc.role, acc.full_name, acc.plan, hash, now, existing.mfa_secret || acc.mfa_secret, existing.id);
      insPwdHist.run(existing.id, hash, now);
    }
  }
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
      full_name: 'Phạm Gia Huy (Môi giới Pro)',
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
      full_name: 'Đặng Khánh Linh (Chuyên viên BĐS)',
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
      full_name: 'Vũ Anh Tuấn (Khách hàng)',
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

  // Projects (4 major reviewed projects with real photos)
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

  // 24 Realistic Vietnamese Real Estate Listings (22 approved + 2 pending moderation)
  const props = [
    {
      code: 'SL-HN001', seller_id: 4,
      title: 'Căn hộ Duplex 3PN view trọn Hồ Tây, full nội thất Ý nhập khẩu',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'Hà Nội', district: 'Tây Hồ', ward: 'Quảng An',
      address: 'Số 88 Quảng An, Tây Hồ, Hà Nội',
      price: 12800000000, area: 145, bedrooms: 3, bathrooms: 3, floors: 18,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ Duplex thông tầng đẳng cấp với ban công rộng 18m² ngắm toàn cảnh Hồ Tây. Trang bị Smarthome, điều hòa trung tâm Daikin, bếp Bosch. Tòa nhà có bể bơi 4 mùa, gym chuẩn 5 sao và hầm gửi xe định danh.',
      images: [IMG.duplexHotay, IMG.kitchen, IMG.bedroom],
      video_url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
      vr360_theme: 'luxury-living',
      lat: 21.0648, lng: 105.8226,
      amenities: ['Bể bơi 4 mùa', 'An ninh 24/7', 'SmartHome', 'Hầm đỗ xe', 'Gym & Spa'],
      nearby: [
        { type: 'Trường học', name: 'Trường Quốc tế UNIS Hà Nội', distance: '1.8 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Đa khoa Thu Cúc', distance: '1.2 km' },
        { type: 'Siêu thị', name: 'Lotte Mall West Lake', distance: '2.1 km' },
        { type: 'Giao thông', name: 'Đường Võ Chí Công ra Nội Bài', distance: '0.9 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', views: 1284, clicks: 94, saves: 67
    },
    {
      code: 'SL-HCM002', seller_id: 4,
      title: 'Biệt thự đơn lập sân vườn Thảo Điền, hồ bơi riêng 320m²',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'Thảo Điền',
      address: 'Đường Nguyễn Văn Hưởng, Thảo Điền, TP. Thủ Đức',
      price: 46500000000, area: 320, bedrooms: 5, bathrooms: 5, floors: 3,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự đơn lập khu compound an ninh tuyệt đối 24/7. Khuôn viên sân vườn nhiệt đới, hồ bơi muối khoáng riêng, gara 3 ô tô. Chỉ cách tuyến Metro Bến Thành - Suối Tiên 600m.',
      images: [IMG.villaThaoDien, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 10.8038, lng: 106.7335,
      amenities: ['Hồ bơi riêng', 'Sân vườn', 'Gara 3 ô tô', 'Compound 24/7', 'Phòng rượu'],
      nearby: [
        { type: 'Trường học', name: 'British International School (BIS)', distance: '0.5 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Quốc tế Mỹ (AIH)', distance: '1.4 km' },
        { type: 'Siêu thị', name: 'Vincom Mega Mall Thảo Điền', distance: '0.8 km' },
        { type: 'Giao thông', name: 'Ga Metro Thảo Điền (Tuyến số 1)', distance: '0.6 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', views: 1120, clicks: 86, saves: 59
    },
    {
      code: 'SL-DN003', seller_id: 4,
      title: 'Đất nền ven biển Mỹ Khê - Sơn Trà 120m², đường 10.5m xây khách sạn',
      transaction_type: 'buy', property_type: 'Đất nền',
      province: 'Đà Nẵng', district: 'Sơn Trà', ward: 'An Hải Bắc',
      address: 'Đường Morrison, An Hải Bắc, Sơn Trà, Đà Nẵng',
      price: 9600000000, area: 120, bedrooms: 0, bathrooms: 0, floors: 0,
      direction: 'Đông Bắc', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Lô đất vuông vức ngang 6m x 20m cách bãi biển Mỹ Khê chỉ 350m. Khu vực tập trung khách sạn boutique và căn hộ du lịch cao cấp. Sổ đỏ chính chủ sang tên ngay.',
      images: [IMG.coastalDanang, IMG.landGreen],
      video_url: '',
      vr360_theme: 'coastal-view',
      lat: 16.0715, lng: 108.2345,
      amenities: ['Đường 10.5m', 'Vỉa hè 5m', 'Cách biển 350m', 'Xây tối đa 9 tầng'],
      nearby: [
        { type: 'Trường học', name: 'Trường THCS Phạm Ngọc Thạch', distance: '0.6 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện 199 Bộ Công An', distance: '0.9 km' },
        { type: 'Siêu thị', name: 'Vincom Plaza Ngô Quyền', distance: '1.1 km' },
        { type: 'Giao thông', name: 'Cầu Sông Hàn & Cầu Rồng', distance: '1.3 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', views: 945, clicks: 72, saves: 44
    },
    {
      code: 'SL-HN004', seller_id: 4,
      title: 'Nhà phố mặt tiền 6m Cầu Giấy, thang máy kính, kinh doanh sầm uất',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'Hà Nội', district: 'Cầu Giấy', ward: 'Dịch Vọng Hậu',
      address: 'Phố Duy Tân, Dịch Vọng Hậu, Cầu Giấy, Hà Nội',
      price: 21500000000, area: 85, bedrooms: 6, bathrooms: 6, floors: 6,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà phố phân lô vỉa hè rộng 4m, vị trí trung tâm phố văn phòng công nghệ Duy Tân. Thiết kế 6 tầng thông sàn kết hợp ở và cho thuê văn phòng, dòng tiền ổn định 85 triệu/tháng.',
      images: [IMG.townhouseCauGiay, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 21.0315, lng: 105.7829,
      amenities: ['Thang máy kính', 'Vỉa hè rộng', 'PCCC tiêu chuẩn', 'Điều hòa âm trần'],
      nearby: [
        { type: 'Trường học', name: 'Đại học Quốc gia Hà Nội', distance: '0.7 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện 19-8 Bộ Công An', distance: '1.1 km' },
        { type: 'Siêu thị', name: 'WinMart Duy Tân', distance: '0.2 km' },
        { type: 'Giao thông', name: 'Vành đai 3 & Bến xe Mỹ Đình', distance: '0.8 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 792, clicks: 61, saves: 39
    },
    {
      code: 'SL-HCM005', seller_id: 5,
      title: 'Shophouse mặt tiền Bến Nghé Quận 1, cho thuê làm Showroom/Cafe',
      transaction_type: 'rent', property_type: 'Shophouse',
      province: 'TP. Hồ Chí Minh', district: 'Quận 1', ward: 'Bến Nghé',
      address: 'Đường Lý Tự Trọng, Bến Nghé, Quận 1, TP.HCM',
      price: 95000000, area: 160, bedrooms: 1, bathrooms: 3, floors: 2,
      direction: 'Tây Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Mặt bằng thương mại cao cấp 1 trệt 1 lầu ngay lõi trung tâm Quận 1, lưu lượng khách du lịch và nhân viên văn phòng cực lớn. Hỗ trợ thời gian sửa chữa miễn phí 30 ngày.',
      images: [IMG.shophouseQ1, IMG.kitchen],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 10.7798, lng: 106.7019,
      amenities: ['Mặt tiền 8m', 'Điện 3 pha', 'Hệ thống PCCC', 'Bãi giữ xe kế bên'],
      nearby: [
        { type: 'Trường học', name: 'Trường THPT Trần Đại Nghĩa', distance: '0.3 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Nhi Đồng 2', distance: '0.5 km' },
        { type: 'Siêu thị', name: 'Vincom Center Đồng Khởi', distance: '0.2 km' },
        { type: 'Giao thông', name: 'Ga Metro Nhà hát Thành phố', distance: '0.4 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 683, clicks: 54, saves: 31
    },
    {
      code: 'SL-HCM006', seller_id: 4,
      title: 'Penthouse 4PN view trực diện Sông Sài Gòn & Landmark 81, 215m²',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'Bình Thạnh', ward: 'Phường 22',
      address: '208 Nguyễn Hữu Cảnh, Phường 22, Bình Thạnh, TP.HCM',
      price: 29800000000, area: 215, bedrooms: 4, bathrooms: 4, floors: 39,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Penthouse độc bản tầng cao với tầm nhìn 270 độ sông Sài Gòn và trung tâm Quận 1. Trần cao 4.2m, nội thất gỗ óc chó và đá Marble nhập khẩu, thang máy sảnh riêng.',
      images: [IMG.penthouseRiver, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 10.7950, lng: 106.7218,
      amenities: ['Sảnh thang máy riêng', 'Công viên 14ha', 'Bệnh viện Vinmec', 'Bến du thuyền'],
      nearby: [
        { type: 'Bệnh viện', name: 'Bệnh viện Quốc tế Vinmec', distance: '0.2 km' },
        { type: 'Siêu thị', name: 'Vincom Landmark 81', distance: '0.1 km' },
        { type: 'Trường học', name: 'Vinschool Central Park', distance: '0.3 km' },
        { type: 'Giao thông', name: 'Ga Metro Tân Cảng', distance: '0.5 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 874, clicks: 68, saves: 51
    },
    {
      code: 'SL-DL007', seller_id: 4,
      title: 'Biệt thự đồi thông Indochine Đà Lạt 280m², sân vườn hoa cẩm tú cầu',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'Lâm Đồng', district: 'TP. Đà Lạt', ward: 'Phường 10',
      address: 'Đường Khe Sanh, Phường 10, TP. Đà Lạt, Lâm Đồng',
      price: 18500000000, area: 280, bedrooms: 4, bathrooms: 4, floors: 2,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự nghỉ dưỡng view thung lũng rừng thông tuyệt đẹp, thiết kế kiến trúc Đông Dương tinh tế với lò sưởi gỗ tự nhiên, hiên kính ngắm bình minh và vườn hoa rộng 120m².',
      images: [IMG.villaDalat, IMG.bedroom, IMG.kitchen],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 11.9362, lng: 108.4581,
      amenities: ['View đồi thông', 'Sân vườn 120m²', 'Lò sưởi gỗ', 'Sổ đỏ thổ cư 100%'],
      nearby: [
        { type: 'Siêu thị', name: 'Quảng trường Lâm Viên & GO! Đà Lạt', distance: '2.1 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Đa khoa Lâm Đồng', distance: '3.2 km' },
        { type: 'Giao thông', name: 'Đèo Mimosa đi sân bay Liên Khương', distance: '1.5 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 721, clicks: 59, saves: 48
    },
    {
      code: 'SL-NT008', seller_id: 4,
      title: 'Biệt thự biển Hồ bơi vô cực Vịnh Nha Trang, sổ đỏ sở hữu lâu dài',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'Khánh Hòa', district: 'TP. Nha Trang', ward: 'Lộc Thọ',
      address: 'Đường Trần Phú nối dài, Lộc Thọ, TP. Nha Trang',
      price: 34200000000, area: 265, bedrooms: 4, bathrooms: 5, floors: 2,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự nghỉ dưỡng mặt tiền biển với hồ bơi vô cực tràn bờ nhìn thẳng ra Vịnh Nha Trang. Khai thác cho thuê du lịch cao cấp đạt 250 triệu/tháng vào mùa cao điểm.',
      images: [IMG.villaNhaTrang, IMG.bedroom, IMG.kitchen],
      video_url: '',
      vr360_theme: 'coastal-view',
      lat: 12.2388, lng: 109.1967,
      amenities: ['Hồ bơi vô cực', 'Bãi tắm riêng', 'Quản lý vận hành 5*', 'Sổ đỏ lâu dài'],
      nearby: [
        { type: 'Siêu thị', name: 'Vincom Plaza Trần Phú', distance: '1.8 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Quốc tế Vinmec Nha Trang', distance: '2.4 km' },
        { type: 'Giao thông', name: 'Bến du thuyền Ana Marina', distance: '4.5 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 645, clicks: 49, saves: 41
    },
    {
      code: 'SL-HCM009', seller_id: 5,
      title: 'Cho thuê Căn hộ 2PN Phú Mỹ Hưng Quận 7, nội thất tối giản Bắc Âu',
      transaction_type: 'rent', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'Quận 7', ward: 'Tân Phú',
      address: 'Đường Nguyễn Lương Bằng, Tân Phú, Quận 7, TP.HCM',
      price: 22000000, area: 78, bedrooms: 2, bathrooms: 2, floors: 12,
      direction: 'Đông Nam', legal_status: 'Hợp đồng mua bán',
      description: 'Căn hộ mới bàn giao, thiết kế phong cách Scandinavian ấm cúng, đầy đủ máy rửa bát, máy giặt sấy, smart TV 65 inch. Xách vali vào ở ngay, miễn phí quản lý năm đầu.',
      images: [IMG.aptScandinavian, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 10.7295, lng: 106.7219,
      amenities: ['Công viên nội khu', 'Hồ bơi tràn bờ', 'Thẻ từ thang máy', 'Khu BBQ'],
      nearby: [
        { type: 'Trường học', name: 'Trường Quốc tế Nam Sài Gòn (SSIS)', distance: '0.9 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện FV Pháp Việt', distance: '0.6 km' },
        { type: 'Siêu thị', name: 'Crescent Mall Quận 7', distance: '0.7 km' },
        { type: 'Giao thông', name: 'Đại lộ Nguyễn Văn Linh', distance: '0.4 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 516, clicks: 48, saves: 29
    },
    {
      code: 'SL-HN010', seller_id: 4,
      title: 'Liền kề Tân Cổ Điển Vinhomes Riverside Long Biên 110m², đường 15m',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'Hà Nội', district: 'Long Biên', ward: 'Việt Hưng',
      address: 'KĐT Vinhomes Riverside, Việt Hưng, Long Biên, Hà Nội',
      price: 24900000000, area: 110, bedrooms: 4, bathrooms: 5, floors: 4,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà liền kề kiến trúc Tân Cổ Điển châu Âu, mặt tiền 6m, trước nhà công viên cây xanh và sông đào điều hòa. Khu dân cư văn minh, an ninh 3 lớp chốt trực 24/7.',
      images: [IMG.townhouseVinhomes, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 21.0598, lng: 105.9082,
      amenities: ['An ninh 3 lớp', 'Công viên khủng long', 'Trường BIS Hà Nội', 'TTTM Vincom'],
      nearby: [
        { type: 'Trường học', name: 'Trường Quốc tế BIS Long Biên', distance: '0.6 km' },
        { type: 'Siêu thị', name: 'Vincom Plaza Long Biên', distance: '0.9 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Đa khoa Tâm Anh', distance: '2.8 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 590, clicks: 44, saves: 33
    },
    {
      code: 'SL-HN011', seller_id: 4,
      title: 'Căn hộ 3PN góc Mỹ Đình 1, ban công Đông Nam nhìn ra Công viên',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'Hà Nội', district: 'Nam Từ Liêm', ward: 'Mỹ Đình 1',
      address: 'Đường Hàm Nghi, Mỹ Đình 1, Nam Từ Liêm, Hà Nội',
      price: 6450000000, area: 108, bedrooms: 3, bathrooms: 2, floors: 15,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn góc 2 mặt thoáng tất cả các phòng đều đón ánh sáng tự nhiên. Chủ nhà để lại toàn bộ nội thất gỗ óc chó cao cấp. Phù hợp gia đình trẻ cần gần trường học chất lượng cao.',
      images: [IMG.bedroom, IMG.kitchen, IMG.aptScandinavian],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 21.0245, lng: 105.7642,
      amenities: ['Công viên 14ha', 'Trường liên cấp', 'Bể bơi ngoài trời', 'Sân Pickleball'],
      nearby: [
        { type: 'Trường học', name: 'Trường Liên cấp Đoàn Thị Điểm', distance: '0.4 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Hồng Ngọc Mỹ Đình', distance: '1.3 km' },
        { type: 'Siêu thị', name: 'Vincom Plaza Skylake', distance: '1.5 km' }
      ],
      tier: 'standard', sale_status: 'deposited', mod: 'approved', views: 412, clicks: 33, saves: 22
    },
    {
      code: 'SL-HCM012', seller_id: 5,
      title: 'Cho thuê Căn hộ Studio thông minh Quận 3, đầy đủ nội thất cao cấp',
      transaction_type: 'rent', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'Quận 3', ward: 'Võ Thị Sáu',
      address: 'Đường Nam Kỳ Khởi Nghĩa, Võ Thị Sáu, Quận 3, TP.HCM',
      price: 13500000, area: 42, bedrooms: 1, bathrooms: 1, floors: 9,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ Studio phong cách Boutique dành cho chuyên gia và nhân sự công nghệ, có bàn làm việc chuẩn ergonomic, cửa khóa vân tay, ban công thoáng và dịch vụ dọn phòng 2 lần/tuần.',
      images: [IMG.aptStudio, IMG.kitchen],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 10.7845, lng: 106.6889,
      amenities: ['Khóa vân tay', 'Dọn phòng 2 lần/tuần', 'Wi-Fi tốc độ cao', 'Hầm xe miễn phí'],
      nearby: [
        { type: 'Siêu thị', name: 'Co.opmart Nguyễn Đình Chiểu', distance: '0.4 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Da Liễu TP.HCM', distance: '0.7 km' },
        { type: 'Giao thông', name: 'Trục sân bay Tân Sơn Nhất', distance: '0.2 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 468, clicks: 52, saves: 34
    },
    {
      code: 'SL-HN013', seller_id: 4,
      title: 'Đất nền Khu đô thị Xanh Gia Lâm 100m², mặt tiền 5m đối diện hồ điều hòa',
      transaction_type: 'buy', property_type: 'Đất nền',
      province: 'Hà Nội', district: 'Gia Lâm', ward: 'Đa Tốn',
      address: 'KĐT sinh thái Đa Tốn, Gia Lâm, Hà Nội',
      price: 6800000000, area: 100, bedrooms: 0, bathrooms: 0, floors: 0,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Lô đất đấu giá hạ tầng đồng bộ, điện nước ngầm, vỉa hè lát đá rộng 4m nhìn trực diện công viên hồ điều hòa. Kết nối nhanh cao tốc Hà Nội - Hải Phòng chỉ 3 phút.',
      images: [IMG.landGreen, IMG.townhouseVinhomes],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 20.9965, lng: 105.9432,
      amenities: ['Điện nước ngầm', 'Đối diện hồ điều hòa', 'Sổ đỏ thổ cư', 'Đường nhựa 13m'],
      nearby: [
        { type: 'Trường học', name: 'Đại học VinUni', distance: '1.5 km' },
        { type: 'Siêu thị', name: 'Vincom Mega Mall Ocean Park', distance: '1.8 km' },
        { type: 'Giao thông', name: 'Cao tốc Hà Nội - Hải Phòng', distance: '1.2 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 530, clicks: 41, saves: 27
    },
    {
      code: 'SL-DN014', seller_id: 5,
      title: 'Cho thuê Villa nghỉ dưỡng Mỹ An 4PN có hồ bơi gần biển Mỹ Khê',
      transaction_type: 'rent', property_type: 'Biệt thự',
      province: 'Đà Nẵng', district: 'Ngũ Hành Sơn', ward: 'Mỹ An',
      address: 'Khu phố Tây An Thượng, Mỹ An, Ngũ Hành Sơn, Đà Nẵng',
      price: 45000000, area: 240, bedrooms: 4, bathrooms: 4, floors: 2,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự nghỉ dưỡng phong cách hiện đại tại trung tâm khu phố Tây An Thượng, đầy đủ tiện nghi cao cấp, hồ bơi ngoài trời, sân BBQ. Hợp đồng dài hạn linh hoạt.',
      images: [IMG.villaThaoDien, IMG.bedroom, IMG.kitchen],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 16.0504, lng: 108.2465,
      amenities: ['Hồ bơi riêng', 'Sân BBQ', 'Khu phố Tây', 'Wi-Fi tốc độ cao'],
      nearby: [
        { type: 'Trường học', name: 'Đại học Kinh tế Đà Nẵng', distance: '0.8 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Phụ sản - Nhi Đà Nẵng', distance: '1.9 km' },
        { type: 'Giao thông', name: 'Bãi biển Mỹ Khê', distance: '0.4 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 340, clicks: 27, saves: 18
    },
    {
      code: 'SL-HN015', seller_id: 4,
      title: 'Cho thuê Căn hộ cao cấp 3PN Ba Đình view Lotte Center, full đồ châu Âu',
      transaction_type: 'rent', property_type: 'Căn hộ',
      province: 'Hà Nội', district: 'Ba Đình', ward: 'Liễu Giai',
      address: '29 Liễu Giai, Ba Đình, Hà Nội',
      price: 38000000, area: 118, bedrooms: 3, bathrooms: 2, floors: 26,
      direction: 'Tây Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ hạng sang ngay trung tâm ngoại giao đoàn Ba Đình, phù hợp chuyên gia Nhật Bản/Hàn Quốc. Đầy đủ máy lọc không khí, bồn tắm nằm, bể bơi bốn mùa và siêu thị ngay khối đế.',
      images: [IMG.kitchen, IMG.duplexHotay, IMG.bedroom],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 21.0342, lng: 105.8141,
      amenities: ['Bể bơi 4 mùa', 'TTTM khối đế', 'Lễ tân 24/7', 'Phòng Gym chuẩn 5*'],
      nearby: [
        { type: 'Siêu thị', name: 'Lotte Center Hà Nội', distance: '0.2 km' },
        { type: 'Trường học', name: 'Trường Quốc tế Singapore', distance: '0.5 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Quân y 354', distance: '0.9 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 482, clicks: 39, saves: 25
    },
    {
      code: 'SL-HCM016', seller_id: 4,
      title: 'Căn hộ 2PN An Phú Thủ Đức cách ga Metro 300m, sổ hồng sẵn sàng',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'An Phú',
      address: 'Xa lộ Hà Nội, An Phú, TP. Thủ Đức, TP.HCM',
      price: 5400000000, area: 76, bedrooms: 2, bathrooms: 2, floors: 19,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ tầng trung thoáng mát, không bị chắn view, bàn giao bếp đảo đá marble và toàn bộ tủ gỗ An Cường. Kết nối trung tâm Quận 1 chỉ 12 phút qua tuyến Metro số 1.',
      images: [IMG.aptScandinavian, IMG.bedroom],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 10.7995, lng: 106.7485,
      amenities: ['Hồ bơi Olympic', 'Sân Tennis', 'Gần ga Metro', 'Công viên ven sông'],
      nearby: [
        { type: 'Giao thông', name: 'Ga Metro An Phú', distance: '0.3 km' },
        { type: 'Siêu thị', name: 'Estella Place & Mega Market', distance: '0.5 km' },
        { type: 'Trường học', name: 'Trường Quốc tế Úc (AIS)', distance: '1.1 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 445, clicks: 36, saves: 24
    },
    {
      code: 'SL-HP017', seller_id: 4,
      title: 'Shophouse thương mại 5 tầng Vinhomes Imperia Hải Phòng, mặt đường lớn',
      transaction_type: 'buy', property_type: 'Shophouse',
      province: 'Hải Phòng', district: 'Hồng Bàng', ward: 'Thượng Lý',
      address: 'KĐT Vinhomes Imperia, Thượng Lý, Hồng Bàng, Hải Phòng',
      price: 16800000000, area: 105, bedrooms: 4, bathrooms: 5, floors: 5,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn Shophouse góc 2 mặt thoáng ngay trục đại lộ chính khu đô thị đẳng cấp nhất Hải Phòng. Đang có hợp đồng thuê ngân hàng 45 triệu/tháng, pháp lý sổ đỏ trao tay.',
      images: [IMG.shophouseQ1, IMG.townhouseVinhomes],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 20.8655, lng: 106.6632,
      amenities: ['2 mặt tiền thoáng', 'Sẵn hợp đồng thuê', 'Quảng trường ánh sáng', 'An ninh 24/7'],
      nearby: [
        { type: 'Siêu thị', name: 'Vincom Plaza Imperia', distance: '0.3 km' },
        { type: 'Trường học', name: 'Vinschool Imperia', distance: '0.4 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Hữu nghị Việt Tiệp', distance: '2.1 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 378, clicks: 28, saves: 19
    },
    {
      code: 'SL-BD018', seller_id: 5,
      title: 'Đất nền trung tâm Lái Thiêu Bình Dương 90m², sổ hồng riêng gần AEON Mall',
      transaction_type: 'buy', property_type: 'Đất nền',
      province: 'Bình Dương', district: 'TP. Thuận An', ward: 'Lái Thiêu',
      address: 'Đại lộ Bình Dương, Lái Thiêu, TP. Thuận An, Bình Dương',
      price: 3150000000, area: 90, bedrooms: 0, bathrooms: 0, floors: 0,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Đất thổ cư 100% xây dựng tự do ngay trung tâm TP. Thuận An, cách AEON Mall Canary chỉ 1.2km và KCN VSIP 1 khoảng 5 phút. Thích hợp an cư hoặc xây căn hộ dịch vụ cho thuê.',
      images: [IMG.landGreen, IMG.townhouseCauGiay],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 10.9084, lng: 106.7012,
      amenities: ['Thổ cư 100%', 'Đường nhựa 12m', 'Gần KCN VSIP 1', 'Xây dựng tự do'],
      nearby: [
        { type: 'Siêu thị', name: 'AEON Mall Bình Dương Canary', distance: '1.2 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Quốc tế Becamex', distance: '0.8 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 319, clicks: 26, saves: 15
    },
    {
      code: 'SL-DN019', seller_id: 4,
      title: 'Nhà phố mặt tiền Hải Châu Đà Nẵng 4 tầng view Sông Hàn, kinh doanh tốt',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'Đà Nẵng', district: 'Hải Châu', ward: 'Thạch Thang',
      address: 'Đường Bạch Đằng nối dài, Thạch Thang, Hải Châu, Đà Nẵng',
      price: 15900000000, area: 92, bedrooms: 5, bathrooms: 5, floors: 4,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà phố hiện đại ngay trung tâm hành chính quận Hải Châu, 4 tầng kiên cố có thang máy gia đình, mặt tiền thoáng rộng 5.5m phù hợp ở kết hợp văn phòng đại diện hoặc homestay.',
      images: [IMG.townhouseCauGiay, IMG.bedroom, IMG.kitchen],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 16.0772, lng: 108.2215,
      amenities: ['Thang máy gia đình', 'Cách Sông Hàn 150m', 'Đậu ô tô trong nhà'],
      nearby: [
        { type: 'Bệnh viện', name: 'Bệnh viện Đà Nẵng', distance: '0.9 km' },
        { type: 'Siêu thị', name: 'Chợ Hàn & Indochina Riverside', distance: '1.0 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 405, clicks: 34, saves: 21
    },
    {
      code: 'SL-HCM020', seller_id: 5,
      title: 'Cho thuê Căn hộ 1PN+ Thảo Điền view sông thoáng mát, hồ bơi tràn bờ',
      transaction_type: 'rent', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'Thảo Điền',
      address: 'Đường Xuân Thủy, Thảo Điền, TP. Thủ Đức, TP.HCM',
      price: 17500000, area: 56, bedrooms: 1, bathrooms: 1, floors: 16,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ mới 100% ban công rộng view sông Sài Gòn, đầy đủ nội thất cao cấp, khu dân cư tập trung cộng đồng chuyên gia nước ngoài, hàng loạt nhà hàng & cafe boutique ngay dưới chân tòa nhà.',
      images: [IMG.aptStudio, IMG.aptScandinavian],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 10.8052, lng: 106.7318,
      amenities: ['Hồ bơi tràn bờ', 'Phòng Yoga & Gym', 'Thẻ từ an ninh', 'Phố ẩm thực Xuân Thủy'],
      nearby: [
        { type: 'Giao thông', name: 'Ga Metro Thảo Điền', distance: '0.5 km' },
        { type: 'Siêu thị', name: 'Annam Gourmet Thảo Điền', distance: '0.2 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 392, clicks: 38, saves: 26
    },
    {
      code: 'SL-DL021', seller_id: 5,
      title: 'Cho thuê Villa sân vườn Đà Lạt 3PN làm Homestay / Nghỉ dưỡng dài hạn',
      transaction_type: 'rent', property_type: 'Biệt thự',
      province: 'Lâm Đồng', district: 'TP. Đà Lạt', ward: 'Phường 10',
      address: 'Đường Mimosa, Phường 10, TP. Đà Lạt, Lâm Đồng',
      price: 28000000, area: 210, bedrooms: 3, bathrooms: 3, floors: 2,
      direction: 'Đông Bắc', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Villa gỗ kết hợp kính ngập tràn ánh nắng cao nguyên, sân nướng BBQ ngoài trời, chỗ đậu 2 xe ô tô. Chủ nhà hỗ trợ hợp đồng dài hạn 3-5 năm cho khách làm boutique homestay.',
      images: [IMG.villaDalat, IMG.kitchen],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 11.9310, lng: 108.4620,
      amenities: ['Sân BBQ ngoài trời', 'View rừng thông', 'Sân đậu 2 ô tô'],
      nearby: [
        { type: 'Siêu thị', name: 'Chợ Đà Lạt', distance: '2.8 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 298, clicks: 24, saves: 19
    },
    {
      code: 'SL-NT022', seller_id: 4,
      title: 'Căn hộ biển 2PN Trần Phú Nha Trang 82m² nhìn trực diện Vịnh biển xanh',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'Khánh Hòa', district: 'TP. Nha Trang', ward: 'Lộc Thọ',
      address: '60 Trần Phú, Lộc Thọ, TP. Nha Trang, Khánh Hòa',
      price: 4950000000, area: 82, bedrooms: 2, bathrooms: 2, floors: 22,
      direction: 'Đông', legal_status: 'Hợp đồng mua bán',
      description: 'Căn hộ mặt biển Trần Phú đẹp nhất Nha Trang, chỉ bước chân qua đường là chạm bãi cát trắng. Bàn giao full nội thất 5 sao, thích hợp nghỉ dưỡng cuối tuần hoặc cho thuê du lịch.',
      images: [IMG.coastalDanang, IMG.bedroom, IMG.kitchen],
      video_url: '',
      vr360_theme: 'coastal-view',
      lat: 12.2355, lng: 109.1972,
      amenities: ['Mặt biển Trần Phú', 'Bể bơi vô cực tầng mái', 'Sky Bar', 'An ninh 24/7'],
      nearby: [
        { type: 'Siêu thị', name: 'Quảng trường 2/4 & Chợ đêm Nha Trang', distance: '0.4 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 356, clicks: 29, saves: 23
    },
    // 2 Pending Moderation Listings (for Admin/Moderator demo)
    {
      code: 'SL-HN023', seller_id: 5,
      title: 'Nhà liền kề Việt Hưng Long Biên 95m² hoàn thiện mặt ngoài (Chờ duyệt)',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'Hà Nội', district: 'Long Biên', ward: 'Việt Hưng',
      address: 'KĐT Việt Hưng, Long Biên, Hà Nội',
      price: 14200000000, area: 95, bedrooms: 4, bathrooms: 4, floors: 4,
      direction: 'Tây Bắc', legal_status: 'Đang chờ sổ',
      description: 'Liền kề khu đô thị xanh Việt Hưng, đường trước nhà 13m có vỉa hè rộng, gần công viên và trung tâm thương mại AEON Mall Long Biên.',
      images: [IMG.townhouseVinhomes, IMG.kitchen],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 21.0598, lng: 105.9082,
      amenities: ['Công viên xanh', 'Đường 13m', 'An ninh khu đô thị'],
      nearby: [
        { type: 'Siêu thị', name: 'AEON Mall Long Biên', distance: '2.4 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Đa khoa Đức Giang', distance: '1.2 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'pending', views: 12, clicks: 1, saves: 0
    },
    {
      code: 'SL-HCM024', seller_id: 5,
      title: 'Căn hộ Landmark Bình Thạnh 2PN view sông Sài Gòn (Chờ duyệt)',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'Bình Thạnh', ward: 'Phường 22',
      address: '208 Nguyễn Hữu Cảnh, Phường 22, Bình Thạnh, TP.HCM',
      price: 7850000000, area: 84, bedrooms: 2, bathrooms: 2, floors: 28,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ tầng cao view trực diện công viên Central Park và sông Sài Gòn, tặng toàn bộ nội thất cao cấp, sổ hồng sẵn sàng công chứng.',
      images: [IMG.penthouseRiver, IMG.bedroom],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 10.7950, lng: 106.7218,
      amenities: ['Công viên 14ha', 'TTTM Vincom', 'Bệnh viện Vinmec', 'Trường Vinschool'],
      nearby: [
        { type: 'Bệnh viện', name: 'Bệnh viện Quốc tế Vinmec', distance: '0.2 km' },
        { type: 'Siêu thị', name: 'Vincom Landmark 81', distance: '0.1 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'pending', views: 8, clicks: 0, saves: 0
    },
    // === 24 NEW DIVERSE LISTINGS (SL-QN025 -> SL-HN048) ===
    {
      code: 'SL-HCM025', seller_id: 4,
      title: 'Sky Villa Penthouse bể bơi vô cực trên không Thủ Đức, view Landmark 81 360°',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'TP. Thủ Đức', ward: 'Thảo Điền',
      address: 'Đường Võ Trường Toản, Thảo Điền, TP. Thủ Đức, TP.HCM',
      price: 68000000000, area: 340, bedrooms: 4, bathrooms: 5, floors: 42,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Dinh thự trên không Sky Villa phiên bản giới hạn chỉ 4 căn toàn tòa tháp, sở hữu bể bơi vô cực riêng 45m², sân vườn nhiệt đới trên mây và sảnh thang máy riêng tư tuyệt đối.',
      images: [IMG.penthouseSkyPool, IMG.penthouseRiver, IMG.kitchen],
      video_url: '',
      vr360_theme: 'rooftop-balcony',
      lat: 10.8065, lng: 106.7362,
      amenities: ['Hồ bơi vô cực riêng', 'Sảnh thang máy riêng', 'Vườn trên không', 'Hầm rượu 300 chai', 'SmartHome KNX'],
      nearby: [
        { type: 'Giao thông', name: 'Ga Metro Thảo Điền', distance: '0.4 km' },
        { type: 'Siêu thị', name: 'Vincom Mega Mall Thảo Điền', distance: '0.5 km' },
        { type: 'Trường học', name: 'International School HCMC (ISHCMC)', distance: '0.6 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', views: 1410, clicks: 112, saves: 89
    },
    {
      code: 'SL-PQ026', seller_id: 4,
      title: 'Biệt thự nghỉ dưỡng mặt biển Phú Quốc 380m², hồ bơi ngắm hoàng hôn Bãi Trường',
      transaction_type: 'buy', property_type: 'Condotel / Nghỉ dưỡng',
      province: 'Kiên Giang', district: 'TP. Phú Quốc', ward: 'An Thới',
      address: 'Bãi Trường, An Thới, TP. Phú Quốc, Kiên Giang',
      price: 42000000000, area: 380, bedrooms: 4, bathrooms: 5, floors: 2,
      direction: 'Tây Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Biệt thự mặt biển trực diện hoàng hôn đẹp nhất đảo Ngọc Phú Quốc. Quản lý vận hành chuẩn 5 sao quốc tế, cam kết chia sẻ lợi nhuận 85/15 và tặng 30 đêm nghỉ dưỡng mỗi năm.',
      images: [IMG.resortPhuQuoc, IMG.villaNhaTrang, IMG.bedroom],
      video_url: '',
      vr360_theme: 'seaview-suite',
      lat: 10.0252, lng: 104.0125,
      amenities: ['Bãi biển riêng', 'Hồ bơi vô cực', 'Quản lý 5 sao', 'Bến du thuyền', 'Spa & Beach Club'],
      nearby: [
        { type: 'Giao thông', name: 'Sân bay Quốc tế Phú Quốc', distance: '9.5 km' },
        { type: 'Siêu thị', name: 'Thị trấn Hoàng Hôn Sunset Town', distance: '4.2 km' },
        { type: 'Giao thông', name: 'Cáp treo Hòn Thơm', distance: '4.5 km' }
      ],
      tier: 'featured', sale_status: 'available', mod: 'approved', views: 1185, clicks: 91, saves: 74
    },
    {
      code: 'SL-QN027', seller_id: 4,
      title: 'Condotel 2PN view Vịnh Hạ Long tầng 28, full nội thất 5* nhận dòng tiền ngay',
      transaction_type: 'buy', property_type: 'Condotel / Nghỉ dưỡng',
      province: 'Quảng Ninh', district: 'TP. Hạ Long', ward: 'Bãi Cháy',
      address: 'Đường Hạ Long, Bãi Cháy, TP. Hạ Long, Quảng Ninh',
      price: 4250000000, area: 74, bedrooms: 2, bathrooms: 2, floors: 28,
      direction: 'Nam', legal_status: 'Hợp đồng mua bán',
      description: 'Căn hộ khách sạn cao tầng nhìn trọn Vịnh di sản Hạ Long và cầu Bãi Cháy. Đang khai thác lưu trú công suất 78%/năm, thu nhập ròng 28–35 triệu/tháng.',
      images: [IMG.condotelHaLong, IMG.bedroom, IMG.kitchen],
      video_url: '',
      vr360_theme: 'coastal-view',
      lat: 20.9598, lng: 107.0432,
      amenities: ['View Vịnh di sản', 'Bể bơi vô cực tầng mái', 'Cảng tàu du lịch', 'Sky Bar'],
      nearby: [
        { type: 'Siêu thị', name: 'Sun World Ha Long Complex', distance: '0.6 km' },
        { type: 'Giao thông', name: 'Cảng tàu khách Quốc tế Hạ Long', distance: '0.5 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Bãi Cháy', distance: '3.2 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 890, clicks: 67, saves: 52
    },
    {
      code: 'SL-HN028', seller_id: 4,
      title: 'Cho thuê sàn Văn phòng hạng A 350m² phố Tràng Tiền Hoàn Kiếm, view Hồ Gươm',
      transaction_type: 'rent', property_type: 'Văn phòng',
      province: 'Hà Nội', district: 'Hoàn Kiếm', ward: 'Tràng Tiền',
      address: 'Phố Tràng Tiền, Hoàn Kiếm, Hà Nội',
      price: 215000000, area: 350, bedrooms: 0, bathrooms: 4, floors: 14,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Sàn văn phòng hạng A chuẩn LEED Gold ngay trung tâm tài chính - ngoại giao Hoàn Kiếm. Kính hộp Low-E cách âm, trần cao 3.2m, 6 thang máy tốc độ cao Schindler, máy phát điện dự phòng 100%.',
      images: [IMG.officeGradeA, IMG.shophouseQ1],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 21.0246, lng: 105.8548,
      amenities: ['Chuẩn xanh LEED Gold', 'Điều hòa trung tâm Chiller', '6 thang máy tốc độ cao', 'An ninh FaceID', 'Hầm 3 tầng'],
      nearby: [
        { type: 'Siêu thị', name: 'Tràng Tiền Plaza & Hồ Hoàn Kiếm', distance: '0.2 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Việt Đức', distance: '1.1 km' },
        { type: 'Giao thông', name: 'Nhà hát Lớn Hà Nội', distance: '0.3 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 760, clicks: 64, saves: 37
    },
    {
      code: 'SL-HCM029', seller_id: 4,
      title: 'Cho thuê Văn phòng hạng A 220m² Quận 1 full nội thất chuẩn tập đoàn công nghệ',
      transaction_type: 'rent', property_type: 'Văn phòng',
      province: 'TP. Hồ Chí Minh', district: 'Quận 1', ward: 'Bến Nghé',
      address: 'Đường Tôn Đức Thắng, Bến Nghé, Quận 1, TP.HCM',
      price: 165000000, area: 220, bedrooms: 0, bathrooms: 2, floors: 21,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Văn phòng setup sẵn 45 chỗ ngồi, 2 phòng họp kính cách âm, pantry bar và view trực diện sông Sài Gòn & cầu Ba Son. Vào làm việc ngay không tốn chi phí thi công.',
      images: [IMG.officeGradeA, IMG.kitchen],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 10.7812, lng: 106.7058,
      amenities: ['Setup sẵn 45 chỗ', 'View Sông Sài Gòn', '2 phòng họp lớn', 'Lễ tân song ngữ'],
      nearby: [
        { type: 'Giao thông', name: 'Ga Metro Ba Son', distance: '0.2 km' },
        { type: 'Siêu thị', name: 'Saigon Centre / Takashimaya', distance: '0.8 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 695, clicks: 58, saves: 32
    },
    {
      code: 'SL-BN030', seller_id: 4,
      title: 'Cho thuê Kho xưởng Logistics 2.500m² KCN Từ Sơn Bắc Ninh, container 40ft đỗ cửa',
      transaction_type: 'rent', property_type: 'Kho xưởng',
      province: 'Bắc Ninh', district: 'TP. Từ Sơn', ward: 'Đình Bảng',
      address: 'KCN VSIP Từ Sơn, Đình Bảng, TP. Từ Sơn, Bắc Ninh',
      price: 185000000, area: 2500, bedrooms: 0, bathrooms: 4, floors: 1,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà xưởng tiêu chuẩn quốc tế nền bê tông chịu tải 5 tấn/m², chiều cao mái 12m, 4 cửa dock leveler, trạm biến áp 560kVA và hệ thống PCCC sprinkler tự động đã nghiệm thu.',
      images: [IMG.warehouseIndustrial, IMG.officeGradeA],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 21.1125, lng: 105.9562,
      amenities: ['4 Dock Leveler', 'PCCC tự động nghiệm thu', 'Trạm điện 560kVA', 'Sân container 40ft', 'Bảo vệ 24/7'],
      nearby: [
        { type: 'Giao thông', name: 'Quốc lộ 1A & Cao tốc Hà Nội - Bắc Giang', distance: '1.5 km' },
        { type: 'Giao thông', name: 'Sân bay Nội Bài', distance: '24 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 540, clicks: 47, saves: 26
    },
    {
      code: 'SL-BD031', seller_id: 4,
      title: 'Bán Nhà xưởng & Văn phòng 1.800m² Thuận An Bình Dương, đất SKC sổ hồng riêng',
      transaction_type: 'buy', property_type: 'Kho xưởng',
      province: 'Bình Dương', district: 'TP. Thuận An', ward: 'Lái Thiêu',
      address: 'Đường ĐT743, Lái Thiêu, TP. Thuận An, Bình Dương',
      price: 32500000000, area: 1800, bedrooms: 0, bathrooms: 4, floors: 2,
      direction: 'Tây Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Tổ hợp kho xưởng kết hợp khối văn phòng điều hành 2 tầng khang trang, khuôn viên tường rào khép kín, đường xe đầu kéo chạy 24/24. Đang có khách FDI thuê 150 triệu/tháng.',
      images: [IMG.warehouseIndustrial, IMG.landGreen],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 10.9140, lng: 106.7120,
      amenities: ['Đất SKC sổ riêng', 'Khối văn phòng 2 tầng', 'Đường container 24/24', 'Đang có dòng tiền thuê'],
      nearby: [
        { type: 'Giao thông', name: 'KCN VSIP 1 Bình Dương', distance: '2.0 km' },
        { type: 'Siêu thị', name: 'AEON Mall Canary', distance: '2.3 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 475, clicks: 39, saves: 21
    },
    {
      code: 'SL-LC032', seller_id: 4,
      title: 'Bán Homestay Villa gỗ kính Sa Pa 420m², view ruộng bậc thang & biển mây Cầu Mây',
      transaction_type: 'buy', property_type: 'Condotel / Nghỉ dưỡng',
      province: 'Lào Cai', district: 'TX. Sa Pa', ward: 'Cầu Mây',
      address: 'Đường Cầu Mây, TX. Sa Pa, Lào Cai',
      price: 13800000000, area: 420, bedrooms: 6, bathrooms: 6, floors: 2,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Boutique Homestay 6 phòng bungalow kính toàn cảnh săn mây thung lũng Mường Hoa. Đang vận hành đạt điểm 9.6/10 trên Booking & Airbnb, doanh thu trung bình 120 triệu/tháng.',
      images: [IMG.homestaySapa, IMG.villaDalat, IMG.bedroom],
      video_url: '',
      vr360_theme: 'garden-terrace',
      lat: 22.3320, lng: 103.8455,
      amenities: ['View ruộng bậc thang', 'Sân săn mây gỗ thông', 'Lò sưởi & Bồn tắm gỗ', 'Sẵn thương hiệu 9.6★'],
      nearby: [
        { type: 'Siêu thị', name: 'Nhà thờ Đá & Quảng trường Sa Pa', distance: '1.4 km' },
        { type: 'Giao thông', name: 'Ga cáp treo Fansipan Legend', distance: '3.8 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 932, clicks: 77, saves: 68
    },
    {
      code: 'SL-CT033', seller_id: 5,
      title: 'Biệt thự Nhà vườn sinh thái Ninh Kiều Cần Thơ 350m², hồ cá Koi & vườn cây ăn trái',
      transaction_type: 'buy', property_type: 'Biệt thự',
      province: 'Cần Thơ', district: 'Ninh Kiều', ward: 'An Khánh',
      address: 'Đường Nguyễn Văn Cừ nối dài, An Khánh, Ninh Kiều, Cần Thơ',
      price: 11200000000, area: 350, bedrooms: 4, bathrooms: 4, floors: 2,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà vườn kiến trúc nhiệt đới hiện đại 2 tầng mái ngói, sân gỗ rộng bên hồ cá Koi Nhật và vườn xoài, măng cụt xanh mát. Đường ô tô 8m, chỉ 7 phút ra Bến Ninh Kiều.',
      images: [IMG.gardenCanTho, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 10.0315, lng: 105.7568,
      amenities: ['Hồ cá Koi 30m²', 'Vườn cây ăn trái', 'Gara 2 ô tô', 'Đường nhựa 8m'],
      nearby: [
        { type: 'Trường học', name: 'Đại học Y Dược Cần Thơ', distance: '1.1 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Đại học Y Dược Cần Thơ', distance: '1.2 km' },
        { type: 'Siêu thị', name: 'Lotte Mart Cần Thơ', distance: '2.6 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 580, clicks: 45, saves: 38
    },
    {
      code: 'SL-HN034', seller_id: 5,
      title: 'Cho thuê Phòng trọ cao cấp / Studio gác xép Đống Đa 32m², full đồ mới 100%',
      transaction_type: 'rent', property_type: 'Phòng trọ / CCMN',
      province: 'Hà Nội', district: 'Đống Đa', ward: 'Láng Hạ',
      address: 'Ngõ 81 Láng Hạ, Đống Đa, Hà Nội',
      price: 5800000, area: 32, bedrooms: 1, bathrooms: 1, floors: 4,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Phòng căn hộ dịch vụ gác xép phong cách Bắc Âu sáng thoáng, cửa sổ lớn đón nắng, đầy đủ điều hòa inverter, máy giặt riêng, tủ lạnh, bếp từ, khóa vân tay 2 lớp & hệ thống PCCC đầy đủ.',
      images: [IMG.miniAptRental, IMG.aptStudio],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 21.0155, lng: 105.8132,
      amenities: ['Khóa vân tay 2 lớp', 'PCCC đầy đủ', 'Máy giặt riêng', 'Thang máy', 'Không chung chủ'],
      nearby: [
        { type: 'Trường học', name: 'Đại học Ngoại thương & Học viện Ngoại giao', distance: '1.3 km' },
        { type: 'Siêu thị', name: 'Vincom Center Nguyễn Chí Thanh', distance: '0.9 km' },
        { type: 'Giao thông', name: 'Trạm xe buýt nhanh BRT Láng Hạ', distance: '0.2 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 812, clicks: 96, saves: 63
    },
    {
      code: 'SL-HN035', seller_id: 5,
      title: 'Cho thuê Phòng trọ sinh viên & NVVP Thanh Xuân 26m², ban công thoáng gần Ngã Tư Sở',
      transaction_type: 'rent', property_type: 'Phòng trọ / CCMN',
      province: 'Hà Nội', district: 'Thanh Xuân', ward: 'Nhân Chính',
      address: 'Phố Quan Nhân, Nhân Chính, Thanh Xuân, Hà Nội',
      price: 4500000, area: 26, bedrooms: 1, bathrooms: 1, floors: 3,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Phòng trọ khép kín mới sơn sửa sạch đẹp, có sẵn giường tủ, bàn học, nóng lạnh, điều hòa, ban công phơi đồ riêng. Giờ giấc tự do, để xe tầng 1 miễn phí có camera an ninh 24/7.',
      images: [IMG.miniAptRental, IMG.bedroom],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 21.0038, lng: 105.8045,
      amenities: ['Giờ giấc tự do', 'Để xe miễn phí', 'Camera 24/7', 'Wi-Fi cáp quang'],
      nearby: [
        { type: 'Trường học', name: 'ĐH Khoa học Tự nhiên & Nhân văn', distance: '1.1 km' },
        { type: 'Siêu thị', name: 'Vincom Mega Mall Royal City', distance: '0.8 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 745, clicks: 89, saves: 57
    },
    {
      code: 'SL-HCM036', seller_id: 5,
      title: 'Cho thuê Phòng Duplex có ban công Phú Nhuận 35m², gần sân bay Tân Sơn Nhất',
      transaction_type: 'rent', property_type: 'Phòng trọ / CCMN',
      province: 'TP. Hồ Chí Minh', district: 'Phú Nhuận', ward: 'Phường 9',
      address: 'Đường Hồng Hà, Phường 9, Phú Nhuận, TP.HCM',
      price: 6900000, area: 35, bedrooms: 1, bathrooms: 1, floors: 5,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Phòng Duplex trần cao thoáng mát kề công viên Gia Định, chỉ 5 phút ra sân bay Tân Sơn Nhất. Trang bị full nội thất gỗ sồi, máy lạnh tiết kiệm điện, thang máy thẻ từ từng tầng.',
      images: [IMG.miniAptRental, IMG.aptScandinavian],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 10.8015, lng: 106.6782,
      amenities: ['Thang máy thẻ từ', 'Gần công viên Gia Định', 'Full nội thất gỗ sồi', 'Hầm xe rộng'],
      nearby: [
        { type: 'Giao thông', name: 'Sân bay Quốc tế Tân Sơn Nhất', distance: '1.5 km' },
        { type: 'Siêu thị', name: 'Co.opmart Nguyễn Kiệm', distance: '0.6 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 623, clicks: 74, saves: 45
    },
    {
      code: 'SL-HN037', seller_id: 4,
      title: 'Bán Tòa Chung cư mini 7 tầng dòng tiền Cầu Giấy 68m², 16 phòng full khách 95tr/tháng',
      transaction_type: 'buy', property_type: 'Phòng trọ / CCMN',
      province: 'Hà Nội', district: 'Cầu Giấy', ward: 'Dịch Vọng Hậu',
      address: 'Phố Trần Quốc Hoàn, Dịch Vọng Hậu, Cầu Giấy, Hà Nội',
      price: 16500000000, area: 68, bedrooms: 16, bathrooms: 16, floors: 7,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Tòa căn hộ dịch vụ 7 tầng có thang máy mới xây 2026, đủ giấy phép xây dựng & hệ thống PCCC thoát hiểm 2 lối đạt chuẩn. Đang kín 16/16 phòng, dòng tiền ròng 95 triệu/tháng.',
      images: [IMG.townhouseCauGiay, IMG.miniAptRental, IMG.aptStudio],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 21.0412, lng: 105.7865,
      amenities: ['16 phòng khép kín', 'Thang máy 450kg', 'PCCC 2 lối thoát hiểm', 'Dòng tiền 95tr/tháng'],
      nearby: [
        { type: 'Trường học', name: 'ĐH Sư phạm & ĐH Quốc gia Hà Nội', distance: '0.4 km' },
        { type: 'Siêu thị', name: 'Chợ Xanh & IPH Xuân Thủy', distance: '0.5 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 910, clicks: 83, saves: 61
    },
    {
      code: 'SL-HN038', seller_id: 4,
      title: 'Căn hộ 2PN Văn Quán Hà Đông 75m², giá tốt cho gia đình trẻ, sổ đỏ chính chủ',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'Hà Nội', district: 'Hà Đông', ward: 'Văn Quán',
      address: 'KĐT Văn Quán, Hà Đông, Hà Nội',
      price: 3450000000, area: 75, bedrooms: 2, bathrooms: 2, floors: 11,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ 2 phòng ngủ vuông vắn nhìn thẳng ra hồ Văn Quán thoáng mát quanh năm. Phí dịch vụ cực thấp, gần ga tàu điện Cát Linh - Hà Đông chỉ 400m, ngân hàng hỗ trợ vay 70%.',
      images: [IMG.aptScandinavian, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 20.9742, lng: 105.7885,
      amenities: ['View hồ Văn Quán', 'Cách ga Metro 400m', 'Hầm đỗ xe rộng', 'Sân chơi trẻ em'],
      nearby: [
        { type: 'Giao thông', name: 'Ga tàu điện Văn Quán', distance: '0.4 km' },
        { type: 'Trường học', name: 'Học viện Bưu chính Viễn thông & Kiến trúc', distance: '0.7 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Quân y 103', distance: '1.1 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 678, clicks: 59, saves: 46
    },
    {
      code: 'SL-HCM039', seller_id: 4,
      title: 'Căn hộ 2PN Quận 4 view trực diện Bến Nhà Rồng & Quận 1, hồ bơi tràn bờ tầng thượng',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'TP. Hồ Chí Minh', district: 'Quận 4', ward: 'Phường 6',
      address: '39 Bến Vân Đồn, Phường 6, Quận 4, TP.HCM',
      price: 5950000000, area: 79, bedrooms: 2, bathrooms: 2, floors: 24,
      direction: 'Tây Bắc', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Căn hộ trục vàng Bến Vân Đồn chỉ cách trung tâm tài chính Quận 1 đúng 1 cây cầu đi bộ. Bàn giao nội thất cao cấp, khu tiện ích tầng thượng ngắm pháo hoa tuyệt đẹp.',
      images: [IMG.duplexHotay, IMG.bedroom, IMG.kitchen],
      video_url: '',
      vr360_theme: 'rooftop-balcony',
      lat: 10.7618, lng: 106.7012,
      amenities: ['Hồ bơi tầng thượng', 'Cách Quận 1 300m', 'Gym & BBQ Sky', 'An ninh 3 lớp'],
      nearby: [
        { type: 'Siêu thị', name: 'Bitexco & Phố đi bộ Nguyễn Huệ', distance: '0.9 km' },
        { type: 'Trường học', name: 'Đại học Luật TP.HCM', distance: '0.6 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 534, clicks: 42, saves: 31
    },
    {
      code: 'SL-HCM040', seller_id: 5,
      title: 'Nhà phố 4 tầng mới xây Gò Vấp 64m², hẻm xe hơi 6m gần CityLand Park Hills',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'TP. Hồ Chí Minh', district: 'Gò Vấp', ward: 'Phường 10',
      address: 'Đường Phan Văn Trị, Phường 10, Gò Vấp, TP.HCM',
      price: 7600000000, area: 64, bedrooms: 4, bathrooms: 5, floors: 4,
      direction: 'Đông Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nhà phố hiện đại 1 trệt 3 lầu sân thượng đúc kiên cố, gara ô tô 7 chỗ trong nhà, giếng trời đón gió tự nhiên. Tặng toàn bộ nội thất gỗ An Cường & thiết bị vệ sinh Toto.',
      images: [IMG.townhouseVinhomes, IMG.kitchen, IMG.bedroom],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 10.8292, lng: 106.6725,
      amenities: ['Gara ô tô trong nhà', 'Sân thượng chill', 'Hẻm nhựa 6m thông', 'Nội thất Toto'],
      nearby: [
        { type: 'Siêu thị', name: 'Lotte Mart Gò Vấp', distance: '0.4 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Quân y 175', distance: '1.6 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 488, clicks: 39, saves: 29
    },
    {
      code: 'SL-QN041', seller_id: 5,
      title: 'Shophouse mặt biển Bãi Cháy Hạ Long 5 tầng 120m², kinh doanh nhà hàng & mini hotel',
      transaction_type: 'buy', property_type: 'Shophouse',
      province: 'Quảng Ninh', district: 'TP. Hạ Long', ward: 'Bãi Cháy',
      address: 'Đại lộ Kỳ Quan, Bãi Cháy, TP. Hạ Long, Quảng Ninh',
      price: 19200000000, area: 120, bedrooms: 8, bathrooms: 9, floors: 5,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Shophouse 2 mặt tiền ngay phố đi bộ du lịch Bãi Cháy, tầng 1-2 kinh doanh nhà hàng hải sản, tầng 3-5 thiết kế 8 phòng boutique hotel đón khách quanh năm.',
      images: [IMG.shophouseQ1, IMG.condotelHaLong],
      video_url: '',
      vr360_theme: 'coastal-view',
      lat: 20.9570, lng: 107.0485,
      amenities: ['2 mặt tiền phố đi bộ', 'Thiết kế sẵn 8 phòng', 'Cách bãi tắm 150m', 'Sổ đỏ lâu dài'],
      nearby: [
        { type: 'Siêu thị', name: 'Quảng trường Sun Carnival', distance: '0.3 km' },
        { type: 'Giao thông', name: 'Cao tốc Hạ Long - Hải Phòng', distance: '5.5 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 440, clicks: 33, saves: 24
    },
    {
      code: 'SL-CT042', seller_id: 5,
      title: 'Đất nền thổ cư Ninh Kiều Cần Thơ 100m² (5x20m), đường 15m khu dân cư trí thức',
      transaction_type: 'buy', property_type: 'Đất nền',
      province: 'Cần Thơ', district: 'Ninh Kiều', ward: 'An Khánh',
      address: 'KDC 91B, An Khánh, Ninh Kiều, Cần Thơ',
      price: 2950000000, area: 100, bedrooms: 0, bathrooms: 0, floors: 0,
      direction: 'Đông Bắc', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Nền đất đẹp không vướng cống cột, khu dân cư hiện hữu sầm uất gần đại học và bệnh viện lớn. Thích hợp xây nhà ở định cư hoặc xây văn phòng công ty.',
      images: [IMG.landGreen, IMG.gardenCanTho],
      video_url: '',
      vr360_theme: 'garden-terrace',
      lat: 10.0280, lng: 105.7610,
      amenities: ['Đường nhựa 15m', 'Không vướng cống cột', 'Sổ hồng thổ cư 100%'],
      nearby: [
        { type: 'Trường học', name: 'Đại học Cần Thơ', distance: '1.8 km' },
        { type: 'Siêu thị', name: 'Mega Market Hưng Lợi', distance: '1.5 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 365, clicks: 30, saves: 19
    },
    {
      code: 'SL-BN043', seller_id: 5,
      title: 'Đất nền phân lô TP. Từ Sơn Bắc Ninh 95m², gần KCN VSIP & Đại học Thể dục Thể thao',
      transaction_type: 'buy', property_type: 'Đất nền',
      province: 'Bắc Ninh', district: 'TP. Từ Sơn', ward: 'Đình Bảng',
      address: 'KĐT Centa City, Đình Bảng, TP. Từ Sơn, Bắc Ninh',
      price: 3850000000, area: 95, bedrooms: 0, bathrooms: 0, floors: 0,
      direction: 'Nam', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Lô đất trung tâm đô thị chuẩn Singapore, hạ tầng đồng bộ công viên cây xanh, cách trung tâm Hà Nội chỉ 18 phút qua cầu Đuống / cầu Vĩnh Tuy.',
      images: [IMG.landGreen, IMG.townhouseVinhomes],
      video_url: '',
      vr360_theme: 'villa-garden',
      lat: 21.1095, lng: 105.9510,
      amenities: ['Đô thị chuẩn Singapore', 'Điện âm nước sạch', 'Sổ đỏ trao tay'],
      nearby: [
        { type: 'Siêu thị', name: 'Chợ Giầu Từ Sơn', distance: '1.4 km' },
        { type: 'Giao thông', name: 'KCN VSIP Bắc Ninh', distance: '0.8 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 342, clicks: 27, saves: 16
    },
    {
      code: 'SL-PQ044', seller_id: 5,
      title: 'Cho thuê Shophouse Địa Trung Hải Phú Quốc 3 tầng, view pháo hoa Cầu Hôn',
      transaction_type: 'rent', property_type: 'Shophouse',
      province: 'Kiên Giang', district: 'TP. Phú Quốc', ward: 'An Thới',
      address: 'Sunset Town, An Thới, TP. Phú Quốc, Kiên Giang',
      price: 32000000, area: 145, bedrooms: 3, bathrooms: 4, floors: 3,
      direction: 'Tây', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Shophouse phong cách Địa Trung Hải rực rỡ ngay quảng trường trung tâm, lưu lượng hàng nghìn khách du lịch mỗi tối xem show pháo hoa. Phù hợp làm cafe, lounge hoặc boutique hotel.',
      images: [IMG.shophouseQ1, IMG.resortPhuQuoc],
      video_url: '',
      vr360_theme: 'seaview-suite',
      lat: 10.0310, lng: 104.0068,
      amenities: ['View Cầu Hôn', 'Phố lễ hội du lịch', 'Hỗ trợ 2 tháng miễn thuê'],
      nearby: [
        { type: 'Siêu thị', name: 'Chợ đêm Vui Phết VUI-Fest', distance: '0.2 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 318, clicks: 29, saves: 22
    },
    {
      code: 'SL-DN045', seller_id: 4,
      title: 'Cho thuê Sàn Văn phòng 180m² trung tâm Hải Châu Đà Nẵng, view Sông Hàn & Cầu Rồng',
      transaction_type: 'rent', property_type: 'Văn phòng',
      province: 'Đà Nẵng', district: 'Hải Châu', ward: 'Thạch Thang',
      address: 'Đường Trần Phú, Thạch Thang, Hải Châu, Đà Nẵng',
      price: 62000000, area: 180, bedrooms: 0, bathrooms: 2, floors: 11,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Sàn văn phòng hạng B+ ngay trung tâm tài chính Đà Nẵng, view trực diện sông Hàn thoáng đẹp, lý tưởng cho công ty phần mềm IT, chi nhánh ngân hàng hoặc văn phòng đại diện.',
      images: [IMG.officeGradeA, IMG.coastalDanang],
      video_url: '',
      vr360_theme: 'modern-office',
      lat: 16.0745, lng: 108.2238,
      amenities: ['View Sông Hàn', 'Internet cáp quang dự phòng', 'Hầm gửi xe 2 tầng', 'Lễ tân 24/7'],
      nearby: [
        { type: 'Giao thông', name: 'Cầu Sông Hàn', distance: '0.4 km' },
        { type: 'Siêu thị', name: 'Indochina Riverside Mall', distance: '0.3 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 390, clicks: 31, saves: 18
    },
    {
      code: 'SL-LC046', seller_id: 5,
      title: 'Cho thuê Farmstay nhà gỗ 4 phòng Sa Pa ngắm thung lũng mây, hợp đồng dài hạn',
      transaction_type: 'rent', property_type: 'Condotel / Nghỉ dưỡng',
      province: 'Lào Cai', district: 'TX. Sa Pa', ward: 'Cầu Mây',
      address: 'Thung lũng Mường Hoa, Cầu Mây, TX. Sa Pa, Lào Cai',
      price: 26000000, area: 260, bedrooms: 4, bathrooms: 4, floors: 2,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Farmstay đã hoàn thiện sẵn 4 phòng ngủ view núi, khu bếp cafe gỗ kính và vườn hoa hồng cổ Sa Pa. Chỉ cần nhận bàn giao vận hành đón khách du lịch ngay.',
      images: [IMG.homestaySapa, IMG.kitchen],
      video_url: '',
      vr360_theme: 'garden-terrace',
      lat: 22.3275, lng: 103.8512,
      amenities: ['4 phòng view núi', 'Khu cafe kính', 'Vườn hoa hồng cổ'],
      nearby: [
        { type: 'Siêu thị', name: 'Trung tâm thị xã Sa Pa', distance: '2.1 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'approved', views: 312, clicks: 25, saves: 20
    },
    {
      code: 'SL-HN047', seller_id: 4,
      title: 'Nhà phố cổ mặt tiền Hoàn Kiếm 52m² x 5 tầng, vị trí vàng kinh doanh khách sạn Boutique',
      transaction_type: 'buy', property_type: 'Nhà phố',
      province: 'Hà Nội', district: 'Hoàn Kiếm', ward: 'Tràng Tiền',
      address: 'Phố Hàng Bài, Hoàn Kiếm, Hà Nội',
      price: 54000000000, area: 52, bedrooms: 6, bathrooms: 6, floors: 5,
      direction: 'Đông', legal_status: 'Sổ đỏ / Sổ hồng',
      description: 'Tài sản giữ tiền đẳng cấp lõi Hoàn Kiếm, cách Hồ Gươm 250m, vỉa hè rộng 4.5m. Sổ đỏ nở hậu cực đẹp, đang cho thương hiệu thời trang quốc tế thuê 140 triệu/tháng.',
      images: [IMG.shophouseQ1, IMG.townhouseCauGiay, IMG.bedroom],
      video_url: '',
      vr360_theme: 'luxury-living',
      lat: 21.0235, lng: 105.8530,
      amenities: ['Cách Hồ Gươm 250m', 'Vỉa hè 4.5m', 'Sẵn dòng tiền 140tr/tháng'],
      nearby: [
        { type: 'Siêu thị', name: 'Tràng Tiền Plaza', distance: '0.2 km' },
        { type: 'Bệnh viện', name: 'Bệnh viện Trung ương Quân đội 108', distance: '1.2 km' }
      ],
      tier: 'vip', sale_status: 'available', mod: 'approved', views: 830, clicks: 65, saves: 47
    },
    {
      code: 'SL-HP048', seller_id: 5,
      title: 'Căn hộ 2PN Hồng Bàng Hải Phòng 72m² view sông Cấm (Chờ duyệt)',
      transaction_type: 'buy', property_type: 'Căn hộ',
      province: 'Hải Phòng', district: 'Hồng Bàng', ward: 'Thượng Lý',
      address: 'Đường Hùng Vương, Thượng Lý, Hồng Bàng, Hải Phòng',
      price: 2750000000, area: 72, bedrooms: 2, bathrooms: 2, floors: 14,
      direction: 'Đông Nam', legal_status: 'Hợp đồng mua bán',
      description: 'Căn hộ hiện đại gần trung tâm hành chính mới Hải Phòng, view sông Cấm thoáng mát, đầy đủ tiện ích bể bơi, gym và trường học nội khu.',
      images: [IMG.aptScandinavian, IMG.kitchen],
      video_url: '',
      vr360_theme: 'nordic-apt',
      lat: 20.8690, lng: 106.6680,
      amenities: ['View sông Cấm', 'Bể bơi nội khu', 'An ninh 24/7'],
      nearby: [
        { type: 'Siêu thị', name: 'Vincom Plaza Imperia', distance: '0.6 km' }
      ],
      tier: 'standard', sale_status: 'available', mod: 'pending', views: 5, clicks: 0, saves: 0
    }
  ];

  const insProp = db.prepare(`
    INSERT INTO properties (
      code, seller_id, title, transaction_type, property_type, province, district, ward, address,
      price, area, bedrooms, bathrooms, floors, direction, legal_status, description,
      images_json, video_url, vr360_theme, lat, lng, amenities_json, nearby_json,
      tier, sale_status, moderation_status, views_count, phone_clicks, saves_count,
      pushed_at, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const pickVideo = (p) => {
    if (p.vr360_theme === 'coastal-view' || p.vr360_theme === 'seaview-suite' || p.property_type === 'Condotel / Nghỉ dưỡng' || (p.province === 'Đà Nẵng' && p.property_type === 'Đất nền') || p.province === 'Khánh Hòa' || p.province === 'Kiên Giang' || p.province === 'Quảng Ninh') {
      return p.property_type === 'Biệt thự' || p.code === 'SL-PQ026' ? '/videos/luxury-pool-villa.mp4' : '/videos/coastal-resort.mp4';
    }
    if (p.property_type === 'Biệt thự') {
      return p.code.endsWith('002') || p.code.endsWith('014') ? '/videos/luxury-pool-villa.mp4' : '/videos/villa-garden-pool.mp4';
    }
    if (p.property_type === 'Shophouse' || p.property_type === 'Văn phòng' || p.property_type === 'Kho xưởng') return '/videos/city-shophouse.mp4';
    if (p.property_type === 'Nhà phố' || p.property_type === 'Đất nền') return '/videos/modern-townhouse.mp4';
    return p.bedrooms >= 3 ? '/videos/apartment-terrace.mp4' : '/videos/apartment-interior.mp4';
  };

  props.forEach((p, idx) => {
    const vidUrl = p.video_url && p.video_url.startsWith('/videos/') ? p.video_url : pickVideo(p);
    insProp.run(
      p.code, p.seller_id, p.title, p.transaction_type, p.property_type, p.province, p.district, p.ward, p.address,
      p.price, p.area, p.bedrooms, p.bathrooms, p.floors, p.direction, p.legal_status, p.description,
      JSON.stringify(p.images), vidUrl, p.vr360_theme, p.lat, p.lng,
      JSON.stringify(p.amenities), JSON.stringify(p.nearby),
      p.tier, p.sale_status, p.mod, p.views, p.clicks, p.saves,
      now - idx * 3600000, now + 30 * day, now - (25 - idx) * day, now - idx * 3600000
    );
  });

  // Pricing Plans
  const plans = [
    ['tier_standard', 'Tin Thường (30 ngày)', 'listing_tier', 0, 30, 'Hiển thị chuẩn trên danh sách tìm kiếm trong 30 ngày'],
    ['tier_vip', 'Tin VIP Vàng (15 ngày)', 'listing_tier', 450000, 15, 'Ưu tiên hiển thị trên tin thường, gắn nhãn VIP nổi bật và khung viền vàng'],
    ['tier_featured', 'Tin Nổi Bật Kim Cương (15 ngày)', 'listing_tier', 950000, 15, 'Đứng đầu kết quả tìm kiếm & trang chủ, gắn badge Kim Cương, tăng 5x lượt xem'],
    ['push_once', 'Đẩy tin lên đầu (1 lần / Hẹn giờ)', 'push', 50000, 1, 'Làm mới thời gian hiển thị và đẩy tin lên vị trí đầu tiên'],
    ['member_pro', 'Gói Hội Viên Môi Giới Pro (30 ngày)', 'membership', 1500000, 30, 'Tặng 10 lượt đẩy tin, giảm 20% nâng cấp VIP, ưu tiên duyệt eKYC tích xanh']
  ];
  const insPlan = db.prepare('INSERT INTO pricing_plans (code, name, category, price, duration_days, description) VALUES (?, ?, ?, ?, ?, ?)');
  for (const pl of plans) insPlan.run(...pl);

  // Promo Codes
  const promos = [
    ['SAFELAND20', 20, 500000, 200, 14, now + 90 * day],
    ['VIPNEW50', 50, 400000, 50, 8, now + 45 * day],
    ['ANTOAN2026', 15, 300000, 100, 5, now + 60 * day]
  ];
  const insPromo = db.prepare('INSERT INTO promo_codes (code, discount_percent, max_discount, usage_limit, used_count, expires_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const pr of promos) insPromo.run(...pr);

  // Sample Leads & Appointments
  const insLead = db.prepare(`
    INSERT INTO leads (property_id, seller_id, customer_id, lead_type, customer_name, customer_phone, customer_email, message, appointment_date, appointment_time, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insLead.run(1, 4, 6, 'appointment', 'Vũ Anh Tuấn', '0912345678', 'khachhang@safeland.vn', 'Tôi muốn xem trực tiếp căn Duplex Hồ Tây vào sáng thứ 7.', '2026-12-12', '09:30', 'new', now - 2 * day);
  insLead.run(2, 4, null, 'inquiry', 'Nguyễn Thảo Vy', '0938221144', 'thaovy@gmail.com', 'Biệt thự Thảo Điền có thương lượng giá khi thanh toán nhanh không?', '', '', 'contacted', now - 1 * day);
  insLead.run(4, 4, null, 'appointment', 'Trần Quốc Bảo', '0909887766', 'quocbao@company.vn', 'Đặt lịch xem mặt bằng kinh doanh Duy Tân và kiểm tra sổ đỏ.', '2026-12-13', '14:00', 'viewed', now - 12 * 3600000);

  // Sample Wallet Transactions
  const insTx = db.prepare(`
    INSERT INTO wallet_transactions (invoice_code, user_id, type, method, amount, discount, promo_code, description, status, reconciled, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insTx.run('INV-20261201-001', 4, 'deposit', 'VietQR Ngân hàng', 10000000, 0, '', 'Nạp tiền vào ví SafeLand qua VietQR', 'completed', 1, now - 8 * day);
  insTx.run('INV-20261203-002', 4, 'purchase', 'Ví điện tử SafeLand', -950000, 190000, 'SAFELAND20', 'Nâng cấp Tin Nổi Bật Kim Cương cho mã tin SL-HN001', 'completed', 1, now - 6 * day);
  insTx.run('INV-20261205-003', 4, 'deposit', 'Ví MoMo', 8000000, 0, '', 'Nạp tiền qua ví điện tử MoMo', 'completed', 1, now - 4 * day);
  insTx.run('INV-20261207-004', 5, 'deposit', 'VietQR Ngân hàng', 5000000, 0, '', 'Nạp tiền chờ kế toán đối soát', 'pending', 0, now - 1 * day);

  // Sample Violation Report
  db.prepare(`
    INSERT INTO reports (property_id, reporter_name, reporter_email, reason, details, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(9, 'Lê Minh Khôi', 'minhkhoi@gmail.com', 'Thông tin giá chưa rõ ràng', 'Đề nghị xác minh lại phí quản lý miễn phí năm đầu trong mô tả.', 'open', now - 10 * 3600000);

  // News Articles (4 articles with real photos)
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
      'Phòng Nghiên Cứu SafeLand', 1190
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

  // Banners
  const insBanner = db.prepare('INSERT INTO banners (title, subtitle, badge, target_url, is_active) VALUES (?, ?, ?, ?, ?)');
  insBanner.run('Ưu đãi Môi giới mới: Giảm 20% gói Tin VIP', 'Nhập mã SAFELAND20 khi nâng cấp tin đăng hoặc mua gói Hội viên Pro.', 'KHUYẾN MÃI', '#agent', 1);
  insBanner.run('Bảo mật đa lớp đạt chuẩn OWASP & Zero-Trust', 'Mã hóa HTTPS/TLS, WAF thời gian thực, MFA 2FA và eKYC xác thực môi giới.', 'AN TOÀN WEB', '#security', 1);

  // SEO Config
  db.prepare(`
    INSERT INTO seo_config (id, site_title, meta_description, meta_keywords, canonical_url, updated_at)
    VALUES (1, ?, ?, ?, ?, ?)
  `).run(
    'HTB Land — Cổng Bất Động Sản An Toàn & Minh Bạch Hàng Đầu Việt Nam',
    'Tìm kiếm mua bán, cho thuê căn hộ, nhà phố, biệt thự, đất nền xác thực eKYC, xem VR 360°, tìm trên bản đồ và bảo mật đa lớp WAF/HTTPS/MFA.',
    'bất động sản, mua bán nhà đất, cho thuê căn hộ, bản đồ bất động sản, vr 360, bảo mật web an toàn',
    'https://htbland.nguyenngocbinh1705.id.vn',
    now
  );

  // Seed initial SIEM & Security Events
  const insAudit = db.prepare(`
    INSERT INTO audit_logs (user_id, user_email, user_role, action, resource, severity, ip_address, user_agent, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insAudit.run(1, 'admin@safeland.vn', 'admin', 'SYSTEM_BOOT', '/server', 'INFO', '127.0.0.1', 'SafeLand-Node/24', 'Khởi tạo hệ thống với HTTPS/TLS, WAF, Rate Limiter, RBAC & SIEM', now - 3600000);
  insAudit.run(1, 'admin@safeland.vn', 'admin', 'EKYC_APPROVE', '/api/admin/users/4/ekyc', 'INFO', '127.0.0.1', 'Mozilla/5.0', 'Đã duyệt xác thực CCCD và cấp tích xanh cho moigioi@safeland.vn', now - 2400000);
  insAudit.run(2, 'mod@safeland.vn', 'moderator', 'LISTING_APPROVE', '/api/admin/properties/1/moderate', 'INFO', '127.0.0.1', 'Mozilla/5.0', 'Duyệt hiển thị tin đăng SL-HN001', now - 1800000);

  const insSec = db.prepare(`
    INSERT INTO security_events (event_type, severity, ip_address, method, path, rule_matched, payload_sample, action_taken, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insSec.run('SQL_INJECTION', 'CRITICAL', '203.113.148.42', 'GET', '/api/properties?q=%27%20OR%201=1--', 'WAF-SQLI-001', "' OR 1=1--", 'BLOCKED_403', now - 7200000);
  insSec.run('XSS_ATTEMPT', 'HIGH', '118.70.129.19', 'POST', '/api/properties/1/leads', 'WAF-XSS-002', '<script>alert(document.cookie)</script>', 'BLOCKED_403', now - 5400000);
  insSec.run('BRUTE_FORCE', 'HIGH', '45.142.182.91', 'POST', '/api/auth/login', 'RATE-AUTH-001', '5 lần đăng nhập sai liên tiếp', 'RATE_LIMITED_429', now - 3200000);

  // Seed Wishlist for demo customer
  db.prepare('INSERT INTO wishlists (user_id, property_id, created_at) VALUES (?, ?, ?)').run(6, 1, now - 2 * day);
  db.prepare('INSERT INTO wishlists (user_id, property_id, created_at) VALUES (?, ?, ?)').run(6, 2, now - 1 * day);

  // Seed Saved Search for demo customer
  db.prepare(`
    INSERT INTO saved_searches (user_id, name, filters_json, notify_email, notify_web, last_matched_count, created_at)
    VALUES (?, ?, ?, 1, 1, 2, ?)
  `).run(6, 'Căn hộ Hà Nội dưới 15 tỷ (Sổ đỏ)', JSON.stringify({ transaction_type: 'buy', property_type: 'Căn hộ', province: 'Hà Nội', max_price: 15000000000, legal_status: 'Sổ đỏ / Sổ hồng' }), now - 2 * day);
}

module.exports = { getDb, initDatabase, closeDatabase, reopenDatabase, createNotification, DB_PATH, DATA_DIR, hashPasswordSync, IMG };
