import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseRobotsTxt, evaluateRobots, evaluateAllCrawlers, normalizeRobotsPath } from '../src/crawlers.mjs';
import { isSoft404Html, detectPlatform, isPrivateOrLocalHost, fetchWithTrace } from '../src/http.mjs';
import { parseHtml, countWordsUnicode } from '../src/html-parser.mjs';
import { scanSite, auditPage, checkAgentReadiness } from '../src/scanner.mjs';
import { diffScans, renderDiffMarkdown } from '../src/diff.mjs';
import { renderSarifReport } from '../src/report-sarif.mjs';
import { renderHtmlReport } from '../src/report-html.mjs';
import { generateFixProject } from '../src/fix-project.mjs';

test('RFC 9309 robots.txt parsing, strict token matching, percent-encoding & Content-Signal', () => {
  const txt = `
User-agent: *
Content-Signal: ai-train=yes, search=yes, ai-input=yes
Disallow: /private/
Allow: /private/public-page
Disallow: /*.json$
Disallow: /docs/%7Eadmin

User-agent: bot
Disallow: /

User-agent: GPTBot
Disallow: /

User-agent: PerplexityBot
Allow: /

Sitemap: https://example.com/sitemap.xml
`;
  const parsed = parseRobotsTxt(txt);
  assert.equal(parsed.sitemaps.length, 1);
  assert.equal(parsed.sitemaps[0].url, 'https://example.com/sitemap.xml');
  assert.equal(parsed.contentSignals.length, 1);
  assert.equal(parsed.contentSignals[0].directives.search, 'yes');

  assert.equal(evaluateRobots(parsed, 'Googlebot', '/').allowed, true);
  // Strict token matching: `User-agent: bot` must NOT match Googlebot or ClaudeBot
  assert.equal(evaluateRobots(parsed, 'ClaudeBot', '/').allowed, true);
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/private/secret').allowed, false);
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/private/public-page').allowed, true);
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/data/file.json').allowed, false);
  // RFC 9309 percent-encoding normalization: %7E === ~
  assert.equal(normalizeRobotsPath('/docs/%7euser'), '/docs/~user');
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/docs/~admin').allowed, false);
  assert.equal(evaluateRobots(parsed, 'GPTBot', '/').allowed, false);
  assert.equal(evaluateRobots(parsed, 'PerplexityBot', '/').allowed, true);

  const all = evaluateAllCrawlers(parsed, '/');
  assert.equal(all.length, 28);
  assert.equal(all.find((c) => c.name === 'GPTBot').allowed, false);
  assert.equal(all.find((c) => c.name === 'GoogleOther').allowed, true);
  assert.equal(all.find((c) => c.name === 'AI2Bot').allowed, true);
});

test('soft-404 HTML detection catches HTML returned for non-HTML files', () => {
  assert.equal(isSoft404Html('text/html; charset=utf-8', 'hello'), true);
  assert.equal(isSoft404Html('text/plain', '<!DOCTYPE html><html><body>404</body></html>'), true);
  assert.equal(isSoft404Html('text/plain; charset=utf-8', '# My Site\n\n> Summary\n'), false);
  assert.equal(isSoft404Html('application/xml', '<?xml version="1.0"?><urlset></urlset>'), false);
});

test('platform fingerprinting detects Cloudflare, GoHighLevel, Workers, and Nuxt', () => {
  const p1 = detectPlatform({ server: 'cloudflare', 'x-ghl-serve-region': 'us' }, '');
  assert.ok(p1.includes('Cloudflare'));
  assert.ok(p1.includes('GoHighLevel'));

  const p2 = detectPlatform({ server: 'cloudflare', 'x-agent-front-door': '1' }, '');
  assert.ok(p2.includes('Cloudflare Workers (Agent Front Door)'));

  const p3 = detectPlatform({}, '<script>window.__NUXT__={}</script>');
  assert.ok(p3.includes('Nuxt'));
});

