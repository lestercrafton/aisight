/**
 * Headless Chrome DOM renderer for true SSR vs CSR comparison.
 * Cross-platform discovery (CHROME_PATH, macOS, Linux, Windows, PATH lookup)
 * + --virtual-time-budget so async SPAs finish hydrating before --dump-dom.
 */

import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { parseHtml } from './html-parser.mjs';

const execFileAsync = promisify(execFile);

const CANDIDATE_PATHS = [
  // macOS
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  // Linux
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  // Windows
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

export function findChromeBinary() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  for (const p of CANDIDATE_PATHS) {
    if (existsSync(p)) return p;
  }
  if (process.platform !== 'win32') {
    for (const cmd of ['google-chrome', 'chromium', 'chromium-browser']) {
      try {
        const out = execFileSync('which', [cmd], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        if (out && existsSync(out)) return out;
      } catch {
        // continue
      }
    }
  }
  return null;
}

function buildArgs(url, useVirtualTime) {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-dev-shm-usage',
  ];
  if (process.platform === 'linux' || process.env.AISIGHT_NO_SANDBOX === '1') {
    args.push('--no-sandbox');
  }
  if (useVirtualTime) {
    args.push('--virtual-time-budget=5000');
  }
  args.push('--dump-dom', url);
  return args;
}

async function runChrome(bin, url, timeoutMs, useVirtualTime) {
  const { stdout } = await execFileAsync(bin, buildArgs(url, useVirtualTime), {
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
  });
  return String(stdout || '');
}

/**
 * Render a URL with headless Chrome and return the parsed DOM metrics.
 */
export async function renderWithBrowser(url, opts = {}) {
  const { timeoutMs = 15000 } = opts;
  const bin = findChromeBinary();
  if (!bin) {
    return {
      ok: false,
      available: false,
      error: 'No local Chrome/Chromium binary found (set CHROME_PATH to specify one)',
      dom: null,
      parsed: null,
      elapsedMs: 0,
    };
  }

  const startedAt = performance.now();
  try {
    let html = '';
    try {
      html = await runChrome(bin, url, timeoutMs, true);
    } catch {
      html = '';
    }
    // Retry once without --virtual-time-budget if Chrome errored or returned empty DOM
    if (html.trim().length === 0) {
      html = await runChrome(bin, url, timeoutMs, false);
    }

    const elapsedMs = Math.round(performance.now() - startedAt);
    if (html.trim().length === 0) {
      return {
        ok: false,
        available: true,
        binary: bin,
        elapsedMs,
        htmlBytes: 0,
        error: `Headless Chrome returned empty DOM after ${elapsedMs}ms`,
        parsed: null,
      };
    }
    const parsed = parseHtml(html, url);
    return {
      ok: true,
      available: true,
      binary: bin,
      elapsedMs,
      htmlBytes: Buffer.byteLength(html, 'utf8'),
      error: null,
      parsed,
    };
  } catch (err) {
    const elapsedMs = Math.round(performance.now() - startedAt);
    return {
      ok: false,
      available: true,
      binary: bin,
      elapsedMs,
      htmlBytes: 0,
      error: err?.killed
        ? `Headless Chrome timed out after ${timeoutMs}ms`
        : err?.message || String(err),
      parsed: null,
    };
  }
}

/**
 * Compare headless Chrome rendered DOM against raw crawler HTML.
 */
export function compareBrowserVsCrawler(browserParsed, crawlerParsed) {
  if (!browserParsed || !crawlerParsed) {
    return null;
  }
  const bWords = browserParsed.wordCount;
  const cWords = crawlerParsed.wordCount;
  const missingWords = Math.max(0, bWords - cWords);
  const missingRatio = bWords > 0 ? missingWords / bWords : 0;

  const bH = browserParsed.headings.length;
  const cH = crawlerParsed.headings.length;
  const bL = browserParsed.links.length;
  const cL = crawlerParsed.links.length;
  const bSchema = browserParsed.schemaTypes.length;
  const cSchema = crawlerParsed.schemaTypes.length;

  let renderingMode = 'ssr';
  if (bWords >= 100 && cWords < 50 && missingRatio >= 0.7) {
    renderingMode = 'csr_only';
  } else if (missingRatio >= 0.35 && missingWords >= 80) {
    renderingMode = 'csr_heavy';
  } else if (missingRatio >= 0.15 && missingWords >= 40) {
    renderingMode = 'hybrid';
  }

  return {
    browserWords: bWords,
    crawlerWords: cWords,
    missingWords,
    missingRatio: Number(missingRatio.toFixed(3)),
    browserHeadings: bH,
    crawlerHeadings: cH,
    browserLinks: bL,
    crawlerLinks: cL,
    browserSchemaTypes: browserParsed.schemaTypes,
    crawlerSchemaTypes: crawlerParsed.schemaTypes,
    schemaInjectedByJs: bSchema > cSchema,
    renderingMode,
  };
}
