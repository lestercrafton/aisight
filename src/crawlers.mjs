/**
 * 28 Search & AI crawler definitions + strict RFC 9309 robots.txt parser,
 * percent-encoding normalization, Content-Signal parsing, and evaluator.
 */

export const CRAWLERS = [
  // Traditional Search
  {
    name: 'Googlebot',
    vendor: 'Google',
    purpose: 'search',
    userAgent:
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    token: 'Googlebot',
    liveProbe: true,
  },
  {
    name: 'Bingbot',
    vendor: 'Microsoft',
    purpose: 'search',
    userAgent:
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    token: 'Bingbot',
    liveProbe: true,
  },
  {
    name: 'DuckDuckBot',
    vendor: 'DuckDuckGo',
    purpose: 'search',
    userAgent: 'DuckDuckBot/1.0; (+http://duckduckgo.com/duckduckbot.html)',
    token: 'DuckDuckBot',
  },
  {
    name: 'Applebot',
    vendor: 'Apple',
    purpose: 'search',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
    token: 'Applebot',
  },
  {
    name: 'YandexBot',
    vendor: 'Yandex',
    purpose: 'search',
    userAgent: 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
    token: 'YandexBot',
  },

  // AI Search & Retrieval
  {
    name: 'OAI-SearchBot',
    vendor: 'OpenAI',
    purpose: 'ai_search',
    userAgent:
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
    token: 'OAI-SearchBot',
    liveProbe: true,
  },
  {
    name: 'ChatGPT-User',
    vendor: 'OpenAI',
    purpose: 'ai_user_fetch',
    userAgent:
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    token: 'ChatGPT-User',
  },
  {
    name: 'Claude-SearchBot',
    vendor: 'Anthropic',
    purpose: 'ai_search',
    userAgent:
      'Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)',
    token: 'Claude-SearchBot',
  },
  {
    name: 'Claude-Web',
    vendor: 'Anthropic',
    purpose: 'ai_user_fetch',
    userAgent: 'Claude-Web/1.0 (+https://www.anthropic.com)',
    token: 'Claude-Web',
  },
  {
    name: 'PerplexityBot',
    vendor: 'Perplexity',
    purpose: 'ai_search',
    userAgent:
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    token: 'PerplexityBot',
    liveProbe: true,
  },
  {
    name: 'Perplexity-User',
    vendor: 'Perplexity',
    purpose: 'ai_user_fetch',
    userAgent:
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
    token: 'Perplexity-User',
  },
  {
    name: 'GoogleOther',
    vendor: 'Google',
    purpose: 'ai_search',
    userAgent:
      'Mozilla/5.0 (compatible; GoogleOther; +http://www.google.com/bot.html)',
    token: 'GoogleOther',
  },
  {
    name: 'MistralAI-User',
    vendor: 'Mistral',
    purpose: 'ai_user_fetch',
    userAgent: 'Mozilla/5.0 (compatible; MistralAI-User/1.0; +https://mistral.ai)',
    token: 'MistralAI-User',
  },
  {
    name: 'Meta-ExternalFetcher',
    vendor: 'Meta',
    purpose: 'ai_user_fetch',
    userAgent:
      'meta-externalfetcher/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
    token: 'Meta-ExternalFetcher',
  },
  {
    name: 'DuckAssistBot',
    vendor: 'DuckDuckGo',
    purpose: 'ai_search',
    userAgent: 'DuckAssistBot/1.0; (+http://duckduckgo.com/duckassistbot.html)',
    token: 'DuckAssistBot',
  },
  {
    name: 'Amazonbot',
    vendor: 'Amazon',
    purpose: 'ai_search',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_10_1) AppleWebKit/600.2.5 (KHTML, like Gecko) Version/8.0.2 Safari/600.2.5 (Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)',
    token: 'Amazonbot',
  },

  // AI Training / Model Crawlers
  {
    name: 'GPTBot',
    vendor: 'OpenAI',
    purpose: 'ai_training',
    userAgent:
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
    token: 'GPTBot',
    liveProbe: true,
  },
  {
    name: 'ClaudeBot',
    vendor: 'Anthropic',
    purpose: 'ai_training',
    userAgent:
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    token: 'ClaudeBot',
    liveProbe: true,
  },
  {
    name: 'anthropic-ai',
    vendor: 'Anthropic',
    purpose: 'ai_training',
    userAgent: 'anthropic-ai',
    token: 'anthropic-ai',
  },
  {
    name: 'Google-Extended',
    vendor: 'Google',
    purpose: 'ai_training',
    userAgent: 'Google-Extended',
    token: 'Google-Extended',
  },
  {
    name: 'Applebot-Extended',
    vendor: 'Apple',
    purpose: 'ai_training',
    userAgent: 'Applebot-Extended',
    token: 'Applebot-Extended',
  },
  {
    name: 'meta-externalagent',
    vendor: 'Meta',
    purpose: 'ai_training',
    userAgent:
      'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
    token: 'meta-externalagent',
  },
  {
    name: 'FacebookBot',
    vendor: 'Meta',
    purpose: 'ai_training',
    userAgent: 'FacebookBot',
    token: 'FacebookBot',
  },
  {
    name: 'Bytespider',
    vendor: 'ByteDance',
    purpose: 'ai_training',
    userAgent:
      'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
    token: 'Bytespider',
  },
  {
    name: 'CCBot',
    vendor: 'Common Crawl',
    purpose: 'ai_training',
    userAgent: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
    token: 'CCBot',
    liveProbe: true,
  },
  {
    name: 'Diffbot',
    vendor: 'Diffbot',
    purpose: 'ai_training',
    userAgent: 'Mozilla/5.0 (compatible; Diffbot/0.1; +http://www.diffbot.com)',
    token: 'Diffbot',
  },
  {
    name: 'cohere-ai',
    vendor: 'Cohere',
    purpose: 'ai_training',
    userAgent: 'cohere-ai',
    token: 'cohere-ai',
  },
  {
    name: 'AI2Bot',
    vendor: 'AllenAI',
    purpose: 'ai_training',
    userAgent: 'Mozilla/5.0 (compatible; AI2Bot/1.0; +https://allenai.org/crawler)',
    token: 'AI2Bot',
  },
];

