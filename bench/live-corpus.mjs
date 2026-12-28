#!/usr/bin/env node
/**
 * Real-world live corpus benchmark for aisight.
 * Evaluates a diverse panel of public sites, saves JSON, and writes bench/BENCHMARK.md.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scanSite } from '../src/scanner.mjs';
import { VERSION } from '../src/version.mjs';

const RESULTS_DIR = resolve('bench/results');
mkdirSync(RESULTS_DIR, { recursive: true });

const DEFAULT_SITES = [
  'https://aplaceforagents.com',
  'https://ovanova.co',
  'https://whywontai.com',
  'https://developers.cloudflare.com',
  'https://docs.stripe.com',
  'https://vercel.com',
  'https://modelcontextprotocol.io',
  'https://llmstxt.org',
  'https://nodejs.org',
  'https://example.com',
];

const extraSites = process.argv.slice(2).filter((s) => /^https?:\/\//i.test(s));
const SITES = [...new Set([...extraSites, ...DEFAULT_SITES])];

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  const results = [];
  let crashes = 0;

  for (const url of SITES) {
    process.stderr.write(`[bench:live] Scanning ${url}...\n`);
    const start = performance.now();
    try {
      const scan = await scanSite(url, {
        maxPages: 6,
        concurrency: 4,
        useBrowser: true,
        browserPages: 1,
        timeoutMs: 12000,
      });
      const elapsedMs = Math.round(performance.now() - start);
      results.push({
        url,
        host: scan.target.host,
        ok: true,
        score: scan.summary.overallScore,
        grade: scan.summary.grade,
        band: scan.summary.band,
        wafBlocked: scan.summary.wafBlocked,
        renderingMode: scan.summary.renderingMode,
        platform: scan.platform,
        pagesCrawled: scan.summary.pagesCrawled,
        issues: scan.summary.totalIssues,
        critical: scan.summary.issueCounts.critical,
        high: scan.summary.issueCounts.high,
        llmsTxt: scan.agentReadiness.llmsTxt.valid
          ? 'OK'
          : scan.agentReadiness.llmsTxt.soft404
            ? 'soft-404'
            : 'missing',
        markdown: scan.agentReadiness.markdownNegotiation ? 'yes' : 'no',
        mcp: scan.agentReadiness.mcpFound ? 'yes' : 'no',
        durationMs: elapsedMs,
      });
    } catch (err) {
      crashes++;
      results.push({
        url,
        host: url,
        ok: false,
        error: err?.message || String(err),
        durationMs: Math.round(performance.now() - start),
      });
    }
  }

  const durations = results.filter((r) => r.ok).map((r) => r.durationMs);
  const p50 = percentile(durations, 50);
  const p95 = percentile(durations, 95);

  const liveSummary = {
    version: VERSION,
    generatedAt: new Date().toISOString(),
    sitesTested: results.length,
    crashes,
    p50Ms: p50,
    p95Ms: p95,
    results,
  };
  writeFileSync(join(RESULTS_DIR, 'live-corpus.json'), JSON.stringify(liveSummary, null, 2));

  // Combine with ground-truth results if available
  const gtPath = join(RESULTS_DIR, 'ground-truth.json');
  const gt = existsSync(gtPath) ? JSON.parse(readFileSync(gtPath, 'utf8')) : null;

  const lines = [
    `# aisight v${VERSION} Benchmark Scorecard`,
    '',
    `Generated: \`${liveSummary.generatedAt}\` | Zero npm dependencies | Pure Node.js ESM + Headless Chrome`,
    '',
  ];

  if (gt) {
    lines.push(
      '## 1. Deterministic Ground-Truth Suite (12 Archetypes)',
      '',
      `- **Precision:** ${(gt.precision * 100).toFixed(1)}% (${gt.tp} TP / ${gt.fp} FP)`,
      `- **Recall:** ${(gt.recall * 100).toFixed(1)}% (${gt.tp} TP / ${gt.fn} FN)`,
      `- **F1 Score:** ${(gt.f1 * 100).toFixed(1)}%`,
      `- **Calibration Accuracy:** ${gt.calibratedCount}/${gt.archetypes} (${(gt.calibrationAccuracy * 100).toFixed(1)}%)`,
      `- **Total Runtime:** ${gt.totalMs}ms (includes live headless Chrome CSR-SPA rendering)`,
      '',
      '| Archetype | Score | Mode | TP/FN/FP | Calibrated | Time |',
      '| --- | ---: | --- | :---: | :---: | ---: |'
    );
    for (const r of gt.rows) {
      const scoreTxt = r.score !== null ? `${r.score} (${r.grade})` : '—';
      lines.push(
        `| \`${r.name}\` | ${scoreTxt} | \`${r.renderingMode || 'security'}\` | ${r.tp}/${r.fn}/${r.fp} | ${r.calibrated ? 'PASS' : 'FAIL'} | ${r.elapsedMs}ms |`
      );
    }
    lines.push('');
  }

  lines.push(
    '## 2. Real-World Live Corpus',
    '',
    `- **Sites Tested:** ${results.length}`,
    `- **Crashes:** ${crashes}`,
    `- **Duration p50:** ${(p50 / 1000).toFixed(1)}s | **p95:** ${(p95 / 1000).toFixed(1)}s`,
    '',
    '| Site | Score | Band | Mode | Platform | llms.txt | MD | MCP | Issues | Time |',
    '| --- | ---: | --- | --- | --- | :---: | :---: | :---: | ---: | ---: |'
  );
  for (const r of results) {
    if (!r.ok) {
      lines.push(`| ${r.url} | ERR | crash | — | — | — | — | — | — | ${(r.durationMs / 1000).toFixed(1)}s |`);
      continue;
    }
    const plat = (r.platform || []).slice(0, 2).join(', ') || 'Unknown';
    lines.push(
      `| \`${r.host}\` | **${r.score}** (${r.grade}) | \`${r.band}\` | \`${r.renderingMode}\` | ${plat} | ${r.llmsTxt} | ${r.markdown} | ${r.mcp} | ${r.issues} | ${(r.durationMs / 1000).toFixed(1)}s |`
    );
  }
  lines.push('');

  writeFileSync(resolve('bench/BENCHMARK.md'), lines.join('\n'));
  console.log(lines.join('\n'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
