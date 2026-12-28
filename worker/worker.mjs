/**
 * aisight Cloudflare Worker:
 *   - Dogfooded 100/100 (A+) SSR + Markdown-negotiated landing page (/, /docs, /benchmarks, /search)
 *   - /robots.txt (Content-Signal + 28 crawlers welcome), /sitemap.xml, /llms.txt, /llms-full.txt
 *   - /.well-known/mcp.json & /.well-known/agent-card.json
 *   - Rate-limited, SSRF-hardened GET /api/audit?url=...
 *   - Streamable HTTP MCP server at POST /mcp (with full tool annotations)
 */

import { VERSION } from '../src/version.mjs';
import { auditPage, checkAgentReadiness, checkRobotsOnly, scanSiteCore, summarizeScan } from '../src/scanner-core.mjs';
import { OG_IMAGE_B64, APPLE_ICON_B64, base64ToBytes } from './assets.mjs';

const UPDATED_DATE = '2026-12-28';
const GITHUB_URL = 'https://github.com/lestercrafton/aisight';

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const PUBLIC_CACHE = 'public, max-age=300, s-maxage=600, stale-while-revalidate=3600';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id',
};

const SUPPORTED_PROTOCOLS = new Set(['2025-03-26', '2024-11-05']);

// Simple per-isolate IP rate limiter (15 requests per 60s window for live audit/MCP calls)
const rateBuckets = new Map();
function checkRateLimit(ip, limit = 15, windowMs = 60_000) {
  const now = Date.now();
  const key = ip || 'unknown';
  let bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    if (rateBuckets.size > 500) {
      const firstKey = rateBuckets.keys().next().value;
      rateBuckets.delete(firstKey);
    }
    rateBuckets.set(key, bucket);
  }
  bucket.count++;
  const remaining = Math.max(0, limit - bucket.count);
  const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return { allowed: bucket.count <= limit, remaining, retryAfter };
}

const REMOTE_MCP_TOOLS = [
  {
    name: 'scan_site',
    description:
      'Run a lightweight zero-paywall aisight SEO, AEO, GEO, and AI-agent visibility audit (8 categories, 28 crawlers, live multi-crawler matrix, llms.txt + link health, MCP discovery).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public site URL or domain (e.g. example.com)' },
        max_pages: { type: 'integer', description: 'Max internal pages to crawl (1-4 on remote Worker, default 3)' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Lightweight Site AI Visibility Scan',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'audit_page',
    description: 'Fast single-URL SEO/AEO/GEO audit (1 HTML fetch + robots.txt + noindex/canonical/schema/citability checks).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Exact public page URL to audit' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Single-Page Audit',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'check_robots',
    description: 'Evaluate robots.txt against 28 search and AI crawlers (strict RFC 9309 + Content-Signal).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public site URL or domain' },
        path: { type: 'string', description: 'Optional path to evaluate (default /)' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Check AI Crawler Access (robots.txt)',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'check_agent_readiness',
    description: 'Check llms.txt (+ link health), llms-full.txt, Accept: text/markdown parity, MCP/agent-card discovery, and Content-Signal.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public site URL or domain' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Check AI Agent Readiness',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
];

function esc(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wantsMarkdown(request) {
  const accept = (request.headers.get('accept') || '').toLowerCase();
  if (!accept.includes('text/markdown')) return false;
  if (accept.includes('text/html') && accept.indexOf('text/html') < accept.indexOf('text/markdown')) {
    return false;
  }
  return true;
}

const SHARED_CSS = `
  :root { --bg:#0b1120; --surface:#111827; --surface2:#1f2937; --border:#273244; --text:#e5e7eb; --muted:#94a3b8; --accent:#38bdf8; --ok:#22c55e; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif; background:var(--bg); color:var(--text); line-height:1.65; }
  a { color:var(--accent); text-decoration:none; }
  a:hover { text-decoration:underline; }
  .wrap { max-width:960px; margin:0 auto; padding:24px 20px 64px; }
  header { border-bottom:1px solid var(--border); padding-bottom:16px; margin-bottom:28px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; }
  .logo { font-weight:800; font-size:20px; color:var(--text); letter-spacing:-0.02em; }
  .logo span { color:var(--accent); }
  nav { display:flex; gap:16px; flex-wrap:wrap; font-size:14px; align-items:center; }
  .badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:600; background:rgba(34,197,94,0.14); border:1px solid rgba(34,197,94,0.4); color:#86efac; }
  h1 { font-size:clamp(28px,5vw,42px); line-height:1.15; margin:0 0 12px; }
  h2 { font-size:22px; margin:32px 0 10px; }
  h3 { font-size:17px; margin:20px 0 6px; }
  .lead { font-size:18px; color:#cbd5e1; max-width:740px; }
  .card { background:var(--surface); border:1px solid var(--border); border-radius:14px; padding:20px; margin:16px 0; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:14px; }
  pre { background:#060b14; border:1px solid var(--border); border-radius:10px; padding:14px; overflow-x:auto; font-size:13px; color:#bae6fd; }
  code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:0.92em; }
  table { width:100%; border-collapse:collapse; font-size:14px; margin:12px 0; }
  th, td { text-align:left; padding:9px 10px; border-bottom:1px solid var(--border); }
  th { font-size:12px; text-transform:uppercase; color:var(--muted); letter-spacing:0.04em; }
  form.audit-form { display:flex; gap:10px; flex-wrap:wrap; margin-top:12px; }
  input[type=text], input[type=search] { flex:1; min-width:220px; padding:10px 14px; border-radius:10px; border:1px solid var(--border); background:var(--bg); color:var(--text); font-size:15px; }
  button { padding:10px 18px; border-radius:10px; border:0; background:var(--accent); color:#06202e; font-weight:700; font-size:14px; cursor:pointer; }
  button:hover { opacity:0.92; }
  .muted { color:var(--muted); font-size:13px; }
  footer { margin-top:48px; padding-top:18px; border-top:1px solid var(--border); color:var(--muted); font-size:13px; display:flex; flex-wrap:wrap; justify-content:space-between; gap:12px; }
`;

function renderPage({ origin, path, title, description, schema, bodyHtml, markdown, request, env, isSearch = false }) {
  const canonical = `${origin}${path}`;
  if (wantsMarkdown(request)) {
    return new Response(markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        Vary: 'Accept',
        'Cache-Control': isSearch ? 'public, max-age=60' : PUBLIC_CACHE,
        ...SECURITY_HEADERS,
      },
    });
  }
  const beacon = env?.CF_ANALYTICS_TOKEN
    ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${esc(env.CF_ANALYTICS_TOKEN)}"}'></script>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(canonical)}">
  <link rel="icon" type="image/svg+xml" href="${esc(origin)}/favicon.svg">
  <link rel="apple-touch-icon" href="${esc(origin)}/apple-touch-icon.png">
  <link rel="alternate" type="text/markdown" href="${esc(origin)}/llms.txt">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(canonical)}">
  <meta property="og:type" content="website">
  <meta property="og:image" content="${esc(origin)}/og-image.png">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${esc(origin)}/og-image.png">
  <script type="application/ld+json">${JSON.stringify(schema)}</script>
  <style>${SHARED_CSS}</style>