export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * RFC 9309 §2.2.2 percent-encoding normalization:
 * decode unreserved %XX octets (A-Za-z0-9-._~) and uppercase hex digits.
 */
export function normalizeRobotsPath(p = '') {
  return String(p).replace(/%([0-9a-fA-F]{2})/g, (_, hex) => {
    const code = parseInt(hex, 16);
    const ch = String.fromCharCode(code);
    if (/[A-Za-z0-9\-._~]/.test(ch)) {
      return ch;
    }
    return `%${hex.toUpperCase()}`;
  });
}

function parseContentSignal(value, lineNum, rawLine) {
  const directives = {};
  for (const part of String(value).split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim().toLowerCase();
    if (k && v) directives[k] = v;
  }
  return { raw: rawLine.trim(), line: lineNum, directives };
}

/**
 * Parse a robots.txt body according to RFC 9309 (+ Content-Signal extension).
 */
export function parseRobotsTxt(text = '') {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const groups = [];
  const sitemaps = [];
  const contentSignals = [];

  let current = null;
  let lastWasUA = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const hashIdx = rawLine.indexOf('#');
    const clean = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!clean) continue;

    const colonIdx = clean.indexOf(':');
    if (colonIdx < 0) continue;
    const field = clean.slice(0, colonIdx).trim().toLowerCase();
    const value = clean.slice(colonIdx + 1).trim();

    if (field === 'sitemap') {
      if (value) sitemaps.push({ url: value, line: lineNum, raw: rawLine.trim() });
      continue;
    }

    if (field === 'user-agent') {
      if (!current || !lastWasUA) {
        current = { agents: [], rules: [], contentSignals: [], crawlDelay: null };
        groups.push(current);
      }
      if (value) current.agents.push(value.toLowerCase());
      lastWasUA = true;
      continue;
    }

    lastWasUA = false;

    if (field === 'content-signal') {
      const sig = parseContentSignal(value, lineNum, rawLine);
      contentSignals.push(sig);
      if (current) current.contentSignals.push(sig);
      continue;
    }

    if (!current) continue;

    if (field === 'allow' || field === 'disallow') {
      current.rules.push({
        type: field,
        pattern: value,
        line: lineNum,
        raw: rawLine.trim(),
      });
    } else if (field === 'crawl-delay') {
      const n = Number(value);
      if (Number.isFinite(n)) current.crawlDelay = n;
    }
  }

  return { groups, sitemaps, contentSignals, lineCount: lines.length };
}

