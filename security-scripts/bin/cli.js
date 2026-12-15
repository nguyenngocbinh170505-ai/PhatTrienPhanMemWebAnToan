#!/usr/bin/env node
'use strict';

const { runMediaAudit } = require('../jobs/media-auditor');
const { runListingScan } = require('../jobs/listing-scanner');
const { runLogMonitor } = require('../jobs/log-monitor');
const { initBaseline, checkIntegrity } = require('../jobs/fim-watcher');
const { runAutoBackup } = require('../jobs/auto-backup');
const { runPhase1Audit } = require('../jobs/dep-scanner');
const { runBruteForceTest } = require('../jobs/brute-force-test');
const { startScheduler } = require('../scheduler');

const cmd = process.argv[2] || 'help';

async function main() {
  switch (cmd) {
    case 'media-audit':
      console.log(JSON.stringify(await runMediaAudit(), null, 2));
      break;
    case 'scan-listings':
      console.log(JSON.stringify(await runListingScan(), null, 2));
      break;
    case 'monitor-logs':
      console.log(JSON.stringify(await runLogMonitor(), null, 2));
      break;
    case 'fim-init':
      console.log(JSON.stringify({ ok: true, files: Object.keys(initBaseline().files).length }, null, 2));
      break;
    case 'fim-check': {
      const res = await checkIntegrity();
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
      break;
    }
    case 'backup':
      console.log(JSON.stringify(await runAutoBackup(process.argv.includes('--weekly') ? 'weekly' : 'daily'), null, 2));
      break;
    case 'dep-scan': {
      const res = runPhase1Audit();
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
      break;
    }
    case 'brute-force-test':
      console.log(JSON.stringify(await runBruteForceTest(process.argv[3]), null, 2));
      break;
    case 'schedule':
      startScheduler();
      break;
    case 'all': {
      const summary = {
        depScan: runPhase1Audit().ok,
        fimCheck: (await checkIntegrity()).ok,
        listingScan: (await runListingScan()).ok,
        mediaAudit: await runMediaAudit(),
        logMonitor: await runLogMonitor()
      };
      console.log(JSON.stringify(summary, null, 2));
      break;
    }
    default:
      console.log(`BĐS An Toàn Security CLI (security-scripts/bin/cli.js)
Usage: node security-scripts/bin/cli.js <command>

Commands:
  media-audit       Scan storage/quarantine (Magic Bytes + EXIF strip -> storage/verified)
  scan-listings     Scan database listings for SQLi/XSS/scam/blacklisted phones & domains
  monitor-logs      Analyze logs/access.log for attacks & scraping bursts
  fim-init          Generate SHA-256 FIM baseline for web-app/src
  fim-check         Verify web-app/src file integrity against fim-baseline.json
  backup [--weekly] Run AES-256-GCM encrypted DB backup into backups/{daily|weekly}
  dep-scan          Run dependency, Node LTS, inline-script/style, SRI & mixed-content audit
  brute-force-test  Probe /api/auth/login rate limit & brute-force defense
  schedule          Run continuous periodic security scheduler
  all               Run all non-destructive security checks once`);
  }
}

main().catch((err) => {
  console.error('[Security CLI Error]', err.message);
  process.exit(1);
});