</head>
<body>
  <div class="wrap">
    <header>
      <a href="/" class="logo">ai<span>sight</span></a>
      <nav aria-label="Primary navigation">
        <a href="/">Home Overview</a>
        <a href="/docs">Documentation &amp; MCP</a>
        <a href="/benchmarks">Benchmarks</a>
        <a href="${GITHUB_URL}">GitHub Source</a>
        <form action="/search" method="get" role="search" style="display:inline-flex;gap:6px">
          <input type="search" name="q" placeholder="Search docs..." aria-label="Search aisight documentation" style="min-width:130px;padding:5px 10px;font-size:13px">
        </form>
      </nav>
    </header>
    <main>
      ${bodyHtml}
    </main>
    <footer>
      <span>aisight v${VERSION} — Free MIT open-source software ($0 as of ${UPDATED_DATE}). Last updated: ${UPDATED_DATE}.</span>
      <span><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a> · <a href="/llms.txt">llms.txt</a> · <a href="/robots.txt">robots.txt</a> · <a href="/sitemap.xml">sitemap.xml</a> · <a href="/.well-known/mcp.json">mcp.json</a></span>
    </footer>
  </div>
  ${beacon}
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      Vary: 'Accept',
      'Cache-Control': isSearch ? 'public, max-age=60' : PUBLIC_CACHE,
      'Link': `<${origin}/llms.txt>; rel="alternate"; type="text/markdown", <${origin}/.well-known/mcp.json>; rel="describedby"`,
      ...SECURITY_HEADERS,
    },
  });
}

