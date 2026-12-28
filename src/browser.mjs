/**
 * Headless Chrome DOM renderer for true SSR vs CSR comparison.
 * Uses locally installed Chrome/Chromium with zero external dependencies.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { parseHtml } from './html-parser.mjs';

const execFileAsync = promisify(execFile);

const CANDIDATE_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

export function findChromeBinary() {
  for (const p of CANDIDATE_PATHS) {
    if (existsSync(p)) return p;
  }
  return null;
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
      error: 'No local Chrome/Chromium binary found',
      dom: null,
      parsed: null,
      elapsedMs: 0,
    };
  }

  const startedAt = performance.now();
  try {
    const { stdout } = await execFileAsync(
      bin,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-dev-shm-usage',
        '--dump-dom',
        url,
      ],
      {
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
      }
    );
    const elapsedMs = Math.round(performance.now() - startedAt);
    const html = String(stdout || '');
    if (html.length === 0) {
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