/**
 * Compile a robots.txt path pattern supporting `*` and trailing `$` per RFC 9309.
 */
function patternToRegex(pattern) {
  let endAnchor = false;
  let p = normalizeRobotsPath(pattern);
  if (p.endsWith('$')) {
    endAnchor = true;
    p = p.slice(0, -1);
  }
  const escaped = p
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}${endAnchor ? '$' : ''}`);
}

/**
 * Strict RFC 9309 product token match:
 * exact match, or crawler token starts with rule agent followed by `-` or `/`.
 * Prevents arbitrary substring matches like `User-agent: bot` matching `GPTBot`.
 */
function agentMatchesCrawler(ruleAgent, crawlerToken) {
  const a = String(ruleAgent || '').toLowerCase();
  const t = String(crawlerToken || '').toLowerCase();
  if (!a || !t) return false;
  if (a === t) return true;
  if (t.startsWith(`${a}-`) || t.startsWith(`${a}/`)) return true;
  return false;
}

/**
 * Evaluate robots.txt rules for a single crawler token and path.
 * Returns { allowed, matchedAgent, rule, line, reason }.
 */
export function evaluateRobots(parsed, crawlerToken, path = '/') {
  if (!parsed || !parsed.groups || parsed.groups.length === 0) {
    return {
      allowed: true,
      matchedAgent: null,
      rule: null,
      line: null,
      reason: 'No robots.txt rules (allowed by default)',
    };
  }

  const token = String(crawlerToken || '').toLowerCase();
  const targetPath = normalizeRobotsPath(path.startsWith('/') ? path : `/${path}`);

  // RFC 9309: pick most specific matching user-agent token across all groups.
  let bestAgentLen = -1;
  let matchedGroups = [];
  let matchedAgentName = null;

  for (const g of parsed.groups) {
    for (const a of g.agents) {
      if (a === '*') {
        if (bestAgentLen < 0) {
          bestAgentLen = 0;
          matchedGroups = [g];
          matchedAgentName = '*';
        } else if (bestAgentLen === 0) {
          matchedGroups.push(g);
        }
      } else if (agentMatchesCrawler(a, token)) {
        if (a.length > bestAgentLen) {
          bestAgentLen = a.length;
          matchedGroups = [g];
          matchedAgentName = a;
        } else if (a.length === bestAgentLen && !matchedGroups.includes(g)) {
          matchedGroups.push(g);
        }
      }
    }
  }

  if (matchedGroups.length === 0) {
    return {
      allowed: true,
      matchedAgent: null,
      rule: null,
      line: null,
      reason: 'No matching User-agent group (allowed by default)',
    };
  }

  const matchedAgent = bestAgentLen === 0 ? '*' : matchedAgentName || crawlerToken;
  const rules = matchedGroups.flatMap((g) => g.rules);

  // Longest matching pattern wins (measured on normalized pattern length without trailing $);
  // on tie, Allow wins over Disallow.
  let bestRule = null;
  let bestLen = -1;

  for (const r of rules) {
    if (r.type === 'disallow' && r.pattern === '') {
      continue;
    }
    if (!r.pattern) continue;
    const rx = patternToRegex(r.pattern);
    if (rx.test(targetPath)) {
      const normPat = normalizeRobotsPath(r.pattern);
      const len = normPat.length;
      if (
        len > bestLen ||
        (len === bestLen && r.type === 'allow' && bestRule?.type === 'disallow')
      ) {
        bestLen = len;
        bestRule = r;
      }
    }
  }

  if (!bestRule) {
    return {
      allowed: true,
      matchedAgent,
      rule: null,
      line: null,
      reason: `Matched User-agent: ${matchedAgent}; no disallow matched`,
    };
  }

  return {
    allowed: bestRule.type === 'allow',
    matchedAgent,
    rule: bestRule.raw,
    line: bestRule.line,
    reason: `Line ${bestRule.line} (${bestRule.raw}) under User-agent: ${matchedAgent}`,
  };
}

/**
 * Evaluate all 28 crawlers against parsed robots.txt for a given path.
 */
export function evaluateAllCrawlers(parsed, path = '/') {
  return CRAWLERS.map((c) => {
    const res = evaluateRobots(parsed, c.token, path);
    return {
      name: c.name,
      vendor: c.vendor,
      purpose: c.purpose,
      token: c.token,
      ...res,
    };
  });
}