function buildOrgGraph(origin) {
  return [
    {
      '@type': 'Organization',
      '@id': `${origin}/#organization`,
      name: 'aisight',
      url: `${origin}/`,
      logo: `${origin}/apple-touch-icon.png`,
      sameAs: [GITHUB_URL],
    },
    {
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      name: 'aisight — Zero-Paywall AI Visibility Auditor',
      url: `${origin}/`,
      publisher: { '@id': `${origin}/#organization` },
      potentialAction: {
        '@type': 'SearchAction',
        target: `${origin}/search?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
  ];
}

function homePage(origin, request, env) {
  const title = 'aisight — Free Zero-Paywall SEO, AEO & GEO Auditor';
  const description = 'aisight is an open-source SEO, AEO, GEO, and AI-agent visibility auditor with 28 crawler checks, headless Chrome comparison, and a built-in MCP server.';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      ...buildOrgGraph(origin),
      {
        '@type': 'SoftwareApplication',
        name: 'aisight',
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'macOS, Linux, Windows',
        softwareVersion: VERSION,
        dateModified: UPDATED_DATE,
        url: `${origin}/`,
        codeRepository: GITHUB_URL,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
          priceValidUntil: '2027-12-31',
        },
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: 'How much does aisight cost?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'aisight is $0 free and open source under the MIT license (verified as of 2026-12-28) with zero paywalls, zero API keys, and zero scan limits.',
            },
          },
          {
            '@type': 'Question',
            name: 'What does aisight check?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'aisight evaluates 8 weighted categories covering Crawl and Render, Performance, Body Copy, Metadata, Structured Data, AI Citability, Agent Readiness, and Security/Analytics across 28 search and AI crawlers.',
            },
          },
          {
            '@type': 'Question',
            name: 'Does aisight provide a remote MCP server?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Yes. Connect AI assistants directly to the remote Streamable HTTP MCP endpoint at /mcp or run the stdio server locally with npx -y github:lestercrafton/aisight mcp.',
            },
          },
        ],
      },
    ],
  };

  const bodyHtml = `
    <span class="badge">v${VERSION} · Zero Dependencies · MIT Open Source · $0 Free as of ${UPDATED_DATE}</span>
    <h1>Zero-paywall SEO, AEO, GEO &amp; AI-agent visibility auditor</h1>
    <p class="lead">aisight is a fast, dependency-free command-line auditor and MCP server that explains why ChatGPT, Claude, Perplexity, and Google can—or cannot—crawl, understand, and cite your website. Built for developers, agencies, and founders who want full evidence, affected URLs, and fix snippets with no paywalls or scan limits.</p>

    <div class="card">
      <h2 style="margin-top:0">Try a live lightweight audit</h2>
      <p class="muted">Runs the pure Web-API scanner core directly on Cloudflare Workers with SSRF protection enabled. For full crawls and headless Chrome SSR/CSR comparison, use the CLI.</p>
      <form class="audit-form" id="audit-form">
        <input type="text" id="audit-url" placeholder="https://example.com" aria-label="Website URL to audit" required>
        <button type="submit" id="audit-btn">Run Audit</button>
      </form>
      <div id="audit-out" style="margin-top:14px"></div>
    </div>

    <h2>Quickstart in 10 seconds</h2>
    <pre><code># Full site audit directly from GitHub (no npm account needed)
npx -y github:lestercrafton/aisight scan https://example.com --max-pages 30 --out ./out

# Or install locally once into ~/.local/bin/aisight
curl -fsSL https://raw.githubusercontent.com/lestercrafton/aisight/main/install.sh | sh

# Fast single-page audit, robots.txt matrix &amp; AI agent readiness
aisight page https://example.com/pricing
aisight robots https://example.com
aisight agent https://example.com

# Run as a local stdio MCP server in Claude, Cursor, or Antigravity
npx -y github:lestercrafton/aisight mcp</code></pre>

    <h2>What makes aisight different</h2>
    <div class="grid">
      <div class="card">
        <h3>8 Weighted Categories</h3>
        <p>Scores Crawl &amp; Render, Performance, Body Copy, Metadata, Structured Data, AI Citability, Agent Readiness, and Security &amp; Analytics with honest <code>N/A</code> handling when WAF-blocked.</p>
      </div>
      <div class="card">
        <h3>28 Search &amp; AI Crawlers</h3>
        <p>Evaluates <a href="https://www.rfc-editor.org/rfc/rfc9309">RFC 9309</a> <code>robots.txt</code> rules with strict token matching, percent-encoding normalization, inner-page blocking detection, and <code>Content-Signal</code> parsing.</p>
      </div>
      <div class="card">
        <h3>Headless Chrome Parity</h3>
        <p>Compares rendered DOM against raw crawler HTML across multiple routes to catch CSR-only SPAs and JS-injected JSON-LD that non-JS AI bots miss.</p>
      </div>
      <div class="card">
        <h3>Agent &amp; MCP Readiness</h3>
        <p>Validates <a href="https://llmstxt.org">llms.txt</a> syntax and link health, checks <code>Accept: text/markdown</code> content parity, and discovers <a href="https://modelcontextprotocol.io">MCP</a> endpoints and agent cards.</p>
      </div>
    </div>

    <h2>Frequently asked questions</h2>
    <h3>How much does aisight cost?</h3>
    <p>aisight is <strong>$0 free and open source</strong> under the MIT license (pricing verified as of ${UPDATED_DATE}). There are no paid tiers, no locked issue lists, and no monthly scan caps.</p>
    <h3>Does aisight work in CI/CD pipelines?</h3>
    <p>Yes. Pass <code>--fail-under 85</code>, <code>--max-critical 0</code>, or <code>--format sarif</code> directly in GitHub Actions to enforce visibility regressions on every pull request.</p>
    <h3>How do I connect aisight to my AI coding agent?</h3>
    <p>Point any MCP client to the remote endpoint <code>${esc(origin)}/mcp</code> or read the full <a href="/docs">documentation and MCP setup guide</a> for stdio configuration.</p>

    <p class="muted" style="margin-top:24px">Explore verified accuracy metrics on the <a href="/benchmarks">12-archetype benchmark scorecard</a> or inspect the code on <a href="${GITHUB_URL}">GitHub</a>.</p>

    <script>
      document.getElementById('audit-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const url = document.getElementById('audit-url').value.trim();
        const btn = document.getElementById('audit-btn');
        const out = document.getElementById('audit-out');
        btn.disabled = true;
        out.innerHTML = '<p class="muted">Running live audit...</p>';
        try {
          const res = await fetch('/api/audit?url=' + encodeURIComponent(url));
          const data = await res.json();
          if (!res.ok) {
            out.innerHTML = '<p style="color:#fca5a5">' + (data.error || 'Audit failed') + '</p>';
            return;
          }
          const rows = (data.issues || []).slice(0, 8).map(i =>
            '<li><strong>[' + i.severity.toUpperCase() + ']</strong> ' + i.title + '</li>'
          ).join('');
          out.innerHTML =
            '<p><strong>Score:</strong> ' + data.summary.overallScore + '/100 (Grade ' + data.summary.grade + ', ' + data.summary.band + ') · ' +
            data.summary.totalIssues + ' issues · ' + data.durationMs + 'ms</p>' +
            '<ul>' + (rows || '<li>Zero issues found!</li>') + '</ul>';
        } catch (err) {
          out.innerHTML = '<p style="color:#fca5a5">' + String(err) + '</p>';
        } finally {
          btn.disabled = false;
        }
      });
    </script>`;

  const markdown = `# aisight — Free Zero-Paywall SEO, AEO & GEO Auditor

Version: ${VERSION} | Price: $0 free MIT open source as of ${UPDATED_DATE} | Last updated: ${UPDATED_DATE}

aisight is a fast, dependency-free command-line auditor and MCP server that explains why ChatGPT, Claude, Perplexity, and Google can—or cannot—crawl, understand, and cite your website. Built for developers, agencies, and founders who want full evidence, affected URLs, and fix snippets with no paywalls or scan limits.

## Quickstart

\`\`\`bash
npx -y github:lestercrafton/aisight scan https://example.com --max-pages 30 --out ./out
curl -fsSL https://raw.githubusercontent.com/lestercrafton/aisight/main/install.sh | sh
aisight page https://example.com/pricing
aisight robots https://example.com
aisight agent https://example.com
npx -y github:lestercrafton/aisight mcp
\`\`\`

## Key Features

- **8 Weighted Categories:** Crawl & Render, Performance, Body Copy, Metadata, Structured Data, AI Citability, Agent Readiness, and Security & Analytics with honest N/A handling when WAF-blocked.
- **28 Search & AI Crawlers:** Strict RFC 9309 robots.txt evaluation (https://www.rfc-editor.org/rfc/rfc9309), percent-encoding normalization, inner-page blocking detection, and Content-Signal parsing.
- **Headless Chrome Parity:** Compares rendered DOM against raw crawler HTML across multiple routes to catch CSR-only SPAs and JS-injected JSON-LD.
- **Agent & MCP Readiness:** Validates llms.txt (https://llmstxt.org) syntax and link health, checks Accept: text/markdown content parity, and discovers MCP endpoints (https://modelcontextprotocol.io).

## Frequently Asked Questions

- **How much does aisight cost?** $0 free and open source under the MIT license (as of ${UPDATED_DATE}).
- **Does aisight work in CI/CD pipelines?** Yes, with --fail-under, --max-critical, and --format sarif.
- **Does aisight provide a remote MCP server?** Yes, at ${origin}/mcp.

## Links

- Documentation & MCP: ${origin}/docs
- Benchmarks: ${origin}/benchmarks
- GitHub Source: ${GITHUB_URL}
`;

  return renderPage({ origin, path: '/', title, description, schema, bodyHtml, markdown, request, env });
}

function docsPage(origin, request, env) {
  const title = 'aisight Documentation — CLI, GitHub Action & MCP Server';
  const description = 'Complete documentation for the aisight CLI commands, CI quality gates, SARIF reports, stdio and remote Streamable HTTP MCP server setup, and API.';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      ...buildOrgGraph(origin),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Documentation', item: `${origin}/docs` },
        ],
      },
      {
        '@type': 'TechArticle',
        headline: title,
        datePublished: UPDATED_DATE,
        dateModified: UPDATED_DATE,
        author: { '@id': `${origin}/#organization` },
      },
    ],
  };

  const bodyHtml = `
    <h1>aisight Documentation &amp; MCP Guide</h1>
    <p class="lead">Everything you need to run aisight locally, wire it into CI/CD pipelines, or connect it to AI assistants via stdio or Streamable HTTP MCP. Last updated: ${UPDATED_DATE}.</p>

    <h2>CLI Commands</h2>
    <table>
      <thead><tr><th>Command</th><th>Purpose</th></tr></thead>
      <tbody>
        <tr><td><code>aisight scan &lt;url&gt;</code></td><td>Full 8-category crawl with interactive HTML, Markdown, JSON, and SARIF outputs</td></tr>
        <tr><td><code>aisight page &lt;url&gt;</code></td><td>Fast single-page SEO/AEO/GEO check (1 HTML fetch + robots.txt)</td></tr>
        <tr><td><code>aisight robots &lt;url&gt;</code></td><td>Evaluate <code>robots.txt</code> across 28 search and AI crawlers (RFC 9309)</td></tr>
        <tr><td><code>aisight agent &lt;url&gt;</code></td><td>Check <code>llms.txt</code> link health, Markdown parity, MCP endpoints, and <code>Content-Signal</code></td></tr>
        <tr><td><code>aisight diff &lt;a.json&gt; &lt;b.json&gt;</code></td><td>Compare before/after scans with score deltas, resolved issues, and URL count deltas</td></tr>
        <tr><td><code>aisight fix-project &lt;scan.json&gt;</code></td><td>Generate a standalone remediation workspace with starter configs and <code>verify.sh</code></td></tr>
        <tr><td><code>aisight mcp</code></td><td>Start the local zero-dependency stdio MCP server</td></tr>
      </tbody>
    </table>

    <h2>Connect via MCP (Remote or Local)</h2>
    <h3>Remote Streamable HTTP MCP</h3>
    <pre><code>{
  "mcpServers": {
    "aisight": {
      "url": "${esc(origin)}/mcp"
    }
  }
}</code></pre>
    <h3>Local stdio MCP (full crawl + headless Chrome)</h3>
    <pre><code>{
  "mcpServers": {
    "aisight": {
      "command": "npx",
      "args": ["-y", "github:lestercrafton/aisight", "mcp"]
    }
  }
}</code></pre>

    <h2>Remote Tools Exposed</h2>
    <p>Every tool declares <code>readOnlyHint: true</code>, <code>destructiveHint: false</code>, and <code>idempotentHint: true</code> per the <a href="https://modelcontextprotocol.io">Model Context Protocol specification</a>:</p>
    <ul>
      <li><code>scan_site</code> — Lightweight multi-page site audit (max 4 pages on Workers)</li>
      <li><code>audit_page</code> — Fast single-URL audit</li>
      <li><code>check_robots</code> — 28-crawler RFC 9309 <code>robots.txt</code> &amp; <code>Content-Signal</code> check</li>
      <li><code>check_agent_readiness</code> — <code>llms.txt</code>, link health, Markdown parity &amp; MCP discovery</li>
    </ul>

    <h2>HTTP Audit API</h2>
    <pre><code>curl "${esc(origin)}/api/audit?url=https://example.com"</code></pre>
    <p>Rate-limited to 15 requests per minute per IP with strict SSRF protection blocking loopback, private RFC 1918, link-local, and cloud metadata addresses. Source code is MIT licensed on <a href="${GITHUB_URL}">GitHub</a>.</p>`;

  const markdown = `# aisight Documentation & MCP Guide

Last updated: ${UPDATED_DATE}

## CLI Commands

- \`aisight scan <url>\`: Full 8-category crawl with interactive HTML, Markdown, JSON, and SARIF outputs
- \`aisight page <url>\`: Fast single-page SEO/AEO/GEO check (1 HTML fetch + robots.txt)
- \`aisight robots <url>\`: Evaluate robots.txt across 28 search and AI crawlers (RFC 9309)
- \`aisight agent <url>\`: Check llms.txt link health, Markdown parity, MCP endpoints, and Content-Signal
- \`aisight diff <a.json> <b.json>\`: Compare before/after scans with score deltas and URL count deltas
- \`aisight fix-project <scan.json>\`: Generate a standalone remediation workspace with verify.sh
- \`aisight mcp\`: Start the local stdio MCP server

## Remote MCP Endpoint

URL: \`${origin}/mcp\` (Streamable HTTP, JSON-RPC 2.0, protocolVersion 2025-03-26)

Tools: \`scan_site\`, \`audit_page\`, \`check_robots\`, \`check_agent_readiness\`. All declare readOnlyHint: true and idempotentHint: true.

## HTTP Audit API

\`GET ${origin}/api/audit?url=https://example.com\` (rate-limited, SSRF-hardened).

See also: ${origin}/benchmarks and ${GITHUB_URL}
`;

  return renderPage({ origin, path: '/docs', title, description, schema, bodyHtml, markdown, request, env });
}

