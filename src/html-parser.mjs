/**
 * Zero-dependency HTML parser & SEO/AEO/GEO signal extractor.
 * Isolates <script>, <style>, <template>, <noscript>, comments, and SVG <title>
 * before extracting DOM structure so inline hydration JSON never causes false positives.
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
};

export function decodeEntities(str = '') {
  return String(str).replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g,
    (m, entity) => {
      if (entity[0] === '#') {
        const isHex = entity[1] === 'x' || entity[1] === 'X';
        const code = parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          return String.fromCodePoint(code);
        }
        return m;
      }
      const mapped = NAMED_ENTITIES[entity.toLowerCase()];
      return mapped !== undefined ? mapped : m;
    }
  );
}

/**
 * Parse HTML tag attributes into a lowercase-keyed map.
 */
function parseAttrs(attrString = '') {
  const attrs = {};
  const rx = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = rx.exec(attrString))) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

function stripNonContentMarkup(html = '') {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ');
}

function stripTags(html = '') {
  return decodeEntities(
    stripNonContentMarkup(html)
      .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function collectJsonLdTypes(node, out = new Set()) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, out);
    return out;
  }
  if (typeof node === 'object') {
    if (node['@type']) {
      const types = Array.isArray(node['@type'])
        ? node['@type']
        : [node['@type']];
      for (const t of types) if (typeof t === 'string') out.add(t);
    }
    if (node['@graph']) collectJsonLdTypes(node['@graph'], out);
    for (const [k, v] of Object.entries(node)) {
      if (k !== '@graph' && typeof v === 'object' && v !== null) {
        collectJsonLdTypes(v, out);
      }
    }
  }
  return out;
}

function collectJsonLdEntities(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdEntities(item, out);
    return out;
  }
  if (typeof node === 'object') {
    if (node['@type']) {
      const types = (Array.isArray(node['@type']) ? node['@type'] : [node['@type']]).filter(
        (t) => typeof t === 'string'
      );
      if (types.length > 0) {
        out.push({
          types,
          keys: Object.keys(node),
          raw: node,
        });
      }
    }
    if (node['@graph']) {
      collectJsonLdEntities(node['@graph'], out);
    }
  }
  return out;
}

function hasSameAs(node) {
  if (!node) return false;
  if (Array.isArray(node)) return node.some(hasSameAs);
  if (typeof node === 'object') {
    if (Array.isArray(node.sameAs) && node.sameAs.length > 0) return true;
    if (typeof node.sameAs === 'string' && node.sameAs.trim()) return true;
    if (node['@graph']) return hasSameAs(node['@graph']);
  }
  return false;
}

function hasSchemaDate(node) {
  if (!node) return [];
  const found = [];
  if (Array.isArray(node)) {
    for (const item of node) found.push(...hasSchemaDate(item));
    return found;
  }
  if (typeof node === 'object') {
    for (const k of ['datePublished', 'dateModified', 'priceValidUntil', 'validFrom']) {
      if (typeof node[k] === 'string' && node[k].trim()) {
        found.push(`${k}:${node[k].trim()}`);
      }
    }
    if (node['@graph']) found.push(...hasSchemaDate(node['@graph']));
  }
  return found;
}

function hasSearchAction(node) {
  if (!node) return false;
  if (Array.isArray(node)) return node.some(hasSearchAction);
  if (typeof node === 'object') {
    if (node['@type'] === 'SearchAction') return true;
    if (node.potentialAction && hasSearchAction(node.potentialAction)) return true;
    if (node['@graph'] && hasSearchAction(node['@graph'])) return true;
  }
  return false;
}

/**
 * Count words accurately across Latin, accented European, Cyrillic, Arabic, and CJK scripts.
 */
export function countWordsUnicode(text = '') {
  const clean = String(text || '').trim();
  if (!clean) return { words: [], wordCount: 0 };

  const cjkRx = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
  const cjkChars = (clean.match(cjkRx) || []).length;
  const withoutCjk = clean.replace(cjkRx, ' ');
  const spacedWords = withoutCjk
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));

  const cjkWordEquiv = Math.round(cjkChars / 2);
  const allTokens = cjkChars > 0 ? clean.split(/\s+/).filter(Boolean) : spacedWords;
  return {
    words: allTokens,
    wordCount: spacedWords.length + cjkWordEquiv,
  };
}

