/**
 * End-to-end aisight scanner pipeline.
 */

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
  parseRobotsTxt,
} from './crawlers.mjs';
import { parseHtml } from './html-parser.mjs';
import { compareBrowserVsCrawler, renderWithBrowser } from './browser.mjs';
import { evaluateScan } from './checks.mjs';

const STATIC_EXT_RX =
  /\.(png|jpe?g|gif|webp|avif|svg|ico|pdf|zip|tar|gz|mp4|webm|mp3|wav|woff2?|ttf|eot|css|js|mjs|json|xml|txt|csv|rss|atom|dmg|exe)$/i;

const API_PATH_RX = /^\/(v\d+|api)\//i;

const SUSPICIOUS_SITEMAP_RX =
  /(under-construction|coming-soon|old-20\d\d|test-page|draft|staging)/i;

function normalizePageUrl(rawUrl, apexHost) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const h = u.hostname.toLowerCase().replace(/^www\./, '');
    if (h !== apexHost) return null;
    if (STATIC_EXT_RX.test(u.pathname)) return null;
    if (API_PATH_RX.test(u.pathname)) return null;
    u.hash = '';
    // Keep meaningful query strings out of crawl bloat except root/search
    if (u.search && !/[?&]page=/i.test(u.search)) {
      u.search = '';
    }
    // Strip trailing slash except root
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

/**
 * Inspect robots.txt only (fast command).
 */
export async function checkRobotsOnly(inputUrl, path = '/') {
  const target = normalizeTargetUrl(inputUrl);
  const robotsUrl = `${target.origin}/robots.txt`;
  const res = await fetchWithTrace(robotsUrl, {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'text/plain,*/*;q=0.8' },
    timeoutMs: 10000,
  });
  const soft404 = res.ok && isSoft404Html(res.contentType, res.body);
  const found = res.ok && !soft404;
  const parsed = found ? parseRobotsTxt(res.body) : { groups: [], sitemaps: [], lineCount: 0 };
  const crawlers = evaluateAllCrawlers(parsed, path);
  return {
    target: target.origin,
    robotsUrl,
    path,
    found,
    status: res.status,
    soft404,
    contentType: res.contentType,
    sitemaps: parsed.sitemaps.map((s) => s.url),
    crawlers,
    blockedCount: crawlers.filter((c) => !c.allowed).length,
    raw: found ? res.body.slice(0, 8000) : '',
  };
}

/**
 * Full website audit.
 */
