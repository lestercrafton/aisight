/**
 * Pure Web-API aisight scanner core (ZERO node:* imports).
 * Runs identically in Node.js 20+ and Cloudflare Workers.
 */

import { VERSION } from './version.mjs';
import {
  HTML_ACCEPT,
  MARKDOWN_ACCEPT,
  detectPlatform,
  detectWafChallenge,
  fetchWithTrace,
  isSoft404Html,
  mapLimit,
  normalizeTargetUrl,
} from './http.mjs';
import {
  BROWSER_UA,
  CRAWLERS,
  evaluateAllCrawlers,
  evaluateRobots,
  parseRobotsTxt,
} from './crawlers.mjs';
import { countWordsUnicode, parseHtml } from './html-parser.mjs';
import { evaluateScan } from './checks.mjs';

const STATIC_EXT_RX =
  /\.(png|jpe?g|gif|webp|avif|svg|ico|pdf|zip|tar|gz|mp4|webm|mp3|wav|woff2?|ttf|eot|css|js|mjs|json|xml|txt|csv|rss|atom|dmg|exe)$/i;

const API_PATH_RX = /^\/(v\d+|api)\//i;

const SUSPICIOUS_SITEMAP_RX =
  /(under-construction|coming-soon|old-20\d\d|test-page|draft|staging)/i;

const LIGHTWEIGHT_CRAWLERS = ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'GPTBot', 'ClaudeBot', 'PerplexityBot'];

const INNER_ROBOTS_CHECK_CRAWLERS = [
  'Googlebot',
  'Bingbot',
  'OAI-SearchBot',
  'Claude-SearchBot',
  'PerplexityBot',
];

function normalizePageUrl(rawUrl, apexHost) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const h = u.hostname.toLowerCase().replace(/^www\./, '');
    if (h !== apexHost) return null;
    if (STATIC_EXT_RX.test(u.pathname)) return null;
    if (API_PATH_RX.test(u.pathname)) return null;
    u.hash = '';
    if (u.search && !/[?&]page=/i.test(u.search)) {
      u.search = '';
    }
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return null;
  }
}

function parseSitemapXml(xml = '') {
  const locs = [];
  const sitemaps = [];
  const isIndex = /<sitemapindex\b/i.test(xml);
  if (isIndex) {
    const smRx = /<sitemap\b[\s\S]*?<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>[\s\S]*?<\/sitemap>/gi;
    let m;
    while ((m = smRx.exec(xml))) sitemaps.push(m[1].trim());
  } else {
    const locRx = /<url\b[\s\S]*?<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>[\s\S]*?<\/url>/gi;
    let m;
    while ((m = locRx.exec(xml))) locs.push(m[1].trim());
    if (locs.length === 0) {
      const bareRx = /<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/gi;
      while ((m = bareRx.exec(xml))) locs.push(m[1].trim());
    }
  }
  return { isIndex, locs, sitemaps };
}

function extractMarkdownLinks(mdText = '', maxLinks = 12) {
  const urls = [];
  const seen = new Set();
  const rx = /\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/g;
  let m;
  while ((m = rx.exec(String(mdText || '')))) {
    const u = m[1].replace(/[.,;]+$/, '');
    if (!seen.has(u)) {
      seen.add(u);
      urls.push(u);
      if (urls.length >= maxLinks) break;
    }
  }
  return urls;
}

function mergeHeaders(base, extra = {}) {
  return { ...extra, ...base };
}

/**
 * Inspect robots.txt only (fast command).
 */
export async function checkRobotsOnly(inputUrl, path = '/', opts = {}) {
  const target = normalizeTargetUrl(inputUrl);
  const allowPrivate = opts.allowPrivateNetwork ?? target.isLocal;
  const timeoutMs = opts.timeoutMs || 10000;
  const extraHeaders = opts.extraHeaders || {};
  const robotsUrl = `${target.origin}/robots.txt`;
  const res = await fetchWithTrace(robotsUrl, {
    headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: 'text/plain,*/*;q=0.8' }, extraHeaders),
    timeoutMs,
    allowPrivateNetwork: allowPrivate,
    blockPrivateRedirects: !allowPrivate,
  });
  const soft404 = res.ok && isSoft404Html(res.contentType, res.body);
  const found = res.ok && !soft404;
  const parsed = found
    ? parseRobotsTxt(res.body)
    : { groups: [], sitemaps: [], contentSignals: [], lineCount: 0 };
  const crawlers = evaluateAllCrawlers(parsed, path);
  return {
    target: target.origin,
    robotsUrl,
    path,
    found,
    status: res.status,
    soft404,
    ssrfBlocked: !!res.ssrfBlocked,
    contentType: res.contentType,
    sitemaps: parsed.sitemaps.map((s) => s.url),
    contentSignals: parsed.contentSignals,
    crawlers,
    blockedCount: crawlers.filter((c) => !c.allowed).length,
    raw: found ? res.body.slice(0, 8000) : '',
    error: res.error,
  };
}

/**
 * Fast probe of llms.txt (+ link checks), Markdown negotiation parity, MCP discovery,
 * and AI crawler robots.txt access.
 */
