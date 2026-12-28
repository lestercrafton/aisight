---
name: aisight
description: Audit any website's SEO, AEO, GEO, and AI-agent visibility with zero paywalls using aisight. Checks 8 weighted categories, 28 search & AI crawlers (RFC 9309 robots.txt + Content-Signal), live multi-crawler matrix, headless Chrome SSR vs CSR diff, llms.txt link health, Markdown negotiation parity, and MCP discovery. Use when asked why ChatGPT, Claude, Perplexity, or Google cannot crawl, index, or cite a site.
---

# aisight — Zero-Paywall AI Visibility Auditor

Audit any public website's readiness for search engines (Google, Bing) and AI assistants (ChatGPT, Claude, Perplexity) with zero npm dependencies, zero API keys, zero accounts, and zero scan limits.

## Quick Commands (Direct from GitHub — no npm account needed)

```bash
# Full 8-category audit with HTML, Markdown, JSON, and SARIF reports
npx -y github:lestercrafton/aisight scan https://example.com --max-pages 30 --out ./aisight-out

# Or install locally once
curl -fsSL https://raw.githubusercontent.com/lestercrafton/aisight/main/install.sh | sh

# Fast single-page audit
npx -y github:lestercrafton/aisight page https://example.com/pricing

# Check robots.txt across 28 search & AI crawlers (RFC 9309 + Content-Signal)
npx -y github:lestercrafton/aisight robots https://example.com

# Check llms.txt (+ link health), Markdown negotiation parity & MCP discovery
npx -y github:lestercrafton/aisight agent https://example.com

# Diff before vs after scans
npx -y github:lestercrafton/aisight diff before/scan.json after/scan.json

# Generate a standalone remediation workspace with starter configs & verify.sh
npx -y github:lestercrafton/aisight fix-project ./aisight-out/scan.json --out ./fix-site

# CI quality gate (exits with code 2 on violation)
npx -y github:lestercrafton/aisight scan https://example.com --fail-under 85 --max-critical 0
```

## MCP Server Mode

- **Remote Streamable HTTP (no install, no auth):** `https://aisight.aisight-cli.workers.dev/mcp`
- **Local stdio (full crawl + headless Chrome):** `npx -y github:lestercrafton/aisight mcp`
- **Tools:** `scan_site` (compact LLM summary by default), `audit_page`, `check_robots`, `check_agent_readiness`, `diff_scans` (stdio)
- All tools are read-only and idempotent (`readOnlyHint: true`, `idempotentHint: true`).

## Interpreting Results

- **90–100 (`excellent`):** Ready for search and AI citations.
- **80–89 (`good`):** Solid baseline with minor metadata, schema, or citability gaps.
- **60–79 (`needs_work`):** Meaningful crawl, rendering, or content defects hurting AI visibility.
- **`blocked` (capped ≤35, Grade F):** WAF/anti-bot challenge blocked HTML; HTML-dependent categories are honestly marked `N/A (not measured)` rather than guessed.
- **`unreachable` (capped ≤20, Grade F):** Target could not be reached over HTTP/HTTPS.