export async function scanSite(inputUrl, opts = {}) {
  const {
    maxPages = 25,
    concurrency = 6,
    useBrowser = true,
    timeoutMs = 15000,
    onProgress = () => {},
  } = opts;

  const startedAt = new Date().toISOString();
  const scanStartPerf = performance.now();
  const target = normalizeTargetUrl(inputUrl);
  const startOrigin = target.isLocal ? target.origin : target.httpsOrigin;

  onProgress(`Probing transport & redirects for ${target.host}...`);

  // 1. Transport probes (HTTP->HTTPS, alt host www/apex, primary homepage HTML)
  const [httpProbe, altHostProbe, primaryHome] = await Promise.all([
    target.isLocal
      ? Promise.resolve(null)
      : fetchWithTrace(`${target.httpOrigin}/`, {
          headers: { 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT },
          timeoutMs,
        }),
    target.altHostOrigin
      ? fetchWithTrace(`${target.altHostOrigin}/`, {
          headers: { 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT },
          timeoutMs,
        })
      : Promise.resolve(null),
    fetchWithTrace(`${startOrigin}/`, {
      headers: { 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT },
      timeoutMs,
    }),
  ]);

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
  onProgress('Checking robots.txt across 23 search & AI crawlers...');
  const robotsRes = await fetchWithTrace(`${startOrigin}/robots.txt`, {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'text/plain,*/*;q=0.8' },
    timeoutMs,
  });
  const robotsSoft404 = robotsRes.ok && isSoft404Html(robotsRes.contentType, robotsRes.body);
  const robotsFound = robotsRes.ok && !robotsSoft404;
  const robotsParsed = robotsFound
    ? parseRobotsTxt(robotsRes.body)
    : { groups: [], sitemaps: [], lineCount: 0 };
  const robots = {
    url: `${startOrigin}/robots.txt`,
    found: robotsFound,
    status: robotsRes.status,
    soft404: robotsSoft404,
    contentType: robotsRes.contentType,
    sitemaps: robotsParsed.sitemaps.map((s) => s.url),
    crawlers: evaluateAllCrawlers(robotsParsed, '/'),
    rawSnippet: robotsFound ? robotsRes.body.slice(0, 4000) : '',
  };

  // 3. sitemap.xml
  onProgress('Checking sitemap.xml...');
  const sitemapCandidates = [
    ...robots.sitemaps,
    `${startOrigin}/sitemap.xml`,
    `${startOrigin}/sitemap_index.xml`,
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
    checkedUrls: uniqueSmCandidates,
  };

  for (const smUrl of uniqueSmCandidates) {
    const smRes = await fetchWithTrace(smUrl, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/xml,text/xml,*/*;q=0.8' },
      timeoutMs,
    });
    const soft404 = smRes.ok && isSoft404Html(smRes.contentType, smRes.body);
    if (smRes.ok && !soft404 && /<(urlset|sitemapindex)\b/i.test(smRes.body)) {
      const parsedSm = parseSitemapXml(smRes.body);
      let urls = [...parsedSm.locs];
      if (parsedSm.isIndex && parsedSm.sitemaps.length > 0) {
        const subResults = await mapLimit(parsedSm.sitemaps.slice(0, 5), 3, (sub) =>
          fetchWithTrace(sub, {
            headers: { 'User-Agent': BROWSER_UA, Accept: 'application/xml,text/xml,*/*;q=0.8' },
            timeoutMs,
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
      sitemap = {
        found: true,
        url: smRes.finalUrl,
        status: smRes.status,
        soft404: false,
        urlCount: urls.length,
        urls: urls.slice(0, 500),
        suspiciousUrls,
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
  const liveCrawlers = CRAWLERS.filter((c) => c.liveProbe);
  const probeDefs = [
    ...liveCrawlers.map((c) => ({
      name: c.name,
      kind: 'crawler',
      purpose: c.purpose,
      headers: { 'User-Agent': c.userAgent, Accept: HTML_ACCEPT },
    })),
    {
      name: 'Browser-Chrome',
      kind: 'reference',
      purpose: 'browser',
      headers: { 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT },
    },
    {
      name: 'Agent-NoAccept',
      kind: 'negotiation',
      purpose: 'agent_default',
      headers: { 'User-Agent': 'aisight-agent/1.0', Accept: '*/*' },
    },
    {
      name: 'Agent-Markdown',
      kind: 'negotiation',
      purpose: 'agent_markdown',
      headers: { 'User-Agent': 'aisight-agent/1.0', Accept: MARKDOWN_ACCEPT },
    },
  ];

  const crawlerMatrix = await mapLimit(probeDefs, Math.min(concurrency, 5), async (p) => {
    const res = await fetchWithTrace(`${startOrigin}/`, {
      headers: p.headers,
      timeoutMs,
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
      wordCount: parsed ? parsed.wordCount : res.body.trim().split(/\s+/).filter(Boolean).length,
      title: parsed ? parsed.title : '',
      h1: parsed?.h1s?.[0]?.text || '',
      wafChallenged: waf.challenged,
      wafReason: waf.reason,
      error: res.error,
    };
  });

  // 5. BFS crawl of internal HTML pages
  onProgress(`Crawling up to ${maxPages} internal pages...`);
  const seen = new Set();
  const queue = [];

  const enqueue = (raw) => {
    const norm = normalizePageUrl(raw, target.apexHost);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    queue.push(norm);
  };

  const homeNorm = normalizePageUrl(primaryHome.finalUrl || `${startOrigin}/`, target.apexHost) || `${startOrigin}/`;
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
  for (const smu of sitemap.urls.slice(0, maxPages)) {
    enqueue(smu);
  }

  let depth = 1;
  while (queue.length > 0 && pages.length < maxPages) {
    const remaining = maxPages - pages.length;
    const batch = queue.splice(0, remaining);
    const batchRes = await mapLimit(batch, concurrency, async (url) => {
      const res = await fetchWithTrace(url, {
        headers: { 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT },
        timeoutMs,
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
        error: res.error,
        parsed,
        depth,
      };
    });
    for (const r of batchRes) {
      pages.push(r);
      if (r.parsed && pages.length + queue.length < maxPages * 2) {
        for (const l of r.parsed.links) {
          if (l.internal && l.resolved) enqueue(l.resolved);
        }
      }
    }
    depth++;
  }

  // 6. Headless Chrome SSR vs CSR comparison
  const browserChecks = [];
  if (useBrowser && homeParsed) {
    onProgress('Comparing headless Chrome DOM against raw crawler HTML...');
    const brHome = await renderWithBrowser(`${startOrigin}/`, {
      timeoutMs: 15000,
    });
    if (brHome.ok && brHome.parsed) {
      browserChecks.push({
        url: `${startOrigin}/`,
        available: true,
        elapsedMs: brHome.elapsedMs,
        comparedWith: 'Browser-Chrome raw HTML',
        comparison: compareBrowserVsCrawler(brHome.parsed, homeParsed),
        error: null,
      });
    } else {
      browserChecks.push({
        url: `${startOrigin}/`,
        available: brHome.available,
        elapsedMs: brHome.elapsedMs,
        comparedWith: 'Browser-Chrome raw HTML',
        comparison: null,
        error: brHome.error,
      });
    }
  }

  // 7. Agent readiness probes
  onProgress('Checking llms.txt, MCP discovery & agent-directory readiness...');
  const agentPaths = [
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
    const res = await fetchWithTrace(`${startOrigin}${p}`, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/plain,text/markdown,application/json,*/*;q=0.5' },
      timeoutMs: 10000,
    });
    const soft404 = res.ok && !p.startsWith('/search') && isSoft404Html(res.contentType, res.body);
    const fullOkBody = res.ok && !soft404 ? res.body : '';
    return {
      path: p,
      url: `${startOrigin}${p}`,
      status: res.status,
      ok: res.ok && !soft404,
      soft404,
      contentType: res.contentType,
      bytes: res.bytes,
      bodySample: fullOkBody.slice(0, 600),
      ...(p === '/llms.txt'
        ? {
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
  const llmsTxt = {
    url: `${startOrigin}/llms.txt`,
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
    llmsFullTxt: {
      url: `${startOrigin}/llms-full.txt`,
      status: llmsFullRes?.status || 0,
      ok: !!llmsFullRes?.ok,
      soft404: !!llmsFullRes?.soft404,
      bytes: llmsFullRes?.bytes || 0,
    },
    discoveredEndpoints: agentResults.filter((r) => r.ok || r.status === 401 || r.status === 405),
    allProbes: agentResults.map(({ bodySample, llmsMetrics: _m, ...rest }) => rest),
    mcpFound: mcpEndpoints.length > 0,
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

  // 8. Check unique og:image URLs (up to 10)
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
  ].slice(0, 10);

  const ogImageChecks = await mapLimit(ogImgUrls, 4, async (url) => {
    const res = await fetchWithTrace(url, {
      method: 'HEAD',
      headers: { 'User-Agent': BROWSER_UA },
      timeoutMs: 8000,
    });
    const ok = res.ok && /^image\//i.test(res.contentType || 'image/');
    return { url, status: res.status, contentType: res.contentType, ok };
  });

  // 9. Sample uncrawled internal links (up to 30) to catch broken links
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

  const brokenLinkChecks = await mapLimit(uncrawledLinks, 5, async (url) => {
    let res = await fetchWithTrace(url, {
      method: 'HEAD',
      headers: { 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT },
      timeoutMs: 8000,
    });
    if (res.status === 405 || res.status === 403 || res.status === 0) {
      res = await fetchWithTrace(url, {
        method: 'GET',
        headers: { 'User-Agent': BROWSER_UA, Accept: HTML_ACCEPT },
        timeoutMs: 8000,
        maxBodyBytes: 4096,
      });
    }
    return { url, status: res.status, ok: res.ok, error: res.error };
  });

  // 10. Evaluate all checks & compute scores
  onProgress('Scoring 8 categories and building report...');
  const evalResult = evaluateScan({
    target,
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

  return {
    tool: 'aisight',
    version: '1.0.0',
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs,
    target: {
      host: target.host,
      apexHost: target.apexHost,
      origin: startOrigin,
      inputUrl: target.inputUrl,
    },
    platform,
    securityHeaders,
    summary: {
      overallScore: evalResult.overallScore,
      grade: evalResult.grade,
      band: evalResult.band,
      wafBlocked: evalResult.wafBlocked,
      pagesCrawled: pages.length,
      htmlPagesParsed: pages.filter((p) => p.ok && p.isHtml && p.parsed).length,
      issueCounts: evalResult.issueCounts,
      totalIssues: evalResult.issues.length,
      renderingMode: browserChecks[0]?.comparison?.renderingMode || (evalResult.wafBlocked ? 'blocked' : 'unknown'),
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
      crawlers: robots.crawlers,
    },
    sitemap: {
      found: sitemap.found,
      url: sitemap.url,
      status: sitemap.status,
      soft404: sitemap.soft404,
      urlCount: sitemap.urlCount,
      suspiciousUrls: sitemap.suspiciousUrls || [],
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
      error: p.error,
      title: p.parsed?.title || '',
      titleLength: p.parsed?.titleLength || 0,
      metaDescription: p.parsed?.metaDescription || '',
      metaDescriptionLength: p.parsed?.metaDescriptionLength || 0,
      canonical: p.parsed?.canonical || '',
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
