# Changelog

All notable changes to `aisight` are documented in this file.

## [1.1.0] — 2026-12-28

### Added
- **SSRF protection & bounded streaming reads** in `src/http.mjs` (blocks loopback, RFC 1918 private networks, link-local/cloud metadata IPs, mapped IPv6, and public→private redirects; streams response bodies with hard byte caps).
- **Pure Web-API scanner core** (`src/scanner-core.mjs`) running identically in Node.js 20+ and Cloudflare Workers.
- **28 Search & AI crawlers** (+ `GoogleOther`, `MistralAI-User`, `Meta-ExternalFetcher`, `cohere-ai`, `AI2Bot`), RFC 9309 percent-encoding normalization, and `Content-Signal` parsing.
- **10 new high-impact checks**: `noindex-detected` (meta + `X-Robots-Tag`), `ai-optout-directives`, `robots-blocks-inner-pages`, `canonical-mismatch` (relative, HTTP-on-HTTPS, canonical farms), `canonical-og-url-mismatch`, `redirect-chain`, `schema-missing-required-fields`, `llms-txt-broken-links`, `markdown-negotiation-thin`, and `sitemap-non-canonical-urls`.
- **CLI upgrades**: `-v/--version`, `page`, `agent`, `--browser-pages`, `--timeout`, repeatable `--header`, `--format summary|json|md|html|sarif`, `--fail-under`, `--max-critical`, `--allow-local`.
- **SARIF 2.1.0 report generator** (`src/report-sarif.mjs`) + **interactive HTML report upgrades** (search box, copy buttons, JSON/Markdown download, `@media print` PDF styling).
- **MCP server v1.1**: `protocolVersion` negotiation (`2025-03-26`), `ping`, full tool `annotations`, compact LLM-friendly `scan_site` summaries, `audit_page`, and `check_agent_readiness`.
- **Programmatic ESM API** (`src/index.mjs` + `package.json` `exports` map).
- **12-archetype deterministic ground-truth benchmark** (`npm run bench`) and **real-world live corpus benchmark** (`npm run bench:live`).
- **Cloudflare Worker** hosting a dogfooded landing page, `/api/audit`, and Streamable HTTP remote MCP server at `/mcp`.
- **GitHub Action** (`action.yml`), **CI workflow** (`.github/workflows/ci.yml`), **`SKILL.md`**, and **`server.json`** (MCP Registry schema `2025-12-11`, npm `mcpName` ownership marker).

### Fixed
- npm 11 publish warning: `bin.aisight` now uses the canonical path `bin/aisight.mjs` (no leading `./`) so the CLI command is preserved in the published manifest.
- HTML parser now strips comments, `<script>`, `<style>`, `<template>`, and `<noscript>` before extracting headings/links/images, and scopes `<title>` to `<head>` (prevents inline SVG `<title>` and hydration JSON false positives).
- Unicode & CJK word counting (`\p{L}\p{N}` + Han/Hiragana/Katakana) and multi-currency (`$`, `€`, `£`, `¥`) price detection.
- Strict RFC 9309 `User-agent` token matching (eliminates false substring matches like `User-agent: bot` matching `ClaudeBot`).
- Canonical origin adoption when apex redirects to `www` (or vice versa).
- `og:image` checks now fall back from `HEAD` to `GET` on `405`/`403`/`0`.
- `diff.mjs` safely handles `null` unmeasured category scores and shows affected-URL count deltas.
- Cross-platform headless Chrome discovery (`CHROME_PATH`, macOS, Linux, Windows, `PATH`) with `--virtual-time-budget=5000` hydration wait.

## [1.0.0] — 2026-12-28
- Initial release: zero-dependency CLI, 8-category auditor, 23 crawlers, live multi-crawler matrix, headless Chrome comparison, interactive HTML/Markdown reports, `diff`, `fix-project`, and stdio MCP server.
