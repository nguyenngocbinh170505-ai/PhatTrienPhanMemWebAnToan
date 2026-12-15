'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const logger = require('../utils/logger');
const { sendAlert } = require('../utils/notifier');

const REPO_ROOT = logger.REPO_ROOT;

try {
  require('dotenv').config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
} catch (_) {
  // Proceed with process.env defaults when .env is absent
}

const SEVERITY_ORDER = {
  critical: 0,
  high: 1,
  moderate: 2,
  low: 3,
  info: 4
};

function resolveReportsDir(overrideDir) {
  const raw = String(overrideDir || process.env.AUDIT_REPORTS_DIR || 'logs/audit-reports').trim();
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

/**
 * Resolve Node + npm-cli.js invocation cleanly without spawning a shell.
 * Avoids Windows .cmd EINVAL and guarantees zero shell injection surface.
 * @returns {{ cmd: string, args: string[] }}
 */
function resolveNpmAuditInvocation() {
  const envNpmExec = String(process.env.npm_execpath || '').trim();
  const candidates = [];

  if (envNpmExec && envNpmExec.toLowerCase().endsWith('.js') && fs.existsSync(envNpmExec)) {
    candidates.push(envNpmExec);
  }

  const nodeDir = path.dirname(process.execPath);
  candidates.push(
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  );

  for (const scriptPath of candidates) {
    if (fs.existsSync(scriptPath)) {
      return {
        cmd: process.execPath,
        args: [scriptPath, 'audit', '--json']
      };
    }
  }

  return {
    cmd: 'npm',
    args: ['audit', '--json']
  };
}

/**
 * Execute `npm audit --json` safely via execFile (shell: false).
 * Handles non-zero exit codes normally returned by `npm audit` when vulnerabilities exist.
 * @param {string} [cwd]
 * @returns {Promise<{ exitCode: number, rawJson: object }>}
 */
function execNpmAudit(cwd = REPO_ROOT) {
  const { cmd, args } = resolveNpmAuditInvocation();

  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        shell: false,
        windowsHide: true,
        maxBuffer: 20 * 1024 * 1024,
        timeout: 60000
      },
      (err, stdout, stderr) => {
        const outText = String(stdout || '').trim();
        if (!outText) {
          return reject(new Error(`Lệnh npm audit không trả về JSON stdout: ${err ? err.message : String(stderr || '')}`));
        }

        let parsed;
        try {
          parsed = JSON.parse(outText);
        } catch (parseErr) {
          return reject(
            new Error(`Không phân tích được JSON từ npm audit: ${parseErr.message}. Chi tiết: ${String(stderr || outText).slice(0, 300)}`)
          );
        }

        if (parsed && parsed.error) {
          const errSummary = parsed.error.summary || parsed.error.detail || parsed.error.code || 'Unknown npm audit error';
          return reject(new Error(`npm audit báo lỗi hệ thống: ${errSummary}`));
        }

        return resolve({
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          rawJson: parsed
        });
      }
    );
  });
}

function formatRecommendation(pkgName, fixAvailable) {
  if (fixAvailable && typeof fixAvailable === 'object') {
    const targetName = fixAvailable.name || pkgName;
    const targetVer = fixAvailable.version || 'latest';
    const majorNote = fixAvailable.isSemVerMajor
      ? ' (nâng cấp major — cần kiểm tra breaking changes)'
      : '';
    return `Cập nhật: npm install ${targetName}@${targetVer}${majorNote}`;
  }
  if (fixAvailable === true) {
    return 'Chạy: npm audit fix';
  }
  return 'Chưa có bản vá tự động — rà soát advisory và cân nhắc cô lập/thay thế gói.';
}

/**
 * Normalize npm audit JSON (v2 or v1) into structured counts & package advisories.
 * @param {object} auditJson
 * @param {number} [exitCode]
 * @returns {object}
 */
