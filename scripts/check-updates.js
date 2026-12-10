'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function walkFiles(dir, exts, out = []) {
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
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const nodeVersionFile = fs.existsSync(path.join(ROOT, '.node-version'))
    ? fs.readFileSync(path.join(ROOT, '.node-version'), 'utf8').trim()
    : '';
  const majorMatch = String(pkg.engines?.node || '22').match(/(\d+)/);
  const minMajor = majorMatch ? parseInt(majorMatch[1], 10) : 22;
  const currentMajor = parseInt(process.versions.node.split('.')[0], 10) || 0;

  const deps = Object.keys(pkg.dependencies || {});
  const devDeps = Object.keys(pkg.devDependencies || {});

  const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const inlineStylesInHtml = (indexHtml.match(/\sstyle=/gi) || []).length;
  const inlineScriptsInHtml = (indexHtml.match(/<script(?![^>]*\bsrc=)[^>]*>/gi) || []).length;

  // Verify external CDN assets have HTTPS + SRI integrity hash
  const missingSri = [];
  const externalTags = indexHtml.match(/<(?:script|link)\b[^>]*https?:\/\/[^>]*>/gi) || [];
  for (const tag of externalTags) {
    if (/rel=["']preconnect["']/i.test(tag)) continue;
    if (/fonts\.googleapis\.com/i.test(tag)) continue; // Google Fonts serves UA-specific CSS dynamically
    const hasIntegrity = /\bintegrity=["']sha(?:256|384|512)-[A-Za-z0-9+/=]+["']/i.test(tag);
    if (!hasIntegrity) missingSri.push(tag);
  }

  // Verify 0 Mixed Content (http://) references across public/
  const publicFiles = walkFiles(path.join(ROOT, 'public'), ['.html', '.css', '.js']);
  const mixedContentHits = [];
  for (const fp of publicFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      // W3C XML namespace identifiers (e.g. createElementNS in Three.js) are opaque URIs, not HTTP network requests
      const sanitizedLine = line.replace(/http:\/\/www\.w3\.org\/(?:1999\/xhtml|2000\/svg|1999\/xlink)\b/gi, '');
      if (/http:\/\//i.test(sanitizedLine)) {
        mixedContentHits.push(`${path.relative(ROOT, fp)}:${idx + 1}`);
      }
    });
  }

  const checks = {
    nodeEngineCompliant: currentMajor >= minMajor,
    zeroExternalDependencies: deps.length === 0 && devDeps.length === 0,
    zeroInlineHtmlScripts: inlineScriptsInHtml === 0,
    zeroInlineHtmlStyles: inlineStylesInHtml === 0,
    externalCdnSriVerified: missingSri.length === 0,
    zeroMixedContent: mixedContentHits.length === 0
  };

  const ok = Object.values(checks).every(Boolean);

  return {
    ok,
    runtime: process.version,
    pinnedNodeVersion: nodeVersionFile,
    requiredEngine: pkg.engines?.node || '>=22.0.0',
    externalDependenciesCount: deps.length + devDeps.length,
    checkedPublicFilesCount: publicFiles.length,
    missingSri,
    mixedContentHits,
    checks
  };
}

if (require.main === module) {
  const report = runPhase1Audit();
  console.log('\n=== HTB Land Phase 1 Update, Dependency, SRI & Mixed-Content Audit ===');
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    console.error('\n[FAIL] Phase 1 dependency/update/SRI audit failed.');
    process.exit(1);
  }
  console.log('\n[PASS] Phase 1 audit passed (0 external dependencies, Node LTS compliant, SRI & Mixed Content clean).\n');
}

module.exports = { runPhase1Audit };