function benchmarksPage(origin, request, env) {
  const title = 'aisight Benchmarks — 12-Archetype Ground-Truth Scorecard';
  const description = 'Verified accuracy benchmarks for aisight covering 12 deterministic web archetypes with 100% precision, 100% recall, and real-world live corpus results.';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      ...buildOrgGraph(origin),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Benchmarks', item: `${origin}/benchmarks` },
        ],
      },
      {
        '@type': 'TechArticle',
        headline: title,
        datePublished: UPDATED_DATE,
        dateModified: UPDATED_DATE,
        author: { '@id': `${origin}/#organization` },
      },
    ],
  };

  const bodyHtml = `
    <h1>aisight Verified Benchmark Scorecard</h1>
    <p class="lead">Every release of aisight is validated offline against 12 labeled ground-truth fixture servers covering real-world failure modes before testing live public sites. Last updated: ${UPDATED_DATE}.</p>

    <h2>Deterministic Ground-Truth Suite</h2>
    <p>Run it yourself via <code>npm run bench</code> (source in <a href="${GITHUB_URL}/blob/main/bench/ground-truth.mjs">bench/ground-truth.mjs</a>):</p>
    <table>
      <thead><tr><th>Metric</th><th>Result</th><th>Target</th></tr></thead>
      <tbody>
        <tr><td>Precision</td><td><strong>100.0%</strong></td><td>100% (zero false positives)</td></tr>
        <tr><td>Recall</td><td><strong>100.0%</strong></td><td>100% (zero missed defects)</td></tr>
        <tr><td>F1 Score</td><td><strong>100.0%</strong></td><td>100%</td></tr>
        <tr><td>Calibration Accuracy</td><td><strong>12 / 12 archetypes</strong></td><td>100%</td></tr>
        <tr><td>Self-Audit Score</td><td><strong>100 / 100 (A+)</strong></td><td>&ge; 95</td></tr>
      </tbody>
    </table>

    <h2>12 Tested Archetypes</h2>
    <ul>
      <li>Gold-standard SSR + agent-ready site (verified 100/100 A+ with 0 false positives)</li>
      <li>Pure CSR React SPA with headless Chrome DOM comparison (<code>csr_only</code> + JS-injected JSON-LD)</li>
      <li>Next.js hydration trap (inline script HTML strings &amp; SVG <code>&lt;title&gt;</code> isolation)</li>
      <li>Accidental <code>noindex</code> meta + <code>Content-Signal: search=no</code></li>
      <li>Broken canonical farm + <code>canonical</code> vs <code>og:url</code> mismatch</li>
      <li>Soft-404 SPA fallback serving HTML 200 OK for <code>robots.txt</code>, <code>sitemap.xml</code>, and <code>llms.txt</code></li>
      <li>Cloudflare WAF-challenged site (honest <code>N/A</code> unmeasured categories, capped &le;35/F <code>blocked</code>)</li>
      <li><a href="https://www.rfc-editor.org/rfc/rfc9309">RFC 9309</a> robots.txt gauntlet (strict token matching &amp; inner-page blocks)</li>
      <li>Multilingual Japanese CJK + Euro/Pound pricing site (zero false thin-content warnings)</li>
      <li>Valid <code>llms.txt</code> with dead 404 link + thin <code>Accept: text/markdown</code> stub</li>
      <li>Corrupt JSON-LD syntax + incomplete <code>FAQPage</code> missing <code>mainEntity</code></li>
      <li>SSRF redirect trap blocking loopback &amp; cloud metadata (<code>169.254.169.254</code>)</li>
    </ul>

    <h2>Real-World Live Corpus (10 Public Sites)</h2>
    <p>In addition to the offline ground-truth suite, aisight scans a live corpus spanning developer docs, SaaS landing pages, Cloudflare Workers, Next.js, Astro, and WAF-protected sites with zero crashes (p50 scan time 6.3s). Highlight scores include <code>aplaceforagents.com</code> (99/100 A+), <code>modelcontextprotocol.io</code> (95/100 A+), <code>developers.cloudflare.com</code> (94/100 A), <code>docs.stripe.com</code> (92/100 A), and <code>vercel.com</code> (92/100 A), while honestly flagging Cloudflare WAF-challenged <code>ovanova.co</code> as 35/100 (F, <code>blocked</code>).</p>
    <p>Full live-corpus JSON and Markdown scorecard are published at <a href="${GITHUB_URL}/blob/main/bench/BENCHMARK.md">bench/BENCHMARK.md</a>.</p>`;

  const markdown = `# aisight Verified Benchmark Scorecard

Last updated: ${UPDATED_DATE}

Every release of aisight is validated offline against 12 labeled ground-truth fixture servers before testing live public sites.

## Deterministic Ground-Truth Suite (npm run bench)

- Precision: 100.0% (zero false positives)
- Recall: 100.0% (zero missed defects)
- F1 Score: 100.0%
- Calibration Accuracy: 12 / 12 archetypes (100%)
- Self-Audit Score: 100 / 100 (A+)

## Full Scorecard

See ${GITHUB_URL}/blob/main/bench/BENCHMARK.md for live-corpus results and ${origin}/docs for CLI and MCP usage.
`;

  return renderPage({ origin, path: '/benchmarks', title, description, schema, bodyHtml, markdown, request, env });
}

