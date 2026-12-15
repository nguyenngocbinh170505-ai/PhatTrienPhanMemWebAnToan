'use strict';

const { runMediaAudit } = require('./jobs/media-auditor');
const { runListingScan } = require('./jobs/listing-scanner');
const { runLogMonitor } = require('./jobs/log-monitor');
const { checkIntegrity } = require('./jobs/fim-watcher');
const { runAutoBackup } = require('./jobs/auto-backup');
const { runPhase1Audit } = require('./jobs/dep-scanner');

/**
 * Zero-Dependency Security Job Scheduler
 * Runs periodic media auditing, log monitoring, FIM integrity checks, listing scans & backups.
 */
function startScheduler() {
  console.log('[Security Scheduler] Starting periodic defense jobs...');
  const timers = [];

  // Every 2 minutes: quarantine media audit & access log monitoring
  timers.push(setInterval(() => { runMediaAudit().catch(() => {}); }, 2 * 60 * 1000));
  timers.push(setInterval(() => { runLogMonitor().catch(() => {}); }, 2 * 60 * 1000));

  // Every 10 minutes: FIM SHA-256 check & listing scam scanner
  timers.push(setInterval(() => { checkIntegrity().catch(() => {}); }, 10 * 60 * 1000));
  timers.push(setInterval(() => { runListingScan().catch(() => {}); }, 10 * 60 * 1000));

  // Every 24 hours: encrypted daily backup & dependency audit
  timers.push(setInterval(() => { runAutoBackup('daily').catch(() => {}); }, 24 * 60 * 60 * 1000));
  timers.push(setInterval(() => { runPhase1Audit(); }, 24 * 60 * 60 * 1000));

  // Run an initial sweep on boot
  Promise.allSettled([runMediaAudit(), runLogMonitor(), checkIntegrity(), runListingScan()])
    .then(() => console.log('[Security Scheduler] Initial sweep completed.'));

  return timers;
}

if (require.main === module) {
  startScheduler();
}

module.exports = { startScheduler };
