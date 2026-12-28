# aisight

Zero-paywall SEO, AEO, GEO, and AI-agent visibility auditor built with pure Node.js built-ins (no npm dependencies) + local headless Chrome.

## Why It Beats Why Won't AI
- **Zero paywalls / zero scan limits** — every issue ships with full evidence, affected URLs, fix steps, and code snippets.
- **8 weighted scoring categories** — Crawl & Render, Performance & Caching, Body Copy & Structure, Metadata & Social Cards, Structured Data, AI Citability, Agent Readiness, and Links/Security/Analytics.
- **23 Search & AI crawlers** evaluated with full RFC 9309 `robots.txt` precedence (longest match, `Allow` wins ties, `*` and `$` wildcards).
- **Live multi-crawler matrix** comparing Googlebot, Bingbot, OAI-SearchBot, GPTBot, ClaudeBot, PerplexityBot, CCBot, Chrome, `Accept: */*`, and `Accept: text/markdown`.
- **True headless Chrome DOM comparison** detecting SSR vs hybrid vs CSR-only rendering and JS-injected JSON-LD.
- **Soft-404 detection** catching HTML pages masquerading as 200 OK `/llms.txt`, `/robots.txt`, or `/sitemap.xml`.
- **Self-contained interactive HTML report**, Markdown report, `diff` command, `fix-project` generator, and built-in **stdio MCP server**.

## Usage
```bash
node bin/aisight.mjs scan https://example.com --max-pages 30 --out ./out
node bin/aisight.mjs robots https://example.com
node bin/aisight.mjs diff before/scan.json after/scan.json
node bin/aisight.mjs fix-project ./out/scan.json --out ./fix-example
node bin/aisight.mjs mcp
```

## Tests
```bash
npm test
```
