/**
 * 8-category SEO / AEO / GEO / AI-Agent visibility evaluator.
 * Produces normalized issues sorted by severity + weighted score & grade.
 */

export const CATEGORY_META = {
  crawl_render: { label: 'Crawl & Render', weight: 0.2 },
  performance: { label: 'Performance & Caching', weight: 0.1 },
  body_copy: { label: 'Body Copy & Structure', weight: 0.15 },
  metadata: { label: 'Metadata & Social Cards', weight: 0.12 },
  structured_data: { label: 'Structured Data', weight: 0.13 },
  ai_citability: { label: 'AI Citability', weight: 0.15 },
  agent_readiness: { label: 'Agent Readiness', weight: 0.1 },
  internal_linking: { label: 'Links, Security & Analytics', weight: 0.05 },
};

const SEVERITY_ORDER = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

const SEVERITY_PENALTY = {
  critical: 28,
  high: 18,
  medium: 9,
  low: 4,
  info: 1,
};

const GENERIC_ANCHORS = new Set([
  'click here',
  'here',
  'read more',
  'learn more',
  'more',
  'link',
  'this',
  'view more',
]);

export function scoreToGrade(score) {
  if (score >= 95) return 'A+';
  if (score >= 90) return 'A';
  if (score >= 85) return 'A-';
  if (score >= 80) return 'B+';
  if (score >= 75) return 'B';
  if (score >= 70) return 'B-';
  if (score >= 65) return 'C+';
  if (score >= 60) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

export function scoreToBand(score) {
  if (score >= 90) return 'excellent';
  if (score >= 80) return 'good';
  if (score >= 60) return 'needs_work';
  return 'poor';
}

/**
 * Check if homepage opening text gives a direct, concrete answer.
 */
function hasAnswerFirstOpening(parsed) {
  if (!parsed) return false;
  const lead = (parsed.leadText || '').trim();
  const h1 = (parsed.h1s?.[0]?.text || '').trim();
  if (lead.split(/\s+/).length < 20) return false;
  // Look for concrete definition/verb patterns in first 250 words
  const defPattern = /\b(is a|is an|are|provides|offers|lets|helps|builds|connects|sells|delivers|monitors|installs|rents|prices?|marketplace|platform|service|system|systems|company)\b/i;
  const hasSpecific =
    /\b(for|to|with|in)\s+[a-z]{3,}/i.test(lead) &&
    defPattern.test(lead);
  const vagueOnly = /^(welcome|hello|coming soon|the future of|unlock|reimagine|transforming)/i.test(lead) && lead.length < 180;
  return hasSpecific && !vagueOnly && h1.length >= 6;
}

/**
 * Run all checks on raw collected scan data and emit issues + scores.
 */
export function evaluateScan(data) {
  const issues = [];
  const add = (issue) => {
    issues.push({
      id: issue.id,
      severity: issue.severity,
      category: issue.category,
      title: issue.title,
      summary: issue.summary,
      affectedUrls: (issue.affectedUrls || []).slice(0, 25),
      affectedCount: (issue.affectedUrls || []).length || issue.affectedCount || 0,
      evidence: issue.evidence || {},
      fixSteps: issue.fixSteps || [],
      codeSnippet: issue.codeSnippet || null,
      effort: issue.effort || 'low',
      impact: issue.impact || (issue.severity === 'critical' || issue.severity === 'high' ? 'high' : issue.severity === 'medium' ? 'medium' : 'low'),
    });
  };

  const {
    target,
    transport,
    robots,
    sitemap,
    crawlerMatrix,
    browserChecks,
    pages,
    agentReadiness,
    ogImageChecks,
    brokenLinkChecks,
    securityHeaders,
  } = data;

  const okHtmlPages = pages.filter((p) => p.ok && p.isHtml && p.parsed);
  const homePage = okHtmlPages.find((p) => {
    try {
      const u = new URL(p.finalUrl);
      return u.pathname === '/' || u.pathname === '';
    } catch {
      return false;
    }
  }) || okHtmlPages[0] || null;

  // ── 1. CRAWL & RENDER ───────────────────────────────────────────────
  if (!target.isLocal && transport.httpProbe) {
    const hp = transport.httpProbe;
    const endedHttps = /^https:\/\//i.test(hp.finalUrl || '');
    if (hp.error) {
      add({
        id: 'http-probe-failed',
        severity: 'low',
        category: 'crawl_render',
        title: 'Could not reach HTTP version of site',
        summary: `Fetching ${hp.requestedUrl} failed: ${hp.error}. Ensure port 80 redirects cleanly to HTTPS with a 301.`,
        affectedUrls: [hp.requestedUrl],
        evidence: { error: hp.error },
        fixSteps: ['Enable port 80 → 443 301 redirect at the CDN/edge (e.g. Cloudflare "Always Use HTTPS").'],
      });
    } else if (!endedHttps) {
      add({
        id: 'http-no-https-redirect',
        severity: 'high',
        category: 'crawl_render',
        title: 'The HTTP version of your site does not redirect to HTTPS',
        summary: `${hp.requestedUrl} served HTTP ${hp.status} and ended at ${hp.finalUrl} without redirecting to https://.`,
        affectedUrls: [hp.requestedUrl],
        evidence: { status: hp.status, finalUrl: hp.finalUrl, hops: hp.hops },
        fixSteps: [
          'Add a 301 permanent redirect from every http:// URL to https:// at the CDN/edge or Worker entrypoint.',
          'Enable Cloudflare "Always Use HTTPS" in SSL/TLS → Edge Certificates.',
          'Verify with: curl -sI http://' + target.host + '/',
        ],
        codeSnippet: `if (url.protocol === 'http:') {\n  url.protocol = 'https:';\n  return Response.redirect(url.toString(), 301);\n}`,
        effort: 'low',
        impact: 'high',
      });
    } else if (hp.hops.length > 0 && hp.hops[0].status === 302) {
      add({
        id: 'http-temp-redirect',
        severity: 'low',
        category: 'crawl_render',
        title: 'HTTP redirects to HTTPS with a temporary 302 instead of 301',
        summary: `Use a permanent 301/308 redirect from HTTP to HTTPS so search engines transfer full link equity.`,
        affectedUrls: [hp.requestedUrl],
        evidence: { hops: hp.hops },
        fixSteps: ['Change the HTTP→HTTPS redirect status from 302 to 301 or 308.'],
      });
    }
  }

  if (!target.isLocal && transport.altHostProbe) {
    const ap = transport.altHostProbe;
    if (!ap.error && ap.status >= 200 && ap.status < 300) {
      let finalHost = '';
      try {
        finalHost = new URL(ap.finalUrl).hostname.toLowerCase();
      } catch {
        // ignore
      }
      if (finalHost === target.altHost) {
        add({
          id: 'alt-host-no-redirect',
          severity: 'medium',
          category: 'crawl_render',
          title: `${target.altHost} serves the site too, without redirecting`,
          summary: `Both ${target.host} and ${target.altHost} return HTTP 200 independently, splitting SEO authority and creating duplicate URLs.`,
          affectedUrls: [ap.requestedUrl, target.httpsOrigin + '/'],
          evidence: { altStatus: ap.status, altFinalUrl: ap.finalUrl, canonicalHost: target.host },
          fixSteps: [
            `Add a 301 permanent redirect from https://${target.altHost}/* to https://${target.host}/$1.`,
            'Apply it in Cloudflare Redirect Rules or in the Worker/server before serving content.',
          ],
          codeSnippet: `if (url.hostname === '${target.altHost}') {\n  url.hostname = '${target.host}';\n  return Response.redirect(url.toString(), 301);\n}`,
          effort: 'low',
          impact: 'medium',
        });
      }
    }
  }

  // robots.txt checks
  if (!robots.found) {
    add({
      id: 'robots-missing',
      severity: 'medium',
      category: 'crawl_render',
      title: 'No valid robots.txt found',
      summary: `${target.origin}/robots.txt returned status ${robots.status}${robots.soft404 ? ' (HTML soft-404)' : ''}.`,
      affectedUrls: [`${target.origin}/robots.txt`],
      evidence: { status: robots.status, soft404: robots.soft404 },
      fixSteps: [
        'Publish a plain-text /robots.txt (Content-Type: text/plain) welcoming search and AI crawlers.',
        'Include a Sitemap: line pointing to your absolute /sitemap.xml URL.',
      ],
      codeSnippet: `User-agent: *\nAllow: /\n\nSitemap: ${target.origin}/sitemap.xml`,
    });
  } else {
    const blockedSearch = robots.crawlers.filter(
      (c) => (c.purpose === 'search' || c.purpose === 'ai_search') && !c.allowed
    );
    const blockedTraining = robots.crawlers.filter(
      (c) => c.purpose === 'ai_training' && !c.allowed
    );
    if (blockedSearch.length > 0) {
      add({
        id: 'robots-blocks-search-ai',
        severity: 'critical',
        category: 'crawl_render',
        title: `robots.txt blocks ${blockedSearch.length} search / AI-retrieval crawler(s)`,
        summary: `Blocked: ${blockedSearch.map((c) => c.name).join(', ')}. Blocking search or AI-retrieval bots directly stops assistants from finding and citing your site.`,
        affectedUrls: [`${target.origin}/robots.txt`],
        evidence: {
          blocked: blockedSearch.map((c) => ({ name: c.name, reason: c.reason })),
        },
        fixSteps: [
          'Remove Disallow rules blocking these crawlers or add explicit Allow: / groups for each bot.',
          'Keep private/admin routes disallowed specifically rather than blocking all of /.',
        ],
        codeSnippet: blockedSearch.map((c) => `User-agent: ${c.token}\nAllow: /`).join('\n\n'),
        effort: 'low',
        impact: 'high',
      });
    }
    if (blockedTraining.length > 0) {
      add({
        id: 'robots-blocks-ai-training',
        severity: 'info',
        category: 'crawl_render',
        title: `robots.txt blocks ${blockedTraining.length} AI model-training crawler(s)`,
        summary: `Blocked: ${blockedTraining.map((c) => c.name).join(', ')}. This may be intentional, though it limits long-term brand recall inside model weights.`,
        affectedUrls: [`${target.origin}/robots.txt`],
        evidence: {
          blocked: blockedTraining.map((c) => ({ name: c.name, reason: c.reason })),
        },
        fixSteps: ['Confirm whether blocking training crawlers matches your brand policy; allow if you want broader model visibility.'],
      });
    }

    // Inner-page robots.txt blocking check
    if ((robots.blockedInnerPages || []).length > 0) {
      add({
        id: 'robots-blocks-inner-pages',
        severity: robots.blockedInnerPages.some((b) => b.crawlers.some((c) => c.purpose === 'search'))
          ? 'high'
          : 'medium',
        category: 'crawl_render',
        title: `robots.txt disallows ${robots.blockedInnerPages.length} crawled inner page(s) for search/AI crawlers`,
        summary: `Even though / is allowed, robots.txt blocks inner routes such as ${robots.blockedInnerPages.slice(0, 3).map((b) => b.path).join(', ')}.`,
        affectedUrls: robots.blockedInnerPages.map((b) => b.url),
        evidence: { blockedInnerPages: robots.blockedInnerPages.slice(0, 15) },
        fixSteps: [
          'Review the matching Disallow rule in /robots.txt and add Allow rules for public routes you want indexed and cited.',
        ],
        effort: 'low',
        impact: 'high',
      });
    }

    // Content-Signal directive check
    const contentSignals = robots.contentSignals || [];
    const restrictiveSignals = contentSignals.filter(
      (s) => s.directives?.search === 'no' || s.directives?.['ai-input'] === 'no'
    );
    if (restrictiveSignals.length > 0) {
      add({
        id: 'ai-optout-directives',
        severity: 'medium',
        category: 'crawl_render',
        title: 'robots.txt Content-Signal restricts search or AI input',
        summary: `Detected restrictive Content-Signal directive(s): ${restrictiveSignals.map((s) => s.raw).join('; ')}.`,
        affectedUrls: [`${target.origin}/robots.txt`],
        evidence: { contentSignals: restrictiveSignals },
        fixSteps: ['Set Content-Signal: ai-train=yes, search=yes, ai-input=yes (or allow search/ai-input) if you want AI assistants to retrieve and cite your pages.'],
      });
    }
  }

  // noindex / X-Robots-Tag / meta AI opt-out checks
  const noindexPages = [];
  const aiOptOutPages = [];
  for (const p of okHtmlPages) {
    const metaDirs = new Set(p.parsed.robotsMetaDirectives || []);
    const xRobotsRaw = String(p.headers?.['x-robots-tag'] || '').toLowerCase();
    const xDirs = new Set(
      xRobotsRaw
        .split(/[,;]+/)
        .map((t) => t.trim().split(/[\s:]/)[0])
        .filter(Boolean)
    );
    const sources = [];
    if (metaDirs.has('noindex') || metaDirs.has('none')) sources.push(`meta robots (${p.parsed.robotsMeta})`);
    if (xDirs.has('noindex') || xDirs.has('none')) sources.push(`X-Robots-Tag (${p.headers['x-robots-tag']})`);
    if (sources.length > 0) {
      noindexPages.push({ url: p.finalUrl, sources, isHome: p === homePage });
    }
    const optOuts = ['noai', 'noimageai', 'nosnippet'].filter((d) => metaDirs.has(d) || xDirs.has(d));
    if (optOuts.length > 0) {
      aiOptOutPages.push({ url: p.finalUrl, directives: optOuts });
    }
  }
  if (noindexPages.length > 0) {
    const homeBlocked = noindexPages.some((x) => x.isHome);
    add({
      id: 'noindex-detected',
      severity: homeBlocked ? 'critical' : 'high',
      category: 'crawl_render',
      title: homeBlocked
        ? 'Homepage is marked noindex — hidden from search and AI engines'
        : `${noindexPages.length} page(s) are marked noindex`,
      summary: `Search engines and AI answer engines will drop these pages from their index. Found on: ${noindexPages.map((x) => x.url).slice(0, 4).join(', ')}.`,
      affectedUrls: noindexPages.map((x) => x.url),
      evidence: { pages: noindexPages },
      fixSteps: [
        'Remove noindex/none from <meta name="robots"> and the X-Robots-Tag HTTP header on pages meant for public discovery.',
        'Verify with: curl -sI <url> | grep -i x-robots-tag',
      ],
      effort: 'low',
      impact: 'high',
    });
  }
  if (aiOptOutPages.length > 0 && !issues.some((i) => i.id === 'ai-optout-directives')) {
    add({
      id: 'ai-optout-directives',
      severity: 'info',
      category: 'crawl_render',
      title: `${aiOptOutPages.length} page(s) carry AI/snippet opt-out directives (noai/nosnippet)`,
      summary: `Pages specify restrictive directives (${[...new Set(aiOptOutPages.flatMap((x) => x.directives))].join(', ')}) which limit AI citations and rich snippets.`,
      affectedUrls: aiOptOutPages.map((x) => x.url),
      evidence: { pages: aiOptOutPages },
      fixSteps: ['Confirm whether noai/noimageai/nosnippet is intentional; remove it if you want AI assistants to quote your content.'],
    });
  }

  // Redirect chain check (>1 hop before final response, i.e., hops.length > 2)
  const redirectChainPages = pages.filter((p) => (p.hops || []).length > 2);
  if (redirectChainPages.length > 0) {
    add({
      id: 'redirect-chain',
      severity: 'low',
      category: 'crawl_render',
      title: `${redirectChainPages.length} URL(s) go through multi-hop redirect chains`,
      summary: `URLs take 2+ redirects before resolving, adding latency and wasting crawl budget.`,
      affectedUrls: redirectChainPages.map((p) => p.requestedUrl),
      evidence: {
        chains: redirectChainPages.slice(0, 10).map((p) => ({
          requestedUrl: p.requestedUrl,
          finalUrl: p.finalUrl,
          hops: p.hops,
        })),
      },
      fixSteps: ['Collapse multi-hop redirects into a single direct 301 redirect to the canonical URL.'],
    });
  }

  // sitemap.xml checks
  if (!sitemap.found) {
    add({
      id: 'sitemap-missing',
      severity: 'medium',
      category: 'crawl_render',
      title: 'No sitemap.xml found',
      summary: `Checked ${sitemap.checkedUrls.join(', ')} and found no valid XML sitemap${sitemap.soft404 ? ' (HTML soft-404 returned)' : ''}.`,
      affectedUrls: [`${target.origin}/sitemap.xml`],
      evidence: { checkedUrls: sitemap.checkedUrls, status: sitemap.status, soft404: sitemap.soft404 },
      fixSteps: [
        'Generate and serve a valid XML /sitemap.xml (Content-Type: application/xml) listing all canonical public URLs with <lastmod>.',
        `Reference it in robots.txt: Sitemap: ${target.origin}/sitemap.xml`,
      ],
      codeSnippet: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${target.origin}/</loc>\n    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>\n  </url>\n</urlset>`,
      effort: 'low',
      impact: 'medium',
    });
  } else {
    if (robots.found && robots.sitemaps.length === 0) {
      add({
        id: 'robots-no-sitemap-directive',
        severity: 'low',
        category: 'crawl_render',
        title: 'robots.txt does not reference your sitemap.xml',
        summary: `A sitemap exists at ${sitemap.url}, but robots.txt has no Sitemap: directive.`,
        affectedUrls: [`${target.origin}/robots.txt`, sitemap.url],
        evidence: { sitemapUrl: sitemap.url },
        fixSteps: [`Add "Sitemap: ${sitemap.url}" to the bottom of /robots.txt.`],
      });
    }
    if (sitemap.urlCount === 0) {
      add({
        id: 'sitemap-empty',
        severity: 'medium',
        category: 'crawl_render',
        title: 'sitemap.xml contains 0 URLs',
        summary: `${sitemap.url} returned valid XML but listed no <loc> entries.`,
        affectedUrls: [sitemap.url],
        fixSteps: ['Populate sitemap.xml with all canonical public pages.'],
      });
    }
    if ((sitemap.suspiciousUrls || []).length > 0) {
      add({
        id: 'sitemap-stale-or-placeholder-urls',
        severity: 'low',
        category: 'crawl_render',
        title: `sitemap.xml lists ${sitemap.suspiciousUrls.length} stale or placeholder URL(s)`,
        summary: `Urls matching old/placeholder patterns (${sitemap.suspiciousUrls.join(', ')}) waste crawl budget and dilute site quality signals.`,
        affectedUrls: sitemap.suspiciousUrls,
        evidence: { suspiciousUrls: sitemap.suspiciousUrls },
        fixSteps: [
          'Remove stale, test, or under-construction URLs from sitemap.xml and CMS publishing.',
          'Add 301 redirects for legacy routes (e.g. /nerd-old-2025 → /nerd) or mark placeholders noindex.',
        ],
        effort: 'low',
        impact: 'low',
      });
    }
    if ((sitemap.nonCanonicalUrls || []).length > 0) {
      add({
        id: 'sitemap-non-canonical-urls',
        severity: 'low',
        category: 'crawl_render',
        title: `sitemap.xml lists ${sitemap.nonCanonicalUrls.length} non-canonical URL(s) (HTTP or wrong host)`,
        summary: `Sitemap entries should match the canonical HTTPS origin (${target.canonicalOrigin || target.origin}). Found mismatches like ${sitemap.nonCanonicalUrls.slice(0, 3).join(', ')}.`,
        affectedUrls: sitemap.nonCanonicalUrls,
        evidence: { nonCanonicalUrls: sitemap.nonCanonicalUrls.slice(0, 20) },
        fixSteps: ['Update sitemap generation to emit only canonical HTTPS URLs on the preferred host.'],
      });
    }
  }

  // Live multi-crawler matrix checks
  const blockedLive = (crawlerMatrix || []).filter(
    (c) =>
      c.kind === 'crawler' &&
      (c.wafChallenged || c.status === 403 || c.status === 429 || c.status >= 500 || c.status === 0)
  );
  if (blockedLive.length > 0) {
    add({
      id: 'live-crawler-blocked',
      severity: blockedLive.some((c) => c.wafChallenged) ? 'critical' : 'high',
      category: 'crawl_render',
      title: `${blockedLive.length} AI/search crawler(s) blocked or errored in live fetch`,
      summary: `Live HTTP requests impersonating ${blockedLive.map((c) => `${c.name} (${c.status || 'ERR'}${c.wafReason ? ': ' + c.wafReason : ''})`).join(', ')} failed to receive normal HTML.`,
      affectedUrls: [target.httpsOrigin + '/'],
      evidence: { blockedLive },
      fixSteps: [
        'Inspect Cloudflare Bot Fight Mode / WAF rules and create an Allow exception for verified AI & search crawlers.',
        'Check origin rate-limits and firewall logs for blocked bot user agents.',
      ],
      effort: 'low',
      impact: 'high',
    });
  }

  // Content negotiation check: Accept: */* vs text/html
  const noAcceptProbe = (crawlerMatrix || []).find((c) => c.name === 'Agent-NoAccept');
  const htmlProbe = (crawlerMatrix || []).find((c) => c.name === 'Browser-Chrome');
  const keyCrawlers = ['Googlebot', 'Bingbot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'OAI-SearchBot'];
  const allKeyCrawlersGotHtml = keyCrawlers.every((name) => {
    const c = (crawlerMatrix || []).find((x) => x.name === name);
    return !c || (c.ok && c.contentType.includes('text/html'));
  });
  const varyIncludesAccept = /\baccept\b/i.test(noAcceptProbe?.vary || '');
  if (
    noAcceptProbe &&
    htmlProbe &&
    noAcceptProbe.ok &&
    !noAcceptProbe.contentType.includes('text/html') &&
    htmlProbe.contentType.includes('text/html') &&
    !(varyIncludesAccept && allKeyCrawlersGotHtml)
  ) {
    add({
      id: 'content-negotiation-non-html-default',
      severity: 'info',
      category: 'crawl_render',
      title: `Homepage serves ${noAcceptProbe.contentType.split(';')[0]} when Accept is */*`,
      summary: `Simple crawlers or tools sending "Accept: */*" receive ${noAcceptProbe.contentType} instead of HTML. That can be great for agent APIs, but ensure AI crawlers like GPTBot/ClaudeBot still get full indexable HTML or clean Markdown.`,
      affectedUrls: [target.httpsOrigin + '/'],
      evidence: {
        acceptStarContentType: noAcceptProbe.contentType,
        acceptHtmlContentType: htmlProbe.contentType,
        varyHeader: noAcceptProbe.vary || null,
      },
      fixSteps: [
        'Confirm robots/AI crawlers receive HTML (or complete Markdown) containing all key facts, headings, and links.',
        'Ensure "Vary: Accept" is always sent so CDN caches never mix JSON and HTML responses.',
      ],
    });
  }

  // Browser vs Crawler SSR/CSR diff
  for (const bc of browserChecks || []) {
    if (!bc.comparison) continue;
    const cmp = bc.comparison;
    if (cmp.renderingMode === 'csr_only') {
      add({
        id: 'csr-only-render',
        severity: 'critical',
        category: 'crawl_render',
        title: 'JavaScript-only rendering hides main content from AI crawlers',
        summary: `Headless Chrome rendered ${cmp.browserWords} words, but raw HTML for ${bc.comparedWith} only had ${cmp.crawlerWords} words (${Math.round(cmp.missingRatio * 100)}% missing).`,
        affectedUrls: [bc.url],
        evidence: cmp,
        fixSteps: [
          'Enable Server-Side Rendering (SSR) or Static Site Generation (SSG) for all public marketing and documentation routes.',
          'Verify raw curl output contains your full H1, body copy, navigation links, and JSON-LD.',
        ],
        effort: 'high',
        impact: 'high',
      });
    } else if (cmp.renderingMode === 'csr_heavy') {
      add({
        id: 'csr-heavy-render',
        severity: 'high',
        category: 'crawl_render',
        title: 'Substantial body copy is only added by client-side JavaScript',
        summary: `Headless Chrome rendered ${cmp.browserWords} words vs ${cmp.crawlerWords} in raw HTML (${Math.round(cmp.missingRatio * 100)}% missing to non-JS crawlers).`,
        affectedUrls: [bc.url],
        evidence: cmp,
        fixSteps: [
          'Move critical copy, pricing, FAQs, and internal links into server-rendered HTML.',
        ],
        effort: 'medium',
        impact: 'high',
      });
    } else if (cmp.renderingMode === 'hybrid') {
      add({
        id: 'csr-hybrid-render',
        severity: 'low',
        category: 'crawl_render',
        title: 'Some content is injected by client-side JavaScript',
        summary: `Browser saw ${cmp.browserWords} words vs ${cmp.crawlerWords} in raw HTML (${Math.round(cmp.missingRatio * 100)}% difference).`,
        affectedUrls: [bc.url],
        evidence: cmp,
        fixSteps: ['Confirm the JS-injected copy is not essential for AI citations, or pre-render it in SSR HTML.'],
      });
    }
    if (cmp.schemaInjectedByJs) {
      add({
        id: 'schema-injected-by-js',
        severity: 'medium',
        category: 'structured_data',
        title: 'Structured data (JSON-LD) is injected by JavaScript instead of raw HTML',
        summary: `Browser saw schema types [${cmp.browserSchemaTypes.join(', ')}] while raw HTML only had [${cmp.crawlerSchemaTypes.join(', ')}]. Non-JS AI crawlers miss JS-injected JSON-LD.`,
        affectedUrls: [bc.url],
        evidence: cmp,
        fixSteps: ['Emit <script type="application/ld+json"> directly inside the server-rendered <head>.'],
      });
    }
  }

  // Soft-404 / non-200 crawled pages
  const errPages = pages.filter((p) => p.status >= 400 || p.status === 0);
  if (errPages.length > 0) {
    add({
      id: 'crawled-error-pages',
      severity: 'high',
      category: 'crawl_render',
      title: `${errPages.length} crawled page(s) returned errors`,
      summary: `Pages returned 4xx/5xx or network errors during crawl.`,
      affectedUrls: errPages.map((p) => p.requestedUrl),
      evidence: {
        errors: errPages.map((p) => ({ url: p.requestedUrl, status: p.status, error: p.error })),
      },
      fixSteps: ['Fix broken routes or update internal links and sitemap entries pointing to these URLs.'],
    });
  }

  // ── 2. PERFORMANCE & CACHING ────────────────────────────────────────
  const verySlow = okHtmlPages.filter((p) => p.ttfbMs >= 2000);
  const moderateSlow = okHtmlPages.filter((p) => p.ttfbMs >= 800 && p.ttfbMs < 2000);
  const slowUncached = okHtmlPages.filter((p) => {
    const cc = (p.headers['cache-control'] || '').toLowerCase();
    const isUncached = !cc || cc.includes('no-store') || cc.includes('no-cache') || cc.includes('max-age=0');
    return p.ttfbMs >= 800 && isUncached;
  });

  if (verySlow.length > 0) {
    add({
      id: 'slow-ttfb-over-2s',
      severity: 'medium',
      category: 'performance',
      title: `${verySlow.length} page(s) take over 2 seconds to start responding (TTFB)`,
      summary: `Slow server responses reduce crawl budget and frustrate AI retrieval timeouts.`,
      affectedUrls: verySlow.map((p) => p.finalUrl),
      evidence: {
        pages: verySlow.map((p) => ({ url: p.finalUrl, ttfbMs: p.ttfbMs, cacheControl: p.headers['cache-control'] || 'none' })),
      },
      fixSteps: [
        'Cache rendered HTML at the edge (Cloudflare Cache API / KV / stale-while-revalidate).',
        'Profile slow backend queries or sequential external fetches blocking SSR.',
      ],
      codeSnippet: `headers.set('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');`,
      effort: 'medium',
      impact: 'medium',
    });
  }
  if (moderateSlow.length > 0) {
    add({
      id: 'slow-ttfb-over-800ms',
      severity: 'low',
      category: 'performance',
      title: `${moderateSlow.length} page(s) take 0.8s–2s to start responding (TTFB)`,
      summary: `Aim for TTFB under 500ms for cached public HTML pages.`,
      affectedUrls: moderateSlow.map((p) => p.finalUrl),
      evidence: {
        pages: moderateSlow.map((p) => ({ url: p.finalUrl, ttfbMs: p.ttfbMs })),
      },
      fixSteps: ['Add edge caching or stale-while-revalidate headers on public HTML responses.'],
    });
  }
  if (slowUncached.length > 0) {
    add({
      id: 'slow-uncached-html',
      severity: 'low',
      category: 'performance',
      title: `${slowUncached.length} slow page(s) have no HTML cache lifetime`,
      summary: `These pages took ≥800ms TTFB and send no public max-age (or send no-store/no-cache).`,
      affectedUrls: slowUncached.map((p) => p.finalUrl),
      evidence: {
        pages: slowUncached.map((p) => ({
          url: p.finalUrl,
          ttfbMs: p.ttfbMs,
          cacheControl: p.headers['cache-control'] || '(missing)',
        })),
      },
      fixSteps: ['Set Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=600 on non-personalized HTML.'],
    });
  }
  const oversized = okHtmlPages.filter((p) => p.bytes > 500 * 1024);
  if (oversized.length > 0) {
    add({
      id: 'oversized-html',
      severity: 'low',
      category: 'performance',
      title: `${oversized.length} page(s) have HTML larger than 500 KB`,
      summary: `Oversized HTML slows parsing and may truncate context windows for smaller AI crawlers.`,
      affectedUrls: oversized.map((p) => p.finalUrl),
      evidence: {
        pages: oversized.map((p) => ({ url: p.finalUrl, kb: Math.round(p.bytes / 1024) })),
      },
      fixSteps: ['Inline less CSS/JS/SVG or paginate large tables.'],
    });
  }
  const uncompressed = okHtmlPages.filter(
    (p) => p.bytes > 10 * 1024 && !/(br|gzip|zstd|deflate)/i.test(p.headers['content-encoding'] || '')
  );
  if (uncompressed.length > 0 && !target.isLocal) {
    add({
      id: 'uncompressed-html',
      severity: 'info',
      category: 'performance',
      title: `${uncompressed.length} HTML page(s) lacked Brotli/gzip compression header`,
      summary: `Enabling Brotli or gzip reduces transfer size by 60–80%.`,
      affectedUrls: uncompressed.map((p) => p.finalUrl),
      fixSteps: ['Enable Brotli compression at Cloudflare/CDN edge.'],
    });
  }

  // ── 3. BODY COPY & STRUCTURE ────────────────────────────────────────
  const thinPages = okHtmlPages.filter((p) => p.parsed.wordCount < 150);
  if (thinPages.length > 0) {
    add({
      id: 'thin-content',
      severity: thinPages.length >= Math.max(2, okHtmlPages.length * 0.4) ? 'high' : 'medium',
      category: 'body_copy',
      title: `${thinPages.length} page(s) have thin content (<150 words)`,
      summary: `Pages with very little visible prose give search engines and AI assistants almost nothing to cite or rank.`,
      affectedUrls: thinPages.map((p) => p.finalUrl),
      evidence: {
        pages: thinPages.map((p) => ({ url: p.finalUrl, words: p.parsed.wordCount })),
      },
      fixSteps: ['Expand each key page with concrete facts, who it is for, specs, FAQs, and clear answers (aim for 300+ words on landing pages).'],
    });
  }

  const missingH1 = okHtmlPages.filter((p) => p.parsed.h1s.length === 0);
  if (missingH1.length > 0) {
    add({
      id: 'missing-h1',
      severity: 'medium',
      category: 'body_copy',
      title: `${missingH1.length} page(s) are missing an <h1> heading`,
      summary: `Every public HTML page should have one clear <h1> describing the page topic.`,
      affectedUrls: missingH1.map((p) => p.finalUrl),
      fixSteps: ['Add a single descriptive <h1> at the top of the main content area on each page.'],
    });
  }

  const multiH1 = okHtmlPages.filter((p) => p.parsed.h1s.length > 1);
  if (multiH1.length > 0) {
    add({
      id: 'multiple-h1',
      severity: 'low',
      category: 'body_copy',
      title: `${multiH1.length} page(s) have multiple <h1> headings`,
      summary: `Multiple <h1> tags dilute the primary topic signal.`,
      affectedUrls: multiH1.map((p) => p.finalUrl),
      evidence: {
        pages: multiH1.map((p) => ({ url: p.finalUrl, count: p.parsed.h1s.length, h1s: p.parsed.h1s.map((h) => h.text.slice(0, 60)) })),
      },
      fixSteps: ['Keep one primary <h1> per page and demote secondary titles to <h2>.'],
    });
  }

  const skippedHeadings = okHtmlPages.filter((p) => p.parsed.headingSkips.length > 0);
  if (skippedHeadings.length > 0) {
    add({
      id: 'heading-level-skip',
      severity: 'info',
      category: 'body_copy',
      title: `${skippedHeadings.length} page(s) skip a heading level`,
      summary: `Skipping levels (e.g. h1 → h3) weakens document outline clarity for screen readers and parsers.`,
      affectedUrls: skippedHeadings.map((p) => p.finalUrl),
      evidence: {
        pages: skippedHeadings.map((p) => ({ url: p.finalUrl, skips: p.parsed.headingSkips })),
      },
      fixSteps: ['Adjust headings so levels step sequentially (h1 → h2 → h3).'],
    });
  }

  const missingAlt = okHtmlPages.filter((p) => p.parsed.imagesMissingAlt.length > 0);
  if (missingAlt.length > 0) {
    const totalMissing = missingAlt.reduce((acc, p) => acc + p.parsed.imagesMissingAlt.length, 0);
    add({
      id: 'images-missing-alt',
      severity: totalMissing >= 5 ? 'medium' : 'low',
      category: 'body_copy',
      title: `${totalMissing} image(s) missing alt text across ${missingAlt.length} page(s)`,
      summary: `Descriptive alt attributes improve accessibility, image search, and multimodal AI comprehension.`,
      affectedUrls: missingAlt.map((p) => p.finalUrl),
      evidence: {
        pages: missingAlt.map((p) => ({
          url: p.finalUrl,
          missingCount: p.parsed.imagesMissingAlt.length,
          examples: p.parsed.imagesMissingAlt.slice(0, 3).map((i) => i.src),
        })),
      },
      fixSteps: ['Add concise descriptive alt text to content images, and alt="" only for purely decorative icons.'],
    });
  }

  const noMainLandmark = okHtmlPages.filter((p) => !p.parsed.landmarks.main);
  if (noMainLandmark.length > 0) {
    add({
      id: 'missing-main-landmark',
      severity: 'low',
      category: 'body_copy',
      title: `${noMainLandmark.length} page(s) have no <main> landmark`,
      summary: `Semantic <main> tags help crawlers separate primary content from nav/footer boilerplate.`,
      affectedUrls: noMainLandmark.map((p) => p.finalUrl),
      fixSteps: ['Wrap primary page content inside a <main> element.'],
    });
  }

  const noLang = okHtmlPages.filter((p) => !p.parsed.lang);
  if (noLang.length > 0) {
    add({
      id: 'missing-html-lang',
      severity: 'low',
      category: 'body_copy',
      title: `${noLang.length} page(s) missing <html lang="...">`,
      summary: `Declare the document language (e.g. lang="en") on the <html> element.`,
      affectedUrls: noLang.map((p) => p.finalUrl),
      fixSteps: ['Set <html lang="en"> in your base layout shell.'],
    });
  }

  const noViewport = okHtmlPages.filter((p) => !p.parsed.viewport);
  if (noViewport.length > 0) {
    add({
      id: 'missing-viewport',
      severity: 'medium',
      category: 'body_copy',
      title: `${noViewport.length} page(s) missing mobile viewport meta tag`,
      summary: `Google uses mobile-first indexing; every page needs <meta name="viewport" content="width=device-width, initial-scale=1">.`,
      affectedUrls: noViewport.map((p) => p.finalUrl),
      fixSteps: ['Add <meta name="viewport" content="width=device-width, initial-scale=1"> inside <head>.'],
    });
  }

  // ── 4. METADATA & SOCIAL CARDS ──────────────────────────────────────
  // Titles
  const badTitle = okHtmlPages.filter(
    (p) => !p.parsed.title || p.parsed.titleLength < 15 || p.parsed.titleLength > 70
  );
  if (badTitle.length > 0) {
    add({
      id: 'title-length',
      severity: badTitle.some((p) => !p.parsed.title) ? 'high' : 'low',
      category: 'metadata',
      title: `${badTitle.length} page(s) have a missing or poorly sized <title>`,
      summary: `Keep titles unique and roughly 30–65 characters so they render cleanly in search and AI citations.`,
      affectedUrls: badTitle.map((p) => p.finalUrl),
      evidence: {
        pages: badTitle.map((p) => ({ url: p.finalUrl, length: p.parsed.titleLength, title: p.parsed.title })),
      },
      fixSteps: ['Write a unique, keyword-clear <title> between 30 and 65 characters for each page.'],
    });
  }

  const titleGroups = new Map();
  for (const p of okHtmlPages) {
    const t = p.parsed.title.trim().toLowerCase();
    if (!t) continue;
    if (!titleGroups.has(t)) titleGroups.set(t, []);
    titleGroups.get(t).push(p.finalUrl);
  }
  const dupTitles = [...titleGroups.entries()].filter(([, urls]) => urls.length > 1);
  if (dupTitles.length > 0) {
    add({
      id: 'duplicate-titles',
      severity: 'medium',
      category: 'metadata',
      title: `${dupTitles.reduce((a, [, u]) => a + u.length, 0)} page(s) share a duplicate <title>`,
      summary: `Duplicate titles make pages compete with each other in search and AI citations.`,
      affectedUrls: dupTitles.flatMap(([, urls]) => urls),
      evidence: { groups: dupTitles.map(([t, urls]) => ({ title: t, urls })) },
      fixSteps: ['Give each distinct route its own descriptive <title>.'],
    });
  }

  // Meta descriptions
  const badDesc = okHtmlPages.filter(
    (p) => !p.parsed.metaDescription || p.parsed.metaDescriptionLength < 70 || p.parsed.metaDescriptionLength > 170
  );
  if (badDesc.length > 0) {
    add({
      id: 'meta-description-size',
      severity: 'medium',
      category: 'metadata',
      title: `${badDesc.length} page(s) have a missing or badly sized meta description`,
      summary: `Target 110–160 characters so search engines and AI summaries get a crisp, accurate snippet.`,
      affectedUrls: badDesc.map((p) => p.finalUrl),
      evidence: {
        pages: badDesc.map((p) => ({
          url: p.finalUrl,
          length: p.parsed.metaDescriptionLength,
          description: p.parsed.metaDescription,
        })),
      },
      fixSteps: ['Write a unique 120–155 character <meta name="description"> for each affected page.'],
    });
  }

  const descGroups = new Map();
  for (const p of okHtmlPages) {
    const d = p.parsed.metaDescription.trim().toLowerCase();
    if (!d) continue;
    if (!descGroups.has(d)) descGroups.set(d, []);
    descGroups.get(d).push(p.finalUrl);
  }
  const dupDescs = [...descGroups.entries()].filter(([, urls]) => urls.length > 1);
  if (dupDescs.length > 0) {
    add({
      id: 'duplicate-meta-descriptions',
      severity: 'medium',
      category: 'metadata',
      title: `${dupDescs.reduce((a, [, u]) => a + u.length, 0)} page(s) share a meta description with another page`,
      summary: `Duplicate meta descriptions weaken per-page CTR and signal template duplication.`,
      affectedUrls: dupDescs.flatMap(([, urls]) => urls),
      evidence: { groups: dupDescs.map(([d, urls]) => ({ description: d.slice(0, 120), urls })) },
      fixSteps: ['Replace shared descriptions with unique summaries tailored to each route.'],
    });
  }

  // Canonical
  const normalizeCmpUrl = (raw) => {
    try {
      const u = new URL(raw);
      u.hash = '';
      if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
        u.pathname = u.pathname.slice(0, -1);
      }
      return u.toString();
    } catch {
      return String(raw || '').trim();
    }
  };

  const missingCanonical = okHtmlPages.filter((p) => !p.parsed.canonical);
  if (missingCanonical.length > 0) {
    add({
      id: 'missing-canonical',
      severity: 'medium',
      category: 'metadata',
      title: `${missingCanonical.length} page(s) are missing a <link rel="canonical"> tag`,
      summary: `Explicit canonical tags prevent duplicate-URL dilution across query params, trailing slashes, and www/apex variants.`,
      affectedUrls: missingCanonical.map((p) => p.finalUrl),
      fixSteps: ['Add <link rel="canonical" href="https://..."> pointing to each page’s preferred HTTPS URL.'],
    });
  }

  const canonicalMismatches = [];
  const canonicalTargetCounts = new Map();
  const canonicalOgMismatches = [];
  for (const p of okHtmlPages) {
    const can = p.parsed.canonical;
    if (!can) continue;
    const raw = p.parsed.canonicalRaw || can;
    const isRelative = !/^https?:\/\//i.test(raw);
    const isHttpOnHttps = /^https:\/\//i.test(p.finalUrl) && /^http:\/\//i.test(can);
    const normCan = normalizeCmpUrl(can);
    const normPage = normalizeCmpUrl(p.finalUrl);
    if (isRelative || isHttpOnHttps || normCan !== normPage) {
      canonicalMismatches.push({
        url: p.finalUrl,
        canonical: can,
        canonicalRaw: raw,
        reason: isRelative
          ? 'relative canonical href'
          : isHttpOnHttps
            ? 'http:// canonical on https:// page'
            : 'canonical points to a different URL',
        isHome: p === homePage,
      });
      canonicalTargetCounts.set(normCan, (canonicalTargetCounts.get(normCan) || 0) + 1);
    }
    const ogUrl = p.parsed.og?.['og:url'];
    if (ogUrl && normalizeCmpUrl(ogUrl) !== normCan) {
      canonicalOgMismatches.push({ url: p.finalUrl, canonical: can, ogUrl });
    }
  }
  if (canonicalMismatches.length > 0) {
    const isCanonicalFarm = [...canonicalTargetCounts.values()].some((c) => c >= 2);
    const homeWrong = canonicalMismatches.some((m) => m.isHome);
    add({
      id: 'canonical-mismatch',
      severity: isCanonicalFarm || homeWrong ? 'high' : 'medium',
      category: 'metadata',
      title: isCanonicalFarm
        ? `${canonicalMismatches.length} page(s) canonicalize to a shared/wrong URL`
        : `${canonicalMismatches.length} page(s) have a mismatched or invalid canonical URL`,
      summary: `Canonical tags should be absolute HTTPS self-referential URLs for each distinct page. Found issues like ${canonicalMismatches.slice(0, 2).map((m) => `${m.url} → ${m.canonical} (${m.reason})`).join('; ')}.`,
      affectedUrls: canonicalMismatches.map((m) => m.url),
      evidence: { mismatches: canonicalMismatches.slice(0, 15), isCanonicalFarm },
      fixSteps: [
        'Use an absolute https:// canonical matching each route’s own preferred URL.',
        'Avoid pointing every inner route’s canonical to the homepage.',
      ],
      effort: 'low',
      impact: 'high',
    });
  }
  if (canonicalOgMismatches.length > 0) {
    add({
      id: 'canonical-og-url-mismatch',
      severity: 'low',
      category: 'metadata',
      title: `${canonicalOgMismatches.length} page(s) have canonical and og:url disagreeing`,
      summary: `When <link rel="canonical"> and <meta property="og:url"> differ, search and AI previewers receive conflicting URL signals.`,
      affectedUrls: canonicalOgMismatches.map((m) => m.url),
      evidence: { mismatches: canonicalOgMismatches.slice(0, 15) },
      fixSteps: ['Align og:url to match the exact canonical URL on each page.'],
    });
  }

  // Open Graph
  const incompleteOg = okHtmlPages
    .map((p) => {
      const missing = ['og:title', 'og:description', 'og:image', 'og:url'].filter(
        (k) => !p.parsed.og[k]
      );
      return { url: p.finalUrl, missing };
    })
    .filter((x) => x.missing.length > 0);
  if (incompleteOg.length > 0) {
    add({
      id: 'incomplete-og',
      severity: 'low',
      category: 'metadata',
      title: `${incompleteOg.length} page(s) have incomplete Open Graph tags`,
      summary: `Social apps and several AI previewers require og:title, og:description, og:image, and og:url.`,
      affectedUrls: incompleteOg.map((x) => x.url),
      evidence: { pages: incompleteOg.slice(0, 15) },
      fixSteps: [
        'Add og:title, og:description, og:url, og:type, and a 1200×630 og:image on every public page.',
      ],
      codeSnippet: `<meta property="og:title" content="Page Title">\n<meta property="og:description" content="Concise summary.">\n<meta property="og:url" content="${target.origin}/">\n<meta property="og:type" content="website">\n<meta property="og:image" content="${target.origin}/og-image.png">`,
    });
  }

  // Broken og:image check
  const brokenOgImages = (ogImageChecks || []).filter((i) => !i.ok);
  if (brokenOgImages.length > 0) {
    add({
      id: 'broken-og-image',
      severity: 'medium',
      category: 'metadata',
      title: `${brokenOgImages.length} Open Graph image URL(s) failed to load`,
      summary: `Referenced og:image assets returned HTTP errors or non-image responses.`,
      affectedUrls: brokenOgImages.map((i) => i.url),
      evidence: { brokenOgImages },
      fixSteps: ['Host a valid PNG/JPEG (1200×630) at each og:image URL and verify HTTP 200.'],
    });
  }

  // Twitter / X Card
  const missingTwitter = okHtmlPages.filter((p) => !p.parsed.twitter['twitter:card']);
  if (missingTwitter.length > 0) {
    add({
      id: 'missing-twitter-card',
      severity: 'info',
      category: 'metadata',
      title: `${missingTwitter.length} page(s) have no X (Twitter) card tag`,
      summary: `Adding twitter:card (summary_large_image) improves link previews across X, Slack, Discord, and AI chat apps.`,
      affectedUrls: missingTwitter.map((p) => p.finalUrl),
      fixSteps: ['Add <meta name="twitter:card" content="summary_large_image"> along with title, description, and image.'],
    });
  }

  // Apple touch icon & favicon
  if (homePage && !homePage.parsed.appleTouchIcon) {
    add({
      id: 'missing-apple-touch-icon',
      severity: 'info',
      category: 'metadata',
      title: 'No Apple touch icon found',
      summary: `Add a 180×180 PNG <link rel="apple-touch-icon"> for iOS bookmarks and rich assistant UI cards.`,
      affectedUrls: [homePage.finalUrl],
      fixSteps: ['Create a 180×180 /apple-touch-icon.png and link it inside <head>.'],
    });
  }

  // ── 5. STRUCTURED DATA ──────────────────────────────────────────────
  const invalidSchemaPages = okHtmlPages.filter((p) =>
    p.parsed.jsonLd.some((b) => b.error)
  );
  if (invalidSchemaPages.length > 0) {
    add({
      id: 'invalid-jsonld',
      severity: 'high',
      category: 'structured_data',
      title: `${invalidSchemaPages.length} page(s) have invalid JSON-LD syntax`,
      summary: `Broken JSON-LD causes Google and AI engines to ignore the structured data block.`,
      affectedUrls: invalidSchemaPages.map((p) => p.finalUrl),
      evidence: {
        errors: invalidSchemaPages.map((p) => ({
          url: p.finalUrl,
          errs: p.parsed.jsonLd.filter((b) => b.error).map((b) => b.error),
        })),
      },
      fixSteps: ['Fix the JSON syntax errors and validate every <script type="application/ld+json"> block with JSON.parse().'],
    });
  }

  const noSchemaPages = okHtmlPages.filter((p) => p.parsed.schemaTypes.length === 0);
  if (noSchemaPages.length > 0) {
    const pct = Math.round((noSchemaPages.length / Math.max(1, okHtmlPages.length)) * 100);
    add({
      id: 'missing-jsonld',
      severity: pct >= 70 ? 'medium' : 'low',
      category: 'structured_data',
      title: `${noSchemaPages.length} of ${okHtmlPages.length} page(s) have no structured data (JSON-LD)`,
      summary: `Structured data explicitly tells Google and AI assistants what your organization, products, services, prices, and FAQs are.`,
      affectedUrls: noSchemaPages.map((p) => p.finalUrl),
      fixSteps: [
        'Add Organization (or LocalBusiness) + WebSite JSON-LD on the homepage.',
        'Add Service / Product / Offer (with priceValidUntil) and FAQPage or BreadcrumbList on inner pages.',
      ],
      effort: 'medium',
      impact: 'medium',
    });
  }

  const allSchemaTypes = new Set(okHtmlPages.flatMap((p) => p.parsed.schemaTypes));
  const anySameAs = okHtmlPages.some((p) => p.parsed.schemaHasSameAs);
  if (okHtmlPages.length > 0 && !anySameAs && allSchemaTypes.size > 0) {
    add({
      id: 'schema-missing-sameas',
      severity: 'low',
      category: 'structured_data',
      title: 'Organization schema lacks sameAs entity links',
      summary: `Linking your official GitHub, LinkedIn, X, YouTube, or Wikipedia profiles via sameAs strengthens Knowledge Graph entity resolution for AI models.`,
      affectedUrls: [homePage ? homePage.finalUrl : target.origin + '/'],
      fixSteps: ['Add a "sameAs": ["https://github.com/...", "https://www.linkedin.com/..."] array to your Organization JSON-LD.'],
    });
  }
  if (okHtmlPages.length > 0 && !allSchemaTypes.has('Organization') && !allSchemaTypes.has('LocalBusiness')) {
    add({
      id: 'schema-missing-org',
      severity: 'low',
      category: 'structured_data',
      title: 'No Organization or LocalBusiness schema found',
      summary: `AI assistants rely on Organization/LocalBusiness markup to verify entity name, location, URL, logo, and contact channels.`,
      affectedUrls: [homePage ? homePage.finalUrl : target.origin + '/'],
      fixSteps: ['Add an Organization (or LocalBusiness) JSON-LD block to the homepage.'],
    });
  }
  if (okHtmlPages.length > 0 && !allSchemaTypes.has('FAQPage')) {
    add({
      id: 'schema-missing-faq',
      severity: 'info',
      category: 'structured_data',
      title: 'No FAQPage structured data detected',
      summary: `Concise Q&A sections paired with FAQPage JSON-LD are frequently extracted verbatim by AI answer engines.`,
      affectedUrls: [homePage ? homePage.finalUrl : target.origin + '/'],
      fixSteps: ['Add 4–8 buyer questions & concise answers with matching FAQPage JSON-LD on key landing pages.'],
    });
  }

  // Schema.org required property validation
  const schemaMissingProps = [];
  const hasNonEmpty = (val) => {
    if (val === undefined || val === null) return false;
    if (typeof val === 'string') return val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0;
    return true;
  };
  for (const p of okHtmlPages) {
    for (const ent of p.parsed.jsonLdEntities || []) {
      const r = ent.raw || {};
      const missing = [];
      if (ent.types.includes('Organization') || ent.types.includes('LocalBusiness')) {
        if (!hasNonEmpty(r.name)) missing.push('name');
        if (!hasNonEmpty(r.url)) missing.push('url');
      }
      if (ent.types.includes('WebSite')) {
        if (!hasNonEmpty(r.name)) missing.push('name');
        if (!hasNonEmpty(r.url)) missing.push('url');
      }
      if (ent.types.includes('FAQPage')) {
        if (!hasNonEmpty(r.mainEntity)) missing.push('mainEntity');
      }
      if (ent.types.includes('Product') || ent.types.includes('Service')) {
        if (!hasNonEmpty(r.name)) missing.push('name');
      }
      if (
        ent.types.includes('Article') ||
        ent.types.includes('BlogPosting') ||
        ent.types.includes('NewsArticle')
      ) {
        if (!hasNonEmpty(r.headline)) missing.push('headline');
        if (!hasNonEmpty(r.datePublished) && !hasNonEmpty(r.author)) {
          missing.push('datePublished/author');
        }
      }
      if (ent.types.includes('BreadcrumbList')) {
        if (!hasNonEmpty(r.itemListElement)) missing.push('itemListElement');
      }
      if (missing.length > 0) {
        schemaMissingProps.push({
          url: p.finalUrl,
          types: ent.types,
          missing: [...new Set(missing)],
        });
      }
    }
  }
  if (schemaMissingProps.length > 0) {
    add({
      id: 'schema-missing-required-fields',
      severity: 'low',
      category: 'structured_data',
      title: `${schemaMissingProps.length} JSON-LD entity block(s) are missing required properties`,
      summary: `Schema blocks are valid JSON but omit key fields (${schemaMissingProps.slice(0, 3).map((s) => `${s.types.join('/')}: ${s.missing.join(', ')}`).join('; ')}).`,
      affectedUrls: [...new Set(schemaMissingProps.map((s) => s.url))],
      evidence: { entities: schemaMissingProps.slice(0, 15) },
      fixSteps: ['Populate all required Schema.org properties for each entity type and re-validate with Google Rich Results Test.'],
    });
  }

  // ── 6. AI CITABILITY ────────────────────────────────────────────────
  if (homePage && !hasAnswerFirstOpening(homePage.parsed)) {
    add({
      id: 'homepage-no-direct-answer',
      severity: 'low',
      category: 'ai_citability',
      title: 'Your homepage does not open with a direct, specific answer',
      summary: `The first 250 words of the homepage should clearly state what you offer, who it is for, and how it works in plain declarative sentences AI can quote.`,
      affectedUrls: [homePage.finalUrl],
      evidence: { leadSnippet: homePage.parsed.leadText.slice(0, 260) },
      fixSteps: [
        'Lead the hero/above-the-fold section with a crisp 1–2 sentence definition naming your category, audience, and concrete outcome.',
      ],
      effort: 'low',
      impact: 'medium',
    });
  }

  const undatedPricePages = okHtmlPages.filter(
    (p) => p.parsed.undatedPricesCount > 0 && p.parsed.freshnessDates.length === 0
  );
  if (undatedPricePages.length > 0) {
    add({
      id: 'undated-prices',
      severity: 'low',
      category: 'ai_citability',
      title: `${undatedPricePages.length} page(s) state prices with no date`,
      summary: `AI assistants hesitate to cite undated pricing or warn readers it may be stale. Stamp visible "Prices as of YYYY-MM-DD" and schema priceValidUntil.`,
      affectedUrls: undatedPricePages.map((p) => p.finalUrl),
      evidence: {
        pages: undatedPricePages.map((p) => ({
          url: p.finalUrl,
          undatedPrices: p.parsed.undatedPricesCount,
          samples: p.parsed.prices.filter((x) => !x.hasDateNearby).slice(0, 4).map((x) => x.match),
        })),
      },
      fixSteps: ['Add a visible "Prices current as of YYYY-MM-DD" line and include priceValidUntil in Offer JSON-LD.'],
    });
  }

  const unsourcedPctPages = okHtmlPages.filter(
    (p) => p.parsed.percentagesCount >= 2 && p.parsed.outboundLinksCount === 0
  );
  if (unsourcedPctPages.length > 0) {
    add({
      id: 'unsourced-percentages',
      severity: 'low',
      category: 'ai_citability',
      title: `${unsourcedPctPages.length} page(s) quote percentages with no outbound source link`,
      summary: `AI engines trust and cite stats that link to primary sources or transparent methodology pages.`,
      affectedUrls: unsourcedPctPages.map((p) => p.finalUrl),
      evidence: {
        pages: unsourcedPctPages.map((p) => ({
          url: p.finalUrl,
          percentagesCount: p.parsed.percentagesCount,
          samples: p.parsed.percentages.slice(0, 5),
        })),
      },
      fixSteps: ['Link each quoted statistic to its primary source, benchmark, or methodology page.'],
    });
  }

  const anyFreshness = okHtmlPages.some((p) => p.parsed.freshnessDates.length > 0);
  if (okHtmlPages.length > 0 && !anyFreshness) {
    add({
      id: 'no-freshness-signals',
      severity: 'info',
      category: 'ai_citability',
      title: 'No visible updated dates or dateModified schema found',
      summary: `Explicit freshness signals help AI assistants prefer current pages over older competitors.`,
      affectedUrls: [homePage ? homePage.finalUrl : target.origin + '/'],
      fixSteps: ['Display a real "Last updated YYYY-MM-DD" stamp and emit dateModified in JSON-LD on key pages.'],
    });
  }

  // ── 7. AGENT READINESS ──────────────────────────────────────────────
  if (!agentReadiness.llmsTxt.valid) {
    add({
      id: 'llms-txt-invalid-or-missing',
      severity: agentReadiness.llmsTxt.soft404 ? 'medium' : 'low',
      category: 'agent_readiness',
      title: agentReadiness.llmsTxt.soft404
        ? '/llms.txt returns an HTML soft-404 instead of Markdown'
        : '/llms.txt is missing or invalid',
      summary: agentReadiness.llmsTxt.soft404
        ? `${target.origin}/llms.txt responded HTTP ${agentReadiness.llmsTxt.status} with HTML (${agentReadiness.llmsTxt.contentType}). AI agents parsing it receive garbage HTML.`
        : `${target.origin}/llms.txt returned status ${agentReadiness.llmsTxt.status}. Adding a clean llms.txt gives AI agents a curated map of your site.`,
      affectedUrls: [`${target.origin}/llms.txt`],
      evidence: agentReadiness.llmsTxt,
      fixSteps: [
        'Serve a plain-text Markdown /llms.txt (Content-Type: text/plain; charset=utf-8 or text/markdown).',
        'Start with # Site Name, a > one-line summary, and ## sections linking to your most important pages.',
      ],
      codeSnippet: `# Site Name\n\n> Concise 1-sentence description of what the site offers.\n\n## Key Pages\n- [Home](${target.origin}/): Overview\n- [Pricing](${target.origin}/pricing): Current pricing`,
    });
  } else if (!agentReadiness.llmsTxt.hasH1 || !agentReadiness.llmsTxt.hasLinks) {
    add({
      id: 'llms-txt-incomplete',
      severity: 'info',
      category: 'agent_readiness',
      title: '/llms.txt exists but lacks recommended spec sections',
      summary: `Recommended llmstxt.org format includes a # H1 title, > summary blockquote, and Markdown [links](url).`,
      affectedUrls: [`${target.origin}/llms.txt`],
      evidence: agentReadiness.llmsTxt,
      fixSteps: ['Refine /llms.txt to follow the llmstxt.org structure (# Title, > Summary, ## Sections with links).'],
    });
  }

  // Verify URLs linked inside /llms.txt
  const brokenLlmsLinks = (agentReadiness.llmsLinkChecks || []).filter(
    (l) => !l.ok && (l.status >= 400 || l.status === 0)
  );
  if (brokenLlmsLinks.length > 0) {
    add({
      id: 'llms-txt-broken-links',
      severity: 'medium',
      category: 'agent_readiness',
      title: `${brokenLlmsLinks.length} link(s) inside /llms.txt returned errors`,
      summary: `AI agents following /llms.txt hit dead URLs: ${brokenLlmsLinks.slice(0, 3).map((l) => `${l.url} (${l.status || 'ERR'})`).join(', ')}.`,
      affectedUrls: brokenLlmsLinks.map((l) => l.url),
      evidence: { brokenLlmsLinks },
      fixSteps: ['Update or remove broken URLs inside /llms.txt so every referenced link returns HTTP 200.'],
    });
  }

  // Markdown negotiation parity check
  const mdProbe = (crawlerMatrix || []).find((c) => c.name === 'Agent-Markdown');
  if (
    mdProbe &&
    mdProbe.ok &&
    /text\/(markdown|plain)/i.test(mdProbe.contentType || '') &&
    homePage &&
    homePage.parsed.wordCount >= 100 &&
    mdProbe.wordCount < homePage.parsed.wordCount * 0.3
  ) {
    add({
      id: 'markdown-negotiation-thin',
      severity: 'low',
      category: 'agent_readiness',
      title: 'Markdown response (Accept: text/markdown) is much thinner than HTML',
      summary: `Homepage HTML has ${homePage.parsed.wordCount} words, but the text/markdown variant only returned ${mdProbe.wordCount} words (${Math.round((mdProbe.wordCount / homePage.parsed.wordCount) * 100)}%).`,
      affectedUrls: [target.httpsOrigin + '/'],
      evidence: {
        htmlWords: homePage.parsed.wordCount,
        markdownWords: mdProbe.wordCount,
        contentType: mdProbe.contentType,
      },
      fixSteps: ['Return full-parity Markdown containing all headings, key facts, pricing, and links found in the HTML page.'],
    });
  }

  const hasSearch =
    okHtmlPages.some((p) => p.parsed.hasSearchInput) ||
    agentReadiness.discoveredEndpoints.some((e) => /search/i.test(e.path) && e.ok);
  if (!hasSearch) {
    add({
      id: 'no-agent-search',
      severity: 'info',
      category: 'agent_readiness',
      title: 'AI agents cannot search your site',
      summary: `No SearchAction JSON-LD, search input, or /search endpoint was detected.`,
      affectedUrls: [homePage ? homePage.finalUrl : target.origin + '/'],
      fixSteps: [
        'Add a public /search?q= page or API endpoint and declare potentialAction SearchAction inside WebSite JSON-LD.',
      ],
    });
  }

  if (!agentReadiness.mcpFound) {
    add({
      id: 'no-mcp-endpoint',
      severity: 'info',
      category: 'agent_readiness',
      title: 'No remote MCP server detected for AI agent directories',
      summary: `None of /mcp, /api/mcp, /.well-known/mcp.json, or /.well-known/oauth-protected-resource returned an MCP descriptor. (Optional, but required to list in Claude Connectors, MCP Registry, or ChatGPT Apps.)`,
      affectedUrls: [`${target.origin}/mcp`],
      fixSteps: ['Optionally expose a public read-only remote MCP server with Server Card / OAuth discovery metadata.'],
    });
  }

  // ── 8. INTERNAL LINKING, SECURITY & ANALYTICS ───────────────────────
  const brokenLinks = (brokenLinkChecks || []).filter((l) => !l.ok && l.status >= 400);
  if (brokenLinks.length > 0) {
    add({
      id: 'broken-internal-links',
      severity: 'high',
      category: 'internal_linking',
      title: `${brokenLinks.length} broken internal link(s) detected`,
      summary: `Internal links returned 4xx/5xx errors, hurting crawl efficiency and agent trust.`,
      affectedUrls: brokenLinks.map((l) => l.url),
      evidence: { brokenLinks },
      fixSteps: ['Update or remove broken href targets, or add 301 redirects for moved pages.'],
    });
  }

  const genericAnchorPages = okHtmlPages.filter((p) =>
    p.parsed.links.some((l) => l.internal && GENERIC_ANCHORS.has(l.text.trim().toLowerCase()))
  );
  if (genericAnchorPages.length > 0) {
    add({
      id: 'generic-anchor-text',
      severity: 'info',
      category: 'internal_linking',
      title: `${genericAnchorPages.length} page(s) use generic internal anchor text`,
      summary: `Replace anchors like "click here" or "learn more" with descriptive phrases matching the target page topic.`,
      affectedUrls: genericAnchorPages.map((p) => p.finalUrl),
      fixSteps: ['Rewrite vague anchor labels into topic-rich phrases.'],
    });
  }

  // Security headers
  if (!target.isLocal && !securityHeaders.hsts) {
    add({
      id: 'missing-hsts',
      severity: 'info',
      category: 'internal_linking',
      title: 'No HSTS (Strict-Transport-Security) header',
      summary: `HSTS instructs browsers and clients to always connect via HTTPS.`,
      affectedUrls: [target.httpsOrigin + '/'],
      fixSteps: ['Add header: Strict-Transport-Security: max-age=31536000; includeSubDomains'],
      codeSnippet: `Strict-Transport-Security: max-age=31536000; includeSubDomains`,
    });
  }
  if (!target.isLocal && !securityHeaders.xContentTypeOptions) {
    add({
      id: 'missing-xcto',
      severity: 'info',
      category: 'internal_linking',
      title: 'No X-Content-Type-Options: nosniff header',
      summary: `Prevents MIME-sniffing vulnerabilities and ensures strict content-type handling.`,
      affectedUrls: [target.httpsOrigin + '/'],
      fixSteps: ['Add header: X-Content-Type-Options: nosniff'],
    });
  }
  if (!target.isLocal && !securityHeaders.referrerPolicy) {
    add({
      id: 'missing-referrer-policy',
      severity: 'info',
      category: 'internal_linking',
      title: 'No Referrer-Policy header',
      summary: `Sending strict-origin-when-cross-origin preserves AI assistant referral attribution safely.`,
      affectedUrls: [target.httpsOrigin + '/'],
      fixSteps: ['Add header: Referrer-Policy: strict-origin-when-cross-origin'],
    });
  }

  // Analytics tag (only check if HTML was actually fetched)
  const allAnalytics = [...new Set(okHtmlPages.flatMap((p) => p.parsed.analytics))];
  if (okHtmlPages.length > 0 && allAnalytics.length === 0) {
    add({
      id: 'no-analytics',
      severity: 'info',
      category: 'internal_linking',
      title: 'No analytics tag found',
      summary: `Without privacy-friendly analytics (e.g. Cloudflare Web Analytics, Plausible, GA4, or Clarity), you cannot measure AI referral traffic from ChatGPT, Claude, or Perplexity.`,
      affectedUrls: [homePage ? homePage.finalUrl : target.origin + '/'],
      fixSteps: ['Add a lightweight analytics snippet (Cloudflare Web Analytics requires zero cookies and no GDPR banner).'],
    });
  }

  // Sort issues by severity then category
  issues.sort((a, b) => {
    const sd = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sd !== 0) return sd;
    return a.category.localeCompare(b.category);
  });

  // Compute category scores (exclude HTML-dependent categories when no HTML could be read)
  const HTML_DEPENDENT = new Set([
    'performance',
    'body_copy',
    'metadata',
    'structured_data',
    'ai_citability',
  ]);
  const wafBlocked =
    okHtmlPages.length === 0 &&
    (crawlerMatrix || []).some((c) => c.wafChallenged);
  const unreachable = okHtmlPages.length === 0 && !wafBlocked;

  const categories = {};
  let weightedSum = 0;
  let totalWeight = 0;

  for (const [key, meta] of Object.entries(CATEGORY_META)) {
    if (okHtmlPages.length === 0 && HTML_DEPENDENT.has(key)) {
      categories[key] = {
        label: meta.label,
        weight: meta.weight,
        measured: false,
        score: null,
        grade: 'N/A',
        issueCount: 0,
      };
      continue;
    }
    const catIssues = issues.filter((i) => i.category === key);
    const penalty = catIssues.reduce(
      (sum, i) => sum + (SEVERITY_PENALTY[i.severity] ?? 0),
      0
    );
    const score = Math.max(0, Math.min(100, 100 - penalty));
    categories[key] = {
      label: meta.label,
      weight: meta.weight,
      measured: true,
      score,
      grade: scoreToGrade(score),
      issueCount: catIssues.length,
    };
    weightedSum += score * meta.weight;
    totalWeight += meta.weight;
  }

  const rawOverall = Math.round(weightedSum / Math.max(totalWeight, 1e-6));
  const overallScore = wafBlocked
    ? Math.min(rawOverall, 35)
    : unreachable
      ? Math.min(rawOverall, 20)
      : rawOverall;
  const band = wafBlocked ? 'blocked' : unreachable ? 'unreachable' : scoreToBand(overallScore);
  const grade = wafBlocked || unreachable ? 'F' : scoreToGrade(overallScore);
  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const i of issues) counts[i.severity] = (counts[i.severity] || 0) + 1;

  return {
    overallScore,
    grade,
    band,
    wafBlocked,
    unreachable,
    categories,
    issues,
    issueCounts: counts,
    analyticsDetected: allAnalytics,
    schemaTypesFound: [...allSchemaTypes],
  };
}