export async function checkAgentReadiness(inputUrl, opts = {}) {
  const target = normalizeTargetUrl(inputUrl);
  const allowPrivate = opts.allowPrivateNetwork ?? target.isLocal;
  const timeoutMs = opts.timeoutMs || 10000;
  const extraHeaders = opts.extraHeaders || {};
  const maxLlmsLinks = opts.maxLlmsLinks ?? 10;
  const fetchOpts = {
    timeoutMs,
    allowPrivateNetwork: allowPrivate,
    blockPrivateRedirects: !allowPrivate,
  };

  const startOrigin = target.isLocal ? target.origin : target.httpsOrigin;

  const [homeHtmlRes, homeMdRes, robotsRes] = await Promise.all([
    fetchWithTrace(`${startOrigin}/`, {
      ...fetchOpts,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
    }),
    fetchWithTrace(`${startOrigin}/`, {
      ...fetchOpts,
      headers: mergeHeaders({ 'User-Agent': 'aisight-agent/1.0', Accept: MARKDOWN_ACCEPT }, extraHeaders),
    }),
    fetchWithTrace(`${startOrigin}/robots.txt`, {
      ...fetchOpts,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: 'text/plain,*/*;q=0.8' }, extraHeaders),
    }),
  ]);

  let canonicalOrigin = startOrigin;
  if (homeHtmlRes.ok && homeHtmlRes.finalUrl) {
    try {
      const fu = new URL(homeHtmlRes.finalUrl);
      const fh = fu.hostname.toLowerCase().replace(/^www\./, '');
      if (fh === target.apexHost) canonicalOrigin = fu.origin;
    } catch {
      // keep startOrigin
    }
  }

  const robotsSoft404 = robotsRes.ok && isSoft404Html(robotsRes.contentType, robotsRes.body);
  const robotsParsed = robotsRes.ok && !robotsSoft404
    ? parseRobotsTxt(robotsRes.body)
    : { groups: [], sitemaps: [], contentSignals: [], lineCount: 0 };
  const crawlers = evaluateAllCrawlers(robotsParsed, '/');

  const agentPaths = opts.lightweight
    ? ['/llms.txt', '/llms-full.txt', '/.well-known/mcp.json', '/mcp', '/.well-known/agent-card.json']
    : [
        '/llms.txt',
        '/llms-full.txt',
        '/.well-known/mcp.json',
        '/mcp',
        '/api/mcp',
        '/.well-known/agent.json',
        '/.well-known/agent-card.json',
        '/.well-known/agent-square.json',
        '/.well-known/oauth-protected-resource',
        '/openapi.json',
        '/search?q=test',
      ];

  const agentResults = await mapLimit(agentPaths, 5, async (p) => {
    const res = await fetchWithTrace(`${canonicalOrigin}${p}`, {
      ...fetchOpts,
      headers: mergeHeaders(
        { 'User-Agent': BROWSER_UA, Accept: 'text/plain,text/markdown,application/json,*/*;q=0.5' },
        extraHeaders
      ),
    });
    const soft404 = res.ok && !p.startsWith('/search') && isSoft404Html(res.contentType, res.body);
    const fullOkBody = res.ok && !soft404 ? res.body : '';
    return {
      path: p,
      url: `${canonicalOrigin}${p}`,
      status: res.status,
      ok: res.ok && !soft404,
      soft404,
      contentType: res.contentType,
      bytes: res.bytes,
      bodySample: fullOkBody.slice(0, 600),
      ...(p === '/llms.txt'
        ? {
            llmsBody: fullOkBody,
            llmsMetrics: {
              hasH1: /^#\s+\S/m.test(fullOkBody),
              hasBlockquote: /^>\s+\S/m.test(fullOkBody),
              hasLinks: /\[[^\]]+\]\(https?:\/\//.test(fullOkBody),
              sectionCount: (fullOkBody.match(/^##\s+/gm) || []).length,
            },
          }
        : {}),
    };
  });

  const llmsRes = agentResults.find((r) => r.path === '/llms.txt');
  const llmsUrls = llmsRes?.ok ? extractMarkdownLinks(llmsRes.llmsBody || '', maxLlmsLinks) : [];
  const llmsLinkChecks = await mapLimit(llmsUrls, 4, async (url) => {
    let res = await fetchWithTrace(url, {
      method: 'HEAD',
      timeoutMs: Math.min(timeoutMs, 8000),
      allowPrivateNetwork: allowPrivate,
      blockPrivateRedirects: true,
      headers: { 'User-Agent': BROWSER_UA },
    });
    if (res.status === 405 || res.status === 403 || res.status === 0) {
      if (!res.ssrfBlocked) {
        res = await fetchWithTrace(url, {
          method: 'GET',
          timeoutMs: Math.min(timeoutMs, 8000),
          maxBodyBytes: 4096,
          allowPrivateNetwork: allowPrivate,
          blockPrivateRedirects: true,
          headers: { 'User-Agent': BROWSER_UA },
        });
      }
    }
    return { url, status: res.status, ok: res.ok, error: res.error };
  });

  const homeParsed = homeHtmlRes.ok && (homeHtmlRes.contentType || '').toLowerCase().includes('text/html')
    ? parseHtml(homeHtmlRes.body, homeHtmlRes.finalUrl)
    : null;
  const htmlWords = homeParsed ? homeParsed.wordCount : 0;
  const mdSupported = homeMdRes.ok && /text\/(markdown|plain)/i.test(homeMdRes.contentType || '');
  const mdWords = mdSupported ? countWordsUnicode(homeMdRes.body).wordCount : 0;
  const llmsMetrics = llmsRes?.llmsMetrics || { hasH1: false, hasBlockquote: false, hasLinks: false, sectionCount: 0 };

  const mcpEndpoints = agentResults.filter(
    (r) =>
      ['/mcp', '/api/mcp', '/.well-known/mcp.json', '/.well-known/oauth-protected-resource'].includes(r.path) &&
      (r.ok || r.status === 401 || r.status === 405) &&
      !r.soft404
  );

  return {
    target: canonicalOrigin,
    llmsTxt: {
      url: `${canonicalOrigin}/llms.txt`,
      status: llmsRes?.status || 0,
      soft404: !!llmsRes?.soft404,
      contentType: llmsRes?.contentType || '',
      bytes: llmsRes?.bytes || 0,
      valid: !!llmsRes?.ok && llmsRes.bytes > 20,
      hasH1: llmsMetrics.hasH1,
      hasBlockquote: llmsMetrics.hasBlockquote,
      hasLinks: llmsMetrics.hasLinks,
      sectionCount: llmsMetrics.sectionCount,
    },
    llmsLinkChecks,
    llmsFullTxt: {
      url: `${canonicalOrigin}/llms-full.txt`,
      status: agentResults.find((r) => r.path === '/llms-full.txt')?.status || 0,
      ok: !!agentResults.find((r) => r.path === '/llms-full.txt')?.ok,
      soft404: !!agentResults.find((r) => r.path === '/llms-full.txt')?.soft404,
      bytes: agentResults.find((r) => r.path === '/llms-full.txt')?.bytes || 0,
    },
    markdownNegotiation: {
      supported: mdSupported,
      contentType: homeMdRes.contentType || '',
      varyHeader: homeMdRes.headers?.vary || null,
      markdownWords: mdWords,
      htmlWords,
      parityRatio: htmlWords > 0 && mdSupported ? Number((mdWords / htmlWords).toFixed(2)) : null,
    },
    mcpFound: mcpEndpoints.length > 0,
    mcpEndpoints: mcpEndpoints.map((e) => ({ path: e.path, status: e.status, contentType: e.contentType })),
    contentSignals: robotsParsed.contentSignals,
    robotsBlockedSearchAi: crawlers.filter((c) => (c.purpose === 'search' || c.purpose === 'ai_search') && !c.allowed),
    linkHeader: homeHtmlRes.headers?.link || null,
    discoveredEndpoints: agentResults
      .filter((r) => r.ok || r.status === 401 || r.status === 405)
      .map(({ bodySample, llmsBody, llmsMetrics: _m, ...rest }) => rest),
  };
}

/**
 * Fast single-page SEO/AEO/GEO audit (1 HTML fetch + robots.txt + evaluation).
 */
export async function auditPage(inputUrl, opts = {}) {
  const startedAt = new Date().toISOString();
  const scanStartPerf = performance.now();
  const target = normalizeTargetUrl(inputUrl);
  const allowPrivate = opts.allowPrivateNetwork ?? target.isLocal;
  const timeoutMs = opts.timeoutMs || 12000;
  const extraHeaders = opts.extraHeaders || {};
  const fetchOpts = {
    timeoutMs,
    allowPrivateNetwork: allowPrivate,
    blockPrivateRedirects: !allowPrivate,
  };

  const [pageRes, robotsRes] = await Promise.all([
    fetchWithTrace(target.inputUrl, {
      ...fetchOpts,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
    }),
    fetchWithTrace(`${target.origin}/robots.txt`, {
      ...fetchOpts,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: 'text/plain,*/*;q=0.8' }, extraHeaders),
    }),
  ]);

  const waf = detectWafChallenge(pageRes.status, pageRes.headers, pageRes.body);
  const isHtml = (pageRes.contentType || '').toLowerCase().includes('text/html');
  const parsed = isHtml && pageRes.ok ? parseHtml(pageRes.body, pageRes.finalUrl) : null;
  const robotsSoft404 = robotsRes.ok && isSoft404Html(robotsRes.contentType, robotsRes.body);
  const robotsFound = robotsRes.ok && !robotsSoft404;
  const robotsParsed = robotsFound
    ? parseRobotsTxt(robotsRes.body)
    : { groups: [], sitemaps: [], contentSignals: [], lineCount: 0 };

  const targetPath = (() => {
    try {
      const u = new URL(pageRes.finalUrl || target.inputUrl);
      return u.pathname + u.search;
    } catch {
      return '/';
    }
  })();

  const securityHeaders = {
    hsts: pageRes.headers['strict-transport-security'] || null,
    xContentTypeOptions: pageRes.headers['x-content-type-options'] || null,
    referrerPolicy: pageRes.headers['referrer-policy'] || null,
    csp: pageRes.headers['content-security-policy'] || null,
    xFrameOptions: pageRes.headers['x-frame-options'] || null,
    permissionsPolicy: pageRes.headers['permissions-policy'] || null,
  };

  const robots = {
    url: `${target.origin}/robots.txt`,
    found: robotsFound,
    status: robotsRes.status,
    soft404: robotsSoft404,
    contentType: robotsRes.contentType,
    sitemaps: robotsParsed.sitemaps.map((s) => s.url),
    contentSignals: robotsParsed.contentSignals,
    crawlers: evaluateAllCrawlers(robotsParsed, targetPath),
    blockedInnerPages: [],
  };

  const pageEntry = {
    requestedUrl: target.inputUrl,
    finalUrl: pageRes.finalUrl,
    status: pageRes.status,
    ok: pageRes.ok,
    isHtml,
    ttfbMs: pageRes.ttfbMs,
    totalMs: pageRes.totalMs,
    bytes: pageRes.bytes,
    headers: pageRes.headers,
    hops: pageRes.hops,
    error: pageRes.error,
    parsed,
    depth: 0,
  };

  const evalResult = evaluateScan({
    target: { ...target, canonicalOrigin: target.origin },
    transport: { httpProbe: null, altHostProbe: null },
    robots,
    sitemap: { found: true, url: `${target.origin}/sitemap.xml`, urlCount: 1, suspiciousUrls: [], nonCanonicalUrls: [], checkedUrls: [] },
    crawlerMatrix: [
      {
        name: 'Browser-Chrome',
        kind: 'reference',
        purpose: 'browser',
        status: pageRes.status,
        ok: pageRes.ok,
        ttfbMs: pageRes.ttfbMs,
        bytes: pageRes.bytes,
        contentType: pageRes.contentType,
        vary: pageRes.headers.vary || null,
        wordCount: parsed ? parsed.wordCount : 0,
        wafChallenged: waf.challenged,
        wafReason: waf.reason,
        error: pageRes.error,
      },
    ],
    browserChecks: [],
    pages: [pageEntry],
    agentReadiness: {
      llmsTxt: { url: `${target.origin}/llms.txt`, valid: true, status: 200, soft404: false, hasH1: true, hasBlockquote: true, hasLinks: true, sectionCount: 1 },
      llmsFullTxt: { url: `${target.origin}/llms-full.txt`, ok: false, status: 0 },
      llmsLinkChecks: [],
      discoveredEndpoints: [],
      allProbes: [],
      mcpFound: true,
      linkHeader: pageRes.headers.link || null,
      markdownNegotiation: false,
      directories: [],
    },
    ogImageChecks: [],
    brokenLinkChecks: [],
    securityHeaders,
  });

  // Remove site-level noise that wasn't checked in single-page mode
  const filteredIssues = evalResult.issues.filter(
    (i) => !['robots-no-sitemap-directive', 'no-mcp-endpoint'].includes(i.id)
  );

  return {
    tool: 'aisight',
    mode: 'page',
    version: VERSION,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - scanStartPerf),
    url: pageRes.finalUrl,
    status: pageRes.status,
    ssrfBlocked: !!pageRes.ssrfBlocked,
    wafChallenged: waf.challenged,
    platform: detectPlatform(pageRes.headers, pageRes.body),
    securityHeaders,
    summary: {
      overallScore: evalResult.overallScore,
      grade: evalResult.grade,
      band: evalResult.band,
      wafBlocked: evalResult.wafBlocked,
      totalIssues: filteredIssues.length,
      issueCounts: evalResult.issueCounts,
      analyticsDetected: evalResult.analyticsDetected,
      schemaTypesFound: evalResult.schemaTypesFound,
    },
    categories: evalResult.categories,
    issues: filteredIssues,
    metrics: parsed
      ? {
          title: parsed.title,
          titleLength: parsed.titleLength,
          metaDescription: parsed.metaDescription,
          metaDescriptionLength: parsed.metaDescriptionLength,
          canonical: parsed.canonical,
          robotsMeta: parsed.robotsMeta,
          xRobotsTag: pageRes.headers['x-robots-tag'] || null,
          h1Count: parsed.h1s.length,
          h1: parsed.h1s[0]?.text || '',
          wordCount: parsed.wordCount,
          ttfbMs: pageRes.ttfbMs,
          bytes: pageRes.bytes,
          schemaTypes: parsed.schemaTypes,
          ogComplete: ['og:title', 'og:description', 'og:image', 'og:url'].every((k) => !!parsed.og[k]),
          imagesMissingAltCount: parsed.imagesMissingAlt.length,
        }
      : null,
  };
}