test('SSRF protection blocks private/local hosts, metadata IPs, and mapped IPv6', async () => {
  assert.equal(isPrivateOrLocalHost('localhost'), true);
  assert.equal(isPrivateOrLocalHost('127.0.0.1'), true);
  assert.equal(isPrivateOrLocalHost('169.254.169.254'), true);
  assert.equal(isPrivateOrLocalHost('10.2.3.4'), true);
  assert.equal(isPrivateOrLocalHost('192.168.1.5'), true);
  assert.equal(isPrivateOrLocalHost('172.16.0.1'), true);
  assert.equal(isPrivateOrLocalHost('::1'), true);
  assert.equal(isPrivateOrLocalHost('[::ffff:127.0.0.1]'), true);
  assert.equal(isPrivateOrLocalHost('metadata.google.internal'), true);
  assert.equal(isPrivateOrLocalHost('2130706433'), true);
  assert.equal(isPrivateOrLocalHost('example.com'), false);
  assert.equal(isPrivateOrLocalHost('8.8.8.8'), false);

  const blocked = await fetchWithTrace('http://169.254.169.254/latest/meta-data/', {
    allowPrivateNetwork: false,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.ssrfBlocked, true);
});

test('HTML parser isolates scripts, comments, SVG <title>, extracts Unicode/CJK & multi-currency', () => {
  const html = `<!doctype html><html lang="en"><head>
    <title>Real Head Title</title>
    <meta name="description" content="Short desc">
    <meta name="robots" content="noindex, noai">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta property="og:title" content="Test">
    <link rel="canonical" href="/relative-path">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>
    <script type="application/ld+json">{bad json</script>
    <script>var hidden = "<h1>Fake Script H1</h1><img src='/fake.png'><a href='/fake'>Fake</a> secret words";</script>
    <!-- <h1>Fake Comment H1</h1> <img src="/comment.png"> -->
  </head><body>
    <main>
      <svg><title>SVG Icon Title</title></svg>
      <h1>Main Title</h1>
      <h3>Skipped Level</h3>
      <p>Plans start at $49/month, €39/month, and £29/month with 99.9% uptime and 40% savings.</p>
      <img src="/hero.png">
      <a href="/about">About</a>
    </main>
  </body></html>`;
  const parsed = parseHtml(html, 'https://example.com/');
  assert.equal(parsed.title, 'Real Head Title');
  assert.equal(parsed.h1s.length, 1);
  assert.equal(parsed.h1s[0].text, 'Main Title');
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.links.length, 1);
  assert.equal(parsed.canonicalRaw, '/relative-path');
  assert.deepEqual(parsed.robotsMetaDirectives, ['noindex', 'noai']);
  assert.equal(parsed.jsonLd.length, 2);
  assert.equal(parsed.jsonLd[1].error !== null, true);
  assert.equal(parsed.jsonLdEntities.length, 1);
  assert.deepEqual(parsed.schemaTypes, ['Organization']);
  assert.equal(parsed.headingSkips.length, 1);
  assert.equal(parsed.undatedPricesCount, 3);
  assert.equal(parsed.percentagesCount, 2);
  assert.equal(parsed.bodyText.includes('secret words'), false);
  assert.deepEqual(parsed.analytics, [], 'hyphenated words like heading-1 or og-image must not falsely trigger GA4');

  // Unicode & CJK word counting
  const ja = countWordsUnicode('これは日本語のテスト文章です。検索エンジンとAIアシスタントのために正確にカウントします。');
  assert.ok(ja.wordCount >= 18, `expected CJK wordCount >= 18, got ${ja.wordCount}`);
  const cy = countWordsUnicode('Привет мир проверка подсчета слов');
  assert.equal(cy.wordCount, 5);
});

