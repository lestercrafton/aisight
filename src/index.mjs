/**
 * Public programmatic ESM API for aisight.
 */

export { VERSION } from './version.mjs';
export { scanSite, scanSiteCore, auditPage, checkRobotsOnly, checkAgentReadiness, summarizeScan } from './scanner.mjs';
export { CRAWLERS, parseRobotsTxt, evaluateRobots, evaluateAllCrawlers, normalizeRobotsPath } from './crawlers.mjs';
export { parseHtml, countWordsUnicode, detectAnalytics } from './html-parser.mjs';
export { evaluateScan, CATEGORY_META, scoreToGrade, scoreToBand } from './checks.mjs';
export { isPrivateOrLocalHost, fetchWithTrace, isSoft404Html, detectPlatform, detectWafChallenge } from './http.mjs';
export { diffScans, renderDiffMarkdown } from './diff.mjs';
export { renderHtmlReport } from './report-html.mjs';
export { renderMarkdownReport } from './report-md.mjs';
export { renderSarifReport } from './report-sarif.mjs';
export { generateFixProject } from './fix-project.mjs';
