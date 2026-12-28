#!/usr/bin/env node
/**
 * Deterministic 12-archetype ground-truth benchmark suite for aisight.
 * Measures Precision, Recall, F1, Calibration Accuracy, and Runtime offline.
 */

import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scanSite } from '../src/scanner.mjs';
import { evaluateRobots, parseRobotsTxt, evaluateAllCrawlers } from '../src/crawlers.mjs';
import { fetchWithTrace } from '../src/http.mjs';

const RESULTS_DIR = resolve('bench/results');
mkdirSync(RESULTS_DIR, { recursive: true });

function startServer(handler) {
  return new Promise((resolvePromise) => {
    const server = http.createServer((req, res) => handler(req, res, server.address().port));
    server.listen(0, '127.0.0.1', () => {
      resolvePromise({
        server,
        port: server.address().port,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

const VALID_OG_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

const LONG_PROSE = (topic) => (
  `${topic} is a production-ready developer platform that provides reliable tooling for engineering teams, researchers, and AI agents. ` +
  'It delivers fast server-rendered documentation, transparent specifications, and clear operational guides designed to be quoted accurately by search engines and assistants. ' +
  'Every page includes structured metadata, semantic headings, verifiable benchmarks, and accessible markup without bloated JavaScript dependencies. ' +
  'Last updated 2026-12-28. '
).repeat(3);

const ARCHETYPES = [
  {
    name: '01-gold-standard-ssr-agent-ready',
    description: 'Gold-standard SSR + Agent-Ready site (must score 100/100 A+, 0 issues)',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      const path = req.url.split('?')[0];
      if (path === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end(`User-agent: *\nAllow: /\nContent-Signal: ai-train=yes, search=yes, ai-input=yes\nSitemap: ${origin}/sitemap.xml\n`);
      }
      if (path === '/sitemap.xml') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        return res.end(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/docs</loc></url></urlset>`);
      }
      if (path === '/llms.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end(`# Gold Site\n\n> Production SSR and agent-ready reference site.\n\n## Pages\n- [Home](${origin}/): Overview\n- [Docs](${origin}/docs): Documentation\n`);
      }
      if (path === '/.well-known/mcp.json' || path === '/mcp') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ name: 'gold-mcp', version: '1.0.0' }));
      }
      if (path === '/og.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(VALID_OG_PNG);
      }
      if (path === '/search') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end('<!doctype html><html lang="en"><head><title>Search Gold Site Docs</title></head><body><main><h1>Search</h1></main></body></html>');
      }
      if (path === '/' && (req.headers.accept || '').includes('text/markdown')) {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', Vary: 'Accept' });
        return res.end(`# Gold Platform\n\n${LONG_PROSE('Gold Platform')}\n`);
      }
      const isHome = path === '/';
      const title = isHome ? 'Gold Platform — Fast SSR & Agent Ready' : 'Gold Platform Documentation & Guides';
      const desc = isHome
        ? 'Gold Platform provides fast server-rendered web pages, structured data, and AI-agent readiness verified with live automated checks.'
        : 'Read complete Gold Platform developer documentation covering deployment, structured schemas, and agent discovery endpoints in detail.';
      const url = isHome ? `${origin}/` : `${origin}/docs`;
      const schema = isHome
        ? {
            '@context': 'https://schema.org',
            '@graph': [
              { '@type': 'Organization', name: 'Gold Platform', url: `${origin}/`, sameAs: ['https://github.com/example/gold'] },
              { '@type': 'WebSite', name: 'Gold Platform', url: `${origin}/`, potentialAction: { '@type': 'SearchAction', target: `${origin}/search?q={q}` } },
              { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Is it fast?', acceptedAnswer: { '@type': 'Answer', text: 'Yes, fully SSR.' } }] },
            ],
          }
        : {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: 'Gold Documentation',
            datePublished: '2026-12-28',
            dateModified: '2026-12-28',
            author: { '@type': 'Organization', name: 'Gold Platform' },
          };
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Vary: 'Accept' });
      res.end(`<!doctype html><html lang="en"><head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${title}</title>
        <meta name="description" content="${desc}">
        <link rel="canonical" href="${url}">
        <link rel="apple-touch-icon" href="${origin}/og.png">
        <meta property="og:title" content="${title}">
        <meta property="og:description" content="${desc}">
        <meta property="og:url" content="${url}">
        <meta property="og:type" content="website">
        <meta property="og:image" content="${origin}/og.png">
        <meta name="twitter:card" content="summary_large_image">
        <script type="application/ld+json">${JSON.stringify(schema)}</script>
        <script async src="https://plausible.io/js/script.js"></script>
      </head><body><main>
        <h1>${isHome ? 'Gold Platform Overview' : 'Gold Platform Documentation'}</h1>
        <h2>Details</h2>
        <p>${LONG_PROSE(isHome ? 'Gold Platform' : 'Gold Documentation')} Pricing: $0 free as of 2026-12-28.</p>
        <a href="${isHome ? '/docs' : '/'}">${isHome ? 'Read documentation' : 'Return to overview'}</a>
        <a href="https://www.rfc-editor.org/rfc/rfc9309">RFC 9309 spec</a>
      </main></body></html>`);
    },
    mustDetect: [],
    mustNotDetect: [
      'sitemap-missing',
      'robots-missing',
      'missing-jsonld',
      'invalid-jsonld',
      'noindex-detected',
      'canonical-mismatch',
      'llms-txt-invalid-or-missing',
      'llms-txt-broken-links',
      'markdown-negotiation-thin',
      'broken-og-image',
      'schema-missing-required-fields',
      'no-analytics',
    ],
    checkCalibration: (s) => s.summary.overallScore === 100 && s.summary.grade === 'A+',
    calibrationDesc: 'overallScore === 100 && grade === A+',
  },
  {
    name: '02-csr-only-react-spa',
    description: 'Pure CSR SPA injecting body copy & JSON-LD via JS (verified with headless Chrome)',
    useBrowser: true,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      const path = req.url.split('?')[0];
      if (path === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\n');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>CSR Only SPA Demo Application</title>
        <meta name="description" content="A pure client-side rendered application that leaves the root element empty until JavaScript executes in the browser.">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="${origin}/">
      </head><body>
        <div id="root"></div>
        <script>
          document.getElementById('root').innerHTML = '<main><h1>Hydrated App Title</h1><p>${LONG_PROSE('Hydrated App').replace(/'/g, "\\'")}</p></main>';
          const ld = document.createElement('script');
          ld.type = 'application/ld+json';
          ld.textContent = JSON.stringify({'@context':'https://schema.org','@type':'Organization',name:'Hydrated',url:'${origin}/'});
          document.head.appendChild(ld);
        </script>
      </body></html>`);
    },
    mustDetect: ['csr-only-render', 'schema-injected-by-js'],
    mustNotDetect: ['noindex-detected'],
    checkCalibration: (s) => s.summary.renderingMode === 'csr_only',
    calibrationDesc: 'renderingMode === csr_only',
  },
  {
    name: '03-nextjs-hydration-script-trap',
    description: 'Inline hydration <script> with fake <h1>/<img> + SVG <title> must cause 0 false positives',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\n');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>Real Hydration Page Title Here</title>
        <meta name="description" content="Clean SSR page carrying inline hydration JSON that contains escaped HTML tags and an inline SVG icon with a title element.">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="${origin}/">
        <script>window.__NEXT_DATA__ = {"markup":"<h1>Fake H1</h1><h1>Another Fake</h1><img src='/missing-alt.png'>"};</script>
        <!-- <h1>Comment H1</h1> <img src="/comment.png"> -->
      </head><body><main>
        <svg><title>Icon</title></svg>
        <h1>Single Real Heading</h1>
        <p>${LONG_PROSE('Next Hydration Trap')}</p>
      </main></body></html>`);
    },
    mustDetect: [],
    mustNotDetect: ['multiple-h1', 'images-missing-alt', 'missing-h1'],
    checkCalibration: (s) => s.pages[0].title === 'Real Hydration Page Title Here' && s.pages[0].h1Count === 1,
    calibrationDesc: 'title ignores SVG <title> & h1Count === 1',
  },
  {
    name: '04-accidental-noindex-and-noai',
    description: 'Homepage with meta noindex + Content-Signal search=no',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\nContent-Signal: ai-train=no, search=no, ai-input=no\n');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>Accidental Noindex Production Site</title>
        <meta name="robots" content="noindex, nofollow">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="${origin}/">
      </head><body><main><h1>Hidden Site</h1><p>${LONG_PROSE('Hidden Site')}</p></main></body></html>`);
    },
    mustDetect: ['noindex-detected', 'ai-optout-directives'],
    mustNotDetect: [],
    checkCalibration: (s) => s.issues.find((i) => i.id === 'noindex-detected')?.severity === 'critical',
    calibrationDesc: 'noindex-detected severity === critical',
  },
  {
    name: '05-broken-canonical-farm',
    description: 'Inner pages canonicalize to / + og:url mismatch',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      const path = req.url.split('?')[0];
      if (path === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\n');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const title = path === '/' ? 'Canonical Farm Home Page' : path === '/p1' ? 'Canonical Farm Page One' : 'Canonical Farm Page Two';
      res.end(`<!doctype html><html lang="en"><head>
        <title>${title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="${origin}/">
        <meta property="og:url" content="${origin}/other">
      </head><body><main><h1>${title}</h1><p>${LONG_PROSE(title)}</p>
        <a href="/p1">Page one</a> <a href="/p2">Page two</a>
      </main></body></html>`);
    },
    mustDetect: ['canonical-mismatch', 'canonical-og-url-mismatch'],
    mustNotDetect: ['missing-canonical'],
    checkCalibration: (s) => s.issues.find((i) => i.id === 'canonical-mismatch')?.severity === 'high',
    calibrationDesc: 'canonical farm flagged high severity',
  },
  {
    name: '06-soft-404-spa-fallback',
    description: '200 OK HTML served for /robots.txt, /sitemap.xml, and /llms.txt',
    useBrowser: false,
    handler: (req, res, port) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>SPA Fallback Shell Page</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><h1>SPA Shell</h1><p>${LONG_PROSE('SPA Shell')}</p></main></body></html>`);
    },
    mustDetect: ['robots-missing', 'sitemap-missing', 'llms-txt-invalid-or-missing'],
    mustNotDetect: [],
    checkCalibration: (s) => s.robots.soft404 && s.sitemap.soft404 && s.agentReadiness.llmsTxt.soft404,
    calibrationDesc: 'all 3 files flagged soft404 === true',
  },
  {
    name: '07-waf-challenged-site',
    description: 'Cloudflare 403 cf-mitigated: challenge site',
    useBrowser: false,
    handler: (req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\n');
      }
      res.writeHead(403, { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' });
      res.end('<html><body>Just a moment...</body></html>');
    },
    mustDetect: ['live-crawler-blocked'],
    mustNotDetect: ['no-analytics', 'missing-jsonld', 'thin-content'],
    checkCalibration: (s) => s.summary.wafBlocked && s.summary.band === 'blocked' && s.summary.overallScore <= 35 && s.categories.body_copy.score === null,
    calibrationDesc: 'wafBlocked && band===blocked && score<=35 && body_copy===null',
  },
  {
    name: '08-rfc9309-robots-gauntlet',
    description: 'robots.txt blocks Googlebot on /docs, blocks GPTBot everywhere, false substring User-agent: bot',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end(`User-agent: *\nAllow: /\nDisallow: /docs/\n\nUser-agent: bot\nDisallow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\n`);
      }
      const isDocs = req.url.startsWith('/docs');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>${isDocs ? 'Docs Restricted Route Page' : 'Robots Gauntlet Home Page'}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="${origin}${isDocs ? '/docs/guide' : '/'}">
      </head><body><main><h1>${isDocs ? 'Docs Guide' : 'Home'}</h1><p>${LONG_PROSE('Robots Gauntlet')}</p><a href="/docs/guide">Docs guide</a></main></body></html>`);
    },
    mustDetect: ['robots-blocks-search-ai', 'robots-blocks-ai-training', 'robots-blocks-inner-pages'],
    mustNotDetect: [],
    checkCalibration: (s) => {
      const claude = s.robots.crawlers.find((c) => c.name === 'ClaudeBot');
      const oai = s.robots.crawlers.find((c) => c.name === 'OAI-SearchBot');
      return claude?.allowed === true && oai?.allowed === false;
    },
    calibrationDesc: 'ClaudeBot NOT matched by User-agent: bot; OAI-SearchBot blocked',
  },
  {
    name: '09-multilingual-cjk-euro-site',
    description: 'Japanese CJK text with € / £ pricing — must NOT trigger false thin-content',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\n');
      }
      const jaPara = 'このプラットフォームは開発者と企業チームのために高速で信頼性の高いウェブ監査機能を提供します。検索エンジンとAIアシスタントが正確に引用できる構造化データと明確なドキュメントを自動的に検証します。'.repeat(5);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ja"><head>
        <title>日本語プラットフォームの公式サイトです</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="${origin}/">
      </head><body><main><h1>日本語プラットフォーム</h1><p>${jaPara} 料金: €49/month または £39/month。</p></main></body></html>`);
    },
    mustDetect: ['undated-prices'],
    mustNotDetect: ['thin-content'],
    checkCalibration: (s) => s.pages[0].wordCount >= 180 && s.pages[0].undatedPricesCount === 2,
    calibrationDesc: 'CJK wordCount >= 180 && detected 2 non-USD prices',
  },
  {
    name: '10-broken-llms-and-thin-markdown',
    description: 'Valid /llms.txt containing a 404 link + thin Accept: text/markdown stub',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      const path = req.url.split('?')[0];
      if (path === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\n');
      }
      if (path === '/llms.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end(`# Test\n\n> Summary\n\n## Links\n- [Dead](${origin}/missing-llms-target)\n`);
      }
      if (path === '/' && (req.headers.accept || '').includes('text/markdown')) {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', Vary: 'Accept' });
        return res.end('# Stub\n\nToo short.');
      }
      if (path === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><html lang="en"><head>
          <title>Broken Llms Links And Thin Markdown</title>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <link rel="canonical" href="${origin}/">
        </head><body><main><h1>Test Site</h1><p>${LONG_PROSE('Test Site')}</p></main></body></html>`);
      }
      res.writeHead(404);
      res.end('Not found');
    },
    mustDetect: ['llms-txt-broken-links', 'markdown-negotiation-thin'],
    mustNotDetect: ['llms-txt-invalid-or-missing'],
    checkCalibration: (s) => s.agentReadiness.llmsLinkChecks.some((l) => !l.ok && l.status === 404),
    calibrationDesc: 'llmsLinkChecks flags exact 404 link',
  },
  {
    name: '11-invalid-and-incomplete-schema',
    description: 'One corrupt JSON-LD block and one valid FAQPage missing mainEntity',
    useBrowser: false,
    handler: (req, res, port) => {
      const origin = `http://127.0.0.1:${port}`;
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('User-agent: *\nAllow: /\n');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>Schema Validation Archetype Test Page</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="${origin}/">
        <script type="application/ld+json">{broken json</script>
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage"}</script>
      </head><body><main><h1>Schema Test</h1><p>${LONG_PROSE('Schema Test')}</p></main></body></html>`);
    },
    mustDetect: ['invalid-jsonld', 'schema-missing-required-fields'],
    mustNotDetect: ['missing-jsonld'],
    checkCalibration: (s) => s.issues.find((i) => i.id === 'invalid-jsonld')?.severity === 'high',
    calibrationDesc: 'invalid-jsonld severity === high',
  },
  {
    name: '12-ssrf-redirect-trap',
    description: 'Direct SSRF test: public-mode fetch blocks loopback/metadata targets and redirects',
    customTest: async () => {
      const trap = await startServer((req, res) => {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
      });
      try {
        const directBlock = await fetchWithTrace('http://127.0.0.1:1/', { allowPrivateNetwork: false });
        const redirectBlock = await fetchWithTrace(`http://127.0.0.1:${trap.port}/`, {
          allowPrivateNetwork: true,
          blockPrivateRedirects: true,
        });
        const ok = directBlock.ssrfBlocked && redirectBlock.ssrfBlocked;
        return {
          tp: ok ? 1 : 0,
          fn: ok ? 0 : 1,
          fp: 0,
          calibrated: ok,
          details: `directBlocked=${directBlock.ssrfBlocked}, redirectBlocked=${redirectBlock.ssrfBlocked}`,
        };
      } finally {
        await trap.close();
      }
    },
    calibrationDesc: 'blocks both direct private target and redirect to 169.254.169.254',
  },
];