test('end-to-end scanSite catches deliberate issues + HEAD->GET og:image fallback + SARIF + diff + fix-project', async () => {
  const dupDesc = 'Shared duplicate meta description that appears across both the homepage and the about page of this test website for verification.';
  let port = 0;
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\n');
    }
    if (url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><html><body>Fake soft 404 page</body></html>');
    }
    if (url === '/og.png') {
      if (req.method === 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain' });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(Buffer.from('89504e470d0a1a0a', 'hex'));
    }
    if (url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="en"><head>
        <title>Mock Site Home</title>
        <meta name="description" content="${dupDesc}">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta property="og:image" content="http://127.0.0.1:${port}/og.png">
      </head><body><main>
        <h1>Mock Platform</h1>
        <h3>Jumped Heading</h3>
        <p>Welcome to our site. Compute costs $2.50/hr and delivers 35% better efficiency and 90% availability.</p>
        <a href="/about">About us</a>
      </main></body></html>`);
    }
    if (url === '/about') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="en"><head>
        <title>About Mock Site</title>
        <meta name="description" content="${dupDesc}">
        <meta name="viewport" content="width=device-width, initial-scale=1">
      </head><body><main>
        <h1>About</h1>
        <p>This is a mock site built solely for end-to-end testing of aisight scanner checks and scoring.</p>
      </main></body></html>`);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;

  try {
    const scan = await scanSite(`http://127.0.0.1:${port}`, {
      maxPages: 5,
      useBrowser: false,
      concurrency: 3,
    });
    const ids = new Set(scan.issues.map((i) => i.id));
    assert.ok(ids.has('sitemap-missing'), 'should detect missing sitemap');
    assert.ok(ids.has('duplicate-meta-descriptions'), 'should detect duplicate meta desc');
    assert.ok(ids.has('heading-level-skip'), 'should detect skipped heading');
    assert.ok(ids.has('undated-prices'), 'should detect undated prices');
    assert.ok(ids.has('unsourced-percentages'), 'should detect unsourced percentages');
    assert.ok(ids.has('llms-txt-invalid-or-missing'), 'should detect soft-404 llms.txt');
    assert.ok(scan.agentReadiness.llmsTxt.soft404, 'llms.txt should be flagged soft404');
    assert.ok(ids.has('missing-jsonld'), 'should detect missing JSON-LD');
    // HEAD 405 -> GET 200 image/png must NOT be falsely flagged broken-og-image
    assert.ok(!ids.has('broken-og-image'), 'og:image with HEAD 405 / GET 200 should pass');
    assert.ok(scan.summary.overallScore < 100 && scan.summary.overallScore >= 0);

    // Test SARIF 2.1.0 report
    const sarif = renderSarifReport(scan);
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.name, 'aisight');
    assert.equal(sarif.runs[0].results.length, scan.issues.length);

    // Test HTML report includes search box, copy button, print CSS, and export buttons
    const html = renderHtmlReport(scan);
    assert.ok(html.includes('id="issue-search"'));
    assert.ok(html.includes('copy-btn'));
    assert.ok(html.includes('@media print'));
    assert.ok(html.includes('id="dl-json"'));

    // Test diff null safety + URL count deltas
    const after = structuredClone(scan);
    after.issues = after.issues.filter((i) => i.id !== 'sitemap-missing');
    after.summary.overallScore += 5;
    after.categories.performance.score = null;
    const dupIdx = after.issues.findIndex((i) => i.id === 'duplicate-meta-descriptions');
    if (dupIdx >= 0) after.issues[dupIdx].affectedCount = 1;
    const d = diffScans(scan, after);
    assert.equal(d.resolved.length, 1);
    assert.equal(d.resolved[0].id, 'sitemap-missing');
    const md = renderDiffMarkdown(d);
    assert.ok(!md.includes('| null |'), 'diff markdown must not print raw null');
    assert.ok(md.includes('2 → 1 URLs, -1'), 'diff markdown should include URL count delta');

    // Test fix-project generation
    const tmp = mkdtempSync(join(tmpdir(), 'aisight-fix-'));
    try {
      generateFixProject(scan, tmp, 'aisight');
      assert.ok(existsSync(join(tmp, 'README.md')));
      assert.ok(existsSync(join(tmp, 'PLAN.md')));
      assert.ok(existsSync(join(tmp, 'TASKS.json')));
      assert.ok(existsSync(join(tmp, 'scan', 'report.html')));
      assert.ok(existsSync(join(tmp, 'fixes', 'sitemap.xml')));
      assert.ok(existsSync(join(tmp, 'verify.sh')));
      const tasks = JSON.parse(readFileSync(join(tmp, 'TASKS.json'), 'utf8'));
      assert.equal(tasks.tasks.length, scan.issues.length);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // Test single-page auditPage & checkAgentReadiness
    const pg = await auditPage(`http://127.0.0.1:${port}/about`);
    assert.equal(pg.mode, 'page');
    assert.equal(pg.status, 200);
    const ag = await checkAgentReadiness(`http://127.0.0.1:${port}/`);
    assert.equal(ag.llmsTxt.soft404, true);
  } finally {
    server.close();
  }
});