/**
 * Full website audit (pure Web APIs; accepts optional renderBrowser hook for Node Chrome comparison).
 */
export async function scanSiteCore(inputUrl, opts = {}) {
  const {
    maxPages = 25,
    concurrency = 6,
    useBrowser = false,
    browserPages = 2,
    renderBrowser = null,
    timeoutMs = 15000,
    extraHeaders = {},
    lightweight = false,
    onProgress = () => {},
  } = opts;

  const startedAt = new Date().toISOString();
  const scanStartPerf = performance.now();
  const target = normalizeTargetUrl(inputUrl);
  const allowPrivate = opts.allowPrivateNetwork ?? target.isLocal;
  const blockPrivateRedirects = opts.blockPrivateRedirects ?? !allowPrivate;
  const startOrigin = target.isLocal ? target.origin : target.httpsOrigin;

  const baseFetchOpts = {
    timeoutMs,
    allowPrivateNetwork: allowPrivate,
    blockPrivateRedirects,
  };

  onProgress(`Probing transport & redirects for ${target.host}...`);

  // 1. Transport probes (HTTP->HTTPS, alt host www/apex, primary homepage HTML)
  const [httpProbe, altHostProbe, primaryHome] = await Promise.all([
    target.isLocal || lightweight
      ? Promise.resolve(null)
      : fetchWithTrace(`${target.httpOrigin}/`, {
          ...baseFetchOpts,
          headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
        }),
    target.altHostOrigin && !lightweight
      ? fetchWithTrace(`${target.altHostOrigin}/`, {
          ...baseFetchOpts,
          headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
        })
      : Promise.resolve(null),
    fetchWithTrace(`${startOrigin}/`, {
      ...baseFetchOpts,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
    }),
  ]);

  // Canonical origin adoption: if apex redirected to www (or vice versa) on same apexHost,
  // target all subsequent probes at the canonical origin.
  let canonicalOrigin = startOrigin;
  if (primaryHome.ok && primaryHome.finalUrl) {
    try {
      const fu = new URL(primaryHome.finalUrl);
      const fh = fu.hostname.toLowerCase().replace(/^www\./, '');
      if (fh === target.apexHost) {
        canonicalOrigin = fu.origin;
      }
    } catch {
      // keep startOrigin
    }
  }
  const canonicalHost = (() => {
    try {
      return new URL(canonicalOrigin).hostname.toLowerCase();
    } catch {
      return target.host;
    }
  })();

  const platform = detectPlatform(primaryHome.headers, primaryHome.body);
  const securityHeaders = {
    hsts: primaryHome.headers['strict-transport-security'] || null,
    xContentTypeOptions: primaryHome.headers['x-content-type-options'] || null,
    referrerPolicy: primaryHome.headers['referrer-policy'] || null,
    csp: primaryHome.headers['content-security-policy'] || null,
    xFrameOptions: primaryHome.headers['x-frame-options'] || null,
    permissionsPolicy: primaryHome.headers['permissions-policy'] || null,
  };

  // 2. robots.txt
  onProgress(`Checking robots.txt across ${CRAWLERS.length} search & AI crawlers...`);
  const robotsRes = await fetchWithTrace(`${canonicalOrigin}/robots.txt`, {
    ...baseFetchOpts,
    headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: 'text/plain,*/*;q=0.8' }, extraHeaders),
  });
  const robotsSoft404 = robotsRes.ok && isSoft404Html(robotsRes.contentType, robotsRes.body);
  const robotsFound = robotsRes.ok && !robotsSoft404;
  const robotsParsed = robotsFound
    ? parseRobotsTxt(robotsRes.body)
    : { groups: [], sitemaps: [], contentSignals: [], lineCount: 0 };
  const robots = {
    url: `${canonicalOrigin}/robots.txt`,
    found: robotsFound,
    status: robotsRes.status,
    soft404: robotsSoft404,
    contentType: robotsRes.contentType,
    sitemaps: robotsParsed.sitemaps.map((s) => s.url),
    contentSignals: robotsParsed.contentSignals,
    crawlers: evaluateAllCrawlers(robotsParsed, '/'),
    blockedInnerPages: [],
    rawSnippet: robotsFound ? robotsRes.body.slice(0, 4000) : '',
  };

  // 3. sitemap.xml
  onProgress('Checking sitemap.xml...');
  const sitemapCandidates = [
    ...robots.sitemaps,
    `${canonicalOrigin}/sitemap.xml`,
    `${canonicalOrigin}/sitemap_index.xml`,
  ];
  const uniqueSmCandidates = [...new Set(sitemapCandidates)];
  let sitemap = {
    found: false,
    url: null,
    status: 0,
    soft404: false,
    urlCount: 0,
    urls: [],
    suspiciousUrls: [],
    nonCanonicalUrls: [],
    checkedUrls: uniqueSmCandidates,
  };

  for (const smUrl of uniqueSmCandidates) {
    const smRes = await fetchWithTrace(smUrl, {
      ...baseFetchOpts,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: 'application/xml,text/xml,*/*;q=0.8' }, extraHeaders),
    });
    const soft404 = smRes.ok && isSoft404Html(smRes.contentType, smRes.body);
    if (smRes.ok && !soft404 && /<(urlset|sitemapindex)\b/i.test(smRes.body)) {
      const parsedSm = parseSitemapXml(smRes.body);
      let urls = [...parsedSm.locs];
      if (parsedSm.isIndex && parsedSm.sitemaps.length > 0 && !lightweight) {
        const subResults = await mapLimit(parsedSm.sitemaps.slice(0, 5), 3, (sub) =>
          fetchWithTrace(sub, {
            ...baseFetchOpts,
            headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: 'application/xml,text/xml,*/*;q=0.8' }, extraHeaders),
          })
        );
        for (const sr of subResults) {
          if (sr.ok && !isSoft404Html(sr.contentType, sr.body)) {
            urls.push(...parseSitemapXml(sr.body).locs);
          }
        }
      }
      urls = [...new Set(urls)];
      const suspiciousUrls = urls.filter((u) => SUSPICIOUS_SITEMAP_RX.test(u));
      const nonCanonicalUrls = target.isLocal
        ? []
        : urls.filter((u) => {
            try {
              const pu = new URL(u);
              const ph = pu.hostname.toLowerCase();
              const isHttp = /^https:\/\//i.test(canonicalOrigin) && pu.protocol === 'http:';
              const sameApex = ph.replace(/^www\./, '') === target.apexHost;
              const wrongHost = sameApex && ph !== canonicalHost;
              return isHttp || wrongHost;
            } catch {
              return false;
            }
          });
      sitemap = {
        found: true,
        url: smRes.finalUrl,
        status: smRes.status,
        soft404: false,
        urlCount: urls.length,
        urls: urls.slice(0, 500),
        suspiciousUrls,
        nonCanonicalUrls,
        checkedUrls: uniqueSmCandidates,
      };
      break;
    } else if (!sitemap.url) {
      sitemap.status = smRes.status;
      sitemap.soft404 = soft404;
    }
  }

  // 4. Live multi-crawler matrix on homepage
  onProgress('Running live multi-crawler comparison matrix...');
  const liveCrawlers = CRAWLERS.filter((c) =>
    lightweight ? LIGHTWEIGHT_CRAWLERS.includes(c.name) : c.liveProbe
  );
  const probeDefs = [
    ...liveCrawlers.map((c) => ({
      name: c.name,
      kind: 'crawler',
      purpose: c.purpose,
      headers: mergeHeaders({ 'User-Agent': c.userAgent, Accept: HTML_ACCEPT }, extraHeaders),
    })),
    {
      name: 'Browser-Chrome',
      kind: 'reference',
      purpose: 'browser',
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
    },
    ...(lightweight
      ? []
      : [
          {
            name: 'Agent-NoAccept',
            kind: 'negotiation',
            purpose: 'agent_default',
            headers: mergeHeaders({ 'User-Agent': 'aisight-agent/1.0', Accept: '*/*' }, extraHeaders),
          },
        ]),
    {
      name: 'Agent-Markdown',
      kind: 'negotiation',
      purpose: 'agent_markdown',
      headers: mergeHeaders({ 'User-Agent': 'aisight-agent/1.0', Accept: MARKDOWN_ACCEPT }, extraHeaders),
    },
  ];

  const crawlerMatrix = await mapLimit(probeDefs, Math.min(concurrency, 5), async (p) => {
    const res = await fetchWithTrace(`${canonicalOrigin}/`, {
      ...baseFetchOpts,
      headers: p.headers,
    });
    const waf = detectWafChallenge(res.status, res.headers, res.body);
    const isHtml = (res.contentType || '').toLowerCase().includes('text/html');
    const parsed = isHtml && res.ok ? parseHtml(res.body, res.finalUrl) : null;
    return {
      name: p.name,
      kind: p.kind,
      purpose: p.purpose,
      status: res.status,
      ok: res.ok,
      ttfbMs: res.ttfbMs,
      bytes: res.bytes,
      contentType: res.contentType,
      vary: res.headers.vary || null,
      cacheControl: res.headers['cache-control'] || null,
      wordCount: parsed ? parsed.wordCount : countWordsUnicode(res.body).wordCount,
      title: parsed ? parsed.title : '',
      h1: parsed?.h1s?.[0]?.text || '',
      wafChallenged: waf.challenged,
      wafReason: waf.reason,
      error: res.error,
    };
  });

  // 5. BFS crawl of internal HTML pages
  const effectiveMaxPages = lightweight ? Math.min(maxPages, 4) : maxPages;
  onProgress(`Crawling up to ${effectiveMaxPages} internal pages...`);
  const seen = new Set();
  const queue = [];

  const enqueue = (raw) => {
    const norm = normalizePageUrl(raw, target.apexHost);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    queue.push(norm);
  };

  const homeNorm = normalizePageUrl(primaryHome.finalUrl || `${canonicalOrigin}/`, target.apexHost) || `${canonicalOrigin}/`;
  seen.add(homeNorm);

  const homeIsHtml = (primaryHome.contentType || '').toLowerCase().includes('text/html');
  const homeParsed = homeIsHtml && primaryHome.ok ? parseHtml(primaryHome.body, primaryHome.finalUrl) : null;

  const pages = [
    {
      requestedUrl: `${startOrigin}/`,
      finalUrl: primaryHome.finalUrl,
      status: primaryHome.status,
      ok: primaryHome.ok,
      isHtml: homeIsHtml,
      ttfbMs: primaryHome.ttfbMs,
      totalMs: primaryHome.totalMs,
      bytes: primaryHome.bytes,
      headers: primaryHome.headers,
      hops: primaryHome.hops,
      error: primaryHome.error,
      parsed: homeParsed,
      depth: 0,
    },
  ];

  if (homeParsed) {
    for (const l of homeParsed.links) {
      if (l.internal && l.resolved) enqueue(l.resolved);
    }
  }
  for (const smu of sitemap.urls.slice(0, effectiveMaxPages)) {
    enqueue(smu);
  }

  let depth = 1;
  while (queue.length > 0 && pages.length < effectiveMaxPages) {
    const remaining = effectiveMaxPages - pages.length;
    const batch = queue.splice(0, remaining);
    const batchRes = await mapLimit(batch, concurrency, async (url) => {
      const res = await fetchWithTrace(url, {
        ...baseFetchOpts,
        headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
      });
      const isHtml = (res.contentType || '').toLowerCase().includes('text/html');
      const parsed = isHtml && res.ok ? parseHtml(res.body, res.finalUrl) : null;
      return {
        requestedUrl: url,
        finalUrl: res.finalUrl,
        status: res.status,
        ok: res.ok,
        isHtml,
        ttfbMs: res.ttfbMs,
        totalMs: res.totalMs,
        bytes: res.bytes,
        headers: res.headers,
        hops: res.hops,
        error: res.error,
        parsed,
        depth,
      };
    });
    for (const r of batchRes) {
      pages.push(r);
      if (r.parsed && pages.length + queue.length < effectiveMaxPages * 2) {
        for (const l of r.parsed.links) {
          if (l.internal && l.resolved) enqueue(l.resolved);
        }
      }
    }
    depth++;
  }

  // Evaluate robots.txt against crawled inner pages
  if (robots.found) {
    const blockedInner = [];
    for (const p of pages) {
      if (!p.ok || !p.isHtml) continue;
      let path = '/';
      try {
        const u = new URL(p.finalUrl);
        path = u.pathname + u.search;
      } catch {
        continue;
      }
      if (path === '/') continue;
      const blockedForPage = [];
      for (const name of INNER_ROBOTS_CHECK_CRAWLERS) {
        const c = CRAWLERS.find((x) => x.name === name);
        if (!c) continue;
        const r = evaluateRobots(robotsParsed, c.token, path);
        if (!r.allowed) {
          blockedForPage.push({ name: c.name, purpose: c.purpose, reason: r.reason });
        }
      }
      if (blockedForPage.length > 0) {
        blockedInner.push({ url: p.finalUrl, path, crawlers: blockedForPage });
      }
    }
    robots.blockedInnerPages = blockedInner;
  }

  // 6. Headless Chrome SSR vs CSR comparison (homepage + up to browserPages - 1 inner pages)
  const browserChecks = [];
  if (useBrowser && typeof renderBrowser === 'function' && homeParsed) {
    const okInner = pages.filter((p) => p.ok && p.isHtml && p.parsed && p.depth > 0);
    const targets = [
      { url: `${canonicalOrigin}/`, parsed: homeParsed, label: 'Browser-Chrome raw HTML' },
      ...okInner.slice(0, Math.max(0, browserPages - 1)).map((p) => ({
        url: p.finalUrl,
        parsed: p.parsed,
        label: 'Inner page raw HTML',
      })),
    ];
    onProgress(`Comparing headless Chrome DOM on ${targets.length} page(s)...`);
    for (const t of targets) {
      const br = await renderBrowser(t.url, { timeoutMs });
      if (br.ok && br.parsed) {
        browserChecks.push({
          url: t.url,
          available: true,
          elapsedMs: br.elapsedMs,
          comparedWith: t.label,
          comparison: br.compare ? br.compare(br.parsed, t.parsed) : null,
          error: null,
        });
      } else {
        browserChecks.push({
          url: t.url,
          available: br.available,
          elapsedMs: br.elapsedMs,
          comparedWith: t.label,
          comparison: null,
          error: br.error,
        });
      }
    }
  }

  // 7. Agent readiness probes
  onProgress('Checking llms.txt, link health, MCP discovery & agent-directory readiness...');
  const agentPaths = lightweight
    ? ['/llms.txt', '/llms-full.txt', '/.well-known/mcp.json', '/mcp', '/.well-known/agent-card.json']
    : [
        '/llms.txt',
        '/llms-full.txt',
        '/.well-known/mcp.json',
        '/mcp',
        '/api/mcp',
        '/.well-known/agent.json',
        '/.well-known/agent-card.json',
        '/.well-known/agent-square.json',
        '/.well-known/oauth-protected-resource',
        '/openapi.json',
        '/search?q=test',
      ];

  const agentResults = await mapLimit(agentPaths, 5, async (p) => {
    const res = await fetchWithTrace(`${canonicalOrigin}${p}`, {
      timeoutMs: Math.min(timeoutMs, 10000),
      allowPrivateNetwork: allowPrivate,
      blockPrivateRedirects,
      headers: mergeHeaders(
        { 'User-Agent': BROWSER_UA, Accept: 'text/plain,text/markdown,application/json,*/*;q=0.5' },
        extraHeaders
      ),
    });
    const soft404 = res.ok && !p.startsWith('/search') && isSoft404Html(res.contentType, res.body);
    const fullOkBody = res.ok && !soft404 ? res.body : '';
    return {
      path: p,
      url: `${canonicalOrigin}${p}`,
      status: res.status,
      ok: res.ok && !soft404,
      soft404,
      contentType: res.contentType,
      bytes: res.bytes,
      bodySample: fullOkBody.slice(0, 600),
      ...(p === '/llms.txt'
        ? {
            llmsBody: fullOkBody,
            llmsMetrics: {
              hasH1: /^#\s+\S/m.test(fullOkBody),
              hasBlockquote: /^>\s+\S/m.test(fullOkBody),
              hasLinks: /\[[^\]]+\]\(https?:\/\//.test(fullOkBody),
              sectionCount: (fullOkBody.match(/^##\s+/gm) || []).length,
            },
          }
        : {}),
    };
  });

  const llmsRes = agentResults.find((r) => r.path === '/llms.txt');
  const llmsMetrics = llmsRes?.llmsMetrics || { hasH1: false, hasBlockquote: false, hasLinks: false, sectionCount: 0 };

  // Verify links referenced inside /llms.txt
  const llmsCandidateUrls = llmsRes?.ok
    ? extractMarkdownLinks(llmsRes.llmsBody || '', lightweight ? 5 : 12)
    : [];
  const llmsLinkChecks = await mapLimit(llmsCandidateUrls, 4, async (url) => {
    // Avoid checking same-origin links that we already crawled and got 200 OK
    const knownOk = pages.find((p) => p.ok && (p.finalUrl === url || p.requestedUrl === url));
    if (knownOk) {
      return { url, status: knownOk.status, ok: true, error: null, cached: true };
    }
    let res = await fetchWithTrace(url, {
      method: 'HEAD',
      timeoutMs: Math.min(timeoutMs, 8000),
      allowPrivateNetwork: allowPrivate,
      blockPrivateRedirects: true,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA }, extraHeaders),
    });
    if ((res.status === 405 || res.status === 403 || res.status === 0) && !res.ssrfBlocked) {
      res = await fetchWithTrace(url, {
        method: 'GET',
        timeoutMs: Math.min(timeoutMs, 8000),
        maxBodyBytes: 4096,
        allowPrivateNetwork: allowPrivate,
        blockPrivateRedirects: true,
        headers: mergeHeaders({ 'User-Agent': BROWSER_UA }, extraHeaders),
      });
    }
    return { url, status: res.status, ok: res.ok, error: res.error };
  });

  const llmsTxt = {
    url: `${canonicalOrigin}/llms.txt`,
    status: llmsRes?.status || 0,
    soft404: !!llmsRes?.soft404,
    contentType: llmsRes?.contentType || '',
    bytes: llmsRes?.bytes || 0,
    valid: !!llmsRes?.ok && llmsRes.bytes > 20,
    hasH1: llmsMetrics.hasH1,
    hasBlockquote: llmsMetrics.hasBlockquote,
    hasLinks: llmsMetrics.hasLinks,
    sectionCount: llmsMetrics.sectionCount,
  };

  const llmsFullRes = agentResults.find((r) => r.path === '/llms-full.txt');
  const mcpEndpoints = agentResults.filter(
    (r) =>
      ['/mcp', '/api/mcp', '/.well-known/mcp.json', '/.well-known/oauth-protected-resource'].includes(r.path) &&
      (r.ok || r.status === 401 || r.status === 405) &&
      !r.soft404
  );

  const linkHeader = primaryHome.headers.link || '';
  const agentReadiness = {
    llmsTxt,
    llmsLinkChecks,
    llmsFullTxt: {
      url: `${canonicalOrigin}/llms-full.txt`,
      status: llmsFullRes?.status || 0,
      ok: !!llmsFullRes?.ok,
      soft404: !!llmsFullRes?.soft404,
      bytes: llmsFullRes?.bytes || 0,
    },
    discoveredEndpoints: agentResults
      .filter((r) => r.ok || r.status === 401 || r.status === 405)
      .map(({ bodySample, llmsBody, llmsMetrics: _m, ...rest }) => rest),
    allProbes: agentResults.map(({ bodySample, llmsBody, llmsMetrics: _m, ...rest }) => rest),
    mcpFound: mcpEndpoints.length > 0,
    contentSignals: robotsParsed.contentSignals,
    linkHeader: linkHeader || null,
    markdownNegotiation: !!crawlerMatrix.find(
      (c) => c.name === 'Agent-Markdown' && c.ok && /text\/(markdown|plain)/i.test(c.contentType)
    ),
    directories: [
      {
        directory: 'Official MCP Registry',
        status: mcpEndpoints.length > 0 ? 'ready_to_check' : 'needs_mcp',
        note: mcpEndpoints.length > 0 ? 'MCP endpoint detected; publish server.json' : 'Requires public HTTPS MCP endpoint',
      },
      {
        directory: 'skills.sh',
        status: 'manual',
        note: 'Publish a SKILL.md repo (no MCP server required)',
      },
      {
        directory: 'Claude Connectors Directory',
        status: mcpEndpoints.length > 0 ? 'ready_to_check' : 'needs_mcp',
        note: mcpEndpoints.length > 0 ? 'Verify OAuth DCR + PKCE or no-auth' : 'Requires remote MCP server',
      },
      {
        directory: 'ChatGPT Apps',
        status: mcpEndpoints.length > 0 ? 'ready_to_check' : 'needs_mcp',
        note: mcpEndpoints.length > 0 ? 'Verify MCP tool annotations & policies' : 'Requires remote MCP server',
      },
    ],
  };

  // 8. Check unique og:image URLs (HEAD with GET fallback on 405/403/0)
  const ogImgUrls = [
    ...new Set(
      pages
        .filter((p) => p.parsed?.og?.['og:image'])
        .map((p) => {
          try {
            return new URL(p.parsed.og['og:image'], p.finalUrl).toString();
          } catch {
            return p.parsed.og['og:image'];
          }
        })
    ),
  ].slice(0, lightweight ? 3 : 10);

  const ogImageChecks = await mapLimit(ogImgUrls, 4, async (url) => {
    let res = await fetchWithTrace(url, {
      method: 'HEAD',
      timeoutMs: Math.min(timeoutMs, 8000),
      allowPrivateNetwork: allowPrivate,
      blockPrivateRedirects: true,
      headers: mergeHeaders({ 'User-Agent': BROWSER_UA }, extraHeaders),
    });
    if ((res.status === 405 || res.status === 403 || res.status === 0) && !res.ssrfBlocked) {
      res = await fetchWithTrace(url, {
        method: 'GET',
        timeoutMs: Math.min(timeoutMs, 8000),
        maxBodyBytes: 4096,
        allowPrivateNetwork: allowPrivate,
        blockPrivateRedirects: true,
        headers: mergeHeaders({ 'User-Agent': BROWSER_UA }, extraHeaders),
      });
    }
    const ok = res.ok && /^image\//i.test(res.contentType || 'image/');
    return { url, status: res.status, contentType: res.contentType, ok };
  });

  // 9. Sample uncrawled internal links (skip in lightweight Worker mode)
  let brokenLinkChecks = [];
  if (!lightweight) {
    const crawledSet = new Set(pages.map((p) => normalizePageUrl(p.finalUrl, target.apexHost)).filter(Boolean));
    const uncrawledLinks = [];
    const seenLink = new Set();
    for (const p of pages) {
      if (!p.parsed) continue;
      for (const l of p.parsed.links) {
        if (!l.internal || !l.resolved) continue;
        const norm = normalizePageUrl(l.resolved, target.apexHost);
        if (!norm || crawledSet.has(norm) || seenLink.has(norm)) continue;
        seenLink.add(norm);
        uncrawledLinks.push(norm);
        if (uncrawledLinks.length >= 30) break;
      }
      if (uncrawledLinks.length >= 30) break;
    }

    brokenLinkChecks = await mapLimit(uncrawledLinks, 5, async (url) => {
      let res = await fetchWithTrace(url, {
        method: 'HEAD',
        timeoutMs: Math.min(timeoutMs, 8000),
        allowPrivateNetwork: allowPrivate,
        blockPrivateRedirects,
        headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
      });
      if ((res.status === 405 || res.status === 403 || res.status === 0) && !res.ssrfBlocked) {
        res = await fetchWithTrace(url, {
          method: 'GET',
          timeoutMs: Math.min(timeoutMs, 8000),
          maxBodyBytes: 4096,
          allowPrivateNetwork: allowPrivate,
          blockPrivateRedirects,
          headers: mergeHeaders({ 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT }, extraHeaders),
        });
      }
      return { url, status: res.status, ok: res.ok, error: res.error };
    });
  }

  // 10. Evaluate all checks & compute scores
  onProgress('Scoring 8 categories and building report...');
  const evalResult = evaluateScan({
    target: { ...target, origin: canonicalOrigin, canonicalOrigin },
    transport: { httpProbe, altHostProbe },
    robots,
    sitemap,
    crawlerMatrix,
    browserChecks,
    pages,
    agentReadiness,
    ogImageChecks,
    brokenLinkChecks,
    securityHeaders,
  });

  const durationMs = Math.round(performance.now() - scanStartPerf);
  const renderingModes = browserChecks.map((b) => b.comparison?.renderingMode).filter(Boolean);
  const worstMode = renderingModes.includes('csr_only')
    ? 'csr_only'
    : renderingModes.includes('csr_heavy')
      ? 'csr_heavy'
      : renderingModes.includes('hybrid')
        ? 'hybrid'
        : renderingModes[0] || (evalResult.wafBlocked ? 'blocked' : evalResult.unreachable ? 'unreachable' : 'unknown');

  return {
    tool: 'aisight',
    version: VERSION,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs,
    target: {
      host: canonicalHost,
      apexHost: target.apexHost,
      origin: canonicalOrigin,
      inputUrl: target.inputUrl,
    },
    platform,
    securityHeaders,
    summary: {
      overallScore: evalResult.overallScore,
      grade: evalResult.grade,
      band: evalResult.band,
      wafBlocked: evalResult.wafBlocked,
      unreachable: evalResult.unreachable,
      pagesCrawled: pages.length,
      htmlPagesParsed: pages.filter((p) => p.ok && p.isHtml && p.parsed).length,
      issueCounts: evalResult.issueCounts,
      totalIssues: evalResult.issues.length,
      renderingMode: worstMode,
      analyticsDetected: evalResult.analyticsDetected,
      schemaTypesFound: evalResult.schemaTypesFound,
    },
    categories: evalResult.categories,
    issues: evalResult.issues,
    transport: {
      httpRedirect: httpProbe
        ? {
            requestedUrl: httpProbe.requestedUrl,
            finalUrl: httpProbe.finalUrl,
            status: httpProbe.status,
            hops: httpProbe.hops,
            error: httpProbe.error,
          }
        : null,
      altHostRedirect: altHostProbe
        ? {
            requestedUrl: altHostProbe.requestedUrl,
            finalUrl: altHostProbe.finalUrl,
            status: altHostProbe.status,
            hops: altHostProbe.hops,
            error: altHostProbe.error,
          }
        : null,
    },
    robots: {
      url: robots.url,
      found: robots.found,
      status: robots.status,
      soft404: robots.soft404,
      sitemaps: robots.sitemaps,
      contentSignals: robots.contentSignals,
      blockedInnerPages: robots.blockedInnerPages,
      crawlers: robots.crawlers,
    },
    sitemap: {
      found: sitemap.found,
      url: sitemap.url,
      status: sitemap.status,
      soft404: sitemap.soft404,
      urlCount: sitemap.urlCount,
      suspiciousUrls: sitemap.suspiciousUrls || [],
      nonCanonicalUrls: sitemap.nonCanonicalUrls || [],
      sampleUrls: sitemap.urls.slice(0, 30),
    },
    crawlerMatrix,
    browserChecks,
    agentReadiness,
    ogImageChecks,
    brokenLinkChecks: brokenLinkChecks.filter((l) => !l.ok),
    pages: pages.map((p) => ({
      url: p.finalUrl,
      requestedUrl: p.requestedUrl,
      status: p.status,
      ok: p.ok,
      isHtml: p.isHtml,
      ttfbMs: p.ttfbMs,
      totalMs: p.totalMs,
      bytes: p.bytes,
      depth: p.depth,
      cacheControl: p.headers['cache-control'] || null,
      contentEncoding: p.headers['content-encoding'] || null,
      xRobotsTag: p.headers['x-robots-tag'] || null,
      error: p.error,
      title: p.parsed?.title || '',
      titleLength: p.parsed?.titleLength || 0,
      metaDescription: p.parsed?.metaDescription || '',
      metaDescriptionLength: p.parsed?.metaDescriptionLength || 0,
      canonical: p.parsed?.canonical || '',
      robotsMeta: p.parsed?.robotsMeta || '',
      h1Count: p.parsed?.h1s?.length || 0,
      h1: p.parsed?.h1s?.[0]?.text || '',
      wordCount: p.parsed?.wordCount || 0,
      boilerplateRatio: p.parsed?.boilerplateRatio || 0,
      imagesCount: p.parsed?.images?.length || 0,
      imagesMissingAltCount: p.parsed?.imagesMissingAlt?.length || 0,
      schemaTypes: p.parsed?.schemaTypes || [],
      ogComplete: p.parsed
        ? ['og:title', 'og:description', 'og:image', 'og:url'].every((k) => !!p.parsed.og[k])
        : false,
      twitterCard: p.parsed?.twitter?.['twitter:card'] || '',
      undatedPricesCount: p.parsed?.undatedPricesCount || 0,
      percentagesCount: p.parsed?.percentagesCount || 0,
      outboundLinksCount: p.parsed?.outboundLinksCount || 0,
      internalLinksCount: p.parsed?.internalLinksCount || 0,
      headingSkipsCount: p.parsed?.headingSkips?.length || 0,
      freshnessDates: p.parsed?.freshnessDates || [],
    })),
  };
}

