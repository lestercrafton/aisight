/**
 * HTTP helpers with SSRF protection, manual redirect tracing, bounded streaming reads,
 * TTFB timing, soft-404 detection, platform fingerprinting, and bounded concurrency.
 * Pure Web APIs — runs identically in Node.js 20+ and Cloudflare Workers.
 */

export const HTML_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

export const MARKDOWN_ACCEPT = 'text/markdown, text/plain;q=0.9, */*;q=0.1';

const SHARED_HOST_SUFFIXES = [
  '.workers.dev',
  '.github.io',
  '.pages.dev',
  '.vercel.app',
  '.netlify.app',
  '.fly.dev',
  '.onrender.com',
  '.railway.app',
  '.appspot.com',
];

/**
 * Parse an IPv4 dotted quad into 4 octets, or null if not valid IPv4.
 */
function parseIpv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const octets = m.slice(1).map((x) => Number(x));
  if (octets.some((n) => n < 0 || n > 255)) return null;
  return octets;
}

function isPrivateIpv4Octets([a, b]) {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/**
 * Detect whether a hostname or IP literal resolves directly to loopback,
 * private, link-local, or cloud metadata networks (SSRF protection).
 */
export function isPrivateOrLocalHost(hostname = '') {
  const raw = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .replace(/\.$/, '');
  if (!raw) return true;

  if (
    raw === 'localhost' ||
    raw.endsWith('.localhost') ||
    raw.endsWith('.local') ||
    raw.endsWith('.internal') ||
    raw === 'metadata.google.internal' ||
    raw === 'metadata'
  ) {
    return true;
  }

  // IPv4 literal
  const v4 = parseIpv4(raw);
  if (v4) return isPrivateIpv4Octets(v4);

  // Decimal/hex/octal obfuscated single-integer IPv4 like 2130706433 or 0x7f000001
  if (/^(0x[0-9a-f]+|\d+)$/i.test(raw)) {
    return true;
  }

  // IPv6 literals
  if (raw.includes(':')) {
    if (raw === '::' || raw === '::1') return true;
    // Strip zone ID if present (e.g. fe80::1%eth0)
    const noZone = raw.split('%')[0];
    // Unspecified / loopback expanded forms
    if (/^(0+:){7}0*1?$/.test(noZone)) return true;
    // IPv4-mapped IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1)
    const v4MappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(noZone);
    if (v4MappedDotted) {
      const octs = parseIpv4(v4MappedDotted[1]);
      return octs ? isPrivateIpv4Octets(octs) : true;
    }
    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(noZone);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const lo = parseInt(v4MappedHex[2], 16);
      return isPrivateIpv4Octets([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
    }
    if (noZone.startsWith('::ffff:')) return true;
    // Unique local address fc00::/7 (fc.. or fd..)
    if (/^f[cd][0-9a-f]{0,2}:/.test(noZone)) return true;
    // Link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab][0-9a-f]:/.test(noZone)) return true;
  }

  return false;
}

/**
 * Returns true if hostname is on a shared hosting suffix where www.<host> does not exist.
 */
export function isSharedHostingDomain(hostname = '') {
  const h = String(hostname || '').toLowerCase();
  return SHARED_HOST_SUFFIXES.some((s) => h.endsWith(s));
}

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
 * Read a Response body safely with a hard byte limit using streaming getReader().
 */
async function readBodyCapped(res, maxBodyBytes) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    const truncated = buf.byteLength > maxBodyBytes;
    const slice = truncated ? buf.subarray(0, maxBodyBytes) : buf;
    return {
      body: new TextDecoder('utf-8', { fatal: false }).decode(slice),
      bytes: buf.byteLength,
      truncated,
    };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (received + value.byteLength > maxBodyBytes) {
        const remaining = maxBodyBytes - received;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          received += remaining;
        }
        truncated = true;
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
      }
      chunks.push(value);
      received += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // ignore
    }
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }

  return {
    body: new TextDecoder('utf-8', { fatal: false }).decode(merged),
    bytes: received,
    truncated,
  };
}

/**
 * Fetch a URL manually tracing up to maxRedirects hops with SSRF protection
 * and bounded streaming body reads.
 */
export async function fetchWithTrace(url, opts = {}) {
  const {
    method = 'GET',
    headers = {},
    timeoutMs = 15000,
    maxRedirects = 10,
    maxBodyBytes = 2 * 1024 * 1024,
    allowPrivateNetwork = false,
    blockPrivateRedirects = !allowPrivateNetwork,
  } = opts;

  const hops = [];
  let currentUrl = url;
  const startedAt = performance.now();

  for (let i = 0; i <= maxRedirects; i++) {
    let parsedUrl;
    try {
      parsedUrl = new URL(currentUrl);
    } catch {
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
        redirected: hops.length > 0,
        ssrfBlocked: false,
        error: `Invalid URL: ${currentUrl}`,
      };
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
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
        redirected: hops.length > 0,
        ssrfBlocked: true,
        error: `Blocked disallowed protocol: ${parsedUrl.protocol}`,
      };
    }

    const isHop = i > 0;
    const blockThis = isHop ? blockPrivateRedirects : !allowPrivateNetwork;
    if (blockThis && isPrivateOrLocalHost(parsedUrl.hostname)) {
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
        redirected: hops.length > 0,
        ssrfBlocked: true,
        error: 'Blocked request to private/local address (SSRF protection)',
      };
    }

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
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = nextUrl;
        continue;
      }

      let body = '';
      let bytes = 0;
      let truncated = false;
      if (method !== 'HEAD') {
        const read = await readBodyCapped(res, maxBodyBytes);
        body = read.body;
        bytes = read.bytes;
        truncated = read.truncated;
      } else {
        try {
          res.body?.cancel?.();
        } catch {
          // ignore
        }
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
        truncated,
        ttfbMs,
        totalMs,
        hops,
        redirected: hops.length > 1,
        ssrfBlocked: false,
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
        ssrfBlocked: false,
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
    ssrfBlocked: false,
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
  if (headers['x-vercel-id'] || server.includes('vercel')) {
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
  if (headers['x-shopify-stage'] || sample.includes('cdn.shopify.com')) {
    tags.push('Shopify');
  }
  if (sample.includes('wp-content/') || sample.includes('wp-includes/')) {
    tags.push('WordPress');
  }
  if (sample.includes('webflow.com') || sample.includes('data-wf-site')) {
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
  if (sample.includes('__nuxt')) {
    tags.push('Nuxt');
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
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Unsupported protocol: ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase();
  const hasWww = host.startsWith('www.');
  const apexHost = hasWww ? host.slice(4) : host;
  const wwwHost = `www.${apexHost}`;
  const isLocal = isPrivateOrLocalHost(host);
  const sharedHost = isSharedHostingDomain(host);
  const portPart = u.port ? `:${u.port}` : '';
  return {
    inputUrl: u.toString(),
    inputPath: `${u.pathname || '/'}${u.search || ''}`,
    protocol: u.protocol,
    host,
    apexHost,
    wwwHost,
    portPart,
    isLocal,
    sharedHost,
    origin: `${u.protocol}//${host}${portPart}`,
    httpOrigin: `http://${host}${portPart}`,
    httpsOrigin: `https://${host}${portPart}`,
    altHostOrigin:
      isLocal || sharedHost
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