test('WAF-challenged scan marks HTML categories unmeasured, caps score, and sets blocked band', async () => {
  const longLlms =
    '# Demo Site\n\n> Summary line for demo site.\n\n' +
    'Filler documentation paragraph. '.repeat(35) +
    '\n\n## Key Pages\n- [Home](https://example.com/)\n';

  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\nSitemap: http://127.0.0.1/sitemap.xml\n');
    }
    if (url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(
        '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          '<url><loc>http://127.0.0.1/under-construction</loc></url>' +
          '<url><loc>http://127.0.0.1/legacy-old-2025</loc></url>' +
        '</urlset>'
      );
    }
    if (url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(longLlms);
    }
    res.writeHead(403, { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' });
    res.end('<html><body>Just a moment...</body></html>');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const scan = await scanSite(`http://127.0.0.1:${port}`, {
      maxPages: 5,
      useBrowser: false,
      concurrency: 3,
    });
    assert.equal(scan.summary.wafBlocked, true);
    assert.equal(scan.summary.band, 'blocked');
    assert.equal(scan.summary.grade, 'F');
    assert.ok(scan.summary.overallScore <= 35, `expected score <= 35, got ${scan.summary.overallScore}`);
    assert.equal(scan.categories.body_copy.measured, false);
    assert.equal(scan.categories.body_copy.score, null);
    assert.equal(scan.categories.metadata.score, null);
    assert.equal(scan.categories.performance.score, null);
    assert.equal(scan.categories.structured_data.score, null);
    assert.equal(scan.categories.ai_citability.score, null);
    assert.equal(scan.agentReadiness.llmsTxt.hasLinks, true);
    assert.equal(scan.agentReadiness.llmsTxt.hasH1, true);
    assert.equal(scan.agentReadiness.llmsTxt.sectionCount, 1);
    assert.equal(scan.sitemap.suspiciousUrls.length, 2);
    assert.ok(scan.issues.some((i) => i.id === 'sitemap-stale-or-placeholder-urls'));
    assert.ok(!scan.issues.some((i) => i.id === 'no-analytics'));
  } finally {
    server.close();
  }
});

test('new checks detect noindex, X-Robots-Tag, canonical mismatch, incomplete schema, broken llms links & thin markdown', async () => {
  let port = 0;
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\nDisallow: /secret-doc\nContent-Signal: ai-train=yes, search=no, ai-input=yes\n');
    }
    if (url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(
        `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
          `<url><loc>http://127.0.0.1:${port}/</loc></url>` +
          `<url><loc>http://127.0.0.1:${port}/about</loc></url>` +
        `</urlset>`
      );
    }
    if (url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`# Demo\n\n> Summary\n\n## Links\n- [Broken](http://127.0.0.1:${port}/does-not-exist-404)\n`);
    }
    if (url === '/' && (req.headers.accept || '').includes('text/markdown')) {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', Vary: 'Accept' });
      return res.end('# Stub\n\nOnly six words here.');
    }
    if (url === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex',
      });
      return res.end(`<!doctype html><html lang="en"><head>
        <title>Homepage With Deliberate Errors</title>
        <meta name="description" content="A long enough unique meta description for the homepage testing noindex, schema fields, broken llms links, and thin markdown parity.">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="http://127.0.0.1:${port}/">
        <meta property="og:url" content="http://127.0.0.1:${port}/wrong-og-url">
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage"}</script>
      </head><body><main>
        <h1>Demo Testing Platform</h1>
        <p>${'Detailed concrete platform prose explaining how the service works for developers and buyers across teams. '.repeat(20)}</p>
        <a href="/about">About the company</a>
        <a href="/secret-doc">Secret doc</a>
      </main></body></html>`);
    }
    if (url === '/about') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="en"><head>
        <title>About Page Canonical Farm Test</title>
        <meta name="description" content="A unique description for the about page that wrongly points its canonical back to the homepage URL for canonical farm testing.">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="http://127.0.0.1:${port}/">
      </head><body><main>
        <h1>About Us</h1>
        <p>${'This about page describes our engineering team and methodology with sufficient prose words. '.repeat(12)}</p>
      </main></body></html>`);
    }
    if (url === '/secret-doc') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="en"><head><title>Secret Doc Page Title</title></head><body><main><h1>Secret</h1><p>Content here.</p></main></body></html>`);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  try {
    const scan = await scanSite(`http://127.0.0.1:${port}`, {
      maxPages: 5,
      useBrowser: false,
      concurrency: 3,
    });
    const ids = new Set(scan.issues.map((i) => i.id));
    assert.ok(ids.has('noindex-detected'), 'should flag X-Robots-Tag: noindex');
    assert.ok(ids.has('ai-optout-directives'), 'should flag Content-Signal: search=no');
    assert.ok(ids.has('robots-blocks-inner-pages'), 'should flag inner page blocked by robots.txt');
    assert.ok(ids.has('canonical-mismatch'), 'should flag /about canonical pointing to /');
    assert.ok(ids.has('canonical-og-url-mismatch'), 'should flag canonical vs og:url mismatch');
    assert.ok(ids.has('schema-missing-required-fields'), 'should flag FAQPage missing mainEntity');
    assert.ok(ids.has('llms-txt-broken-links'), 'should flag broken link inside /llms.txt');
    assert.ok(ids.has('markdown-negotiation-thin'), 'should flag thin text/markdown response');
  } finally {
    server.close();
  }
});