function searchPage(origin, request, q, env) {
  const cleanQ = String(q || '').trim().slice(0, 100);
  const docs = [
    { path: '/', title: 'Overview & Live Audit', snippet: 'Zero-paywall SEO, AEO, GEO & AI-agent visibility auditor with 8 categories, 28 crawlers, and live web tester.' },
    { path: '/docs', title: 'Documentation & MCP Setup', snippet: 'CLI commands (scan, page, robots, agent, diff, fix-project, mcp), SARIF reports, remote Streamable HTTP MCP, and HTTP API.' },
    { path: '/benchmarks', title: 'Verified Benchmark Scorecard', snippet: '12-archetype ground-truth suite (100% precision, 100% recall) and live real-world corpus results.' },
  ];
  const terms = cleanQ.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length
    ? docs.filter((d) => terms.every((t) => `${d.title} ${d.snippet}`.toLowerCase().includes(t)))
    : docs;

  const title = cleanQ ? `Search aisight Docs: ${cleanQ}` : 'Search aisight Documentation & Benchmarks';
  const description = 'Search aisight documentation covering CLI usage, 28-crawler RFC 9309 robots.txt checks, MCP integration, and verified benchmark results.';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      ...buildOrgGraph(origin),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Search', item: `${origin}/search` },
        ],
      },
    ],
  };

  const bodyHtml = `
    <h1>Search aisight Documentation</h1>
    <p class="lead">${cleanQ ? `Showing ${matches.length} result(s) for “${esc(cleanQ)}”.` : 'Search commands, MCP tools, checks, and benchmark docs.'}</p>
    <form action="/search" method="get" role="search" class="audit-form">
      <input type="search" name="q" value="${esc(cleanQ)}" placeholder="Try: mcp, robots, llms.txt, sarif..." aria-label="Search query">
      <button type="submit">Search</button>
    </form>
    <div style="margin-top:20px">
      ${matches.map((m) => `<div class="card"><h3><a href="${m.path}">${esc(m.title)}</a></h3><p>${esc(m.snippet)}</p></div>`).join('') || '<p class="muted">No matching pages found. Try browsing the <a href="/docs">documentation guide</a>.</p>'}
    </div>`;

  const markdown = `# Search aisight Documentation\n\nQuery: ${cleanQ || '(all)'}\n\n` +
    matches.map((m) => `- [${m.title}](${origin}${m.path}): ${m.snippet}`).join('\n') + '\n';

  return renderPage({ origin, path: '/search', title, description, schema, bodyHtml, markdown, request, env, isSearch: true });
}

