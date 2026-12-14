'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const WEBAPP_ROOT = path.join(REPO_ROOT, 'web-app');

const VETTED_SECURITY_TOOLCHAIN = new Set([
  'sharp',
  'chokidar',
  'dotenv',
  'nodemailer',
  'node-cron'
]);

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.includes(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

function runPhase1Audit() {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const webPkg = JSON.parse(fs.readFileSync(path.join(WEBAPP_ROOT, 'package.json'), 'utf8'));
  const secPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'security-scripts', 'package.json'), 'utf8'));

  const nodeVersionFile = fs.existsSync(path.join(REPO_ROOT, '.node-version'))
    ? fs.readFileSync(path.join(REPO_ROOT, '.node-version'), 'utf8').trim()
    : '';
  const majorMatch = String(webPkg.engines?.node || '22').match(/(\d+)/);
  const minMajor = majorMatch ? parseInt(majorMatch[1], 10) : 22;
  const currentMajor = parseInt(process.versions.node.split('.')[0], 10) || 0;

  const webAppDeps = [
    ...Object.keys(webPkg.dependencies || {}),
    ...Object.keys(webPkg.devDependencies || {})
  ];
  const rootAndSecDeps = [...new Set([
    ...Object.keys(rootPkg.dependencies || {}),
    ...Object.keys(rootPkg.devDependencies || {}),
    ...Object.keys(secPkg.dependencies || {}),
    ...Object.keys(secPkg.devDependencies || {})
  ])];
  const unvettedDeps = rootAndSecDeps.filter((dep) => !VETTED_SECURITY_TOOLCHAIN.has(dep));

  const mainHtmlPath = path.join(WEBAPP_ROOT, 'views', 'layouts', 'main.html');
  const indexHtml = fs.readFileSync(mainHtmlPath, 'utf8');
  const inlineStylesInHtml = (indexHtml.match(/\sstyle=/gi) || []).length;
  const inlineScriptsInHtml = (indexHtml.match(/<script(?![^>]*\bsrc=)[^>]*>/gi) || []).length;

  const missingSri = [];
  const externalTags = indexHtml.match(/<(?:script|link)\b[^>]*https?:\/\/[^>]*>/gi) || [];
  for (const tag of externalTags) {
    if (/rel=["']preconnect["']/i.test(tag)) continue;
    if (/fonts\.googleapis\.com/i.test(tag)) continue;
    const hasIntegrity = /\bintegrity=["']sha(?:256|384|512)-[A-Za-z0-9+/=]+["']/i.test(tag);
    if (!hasIntegrity) missingSri.push(tag);
  }

  const publicFiles = walkFiles(path.join(WEBAPP_ROOT, 'public'), ['.html', '.css', '.js']);
  const mixedContentHits = [];
  for (const fp of publicFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const sanitizedLine = line.replace(/http:\/\/www\.w3\.org\/(?:1999\/xhtml|2000\/svg|1999\/xlink)\b/gi, '');
      if (/http:\/\//i.test(sanitizedLine)) {
        mixedContentHits.push(`${path.relative(REPO_ROOT, fp)}:${idx + 1}`);
      }
    });
  }

  const checks = {
    nodeEngineCompliant: currentMajor >= minMajor,
    zeroExternalDependencies: webAppDeps.length === 0 && unvettedDeps.length === 0,
    zeroInlineHtmlScripts: inlineScriptsInHtml === 0,
    zeroInlineHtmlStyles: inlineStylesInHtml === 0,
    externalCdnSriVerified: missingSri.length === 0,
    zeroMixedContent: mixedContentHits.length === 0
  };

  return {
    ok: Object.values(checks).every(Boolean),
    runtime: process.version,
    pinnedNodeVersion: nodeVersionFile,
    requiredEngine: webPkg.engines?.node || '>=22.0.0',
    externalDependenciesCount: webAppDeps.length + unvettedDeps.length,
    webAppExternalDependenciesCount: webAppDeps.length,
    vettedSecurityToolchainDeps: rootAndSecDeps,
    unvettedDependencies: unvettedDeps,
    checkedPublicFilesCount: publicFiles.length,
    missingSri,
    mixedContentHits,
    checks
  };
}

if (require.main === module) {
  const report = runPhase1Audit();
  console.log('\n=== BĐS An Toàn Dependency, Update, SRI & Mixed-Content Audit ===');
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    console.error('\n[FAIL] Dependency / SRI / Mixed-Content audit failed.');
    process.exit(1);
  }
  console.log('\n[PASS] Audit passed (0 external dependencies, Node LTS compliant, SRI & Mixed Content clean).\n');
}

module.exports = { runPhase1Audit };
