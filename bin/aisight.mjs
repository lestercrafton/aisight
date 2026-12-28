#!/usr/bin/env node
/**
 * aisight CLI — zero-paywall SEO, AEO, GEO & AI-agent visibility auditor.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../src/version.mjs';
import { auditPage, checkAgentReadiness, checkRobotsOnly, scanSite } from '../src/scanner.mjs';
import { renderHtmlReport } from '../src/report-html.mjs';
import { renderMarkdownReport } from '../src/report-md.mjs';
import { renderSarifReport } from '../src/report-sarif.mjs';
import { diffScans, renderDiffMarkdown } from '../src/diff.mjs';
import { generateFixProject } from '../src/fix-project.mjs';
import { startMcpServer } from '../src/mcp-server.mjs';

const BIN_PATH = resolve(fileURLToPath(import.meta.url));

function parseFlags(args) {
  const positional = [];
  const flags = { header: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      let key;
      let val;
      if (eq >= 0) {
        key = a.slice(2, eq);
        val = a.slice(eq + 1);
      } else {
        key = a.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith('--')) {
          val = next;
          i++;
        } else {
          val = true;
        }
      }
      if (key === 'header') {
        if (typeof val === 'string') flags.header.push(val);
      } else {
        flags[key] = val;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function parseHeadersFlag(list = []) {
  const headers = {};
  for (const item of list) {
    const idx = item.indexOf(':');
    if (idx > 0) {
      headers[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
    }
  }
  return headers;
}

function colorScore(s) {
  if (s >= 90) return `\x1b[32m${s}\x1b[0m`;
  if (s >= 80) return `\x1b[92m${s}\x1b[0m`;
  if (s >= 60) return `\x1b[33m${s}\x1b[0m`;
  return `\x1b[31m${s}\x1b[0m`;
}

function printSummary(scan) {
  console.log('');
  console.log(`\x1b[1m\x1b[36maisight v${scan.version || VERSION}\x1b[0m — ${scan.target.host}`);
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

function checkThresholds(summary, flags) {
  let exitCode = 0;
  if (flags['fail-under'] !== undefined) {
    const min = Number(flags['fail-under']);
    if (Number.isFinite(min) && summary.overallScore < min) {
      console.error(`[aisight] FAIL: score ${summary.overallScore} is below --fail-under ${min}`);
      exitCode = 2;
    }
  }
  if (flags['max-critical'] !== undefined) {
    const maxC = Number(flags['max-critical']);
    const critCount = summary.issueCounts?.critical || 0;
    if (Number.isFinite(maxC) && critCount > maxC) {
      console.error(`[aisight] FAIL: ${critCount} critical issue(s) exceeds --max-critical ${maxC}`);
      exitCode = 2;
    }
  }
  return exitCode;
}

function printHelp() {
  console.log(`aisight v${VERSION} — Zero-paywall SEO, AEO, GEO & AI-agent visibility auditor

Usage:
  aisight scan <url> [options]
  aisight page <url> [--format summary|json] [--fail-under <n>] [--header "K: V"]
  aisight robots <url> [--path /] [--json]
  aisight agent <url> [--json]
  aisight diff <before.json> <after.json>
  aisight fix-project <scan.json> --out <dir>
  aisight mcp

Options for scan:
  --max-pages <n>        Max internal pages to crawl (default 25)
  --concurrency <n>      Parallel HTTP fetches (default 6)
  --browser-pages <n>    Pages to compare in headless Chrome (default 2)
  --no-browser           Skip headless Chrome rendering comparison
  --timeout <ms>         Per-request timeout in ms (default 15000)
  --header "Key: Value"  Custom request header (repeatable, e.g. for staging)
  --out <dir>            Write scan.json, report.html, report.md, report.sarif
  --format <fmt>         stdout format: summary | json | md | html | sarif
  --json                 Alias for --format json
  --fail-under <0-100>   Exit with code 2 if overall score is below threshold
  --max-critical <n>     Exit with code 2 if critical issue count exceeds n
  --allow-local          Allow scanning localhost / private network targets
  -v, --version          Print version and exit
`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
    printHelp();
    process.exit(0);
  }
  if (cmd === '-v' || cmd === '--version' || cmd === 'version') {
    console.log(VERSION);
    process.exit(0);
  }

  const { positional, flags } = parseFlags(rest);
  const extraHeaders = parseHeadersFlag(flags.header);
  const format = flags.json ? 'json' : String(flags.format || 'summary').toLowerCase();

  if (cmd === 'scan') {
    const targetUrl = positional[0];
    if (!targetUrl) {
      console.error('Error: missing <url>');
      process.exit(1);
    }
    const maxPages = Number(flags['max-pages'] || 25);
    const concurrency = Number(flags.concurrency || 6);
    const browserPages = Number(flags['browser-pages'] || 2);
    const timeoutMs = Number(flags.timeout || 15000);
    const useBrowser = !flags['no-browser'];
    const outDir = flags.out ? resolve(String(flags.out)) : null;

    const scan = await scanSite(targetUrl, {
      maxPages,
      concurrency,
      browserPages,
      timeoutMs,
      useBrowser,
      extraHeaders,
      allowPrivateNetwork: flags['allow-local'] ? true : undefined,
      onProgress: (msg) => process.stderr.write(`[aisight] ${msg}\n`),
    });

    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'scan.json'), JSON.stringify(scan, null, 2));
      writeFileSync(join(outDir, 'report.html'), renderHtmlReport(scan));
      writeFileSync(join(outDir, 'report.md'), renderMarkdownReport(scan));
      writeFileSync(join(outDir, 'report.sarif'), JSON.stringify(renderSarifReport(scan), null, 2));
      process.stderr.write(`[aisight] Wrote scan.json, report.html, report.md, report.sarif -> ${outDir}\n`);
    }

    if (format === 'json') {
      console.log(JSON.stringify(scan, null, 2));
    } else if (format === 'md' || format === 'markdown') {
      console.log(renderMarkdownReport(scan));
    } else if (format === 'html') {
      console.log(renderHtmlReport(scan));
    } else if (format === 'sarif') {
      console.log(JSON.stringify(renderSarifReport(scan), null, 2));
    } else {
      printSummary(scan);
    }

    const code = checkThresholds(scan.summary, flags);
    if (code !== 0) process.exit(code);
    return;
  }

  if (cmd === 'page') {
    const targetUrl = positional[0];
    if (!targetUrl) {
      console.error('Error: missing <url>');
      process.exit(1);
    }
    const res = await auditPage(targetUrl, {
      timeoutMs: Number(flags.timeout || 12000),
      extraHeaders,
      allowPrivateNetwork: flags['allow-local'] ? true : undefined,
    });
    if (format === 'json') {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`\x1b[1m\x1b[36maisight page\x1b[0m — ${res.url}`);
      console.log(`Score: ${colorScore(res.summary.overallScore)}/100 (Grade ${res.summary.grade}, ${res.summary.band}) | Status: ${res.status} | Time: ${res.durationMs}ms`);
      if (res.metrics) {
        console.log(`Title (${res.metrics.titleLength}): ${res.metrics.title}`);
        console.log(`Words: ${res.metrics.wordCount} | H1s: ${res.metrics.h1Count} | TTFB: ${res.metrics.ttfbMs}ms | Schema: ${res.metrics.schemaTypes.join(', ') || 'none'}`);
      }
      console.log(`\nIssues (${res.issues.length}):`);
      for (const [idx, i] of res.issues.entries()) {
        console.log(`  #${idx + 1} [${i.severity.toUpperCase()}] ${i.title}`);
      }
    }
    const code = checkThresholds(res.summary, flags);
    if (code !== 0) process.exit(code);
    return;
  }

  if (cmd === 'agent') {
    const targetUrl = positional[0];
    if (!targetUrl) {
      console.error('Error: missing <url>');
      process.exit(1);
    }
    const res = await checkAgentReadiness(targetUrl, {
      timeoutMs: Number(flags.timeout || 10000),
      extraHeaders,
      allowPrivateNetwork: flags['allow-local'] ? true : undefined,
    });
    if (format === 'json') {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`\x1b[1m\x1b[36maisight agent\x1b[0m — ${res.target}`);
      console.log(`llms.txt: ${res.llmsTxt.valid ? `Valid (${res.llmsTxt.bytes} B, H1:${res.llmsTxt.hasH1}, >:${res.llmsTxt.hasBlockquote}, links:${res.llmsTxt.hasLinks})` : `Missing/Invalid (${res.llmsTxt.status}${res.llmsTxt.soft404 ? ' soft-404' : ''})`}`);
      if (res.llmsLinkChecks.length) {
        const ok = res.llmsLinkChecks.filter((l) => l.ok).length;
        console.log(`llms.txt links: ${ok}/${res.llmsLinkChecks.length} OK`);
      }
      console.log(`llms-full.txt: ${res.llmsFullTxt.ok ? `Valid (${res.llmsFullTxt.bytes} B)` : `HTTP ${res.llmsFullTxt.status}`}`);
      console.log(`Markdown negotiation: ${res.markdownNegotiation.supported ? `YES (${res.markdownNegotiation.markdownWords}w vs ${res.markdownNegotiation.htmlWords}w HTML, Vary: ${res.markdownNegotiation.varyHeader || 'none'})` : 'NO'}`);
      console.log(`MCP detected: ${res.mcpFound ? `YES (${res.mcpEndpoints.map((e) => e.path).join(', ')})` : 'NO'}`);
      console.log(`Blocked search/AI crawlers: ${res.robotsBlockedSearchAi.length ? res.robotsBlockedSearchAi.map((c) => c.name).join(', ') : 'none'}`);
      if (res.contentSignals.length) {
        console.log(`Content-Signal: ${res.contentSignals.map((s) => s.raw).join('; ')}`);
      }
    }
    return;
  }

  if (cmd === 'robots') {
    const targetUrl = positional[0];
    if (!targetUrl) {
      console.error('Error: missing <url>');
      process.exit(1);
    }
    const res = await checkRobotsOnly(targetUrl, String(flags.path || '/'), {
      timeoutMs: Number(flags.timeout || 10000),
      extraHeaders,
      allowPrivateNetwork: flags['allow-local'] ? true : undefined,
    });
    if (format === 'json') {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`robots.txt: ${res.robotsUrl} (found: ${res.found}, status: ${res.status}${res.soft404 ? ', soft-404 HTML!' : ''})`);
      console.log(`Sitemaps: ${res.sitemaps.join(', ') || 'none'}`);
      if (res.contentSignals?.length) {
        console.log(`Content-Signal: ${res.contentSignals.map((s) => s.raw).join('; ')}`);
      }
      console.log(`Blocked: ${res.blockedCount}/${res.crawlers.length}\n`);
      for (const c of res.crawlers) {
        console.log(`  ${c.allowed ? 'ALLOW' : 'BLOCK'}  ${c.name.padEnd(22)} (${c.purpose.padEnd(13)}) ${c.reason}`);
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
    console.log(format === 'json' ? JSON.stringify(d, null, 2) : renderDiffMarkdown(d));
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