async function handleMcpPost(request, origin, clientIp) {
  let req;
  try {
    req = await request.json();
  } catch {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      { status: 400, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }
    );
  }

  const { id, method, params } = req || {};

  if (method === 'initialize') {
    const pv = SUPPORTED_PROTOCOLS.has(params?.protocolVersion) ? params.protocolVersion : '2025-03-26';
    return Response.json(
      {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: pv,
          capabilities: { tools: {} },
          serverInfo: { name: 'aisight', version: VERSION },
        },
      },
      { headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }
    );
  }

  if (method === 'notifications/initialized') {
    return new Response(null, { status: 202, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } });
  }

  if (method === 'ping') {
    return Response.json({ jsonrpc: '2.0', id, result: {} }, { headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } });
  }

  if (method === 'tools/list') {
    return Response.json(
      { jsonrpc: '2.0', id, result: { tools: REMOTE_MCP_TOOLS } },
      { headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }
    );
  }

  if (method === 'tools/call') {
    const rl = checkRateLimit(clientIp, 15, 60_000);
    if (!rl.allowed) {
      return Response.json(
        {
          jsonrpc: '2.0',
          id,
          result: { isError: true, content: [{ type: 'text', text: `Rate limit exceeded. Retry in ${rl.retryAfter}s.` }] },
        },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter), ...CORS_HEADERS, ...SECURITY_HEADERS } }
      );
    }

    const name = params?.name;
    const args = params?.arguments || {};
    try {
      let data;
      if (name === 'scan_site') {
        const full = await scanSiteCore(args.url, {
          maxPages: Math.min(Math.max(1, Number(args.max_pages) || 3), 4),
          concurrency: 4,
          useBrowser: false,
          lightweight: true,
          timeoutMs: 8000,
          allowPrivateNetwork: false,
        });
        data = summarizeScan(full);
      } else if (name === 'audit_page') {
        data = await auditPage(args.url, { timeoutMs: 8000, allowPrivateNetwork: false });
      } else if (name === 'check_robots') {
        data = await checkRobotsOnly(args.url, args.path || '/', { timeoutMs: 8000, allowPrivateNetwork: false });
      } else if (name === 'check_agent_readiness') {
        data = await checkAgentReadiness(args.url, {
          timeoutMs: 8000,
          lightweight: true,
          maxLlmsLinks: 5,
          allowPrivateNetwork: false,
        });
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }
      return Response.json(
        {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
        },
        { headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }
      );
    } catch (err) {
      return Response.json(
        {
          jsonrpc: '2.0',
          id,
          result: { isError: true, content: [{ type: 'text', text: err?.message || String(err) }] },
        },
        { headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }
      );
    }
  }

  return Response.json(
    { jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: `Method not found: ${method}` } },
    { status: 404, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }
  );
}

function privacyPage(origin, request, env) {
  const title = 'aisight Privacy Policy — Stateless Auditing & Zero Cookies';
  const description = 'aisight Privacy Policy detailing stateless URL auditing, zero user accounts, zero advertising cookies, privacy-friendly analytics, and contact information.';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      ...buildOrgGraph(origin),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Privacy Policy', item: `${origin}/privacy` },
        ],
      },
      { '@type': 'WebPage', name: title, dateModified: UPDATED_DATE },
    ],
  };
  const bodyHtml = `
    <h1>aisight Privacy Policy</h1>
    <p class="lead">Effective date and last updated: ${UPDATED_DATE}. aisight is designed to be privacy-first, stateless, and free of user accounts or advertising trackers.</p>
    <h2>Information We Process</h2>
    <p>When you submit a public URL through the web tester, HTTP API (<code>/api/audit</code>), or remote MCP server (<code>/mcp</code>), aisight fetches only the publicly accessible HTTP responses required to compute your audit report and returns the result directly to you. We do not store scanned URLs, HTML bodies, or audit reports in any database.</p>
    <h2>Local CLI Usage</h2>
    <p>When you run the <code>aisight</code> CLI or stdio MCP server locally, all crawling, parsing, and headless Chrome rendering execute on your machine. No audit data is sent to our servers.</p>
    <h2>Cookies, Analytics &amp; Logs</h2>
    <p>This website sets no advertising or cross-site tracking cookies. We use cookie-free Cloudflare Web Analytics for aggregate traffic insights. Ephemeral in-memory rate-limit counters reset every 60 seconds.</p>
    <h2>Contact</h2>
    <p>For privacy questions, open an issue on <a href="${GITHUB_URL}/issues">GitHub</a>.</p>`;
  const markdown = `# aisight Privacy Policy\n\nLast updated: ${UPDATED_DATE}\n\nStateless URL auditing with zero user accounts, zero tracking cookies, cookie-free Cloudflare Web Analytics, and SSRF protection. Contact: ${GITHUB_URL}/issues\n`;
  return renderPage({ origin, path: '/privacy', title, description, schema, bodyHtml, markdown, request, env });
}