function parseAuditReport(auditJson, exitCode = 0) {
  const metaCounts = (auditJson && auditJson.metadata && auditJson.metadata.vulnerabilities) || {};
  const counts = {
    info: Number(metaCounts.info || 0),
    low: Number(metaCounts.low || 0),
    moderate: Number(metaCounts.moderate || 0),
    high: Number(metaCounts.high || 0),
    critical: Number(metaCounts.critical || 0),
    total: 0
  };

  const packages = [];

  if (auditJson && auditJson.vulnerabilities && typeof auditJson.vulnerabilities === 'object') {
    for (const [pkgName, entry] of Object.entries(auditJson.vulnerabilities)) {
      if (!entry || typeof entry !== 'object') continue;
      const severity = String(entry.severity || 'info').toLowerCase();
      const viaList = Array.isArray(entry.via) ? entry.via : [];
      const advisories = [];
      const viaNames = [];

      for (const v of viaList) {
        if (typeof v === 'string') {
          viaNames.push(v);
        } else if (v && typeof v === 'object') {
          advisories.push({
            title: v.title || 'Security advisory',
            url: v.url || '',
            cwe: Array.isArray(v.cwe) ? v.cwe : [],
            cvssScore: v.cvss && typeof v.cvss.score === 'number' ? v.cvss.score : null
          });
        }
      }

      packages.push({
        name: entry.name || pkgName,
        severity,
        isDirect: Boolean(entry.isDirect),
        range: entry.range || '*',
        viaPackages: viaNames,
        advisories,
        recommendation: formatRecommendation(entry.name || pkgName, entry.fixAvailable)
      });
    }
  } else if (auditJson && auditJson.advisories && typeof auditJson.advisories === 'object') {
    // Legacy npm audit v1 schema fallback
    for (const adv of Object.values(auditJson.advisories)) {
      if (!adv || typeof adv !== 'object') continue;
      const severity = String(adv.severity || 'info').toLowerCase();
      packages.push({
        name: adv.module_name || 'unknown',
        severity,
        isDirect: false,
        range: adv.vulnerable_versions || '*',
        viaPackages: [],
        advisories: [{
          title: adv.title || 'Security advisory',
          url: adv.url || '',
          cwe: adv.cwe ? [adv.cwe] : [],
          cvssScore: null
        }],
        recommendation: adv.recommendation || 'Cập nhật lên phiên bản đã vá lỗi.'
      });
    }
  }

  counts.total = Number.isFinite(metaCounts.total)
    ? Number(metaCounts.total)
    : (counts.info + counts.low + counts.moderate + counts.high + counts.critical);

  packages.sort((a, b) => {
    const rankA = SEVERITY_ORDER[a.severity] ?? 99;
    const rankB = SEVERITY_ORDER[b.severity] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    if (a.isDirect !== b.isDirect) return a.isDirect ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const depsMeta = (auditJson && auditJson.metadata && auditJson.metadata.dependencies) || {};

  return {
    scannedAt: new Date().toISOString(),
    auditReportVersion: Number(auditJson && auditJson.auditReportVersion ? auditJson.auditReportVersion : 2),
    npmExitCode: exitCode,
    dependenciesScanned: {
      prod: Number(depsMeta.prod || 0),
      dev: Number(depsMeta.dev || 0),
      total: Number(depsMeta.total || 0)
    },
    counts,
    affectedPackagesCount: packages.length,
    affectedPackages: packages
  };
}

/**
 * Format dependency audit report as human-readable Vietnamese Markdown.
 * @param {object} summary
 * @returns {string}
 */
function formatMarkdownReport(summary) {
  const lines = [
    '# Báo cáo Quét Lỗ hổng Gói Thư viện (npm audit)',
    '',
    `- **Thời gian quét (UTC ISO):** \`${summary.scannedAt}\``,
    `- **Mã thoát \`npm audit\`:** \`${summary.npmExitCode}\` (khác 0 nghĩa là có gói chứa lỗ hổng, script đã xử lý an toàn)`,
    `- **Tổng số gói đã rà soát:** ${summary.dependenciesScanned.total} (prod: ${summary.dependenciesScanned.prod}, dev: ${summary.dependenciesScanned.dev})`,
    '',
    '## Thống kê mức độ nghiêm trọng',
    '',
    '| Mức độ | Số lượng | Trạng thái |',
    '|---|---:|---|',
    `| Critical | ${summary.counts.critical} | ${summary.counts.critical > 0 ? 'CẦN XỬ LÝ KHẨN' : 'An toàn'} |`,
    `| High | ${summary.counts.high} | ${summary.counts.high > 0 ? 'CẦN XỬ LÝ SỚM' : 'An toàn'} |`,
    `| Moderate | ${summary.counts.moderate} | ${summary.counts.moderate > 0 ? 'Theo dõi / lên lịch vá' : 'An toàn'} |`,
    `| Low | ${summary.counts.low} | ${summary.counts.low > 0 ? 'Ưu tiên thấp' : 'An toàn'} |`,
    `| **Tổng lỗ hổng** | **${summary.counts.total}** | - |`,
    ''
  ];

  if (summary.affectedPackages.length === 0) {
    lines.push('## Danh sách gói bị ảnh hưởng', '', '_Không phát hiện lỗ hổng nào trong cây phụ thuộc hiện tại._', '');
  } else {
    lines.push(
      '## Danh sách gói bị ảnh hưởng & Khuyến nghị cập nhật',
      '',
      '| Gói | Mức độ | Loại | Phiên bản lỗi | Chi tiết / Advisory | Khuyến nghị khắc phục |',
      '|---|---|---|---|---|---|'
    );
    for (const pkg of summary.affectedPackages) {
      const advDesc = pkg.advisories.length > 0
        ? pkg.advisories.map((a) => (a.url ? `[${a.title}](${a.url})` : a.title)).join('; ')
        : `Ảnh hưởng gián tiếp qua: ${pkg.viaPackages.join(', ') || 'dependency chain'}`;
      const depKind = pkg.isDirect ? 'Trực tiếp' : 'Gián tiếp';
      lines.push(`| \`${pkg.name}\` | \`${pkg.severity.toUpperCase()}\` | ${depKind} | \`${pkg.range}\` | ${advDesc} | ${pkg.recommendation} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Write JSON & Markdown audit reports into logs/audit-reports/.
 * @param {object} summary
 * @param {string} reportsDir
 * @returns {{ jsonPath: string, mdPath: string, jsonRel: string, mdRel: string }}
 */
function writeAuditReports(summary, reportsDir) {
  fs.mkdirSync(reportsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseName = `audit-report-${stamp}`;
  const jsonPath = path.join(reportsDir, `${baseName}.json`);
  const mdPath = path.join(reportsDir, `${baseName}.md`);

  fs.writeFileSync(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  fs.writeFileSync(mdPath, formatMarkdownReport(summary), 'utf8');

  return {
    jsonPath,
    mdPath,
    jsonRel: path.relative(REPO_ROOT, jsonPath).split(path.sep).join('/'),
    mdRel: path.relative(REPO_ROOT, mdPath).split(path.sep).join('/')
  };
}

/**
 * Log audit findings and trigger CRITICAL notifier alert if HIGH or CRITICAL vulnerabilities exist.
 * @param {object} summary
 * @param {{ jsonRel: string, mdRel: string }} reportFiles
 */
async function evaluateAndNotify(summary, reportFiles) {
  const { counts, affectedPackages } = summary;
  const highOrCrit = counts.high + counts.critical;
  const severePackages = affectedPackages
    .filter((p) => p.severity === 'high' || p.severity === 'critical')
    .map((p) => `${p.name} (${p.severity.toUpperCase()})`);

  if (highOrCrit > 0) {
    const msg = `Phát hiện ${counts.critical} CRITICAL và ${counts.high} HIGH lỗ hổng gói phụ thuộc. Các gói chính: ${severePackages.join(', ') || 'xem báo cáo'}.`;
    logger.critical('dep-scanner', msg, {
      counts,
      severePackages,
      reportJson: reportFiles.jsonRel,
      reportMd: reportFiles.mdRel
    });
    await sendAlert({
      level: 'CRITICAL',
      title: 'Cảnh báo Dep-Scanner: Lỗ hổng thư viện mức HIGH / CRITICAL',
      message: msg,
      meta: {
        counts,
        severePackages,
        reportMd: reportFiles.mdRel
      }
    });
    return;
  }

  if (counts.moderate > 0 || counts.low > 0) {
    logger.warn(
      'dep-scanner',
      `Quét npm audit hoàn tất: không có lỗ hổng HIGH/CRITICAL (moderate: ${counts.moderate}, low: ${counts.low}). Đã xuất báo cáo.`,
      { counts, reportJson: reportFiles.jsonRel, reportMd: reportFiles.mdRel }
    );
    return;
  }

  logger.info('dep-scanner', 'Quét npm audit sạch: 0 lỗ hổng được phát hiện.', {
    reportJson: reportFiles.jsonRel,
    reportMd: reportFiles.mdRel
  });
}

/**
 * Run full dependency audit workflow, write timestamped JSON/MD reports, and notify on severity.
 * @param {{ cwd?: string, reportsDir?: string, mockAuditJson?: object, mockExitCode?: number }} [options]
 * @returns {Promise<object>}
 */
async function runDepScan(options = {}) {
  const cwd = options.cwd ? path.resolve(options.cwd) : REPO_ROOT;
  const reportsDir = resolveReportsDir(options.reportsDir);

  let auditResult;
  if (options.mockAuditJson) {
    auditResult = {
      exitCode: Number(options.mockExitCode ?? 1),
      rawJson: options.mockAuditJson
    };
  } else {
    auditResult = await execNpmAudit(cwd);
  }

  const summary = parseAuditReport(auditResult.rawJson, auditResult.exitCode);
  const reportFiles = writeAuditReports(summary, reportsDir);
  await evaluateAndNotify(summary, reportFiles);

  return {
    ok: true,
    ...summary,
    reports: {
      jsonPath: reportFiles.jsonPath,
      mdPath: reportFiles.mdPath,
      jsonRel: reportFiles.jsonRel,
      mdRel: reportFiles.mdRel
    }
  };
}

if (require.main === module) {
  const failOnHigh = process.argv.includes('--fail-on-high');
  runDepScan()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (failOnHigh && (result.counts.high > 0 || result.counts.critical > 0)) {
        process.exitCode = 2;
      }
    })
    .catch((err) => {
      logger.critical('dep-scanner', `Quét lỗ hổng gói phụ thuộc thất bại: ${err.message}`);
      console.error(`[ERROR] ${err.message}`);
      process.exitCode = 1;
    });
}

module.exports = {
  resolveReportsDir,
  resolveNpmAuditInvocation,
  execNpmAudit,
  parseAuditReport,
  formatMarkdownReport,
  writeAuditReports,
  evaluateAndNotify,
  runDepScan
};