export function detectAnalytics(rawHtml = '') {
  const html = String(rawHtml);
  const detected = [];
  if (/googletagmanager\.com\/gtag\/js|gtag\s*\(\s*['"]config['"]|\bG-[A-Z0-9]{8,12}\b/.test(html)) {
    detected.push('Google Analytics 4');
  }
  if (/googletagmanager\.com\/gtm\.js|\bGTM-[A-Z0-9]{5,10}\b/.test(html)) {
    detected.push('Google Tag Manager');
  }
  if (/static\.cloudflareinsights\.com\/beacon\.min\.js|cloudflareinsights/i.test(html)) {
    detected.push('Cloudflare Web Analytics');
  }
  if (/plausible\.io\/js\//i.test(html)) {
    detected.push('Plausible');
  }
  if (/clarity\.ms\/tag\//i.test(html)) {
    detected.push('Microsoft Clarity');
  }
  if (/posthog\.com|us\.i\.posthog\.com|eu\.i\.posthog\.com/i.test(html)) {
    detected.push('PostHog');
  }
  if (/cdn\.usefathom\.com/i.test(html)) {
    detected.push('Fathom');
  }
  if (/connect\.facebook\.net\/.*fbevents\.js|fbq\s*\(/i.test(html)) {
    detected.push('Meta Pixel');
  }
  if (/umami\.is|cloud\.umami\.is/i.test(html)) {
    detected.push('Umami');
  }
  if (/analytics\.ahrefs\.com/i.test(html)) {
    detected.push('Ahrefs Analytics');
  }
  return [...new Set(detected)];
}

/**
 * Full parse of an HTML document against its resolved baseUrl.
 */
export function parseHtml(rawHtml = '', baseUrl = 'https://example.com/') {
  const html = String(rawHtml);
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    base = new URL('https://example.com/');
  }
  const baseHost = base.hostname.toLowerCase().replace(/^www\./, '');

  // 1. Extract analytics & JSON-LD from RAW HTML first (before stripping <script>)
  const analytics = detectAnalytics(html);
  const jsonLd = [];
  const jsonLdEntities = [];
  const schemaTypesSet = new Set();
  let schemaHasSameAs = false;
  let schemaHasSearchAction = false;
  const schemaDates = [];
  const ldRx = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRx.exec(html))) {
    const raw = m[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      jsonLd.push({ raw, parsed, error: null });
      collectJsonLdTypes(parsed, schemaTypesSet);
      collectJsonLdEntities(parsed, jsonLdEntities);
      if (hasSameAs(parsed)) schemaHasSameAs = true;
      if (hasSearchAction(parsed)) schemaHasSearchAction = true;
      schemaDates.push(...hasSchemaDate(parsed));
    } catch (err) {
      jsonLd.push({ raw: raw.slice(0, 300), parsed: null, error: err.message });
    }
  }

  // 2. Strip comments, <script>, <style>, <template>, <noscript> before DOM extraction
  const strippedMarkup = stripNonContentMarkup(html);

  // <html lang="...">
  const htmlTagMatch = strippedMarkup.match(/<html\b([^>]*)>/i);
  const htmlAttrs = htmlTagMatch ? parseAttrs(htmlTagMatch[1]) : {};
  const lang = htmlAttrs.lang || '';

  // <title> scoped strictly to <head> (or SVG-stripped markup fallback)
  const headMatch = strippedMarkup.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const titleScope = headMatch
    ? headMatch[1]
    : strippedMarkup.replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ');
  const titleMatch = titleScope.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : '';

  // <meta> tags
  let metaDescription = '';
  let viewport = '';
  let robotsMeta = '';
  const robotsMetaDirectives = new Set();
  const og = {};
  const twitter = {};

  const metaRx = /<meta\b([^>]*)>/gi;
  while ((m = metaRx.exec(strippedMarkup))) {
    const attrs = parseAttrs(m[1]);
    const name = (attrs.name || '').toLowerCase();
    const prop = (attrs.property || '').toLowerCase();
    const content = attrs.content || '';
    if (name === 'description' && !metaDescription) metaDescription = content.trim();
    if (name === 'viewport' && !viewport) viewport = content.trim();
    if (name === 'robots' || name === 'googlebot' || name === 'bingbot') {
      if (name === 'robots' && !robotsMeta) robotsMeta = content.trim();
      for (const token of content.split(',')) {
        const d = token.trim().toLowerCase().split(':')[0];
        if (d) robotsMetaDirectives.add(d);
      }
    }
    if (prop.startsWith('og:')) og[prop] = content.trim();
    if (name.startsWith('twitter:') || prop.startsWith('twitter:')) {
      const k = name.startsWith('twitter:') ? name : prop;
      twitter[k] = content.trim();
    }
  }

  // <link> tags
  let canonical = '';
  let canonicalRaw = '';
  let favicon = '';
  let appleTouchIcon = '';
  let rss = '';
  const alternateLinks = [];
  const hreflangLinks = [];
  const linkRx = /<link\b([^>]*)>/gi;
  while ((m = linkRx.exec(strippedMarkup))) {
    const attrs = parseAttrs(m[1]);
    const rel = (attrs.rel || '').toLowerCase();
    const href = (attrs.href || '').trim();
    if (!href) continue;
    let resolved = href;
    try {
      resolved = new URL(href, base).toString();
    } catch {
      // keep raw
    }
    if (rel === 'canonical' && !canonical) {
      canonicalRaw = href;
      canonical = resolved;
    } else if (rel.includes('apple-touch-icon') && !appleTouchIcon) {
      appleTouchIcon = resolved;
    } else if (rel.includes('icon') && !favicon) {
      favicon = resolved;
    } else if (rel === 'alternate' && /rss|atom/i.test(attrs.type || '')) {
      rss = resolved;
    }
    if (rel === 'alternate' && attrs.type) {
      alternateLinks.push({ rel, type: attrs.type, href: resolved });
    }
    if (rel === 'alternate' && attrs.hreflang) {
      hreflangLinks.push({ hreflang: attrs.hreflang, href: resolved });
    }
  }

  // Headings h1..h6 (safe against script/comment/template markup)
  const headings = [];
  const headingRx = /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
  while ((m = headingRx.exec(strippedMarkup))) {
    const level = Number(m[1][1]);
    const text = stripTags(m[2]);
    if (text) headings.push({ level, text });
  }

  // Links <a href="...">
  const links = [];
  const anchorRx = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  while ((m = anchorRx.exec(strippedMarkup))) {
    const attrs = parseAttrs(m[1]);
    const href = (attrs.href || '').trim();
    if (!href || /^(javascript:|mailto:|tel:|data:|#)/i.test(href)) continue;
    let resolved = null;
    let internal = false;
    try {
      const u = new URL(href, base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      u.hash = '';
      resolved = u.toString();
      const linkHost = u.hostname.toLowerCase().replace(/^www\./, '');
      internal = linkHost === baseHost;
    } catch {
      continue;
    }
    const text = stripTags(m[2]);
    links.push({
      href,
      resolved,
      text: text.slice(0, 120),
      rel: (attrs.rel || '').toLowerCase(),
      internal,
    });
  }

  // Images <img ...>
  const images = [];
  const imgRx = /<img\b([^>]*)>/gi;
  while ((m = imgRx.exec(strippedMarkup))) {
    const attrs = parseAttrs(m[1]);
    const src = (attrs.src || '').trim();
    if (!src || src.startsWith('data:')) continue;
    const alt = attrs.alt !== undefined ? attrs.alt.trim() : null;
    images.push({ src, alt });
  }

  // Semantic landmarks & tables
  const landmarks = {
    main: /<main\b/i.test(strippedMarkup),
    article: /<article\b/i.test(strippedMarkup),
    nav: /<nav\b/i.test(strippedMarkup),
    header: /<header\b/i.test(strippedMarkup),
    footer: /<footer\b/i.test(strippedMarkup),
  };
  const tablesCount = (strippedMarkup.match(/<table\b/gi) || []).length;

  // Body text (strip head first if present)
  const bodyMatch = strippedMarkup.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1] : strippedMarkup;
  const bodyText = stripTags(bodyHtml);
  const { words, wordCount } = countWordsUnicode(bodyText);
  const leadText = words.slice(0, 250).join(' ');
  const htmlLen = Math.max(html.length, 1);
  const boilerplateRatio = Number(
    Math.max(0, Math.min(1, 1 - bodyText.length / htmlLen)).toFixed(3)
  );

  // Prices ($, €, £, ¥) & dates
  const priceRx = /[$€£¥]\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*(?:\/|\bper\b)\s*(?:hr|hour|mo|month|yr|year|kwh|kw|gb|day|gpu|request|task|token|credit))?/gi;
  const dateRx = /\b(?:20\d{2}|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|as of|updated)\b/i;
  const prices = [];
  while ((m = priceRx.exec(bodyText))) {
    const start = Math.max(0, m.index - 60);
    const end = Math.min(bodyText.length, m.index + m[0].length + 60);
    const ctx = bodyText.slice(start, end);
    prices.push({
      match: m[0].trim(),
      hasDateNearby: dateRx.test(ctx),
    });
    if (prices.length >= 60) break;
  }

  // Visible freshness dates
  const visibleDateRx = /(?:updated|last\s+updated|as\s+of|published|effective)\s*:?\s*(?:on\s+)?(?:20\d{2}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+20\d{2}|20\d{2})/gi;
  const freshnessDates = [
    ...new Set([
      ...(bodyText.match(visibleDateRx) || []).slice(0, 5),
      ...schemaDates.slice(0, 5),
    ]),
  ];

  // Percentages & outbound source links
  const outboundLinks = links.filter((l) => !l.internal);
  const pctRx = /\b\d{1,3}(?:\.\d+)?\s?%/g;
  const percentages = (bodyText.match(pctRx) || []).slice(0, 50);

  // Heading skips (e.g., h1 -> h3)
  const headingSkips = [];
  for (let i = 1; i < headings.length; i++) {
    const prev = headings[i - 1].level;
    const curr = headings[i].level;
    if (curr > prev + 1) {
      headingSkips.push({
        from: `h${prev}`,
        to: `h${curr}`,
        text: headings[i].text.slice(0, 60),
      });
    }
  }

  // Check if page has search input / form
  const hasSearchInput =
    /<input\b[^>]*type\s*=\s*["']search["']/i.test(strippedMarkup) ||
    /role\s*=\s*["']search["']/i.test(strippedMarkup) ||
    schemaHasSearchAction;

  return {
    baseUrl: base.toString(),
    lang,
    title,
    titleLength: title.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    viewport,
    robotsMeta,
    robotsMetaDirectives: [...robotsMetaDirectives],
    canonical,
    canonicalRaw,
    hreflangLinks,
    favicon,
    appleTouchIcon,
    rss,
    alternateLinks,
    og,
    twitter,
    headings,
    h1s: headings.filter((h) => h.level === 1),
    headingSkips,
    links,
    internalLinksCount: links.filter((l) => l.internal).length,
    outboundLinksCount: outboundLinks.length,
    images,
    imagesMissingAlt: images.filter((img) => img.alt === null || img.alt === ''),
    jsonLd,
    jsonLdEntities,
    schemaTypes: [...schemaTypesSet],
    schemaHasSameAs,
    schemaHasSearchAction,
    landmarks,
    tablesCount,
    bodyText,
    wordCount,
    leadText,
    boilerplateRatio,
    prices,
    undatedPricesCount: prices.filter((p) => !p.hasDateNearby).length,
    percentages,
    percentagesCount: percentages.length,
    freshnessDates,
    hasSearchInput,
    analytics,
  };
}