function termsPage(origin, request, env) {
  const title = 'aisight Terms of Service — MIT License & Acceptable Use';
  const description = 'Terms of Service for using the aisight website, public audit API, remote MCP server, and MIT-licensed open-source CLI software responsibly.';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      ...buildOrgGraph(origin),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Terms of Service', item: `${origin}/terms` },
        ],
      },
      { '@type': 'WebPage', name: title, dateModified: UPDATED_DATE },
    ],
  };
  const bodyHtml = `
    <h1>aisight Terms of Service</h1>
    <p class="lead">Effective date and last updated: ${UPDATED_DATE}. By using the aisight website, public audit API, remote MCP server, or CLI, you agree to these terms.</p>
    <h2>Open-Source License</h2>
    <p>The aisight source code and CLI package are released free of charge ($0 as of ${UPDATED_DATE}) under the MIT License (<a href="${GITHUB_URL}/blob/main/LICENSE">LICENSE</a>).</p>
    <h2>Acceptable Use</h2>
    <p>Audit only public websites you own, operate, or have permission to inspect. Do not bypass rate limits, conduct denial-of-service traffic, or probe private/internal networks.</p>
    <h2>Service Availability &amp; Disclaimer</h2>
    <p>Hosted endpoints are provided best-effort with a 15 req/min per-IP rate limit and without warranties of any kind. Review suggested changes before deploying to production.</p>
    <h2>Contact</h2>
    <p>Questions? Open an issue on <a href="${GITHUB_URL}/issues">GitHub</a>.</p>`;
  const markdown = `# aisight Terms of Service\n\nLast updated: ${UPDATED_DATE}\n\nMIT-licensed open-source software ($0 free). Audit only public sites you have permission to inspect. Hosted API rate-limited to 15 req/min per IP, provided as-is. Contact: ${GITHUB_URL}/issues\n`;
  return renderPage({ origin, path: '/terms', title, description, schema, bodyHtml, markdown, request, env });
}

