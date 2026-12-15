'use strict';

/**
 * Prisma/SQLite Seed Script — BĐS An Toàn (realestate-secure-platform)
 * Initializes schema and seeds default Admin (MFA), Staff, Agent, Customer accounts
 * and verified real-estate listings safely (idempotent).
 */
const { initDatabase, getDb } = require('../src/config/db');

function runSeed() {
  initDatabase();
  const db = getDb();
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  const propCount = db.prepare('SELECT COUNT(*) AS c FROM properties').get().c;
  const locCount = db.prepare('SELECT COUNT(*) AS c FROM locations').get().c;
  console.log(`[Seed] Database ready: ${userCount} users, ${propCount} properties, ${locCount} locations.`);
}

if (require.main === module) {
  runSeed();
}

module.exports = { runSeed };
