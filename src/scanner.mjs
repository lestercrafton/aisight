/**
 * Node.js aisight scanner wrapper — injects local headless Chrome DOM comparison
 * on top of the pure Web-API scanner core.
 */

import { compareBrowserVsCrawler, renderWithBrowser } from './browser.mjs';
import {
  auditPage,
  checkAgentReadiness,
  checkRobotsOnly,
  scanSiteCore,
  summarizeScan,
} from './scanner-core.mjs';

export { auditPage, checkAgentReadiness, checkRobotsOnly, scanSiteCore, summarizeScan };

export async function scanSite(inputUrl, opts = {}) {
  const { useBrowser = true, browserPages = 2, ...rest } = opts;
  return scanSiteCore(inputUrl, {
    ...rest,
    useBrowser,
    browserPages,
    renderBrowser: useBrowser
      ? async (url, bOpts) => {
          const res = await renderWithBrowser(url, bOpts);
          return {
            ...res,
            compare: compareBrowserVsCrawler,
          };
        }
      : null,
  });
}