/**
 * Compact summary payload suitable for LLM/MCP context windows.
 */
export function summarizeScan(scan) {
  return {
    tool: scan.tool,
    version: scan.version,
    target: scan.target,
    platform: scan.platform,
    durationMs: scan.durationMs,
    summary: scan.summary,
    categories: scan.categories,
    agentReadiness: {
      llmsTxt: scan.agentReadiness?.llmsTxt,
      llmsBrokenLinks: (scan.agentReadiness?.llmsLinkChecks || []).filter((l) => !l.ok),
      llmsFullTxtOk: !!scan.agentReadiness?.llmsFullTxt?.ok,
      markdownNegotiation: !!scan.agentReadiness?.markdownNegotiation,
      mcpFound: !!scan.agentReadiness?.mcpFound,
      contentSignals: scan.agentReadiness?.contentSignals || [],
    },
    browserChecks: (scan.browserChecks || []).map((b) => ({
      url: b.url,
      renderingMode: b.comparison?.renderingMode || null,
      browserWords: b.comparison?.browserWords ?? null,
      crawlerWords: b.comparison?.crawlerWords ?? null,
      schemaInjectedByJs: !!b.comparison?.schemaInjectedByJs,
      error: b.error || null,
    })),
    issues: (scan.issues || []).map((i) => ({
      id: i.id,
      severity: i.severity,
      category: i.category,
      title: i.title,
      summary: i.summary,
      affectedCount: i.affectedCount,
      affectedUrls: (i.affectedUrls || []).slice(0, 5),
      fixSteps: i.fixSteps,
    })),
  };
}
