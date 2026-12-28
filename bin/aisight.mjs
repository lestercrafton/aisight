#!/usr/bin/env node
/**
 * aisight CLI — zero-paywall SEO, AEO, GEO & AI-agent visibility auditor.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRobotsOnly, scanSite } from '../src/scanner.mjs';
import { renderHtmlReport } from '../src/report-html.mjs';
import { renderMarkdownReport } from '../src/report-md.mjs';
import { diffScans, renderDiffMarkdown } from '../src/diff.mjs';
import { generateFixProject } from '../src/fix-project.mjs';
import { startMcpServer } from '../src/mcp-server.mjs';

const BIN_PATH = resolve(fileURLToPath(import.meta.url));

function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function colorScore(s) {
  if (s >= 90) return `\x1b[32m${s}\x1b[0m`;
  if (s >= 80) return `\x1b[92m${s}\x1b[0m`;
  if (s >= 60) return `\x1b[33m${s}\x1b[0m`;
  return `\x1b[31m${s}\x1b[0m`;
}

function printSummary(scan) {
  console.log('');
  console.log(`\x1b[1m\x1b[36maisight\x1b[0m — ${scan.target.host}`);
  console.log(`Overall Score: ${colorScore(scan.summary.overallScore)}/100 (Grade ${scan.summary.grade}, ${scan.summary.band})`);
  console.log(`Rendering: ${scan.summary.renderingMode} | Platform: ${scan.platform.join(', ') || 'Unknown'} | Pages: ${scan.summary.pagesCrawled} | Time: ${scan.durationMs}ms`);
  console.log('');
  console.log('Categories:');
  for (const cat of Object.values(scan.categories)) {
    if (cat.score === null || cat.measured === false) {
      console.log(`  ${cat.label.padEnd(28)} ${'N/A'.padStart(3)} ${'N/A'.padEnd(3)} ${'░'.repeat(20)} (not measured)`);
      continue;
    }
    const barLen = Math.round(cat.score / 5);
    const bar = '█'.repeat(barLen) + '░'.repeat(20 - barLen);
    console.log(`  ${cat.label.padEnd(28)} ${colorScore(cat.score).padStart(12)} ${cat.grade.padEnd(3)} ${bar} (${cat.issueCount} issues)`);
  }
  console.log('');
  console.log(`Issues (${scan.issues.length} total — critical:${scan.summary.issueCounts.critical} high:${scan.summary.issueCounts.high} medium:${scan.summary.issueCounts.medium} low:${scan.summary.issueCounts.low} info:${scan.summary.issueCounts.info}):`);
  for (const [idx, i] of scan.issues.slice(0, 20).entries()) {
    console.log(`  #${idx + 1} [${i.severity.toUpperCase()}] ${i.title}`);
  }
  if (scan.issues.length > 20) {
    console.log(`  ...and ${scan.issues.length - 20} more (see report.html / report.md)`);
  }
  console.log('');
}

function printHelp() {
  console.log(`aisight — Zero-paywall SEO, AEO, GEO & AI-agent visibility auditor

Usage:
  aisight scan <url> [--max-pages 25] [--concurrency 6] [--out <dir>] [--no-browser]
  aisight robots <url> [--path /]
  aisight diff <before.json> <after.json>
  aisight fix-project <scan.json> --out <dir>
  aisight mcp
`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
    printHelp();
    process.exit(0);
  }

  const { positional, flags } = parseFlags(rest);

  if (cmd === 'scan') {
    const targetUrl = positional[0];
    if (!targetUrl) {
      console.error('Error: missing <url>');
      process.exit(1);
    }
    const maxPages = Number(flags['max-pages'] || 25);
    const concurrency = Number(flags.concurrency || 6);
    const useBrowser = !flags['no-browser'];
    const outDir = flags.out ? resolve(String(flags.out)) : null;

    const scan = await scanSite(targetUrl, {
      maxPages,
      concurrency,
      useBrowser,
      onProgress: (msg) => process.stderr.write(`[aisight] ${msg}\n`),
    });

    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'scan.json'), JSON.stringify(scan, null, 2));
      writeFileSync(join(outDir, 'report.html'), renderHtmlReport(scan));
      writeFileSync(join(outDir, 'report.md'), renderMarkdownReport(scan));
      process.stderr.write(`[aisight] Wrote scan.json, report.html, report.md -> ${outDir}\n`);
    }

    if (flags.json) {
      console.log(JSON.stringify(scan, null, 2));
    } else {
      printSummary(scan);
    }
    return;
  }

  if (cmd === 'robots') {
    const targetUrl = positional[0];
    if (!targetUrl) {
      console.error('Error: missing <url>');
      process.exit(1);
    }
    const res = await checkRobotsOnly(targetUrl, String(flags.path || '/'));
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`robots.txt: ${res.robotsUrl} (found: ${res.found}, status: ${res.status}${res.soft404 ? ', soft-404 HTML!' : ''})`);
      console.log(`Sitemaps: ${res.sitemaps.join(', ') || 'none'}`);
      console.log(`Blocked: ${res.blockedCount}/${res.crawlers.length}\n`);
      for (const c of res.crawlers) {
        console.log(`  ${c.allowed ? 'ALLOW' : 'BLOCK'}  ${c.name.padEnd(20)} (${c.purpose.padEnd(13)}) ${c.reason}`);
      }
    }
    return;
  }

  if (cmd === 'diff') {
    const [bPath, aPath] = positional;
    if (!bPath || !aPath) {
      console.error('Error: usage: aisight diff <before.json> <after.json>');
      process.exit(1);
    }
    const before = JSON.parse(readFileSync(resolve(bPath), 'utf8'));
    const after = JSON.parse(readFileSync(resolve(aPath), 'utf8'));
    const d = diffScans(before, after);
    console.log(renderDiffMarkdown(d));
    return;
  }

  if (cmd === 'fix-project') {
    const scanPath = positional[0];
    const outDir = flags.out;
    if (!scanPath || !outDir) {
      console.error('Error: usage: aisight fix-project <scan.json> --out <dir>');
      process.exit(1);
    }
    const scan = JSON.parse(readFileSync(resolve(scanPath), 'utf8'));
    const res = generateFixProject(scan, String(outDir), BIN_PATH);
    console.log(`Created fix project at ${res.root} (${res.issueCount} issues mapped)`);
    return;
  }

  if (cmd === 'mcp') {
    startMcpServer();
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error('[aisight] Fatal error:', err?.message || err);
  process.exit(1);
});
