import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseRobotsTxt, evaluateRobots, evaluateAllCrawlers } from '../src/crawlers.mjs';
import { isSoft404Html, detectPlatform } from '../src/http.mjs';
import { parseHtml } from '../src/html-parser.mjs';
import { scanSite } from '../src/scanner.mjs';
import { diffScans } from '../src/diff.mjs';
import { generateFixProject } from '../src/fix-project.mjs';

test('RFC 9309 robots.txt parsing & specificity precedence', () => {
  const txt = `
User-agent: *
Disallow: /private/
Allow: /private/public-page
Disallow: /*.json$

User-agent: GPTBot
Disallow: /

User-agent: PerplexityBot
Allow: /

Sitemap: https://example.com/sitemap.xml
`;
  const parsed = parseRobotsTxt(txt);
  assert.equal(parsed.sitemaps.length, 1);
  assert.equal(parsed.sitemaps[0].url, 'https://example.com/sitemap.xml');

  assert.equal(evaluateRobots(parsed, 'Googlebot', '/').allowed, true);
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/private/secret').allowed, false);
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/private/public-page').allowed, true);
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/data/file.json').allowed, false);
  assert.equal(evaluateRobots(parsed, 'GPTBot', '/').allowed, false);
  assert.equal(evaluateRobots(parsed, 'PerplexityBot', '/').allowed, true);

  const all = evaluateAllCrawlers(parsed, '/');
  assert.equal(all.length, 23);
  assert.equal(all.find((c) => c.name === 'GPTBot').allowed, false);
});

test('soft-404 HTML detection catches HTML returned for non-HTML files', () => {
  assert.equal(isSoft404Html('text/html; charset=utf-8', 'hello'), true);
  assert.equal(isSoft404Html('text/plain', '<!DOCTYPE html><html><body>404</body></html>'), true);
  assert.equal(isSoft404Html('text/plain; charset=utf-8', '# My Site\n\n> Summary\n'), false);
  assert.equal(isSoft404Html('application/xml', '<?xml version="1.0"?><urlset></urlset>'), false);
});

test('platform fingerprinting detects Cloudflare, GoHighLevel, and Workers', () => {
  const p1 = detectPlatform({ server: 'cloudflare', 'x-ghl-serve-region': 'us' }, '');
  assert.ok(p1.includes('Cloudflare'));
  assert.ok(p1.includes('GoHighLevel'));

  const p2 = detectPlatform({ server: 'cloudflare', 'x-agent-front-door': '1' }, '');
  assert.ok(p2.includes('Cloudflare Workers (Agent Front Door)'));
});

test('HTML parser extracts meta, OG, JSON-LD, heading skips, prices, percentages, and strips scripts', () => {
  const html = `<!doctype html><html lang="en"><head>
    <title>Test Microgrid Service</title>
    <meta name="description" content="Short desc">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta property="og:title" content="Test">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>
    <script type="application/ld+json">{bad json</script>
    <script>var hidden = "secret words not visible to reader";</script>
  </head><body>
    <main>
      <h1>Main Title</h1>
      <h3>Skipped Level</h3>
      <p>Plans start at $49/month with 99.9% uptime and 40% savings.</p>
      <img src="/hero.png">
      <a href="/about">About</a>
    </main>
  </body></html>`;
  const parsed = parseHtml(html, 'https://example.com/');
  assert.equal(parsed.title, 'Test Microgrid Service');
  assert.equal(parsed.metaDescription, 'Short desc');
  assert.equal(parsed.og['og:title'], 'Test');
  assert.equal(parsed.jsonLd.length, 2);
  assert.equal(parsed.jsonLd[1].error !== null, true);
  assert.deepEqual(parsed.schemaTypes, ['Organization']);
  assert.equal(parsed.headingSkips.length, 1);
  assert.equal(parsed.headingSkips[0].from, 'h1');
  assert.equal(parsed.headingSkips[0].to, 'h3');
  assert.equal(parsed.imagesMissingAlt.length, 1);
  assert.equal(parsed.undatedPricesCount, 1);
  assert.equal(parsed.percentagesCount, 2);
  assert.equal(parsed.bodyText.includes('secret words'), false);
});

test('end-to-end scanSite catches deliberate issues on local mock server + diff + fix-project', async () => {
  const dupDesc = 'Shared duplicate meta description that appears across both the homepage and the about page of this test website for verification.';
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
    if (url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="en"><head>
        <title>Mock Site Home</title>
        <meta name="description" content="${dupDesc}">
        <meta name="viewport" content="width=device-width, initial-scale=1">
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
  const { port } = server.address();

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
    assert.ok(scan.summary.overallScore < 100 && scan.summary.overallScore >= 0);

    // Test diff
    const after = structuredClone(scan);
    after.issues = after.issues.filter((i) => i.id !== 'sitemap-missing');
    after.summary.overallScore += 5;
    const d = diffScans(scan, after);
    assert.equal(d.resolved.length, 1);
    assert.equal(d.resolved[0].id, 'sitemap-missing');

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
    // llms.txt links beyond 600 bytes detected
    assert.equal(scan.agentReadiness.llmsTxt.hasLinks, true);
    assert.equal(scan.agentReadiness.llmsTxt.hasH1, true);
    assert.equal(scan.agentReadiness.llmsTxt.sectionCount, 1);
    // suspicious sitemap URLs detected
    assert.equal(scan.sitemap.suspiciousUrls.length, 2);
    assert.ok(scan.issues.some((i) => i.id === 'sitemap-stale-or-placeholder-urls'));
    // no false no-analytics warning when HTML couldn't be read
    assert.ok(!scan.issues.some((i) => i.id === 'no-analytics'));
  } finally {
    server.close();
  }
});