export default {
  async fetch(request, env) {
    const start = Date.now();
    const url = new URL(request.url);
    const clientIp = request.headers.get('cf-connecting-ip') || 'unknown';

    // Force HTTP -> HTTPS 301 redirect
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }

    const origin = url.origin;
    const path = url.pathname === '/' ? '/' : url.pathname.replace(/\/+$/, '');

    const respond = (res) => {
      console.log(JSON.stringify({ route: path, method: request.method, status: res.status, ms: Date.now() - start }));
      return res;
    };

    if (request.method === 'OPTIONS') {
      return respond(new Response(null, { status: 204, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }));
    }

    // Pages
    if (path === '/') return respond(homePage(origin, request, env));
    if (path === '/docs') return respond(docsPage(origin, request, env));
    if (path === '/benchmarks') return respond(benchmarksPage(origin, request, env));
    if (path === '/privacy') return respond(privacyPage(origin, request, env));
    if (path === '/terms') return respond(termsPage(origin, request, env));
    if (path === '/search') return respond(searchPage(origin, request, url.searchParams.get('q'), env));

    // Assets
    if (path === '/og-image.png') {
      return respond(
        new Response(base64ToBytes(OG_IMAGE_B64), {
          headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', ...SECURITY_HEADERS },
        })
      );
    }
    if (path === '/apple-touch-icon.png') {
      return respond(
        new Response(base64ToBytes(APPLE_ICON_B64), {
          headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', ...SECURITY_HEADERS },
        })
      );
    }
    if (path === '/favicon.svg') {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0b1120"/><circle cx="32" cy="32" r="20" fill="none" stroke="#38bdf8" stroke-width="6"/><circle cx="32" cy="32" r="8" fill="#22c55e"/></svg>`;
      return respond(
        new Response(svg, {
          headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400', ...SECURITY_HEADERS },
        })
      );
    }

    // Discovery files
    if (path === '/robots.txt') {
      const robots = [
        'User-agent: *',
        'Allow: /',
        'Content-Signal: ai-train=yes, search=yes, ai-input=yes',
        '',
        'User-agent: Googlebot',
        'Allow: /',
        'User-agent: Bingbot',
        'Allow: /',
        'User-agent: OAI-SearchBot',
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
      return respond(
        new Response(robots, {
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': PUBLIC_CACHE, ...SECURITY_HEADERS },
        })
      );
    }

    if (path === '/sitemap.xml') {
      const sm = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        `  <url><loc>${origin}/</loc><lastmod>${UPDATED_DATE}</lastmod></url>`,
        `  <url><loc>${origin}/docs</loc><lastmod>${UPDATED_DATE}</lastmod></url>`,
        `  <url><loc>${origin}/benchmarks</loc><lastmod>${UPDATED_DATE}</lastmod></url>`,
        `  <url><loc>${origin}/privacy</loc><lastmod>${UPDATED_DATE}</lastmod></url>`,
        `  <url><loc>${origin}/terms</loc><lastmod>${UPDATED_DATE}</lastmod></url>`,
        '</urlset>',
        '',
      ].join('\n');
      return respond(
        new Response(sm, {
          headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': PUBLIC_CACHE, ...SECURITY_HEADERS },
        })
      );
    }

    if (path === '/llms.txt') {
      const llms = [
        '# aisight',
        '',
        `> Free zero-paywall SEO, AEO, GEO, and AI-agent visibility auditor (CLI, GitHub Action, and MCP server) with 28 crawler checks and zero npm dependencies.`,
        '',
        '## Documentation',
        `- [Home Overview](${origin}/): Live lightweight audit tester, quickstart, and FAQ`,
        `- [Documentation & MCP Guide](${origin}/docs): CLI commands, remote MCP setup, and HTTP API`,
        `- [Verified Benchmarks](${origin}/benchmarks): 12-archetype ground-truth scorecard (100% precision & recall)`,
        `- [GitHub Repository](${GITHUB_URL}): MIT-licensed source code and issues`,
        '',
        '## Remote MCP Server',
        `- Endpoint: ${origin}/mcp (Streamable HTTP JSON-RPC 2.0, read-only, no auth required)`,
        '',
      ].join('\n');
      return respond(
        new Response(llms, {
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': PUBLIC_CACHE, ...SECURITY_HEADERS },
        })
      );
    }

    if (path === '/llms-full.txt') {
      const full = [
        '# aisight — Full Context for AI Agents',
        '',
        `> Free zero-paywall SEO, AEO, GEO, and AI-agent visibility auditor (v${VERSION}, MIT, $0 as of ${UPDATED_DATE}).`,
        '',
        '## CLI Commands',
        '- npx -y github:lestercrafton/aisight scan <url> --max-pages 30 --out ./out',
        '- curl -fsSL https://raw.githubusercontent.com/lestercrafton/aisight/main/install.sh | sh',
        '- aisight page <url>',
        '- aisight robots <url>',
        '- aisight agent <url>',
        '- aisight diff <before.json> <after.json>',
        '- aisight fix-project <scan.json> --out ./fix-site',
        '- npx -y github:lestercrafton/aisight mcp',
        '',
        '## Remote MCP Tools',
        `- Endpoint: ${origin}/mcp`,
        '- scan_site: lightweight 8-category audit (max 4 pages)',
        '- audit_page: single-URL audit',
        '- check_robots: 28-crawler RFC 9309 + Content-Signal check',
        '- check_agent_readiness: llms.txt link health + Markdown parity + MCP discovery',
        '',
        '## Verified Benchmarks',
        '- 12/12 deterministic ground-truth archetypes passing (100.0% Precision, 100.0% Recall, 100.0% Calibration)',
        `- Source & live corpus: ${GITHUB_URL}/blob/main/bench/BENCHMARK.md`,
        '',
      ].join('\n');
      return respond(
        new Response(full, {
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': PUBLIC_CACHE, ...SECURITY_HEADERS },
        })
      );
    }

    if (path === '/.well-known/mcp.json') {
      return respond(
        Response.json(
          {
            name: 'aisight',
            version: VERSION,
            description: 'Zero-paywall SEO, AEO, GEO & AI-agent visibility auditor',
            endpoint: `${origin}/mcp`,
            transport: 'streamable-http',
            auth: 'none',
            tools: REMOTE_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description, annotations: t.annotations })),
          },
          { headers: { 'Cache-Control': PUBLIC_CACHE, ...CORS_HEADERS, ...SECURITY_HEADERS } }
        )
      );
    }

    if (path === '/.well-known/agent-card.json') {
      return respond(
        Response.json(
          {
            name: 'aisight',
            description: 'Zero-paywall SEO, AEO, GEO & AI-agent visibility auditor',
            url: origin,
            version: VERSION,
            capabilities: { mcp: true, streaming: false },
            endpoints: { mcp: `${origin}/mcp`, auditApi: `${origin}/api/audit` },
          },
          { headers: { 'Cache-Control': PUBLIC_CACHE, ...CORS_HEADERS, ...SECURITY_HEADERS } }
        )
      );
    }

    // Remote MCP endpoint
    if (path === '/mcp') {
      if (request.method === 'POST') {
        return respond(await handleMcpPost(request, origin, clientIp));
      }
      return respond(
        Response.json(
          {
            name: 'aisight-mcp',
            version: VERSION,
            transport: 'streamable-http',
            endpoint: `${origin}/mcp`,
            instructions: 'Send JSON-RPC 2.0 POST requests (initialize, tools/list, tools/call).',
            tools: REMOTE_MCP_TOOLS.map((t) => t.name),
          },
          { headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } }
        )
      );
    }

    // Public rate-limited audit API
    if (path === '/api/audit') {
      const targetUrl = url.searchParams.get('url');
      if (!targetUrl) {
        return respond(
          Response.json({ error: 'Missing ?url= parameter' }, { status: 400, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } })
        );
      }
      const rl = checkRateLimit(clientIp, 15, 60_000);
      if (!rl.allowed) {
        return respond(
          Response.json(
            { error: `Rate limit exceeded. Retry in ${rl.retryAfter}s.` },
            { status: 429, headers: { 'Retry-After': String(rl.retryAfter), ...CORS_HEADERS, ...SECURITY_HEADERS } }
          )
        );
      }
      try {
        const result = await auditPage(targetUrl, { timeoutMs: 8000, allowPrivateNetwork: false });
        if (result.ssrfBlocked) {
          return respond(
            Response.json({ error: 'Blocked private or local address (SSRF protection)' }, { status: 400, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } })
          );
        }
        return respond(
          Response.json(result, {
            headers: {
              'X-RateLimit-Remaining': String(rl.remaining),
              ...CORS_HEADERS,
              ...SECURITY_HEADERS,
            },
          })
        );
      } catch (err) {
        return respond(
          Response.json({ error: err?.message || 'Audit failed' }, { status: 400, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } })
        );
      }
    }

    return respond(
      new Response('Not found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS },
      })
    );
  },
};
