# aisight

[![CI](https://github.com/lestercrafton/aisight/actions/workflows/ci.yml/badge.svg)](https://github.com/lestercrafton/aisight/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-22c55e.svg)](package.json)
[![Self-Audit](https://img.shields.io/badge/aisight%20self--audit-100%2F100%20A%2B-22c55e.svg)](https://aisight.aisight-cli.workers.dev)

**Zero-paywall SEO, AEO, GEO, and AI-agent visibility auditor.** Pure Node.js ESM (`0` npm dependencies) + local headless Chrome DOM comparison + built-in stdio & remote MCP servers + GitHub Action.

- **Live tester & docs:** https://aisight.aisight-cli.workers.dev
- **Remote MCP endpoint (Streamable HTTP, read-only, no auth):** `https://aisight.aisight-cli.workers.dev/mcp`
- **Benchmarks:** [bench/BENCHMARK.md](bench/BENCHMARK.md) (`100.0%` precision, `100.0%` recall, `12/12` calibrated)

---

## Why `aisight`?

- **Zero paywalls, zero API keys, zero scan caps** — every issue ships with full evidence, affected URLs, fix steps, and copy-paste snippets.
- **8 weighted scoring categories** — Crawl & Render, Performance & Caching, Body Copy & Structure, Metadata & Social Cards, Structured Data, AI Citability, Agent Readiness, and Links/Security/Analytics.
- **Honest unmeasured scoring** — WAF-challenged sites (`cf-mitigated: challenge`) mark HTML-dependent categories `N/A`, cap score `≤35 (F, blocked)`, and unreachable sites cap `≤20 (F, unreachable)` instead of inventing bogus grades.
- **28 Search & AI crawlers** — strict RFC 9309 `robots.txt` token matching (no false substring matches), percent-encoding normalization, inner-page blocking detection, and `Content-Signal` parsing.
- **Live multi-crawler matrix** — compares `Googlebot`, `Bingbot`, `OAI-SearchBot`, `GPTBot`, `ClaudeBot`, `PerplexityBot`, `CCBot`, Chrome, `Accept: */*`, and `Accept: text/markdown`.
- **Headless Chrome SSR vs. CSR parity** — detects CSR-only SPAs and JS-injected JSON-LD across multiple routes using `--virtual-time-budget=5000`.
- **Hardened parser & SSRF protection** — isolates comments, `<script>`, `<style>`, `<template>`, and SVG `<title>`, counts Unicode/CJK words accurately, parses `$`, `€`, `£`, `¥` prices, blocks loopback/private/metadata IPs & redirects, and streams bounded response bodies.
- **Agent & CI native** — checks `llms.txt` link health, Markdown negotiation parity, `noindex`/`X-Robots-Tag`, canonical farms, Schema.org required fields, outputs **interactive HTML (search, copy, JSON/MD export, print PDF)**, **Markdown**, **JSON**, and **SARIF 2.1.0**.

---

## Quickstart (Zero npm Registry Required)

```bash
# Run directly from GitHub with zero installation
npx -y github:lestercrafton/aisight scan https://example.com --max-pages 30 --out ./out

# Or install the CLI locally into ~/.local/bin/aisight
curl -fsSL https://raw.githubusercontent.com/lestercrafton/aisight/main/install.sh | sh

# Fast single-page SEO/AEO/GEO audit
aisight page https://example.com/pricing

# Check robots.txt across 28 search & AI crawlers (RFC 9309 + Content-Signal)
aisight robots https://example.com

# Check llms.txt (+ link health), Markdown parity, and MCP discovery
aisight agent https://example.com

# Diff before vs after (score deltas + URL count deltas)
aisight diff before/scan.json after/scan.json

# Generate a standalone remediation project with starter configs + verify.sh
aisight fix-project ./out/scan.json --out ./fix-example

# CI quality gate (exits with code 2 on violation)
aisight scan https://example.com --fail-under 85 --max-critical 0 --format sarif
```

Custom staging headers:
```bash
aisight scan https://staging.example.com --header "Authorization: Bearer $TOKEN"
```

---

## Connect to AI Assistants (MCP)

All MCP tools declare `readOnlyHint: true`, `destructiveHint: false`, and `idempotentHint: true`.

### Remote Streamable HTTP (Zero Install)
```json
{
  "mcpServers": {
    "aisight": {
      "url": "https://aisight.aisight-cli.workers.dev/mcp"
    }
  }
}
```

### Local stdio (Full Crawl + Headless Chrome)
```json
{
  "mcpServers": {
    "aisight": {
      "command": "npx",
      "args": ["-y", "github:lestercrafton/aisight", "mcp"]
    }
  }
}
```

Exposed tools: `scan_site` (compact LLM-friendly summary by default), `audit_page`, `check_robots`, `check_agent_readiness`, and `diff_scans` (stdio).

### Agent Skill (`skills.sh`)
```bash
npx skills add lestercrafton/aisight
```

---

## GitHub Action

```yaml
- uses: lestercrafton/aisight@v1
  with:
    url: https://example.com
    fail-under: '85'
    max-critical: '0'
```

Outputs `score`, `grade`, `sarif-file`, and `html-file`.

---

## Verified Benchmarks

Full details & JSON artifacts live in [bench/BENCHMARK.md](bench/BENCHMARK.md).

### Deterministic Ground-Truth Suite (`npm run bench` — 12 Archetypes)
- **Precision:** `100.0%` (19 TP, 0 FP)
- **Recall:** `100.0%` (19 TP, 0 FN)
- **F1 Score:** `100.0%`
- **Calibration Accuracy:** `12 / 12` (`100.0%`)
- **Total Runtime:** `~1.4s` (including live headless Chrome CSR-SPA rendering)

### Real-World Live Corpus (`npm run bench:live` — 10 Public Sites, 0 Crashes, p50 `6.3s`)

| Site | Score | Band | Mode | Platform | `llms.txt` | MD | MCP |
| --- | ---: | --- | --- | --- | :---: | :---: | :---: |
| `aplaceforagents.com` | **99** (A+) | `excellent` | `ssr` | Cloudflare | OK | yes | yes |
| `modelcontextprotocol.io` | **95** (A+) | `excellent` | `ssr` | Cloudflare, Vercel | OK | yes | yes |
| `developers.cloudflare.com` | **94** (A) | `excellent` | `ssr` | Cloudflare, Astro | OK | yes | yes |
| `docs.stripe.com` | **92** (A) | `excellent` | `ssr` | nginx | OK | yes | yes |
| `vercel.com` | **92** (A) | `excellent` | `ssr` | Vercel, Next.js | OK | yes | no |
| `whywontai.com` | **91** (A) | `excellent` | `ssr` | Cloudflare | OK | yes | yes |
| `llmstxt.org` | **90** (A) | `excellent` | `ssr` | Cloudflare | OK | no | no |
| `nodejs.org` | **89** (A-) | `good` | `ssr` | Cloudflare, Vercel | OK | no | no |
| `example.com` | **75** (B) | `needs_work` | `csr_only` | Cloudflare | missing | no | no |
| `ovanova.co` | **35** (F) | `blocked` | `blocked` | Cloudflare | OK | no | no |

---

## Programmatic ESM API

```js
import { scanSite, auditPage, checkRobotsOnly, checkAgentReadiness, diffScans, renderSarifReport } from 'aisight';

const scan = await scanSite('https://example.com', { maxPages: 15 });
console.log(scan.summary.overallScore, scan.summary.grade, scan.issues.length);
```

Also exports `aisight/scanner-core` (pure Web APIs, zero `node:*` imports) for Cloudflare Workers and edge runtimes.

---

## Development & Tests

```bash
npm test         # 13 unit, integration, SSRF, CLI & stdio MCP tests
npm run bench    # 12-archetype ground-truth benchmark (asserts 100% P/R/calibration)
npm run bench:live
npm run pack:check
```

## License

MIT © 2026 [Lester Crafton](https://github.com/lestercrafton)
