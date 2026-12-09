'use strict';

const { getDb, closeDatabase, initDatabase } = require('../src/db/database');

const db = getDb();
const beforeCount = db.prepare('SELECT COUNT(*) AS c FROM properties').get().c;
console.log('[Refresh] Properties before:', beforeCount);

db.exec('PRAGMA foreign_keys = OFF;');
const tables = [
  'wishlists', 'saved_searches', 'leads', 'reports', 'properties', 'projects',
  'locations', 'news_articles', 'banners', 'pricing_plans', 'promo_codes',
  'wallet_transactions', 'password_history', 'users', 'seo_config',
  'audit_logs', 'security_events', 'blocked_ips', 'security_incidents'
];
for (const t of tables) {
  db.exec(`DELETE FROM ${t};`);
}
db.exec('DELETE FROM sqlite_sequence;');
db.exec('PRAGMA foreign_keys = ON;');
closeDatabase();

const db2 = initDatabase();
const totalProps = db2.prepare('SELECT COUNT(*) AS c FROM properties').get().c;
const approvedProps = db2.prepare("SELECT COUNT(*) AS c FROM properties WHERE moderation_status = 'approved'").get().c;
const sample = db2.prepare('SELECT code, title, images_json FROM properties LIMIT 5').all();

console.log(`[Refresh] Done! Total properties: ${totalProps} (Approved: ${approvedProps}, Pending: ${totalProps - approvedProps})`);
for (const s of sample) {
  console.log(`  - ${s.code}: ${JSON.parse(s.images_json)[0]}`);
}
closeDatabase();