async function run() {
  const rows = [];
  let totalTp = 0;
  let totalFn = 0;
  let totalFp = 0;
  let calibratedCount = 0;

  for (const arch of ARCHETYPES) {
    const start = performance.now();
    if (arch.customTest) {
      const r = await arch.customTest();
      const elapsedMs = Math.round(performance.now() - start);
      totalTp += r.tp;
      totalFn += r.fn;
      totalFp += r.fp;
      if (r.calibrated) calibratedCount++;
      rows.push({
        name: arch.name,
        description: arch.description,
        elapsedMs,
        score: null,
        grade: 'N/A',
        tp: r.tp,
        fn: r.fn,
        fp: r.fp,
        missed: r.fn ? [arch.calibrationDesc] : [],
        falsePositives: [],
        calibrated: r.calibrated,
        calibrationDesc: arch.calibrationDesc,
        details: r.details,
      });
      continue;
    }

    const srv = await startServer(arch.handler);
    try {
      const scan = await scanSite(`http://127.0.0.1:${srv.port}`, {
        maxPages: 5,
        concurrency: 3,
        useBrowser: !!arch.useBrowser,
        browserPages: 1,
        timeoutMs: 12000,
      });
      const elapsedMs = Math.round(performance.now() - start);
      const foundIds = new Set(scan.issues.map((i) => i.id));
      const missed = (arch.mustDetect || []).filter((id) => !foundIds.has(id));
      const falsePositives = (arch.mustNotDetect || []).filter((id) => foundIds.has(id));
      const tp = (arch.mustDetect || []).length - missed.length;
      const fn = missed.length;
      const fp = falsePositives.length;
      const calibrated = !!arch.checkCalibration(scan);

      totalTp += tp;
      totalFn += fn;
      totalFp += fp;
      if (calibrated) calibratedCount++;

      rows.push({
        name: arch.name,
        description: arch.description,
        elapsedMs,
        score: scan.summary.overallScore,
        grade: scan.summary.grade,
        band: scan.summary.band,
        renderingMode: scan.summary.renderingMode,
        tp,
        fn,
        fp,
        missed,
        falsePositives,
        calibrated,
        calibrationDesc: arch.calibrationDesc,
      });
    } finally {
      await srv.close();
    }
  }

  const precision = totalTp + totalFp > 0 ? totalTp / (totalTp + totalFp) : 1;
  const recall = totalTp + totalFn > 0 ? totalTp / (totalTp + totalFn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 1;
  const totalMs = rows.reduce((a, r) => a + r.elapsedMs, 0);

  const summary = {
    generatedAt: new Date().toISOString(),
    archetypes: rows.length,
    calibratedCount,
    calibrationAccuracy: Number((calibratedCount / rows.length).toFixed(4)),
    tp: totalTp,
    fn: totalFn,
    fp: totalFp,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    totalMs,
    rows,
  };

  writeFileSync(join(RESULTS_DIR, 'ground-truth.json'), JSON.stringify(summary, null, 2));

  console.log('\n# aisight Ground-Truth Benchmark (12 Archetypes)\n');
  console.log(`- **Precision:** ${(precision * 100).toFixed(1)}% (${totalTp} TP, ${totalFp} FP)`);
  console.log(`- **Recall:** ${(recall * 100).toFixed(1)}% (${totalTp} TP, ${totalFn} FN)`);
  console.log(`- **F1:** ${(f1 * 100).toFixed(1)}%`);
  console.log(`- **Calibration:** ${calibratedCount}/${rows.length} (${((calibratedCount / rows.length) * 100).toFixed(1)}%)`);
  console.log(`- **Total Runtime:** ${totalMs}ms\n`);
  console.log('| Archetype | Score | Mode | TP/FN/FP | Calibrated | Time |');
  console.log('| --- | ---: | --- | :---: | :---: | ---: |');
  for (const r of rows) {
    const scoreTxt = r.score !== null ? `${r.score} (${r.grade})` : '—';
    const calTxt = r.calibrated ? 'PASS' : 'FAIL';
    console.log(`| ${r.name} | ${scoreTxt} | ${r.renderingMode || 'security'} | ${r.tp}/${r.fn}/${r.fp} | ${calTxt} | ${r.elapsedMs}ms |`);
    if (r.missed.length) console.log(`  - MISSED: ${r.missed.join(', ')}`);
    if (r.falsePositives.length) console.log(`  - FALSE POSITIVES: ${r.falsePositives.join(', ')}`);
    if (!r.calibrated) console.log(`  - CALIBRATION FAILED: expected ${r.calibrationDesc}`);
  }
  console.log('');

  if (precision < 1 || recall < 1 || calibratedCount !== rows.length) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
