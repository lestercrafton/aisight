/**
 * HTTP helpers with manual redirect tracing, TTFB timing,
 * soft-404 detection, platform fingerprinting, and bounded concurrency.
 */

export const HTML_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

export const MARKDOWN_ACCEPT = 'text/markdown, text/plain;q=0.9, */*;q=0.1';

/**
 * Normalize a headers object into a plain lowercase-keyed map.
 */
export function normalizeHeaders(headers) {
  const out = {};
  if (!headers) return out;
  for (const [k, v] of headers.entries()) {
    const key = k.toLowerCase();
    out[key] = out[key] ? `${out[key]}, ${v}` : v;
  }
  return out;
}

/**
 * Fetch a URL manually tracing up to maxRedirects hops.
 */
export async function fetchWithTrace(url, opts = {}) {
  const {
    method = 'GET',
    headers = {},
    timeoutMs = 15000,
    maxRedirects = 10,
    maxBodyBytes = 2 * 1024 * 1024,
  } = opts;

  const hops = [];
  let currentUrl = url;
  const startedAt = performance.now();

  for (let i = 0; i <= maxRedirects; i++) {
    const hopStart = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(currentUrl, {
        method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      const ttfbMs = Math.round(performance.now() - hopStart);
      const resHeaders = normalizeHeaders(res.headers);
      const location = resHeaders.location || null;

      if (
        res.status >= 300 &&
        res.status < 400 &&
        location &&
        i < maxRedirects
      ) {
        hops.push({
          url: currentUrl,
          status: res.status,
          location,
          ttfbMs,
        });
        try {
          res.body?.cancel?.();
        } catch {
          // ignore
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      let body = '';
      let bytes = 0;
      if (method !== 'HEAD') {
        const buf = await res.arrayBuffer();
        bytes = buf.byteLength;
        const slice =
          bytes > maxBodyBytes ? buf.slice(0, maxBodyBytes) : buf;
        body = new TextDecoder('utf-8', { fatal: false }).decode(slice);
      }
      const totalMs = Math.round(performance.now() - startedAt);
      hops.push({
        url: currentUrl,
        status: res.status,
        location,
        ttfbMs,
      });

      return {
        requestedUrl: url,
        finalUrl: currentUrl,
        status: res.status,
        ok: res.status >= 200 && res.status < 300,
        headers: resHeaders,
        contentType: resHeaders['content-type'] || '',
        body,
        bytes,
        truncated: bytes > maxBodyBytes,
        ttfbMs,
        totalMs,
        hops,
        redirected: hops.length > 1,
        error: null,
      };
    } catch (err) {
      const totalMs = Math.round(performance.now() - startedAt);
      const message =
        err?.name === 'AbortError'
          ? `Timeout after ${timeoutMs}ms`
          : err?.cause?.message || err?.message || String(err);
      return {
        requestedUrl: url,
        finalUrl: currentUrl,
        status: 0,
        ok: false,
        headers: {},
        contentType: '',
        body: '',
        bytes: 0,
        truncated: false,
        ttfbMs: Math.round(performance.now() - hopStart),
        totalMs,
        hops,
        redirected: hops.length > 0,
        error: message,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    requestedUrl: url,
    finalUrl: currentUrl,
    status: 0,
    ok: false,
    headers: {},
    contentType: '',
    body: '',
    bytes: 0,
    truncated: false,
    ttfbMs: 0,
    totalMs: Math.round(performance.now() - startedAt),
    hops,
    redirected: true,
    error: `Too many redirects (>${maxRedirects})`,
  };
}

/**
 * Detect whether a 200 OK response for a non-HTML resource (.txt, .xml, .json)
 * is actually an HTML soft-404 / SPA fallback page.
 */
export function isSoft404Html(contentType, body) {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return true;
  const head = (body || '').slice(0, 600).trim().toLowerCase();
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.includes('<head>') ||
    head.includes('<body')
  ) {
    return true;
  }
  return false;
}

/**
 * Detect WAF / bot-challenge responses (Cloudflare challenge, CAPTCHA gate, etc.).
 */
export function detectWafChallenge(status, headers = {}, body = '') {
  const cfMitigated = (headers['cf-mitigated'] || '').toLowerCase();
  if (cfMitigated.includes('challenge')) {
    return { challenged: true, reason: 'cf-mitigated: challenge' };
  }
  const sample = (body || '').slice(0, 4000).toLowerCase();
  if (
    (status === 403 || status === 503 || status === 429) &&
    (sample.includes('just a moment') ||
      sample.includes('cf-browser-verification') ||
      sample.includes('challenge-platform') ||
      sample.includes('attention required') ||
      sample.includes('enable javascript and cookies to continue') ||
      sample.includes('verify you are human') ||
      sample.includes('captcha'))
  ) {
    return { challenged: true, reason: `HTTP ${status} anti-bot challenge` };
  }
  if (status === 403) {
    return { challenged: false, reason: 'HTTP 403 Forbidden' };
  }
  if (status === 429) {
    return { challenged: false, reason: 'HTTP 429 Rate Limited' };
  }
  return { challenged: false, reason: null };
}

/**
 * Fingerprint CDN, hosting, and CMS/framework stack from headers & HTML.
 */
export function detectPlatform(headers = {}, html = '') {
  const tags = [];
  const server = (headers.server || '').toLowerCase();
  const poweredBy = (headers['x-powered-by'] || '').toLowerCase();
  const sample = (html || '').slice(0, 25000).toLowerCase();

  if (server.includes('cloudflare') || headers['cf-ray']) {
    tags.push('Cloudflare');
  }
  if (
    headers['x-ghl-serve-region'] ||
    headers['x-ghl-cache'] ||
    sample.includes('leadconnectorhq.com') ||
    sample.includes('msgsndr.com') ||
    sample.includes('hl-builder') ||
    sample.includes('data-ghl')
  ) {
    tags.push('GoHighLevel');
  }
  if (headers['x-agent-front-door']) {
    tags.push('Cloudflare Workers (Agent Front Door)');
  }
  if (
    headers['x-vercel-id'] ||
    server.includes('vercel')
  ) {
    tags.push('Vercel');
  }
  if (
    poweredBy.includes('next.js') ||
    headers['x-nextjs-cache'] ||
    sample.includes('/_next/static/')
  ) {
    tags.push('Next.js');
  }
  if (headers['x-nf-request-id'] || server.includes('netlify')) {
    tags.push('Netlify');
  }
  if (
    headers['x-shopify-stage'] ||
    sample.includes('cdn.shopify.com')
  ) {
    tags.push('Shopify');
  }
  if (
    sample.includes('wp-content/') ||
    sample.includes('wp-includes/')
  ) {
    tags.push('WordPress');
  }
  if (
    sample.includes('webflow.com') ||
    sample.includes('data-wf-site')
  ) {
    tags.push('Webflow');
  }
  if (sample.includes('astro-island') || sample.includes('/_astro/')) {
    tags.push('Astro');
  }
  if (sample.includes('__remixcontext')) {
    tags.push('Remix');
  }
  if (sample.includes('__sveltekit')) {
    tags.push('SvelteKit');
  }
  if (tags.length === 0 && server) {
    tags.push(headers.server);
  }
  return [...new Set(tags)];
}

/**
 * Normalize a user-supplied URL or bare domain into canonical origin pieces.
 */
export function normalizeTargetUrl(input) {
  let raw = String(input || '').trim();
  if (!raw) throw new Error('Target URL is required');
  if (!/^https?:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }
  const u = new URL(raw);
  const host = u.hostname.toLowerCase();
  const hasWww = host.startsWith('www.');
  const apexHost = hasWww ? host.slice(4) : host;
  const wwwHost = `www.${apexHost}`;
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local');
  const portPart = u.port ? `:${u.port}` : '';
  return {
    inputUrl: u.toString(),
    protocol: u.protocol,
    host,
    apexHost,
    wwwHost,
    portPart,
    isLocal,
    origin: `${u.protocol}//${host}${portPart}`,
    httpOrigin: `http://${host}${portPart}`,
    httpsOrigin: `https://${host}${portPart}`,
    altHostOrigin: isLocal
      ? null
      : `https://${hasWww ? apexHost : wwwHost}${portPart}`,
    altHost: hasWww ? apexHost : wwwHost,
  };
}

/**
 * Bounded async concurrency runner.
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const workers = [];
  const count = Math.min(Math.max(1, limit), items.length);
  for (let i = 0; i < count; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}