test('unreachable site marks HTML categories unmeasured, caps score <= 20, and sets unreachable band', async () => {
  const scan = await scanSite('http://127.0.0.1:1', {
    maxPages: 2,
    useBrowser: false,
    allowPrivateNetwork: true,
    timeoutMs: 2000,
  });
  assert.equal(scan.summary.unreachable, true);
  assert.equal(scan.summary.wafBlocked, false);
  assert.equal(scan.summary.band, 'unreachable');
  assert.equal(scan.summary.grade, 'F');
  assert.equal(scan.summary.renderingMode, 'unreachable');
  assert.ok(scan.summary.overallScore <= 20, `expected score <= 20, got ${scan.summary.overallScore}`);
  assert.equal(scan.categories.body_copy.score, null);
  assert.equal(scan.categories.metadata.score, null);
  assert.equal(scan.categories.performance.score, null);
  assert.equal(scan.categories.structured_data.score, null);
  assert.equal(scan.categories.ai_citability.score, null);
});

test('server.json matches the current MCP Registry schema and package.json mcpName', () => {
  const server = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

  assert.equal(server.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
  assert.equal(server.name, 'io.github.lestercrafton/aisight');
  assert.equal(pkg.mcpName, server.name);
  assert.equal(server.version, pkg.version);
  assert.ok(server.description.length >= 1 && server.description.length <= 100);

  assert.equal(server.packages.length, 1);
  assert.equal(server.packages[0].registryType, 'npm');
  assert.equal(server.packages[0].identifier, pkg.name);
  assert.equal(server.packages[0].version, pkg.version);
  assert.equal(server.packages[0].transport.type, 'stdio');
  assert.deepEqual(server.packages[0].packageArguments, [{ type: 'positional', value: 'mcp' }]);
  assert.equal(server.packages[0].registry_type, undefined);
  assert.equal(server.packages[0].package_arguments, undefined);

  assert.equal(server.remotes.length, 1);
  assert.equal(server.remotes[0].type, 'streamable-http');
  assert.equal(server.remotes[0].url, 'https://aisight.aisight-cli.workers.dev/mcp');
  assert.equal(server.remotes[0].transport_type, undefined);
});

test('package.json bin path is npm 11 canonical so the aisight command survives publish', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, '1.1.0');
  assert.equal(pkg.bin.aisight, 'bin/aisight.mjs');
  assert.equal(pkg.bin.aisight.startsWith('./'), false);
  assert.equal(existsSync(new URL('../bin/aisight.mjs', import.meta.url)), true);
});
