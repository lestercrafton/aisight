/**
 * Generates a standalone remediation project from an aisight scan.json.
 */

import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderHtmlReport } from './report-html.mjs';
import { renderMarkdownReport } from './report-md.mjs';

export function generateFixProject(scan, outDir, aisightBinPath = 'aisight') {
  const root = resolve(outDir);
  mkdirSync(join(root, 'scan'), { recursive: true });
  mkdirSync(join(root, 'fixes'), { recursive: true });

  // Copy/save scan artifacts
  writeFileSync(join(root, 'scan', 'scan.json'), JSON.stringify(scan, null, 2));
  writeFileSync(join(root, 'scan', 'report.html'), renderHtmlReport(scan));
  writeFileSync(join(root, 'scan', 'report.md'), renderMarkdownReport(scan));

  const today = new Date().toISOString().slice(0, 10);
  const origin = scan.target.origin;

  // TASKS.json
  const tasks = scan.issues.map((issue, idx) => ({
    order: idx + 1,
    id: issue.id,
    status: 'todo',
    severity: issue.severity,
    category: issue.category,
    title: issue.title,
    summary: issue.summary,
    affectedUrls: issue.affectedUrls,
    effort: issue.effort,
    impact: issue.impact,
    fixSteps: issue.fixSteps,
  }));
  writeFileSync(join(root, 'TASKS.json'), JSON.stringify({
    target: scan.target.host,
    origin,
    baselineScore: scan.summary.overallScore,
    baselineGrade: scan.summary.grade,
    generatedAt: new Date().toISOString(),
    tasks,
  }, null, 2));

  // fixes/sitemap.xml (from crawled 200 OK HTML pages + existing sitemap sample)
  const smUrls = [...new Set([
    ...scan.pages.filter((p) => p.ok && p.isHtml).map((p) => p.url),
    ...(scan.sitemap?.sampleUrls || []),
  ])];
  const sitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...smUrls.map((u) => `  <url>\n    <loc>${u.replace(/&/g, '&amp;')}</loc>\n    <lastmod>${today}</lastmod>\n  </url>`),
    '</urlset>',
    '',
  ].join('\n');
  writeFileSync(join(root, 'fixes', 'sitemap.xml'), sitemapXml);

  // fixes/robots.txt
  const robotsTxt = [
    'User-agent: *',
    'Allow: /',
    '',
    '# Search & AI Retrieval Crawlers',
    'User-agent: Googlebot',
    'Allow: /',
    'User-agent: Bingbot',
    'Allow: /',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'User-agent: ChatGPT-User',
    'Allow: /',
    'User-agent: Claude-SearchBot',
    'Allow: /',
    'User-agent: PerplexityBot',
    'Allow: /',
    'User-agent: GPTBot',
    'Allow: /',
    'User-agent: ClaudeBot',
    'Allow: /',
    'User-agent: Google-Extended',
    'Allow: /',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
  writeFileSync(join(root, 'fixes', 'robots.txt'), robotsTxt);

  // fixes/llms.txt
  const home = scan.pages.find((p) => p.ok && p.isHtml) || { title: scan.target.host, metaDescription: '' };
  const llmsLines = [
    `# ${home.title || scan.target.host}`,
    '',
    `> ${home.metaDescription || `Official website for ${scan.target.host}.`}`,
    '',
    '## Key Pages',
    ...scan.pages
      .filter((p) => p.ok && p.isHtml)
      .slice(0, 20)
      .map((p) => `- [${p.title || p.url}](${p.url})${p.metaDescription ? `: ${p.metaDescription}` : ''}`),
    '',
    `Last updated: ${today}`,
    '',
  ];
  writeFileSync(join(root, 'fixes', 'llms.txt'), llmsLines.join('\n'));

  // fixes/jsonld-templates.json
  const jsonLdTemplates = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${origin}/#organization`,
        name: home.title || scan.target.host,
        url: `${origin}/`,
        sameAs: [],
      },
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        url: `${origin}/`,
        name: home.title || scan.target.host,
        publisher: { '@id': `${origin}/#organization` },
      },
    ],
  };
  writeFileSync(join(root, 'fixes', 'jsonld-templates.json'), JSON.stringify(jsonLdTemplates, null, 2));

  // fixes/meta-patches.json
  const metaPatches = scan.pages
    .filter((p) => p.ok && p.isHtml)
    .map((p) => ({
      url: p.url,
      currentTitle: p.title,
      currentTitleLength: p.titleLength,
      currentDescription: p.metaDescription,
      currentDescriptionLength: p.metaDescriptionLength,
      canonical: p.canonical || p.url,
      ogComplete: p.ogComplete,
      twitterCard: p.twitterCard || null,
      needsTitleFix: !p.title || p.titleLength < 15 || p.titleLength > 70,
      needsDescriptionFix: !p.metaDescription || p.metaDescriptionLength < 70 || p.metaDescriptionLength > 170,
    }));
  writeFileSync(join(root, 'fixes', 'meta-patches.json'), JSON.stringify(metaPatches, null, 2));

  // fixes/security-headers.txt
  const secHeaders = [
    'Strict-Transport-Security: max-age=31536000; includeSubDomains',
    'X-Content-Type-Options: nosniff',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'Permissions-Policy: camera=(), microphone=(), geolocation=()',
    '',
  ].join('\n');
  writeFileSync(join(root, 'fixes', 'security-headers.txt'), secHeaders);

  // PLAN.md
  const planLines = [
    `# Remediation Plan: ${scan.target.host}`,
    '',
    `- **Baseline Score:** ${scan.summary.overallScore}/100 (Grade ${scan.summary.grade}, \`${scan.summary.band}\`)`,
    `- **Detected Platform:** ${scan.platform.join(', ') || 'Unknown'}`,
    `- **Total Issues:** ${scan.issues.length}`,
    '',
    '## Ordered Fix Checklist',
    '',
  ];
  scan.issues.forEach((i, idx) => {
    planLines.push(`### ${idx + 1}. [${i.severity.toUpperCase()}] ${i.title} (\`${i.id}\`)`);
    planLines.push(`- **Category:** ${i.category} | **Effort:** ${i.effort} | **Impact:** ${i.impact}`);
    planLines.push(`- **Summary:** ${i.summary}`);
    if (i.affectedUrls.length) {
      planLines.push(`- **URLs:** ${i.affectedUrls.slice(0, 6).map((u) => `\`${u}\``).join(', ')}`);
    }
    for (const s of i.fixSteps) planLines.push(`  - [ ] ${s}`);
    planLines.push('');
  });
  writeFileSync(join(root, 'PLAN.md'), planLines.join('\n'));

  // README.md
  const readme = [
    `# Fix Project: ${scan.target.host}`,
    '',
    `Generated by **aisight** on ${today} from baseline score **${scan.summary.overallScore}/100 (${scan.summary.grade})**.`,
    '',
    '## Files',
    '- `scan/report.html` — Interactive audit dashboard (open in browser)',
    '- `scan/report.md` — Full Markdown report',
    '- `scan/scan.json` — Raw machine-readable scan output',
    '- `PLAN.md` — Prioritized remediation checklist',
    '- `TASKS.json` — Structured issue tracker (all issues)',
    '- `fixes/` — Starter config, sitemap, robots, llms.txt, JSON-LD, meta, and headers',
    '- `verify.sh` — Re-scans the live site and diffs against `scan/scan.json`',
    '',
    '## Verify Fixes',
    '```bash',
    './verify.sh',
    '```',
    '',
  ].join('\n');
  writeFileSync(join(root, 'README.md'), readme);

  // verify.sh
  const verifySh = `#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$ROOT/scan/after"
node "${aisightBinPath}" scan "${origin}" --max-pages 30 --out "$ROOT/scan/after"
node "${aisightBinPath}" diff "$ROOT/scan/scan.json" "$ROOT/scan/after/scan.json"
`;
  const verifyPath = join(root, 'verify.sh');
  writeFileSync(verifyPath, verifySh);
  chmodSync(verifyPath, 0o755);

  return { root, issueCount: scan.issues.length };
}
