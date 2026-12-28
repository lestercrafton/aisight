/**
 * Markdown report generator for aisight scans.
 * Pure JS (zero node:* imports) — works in Node.js and Cloudflare Workers.
 */

export function renderMarkdownReport(scan) {
  const { summary, target, platform, categories, issues, crawlerMatrix, browserChecks, agentReadiness, pages, robots } = scan;
  const brokenLlms = (agentReadiness?.llmsLinkChecks || []).filter((l) => !l.ok);
  const crawlerCount = robots?.crawlers?.length || 28;
  const lines = [
    `# aisight Report: ${target.host}`,
    '',
    `- **Scanned:** ${scan.finishedAt} (${scan.durationMs}ms)`,
    `- **Overall Score:** **${summary.overallScore}/100** (Grade **${summary.grade}**, band: \`${summary.band}\`)`,
    `- **Rendering Mode:** \`${summary.renderingMode}\``,
    `- **Detected Platform:** ${platform.length ? platform.join(', ') : 'Unknown'}`,
    `- **Pages Crawled:** ${summary.pagesCrawled} | **Crawlers Evaluated:** ${crawlerCount}`,
    `- **Issues:** ${summary.totalIssues} (critical: ${summary.issueCounts.critical}, high: ${summary.issueCounts.high}, medium: ${summary.issueCounts.medium}, low: ${summary.issueCounts.low}, info: ${summary.issueCounts.info})`,
    `- **Analytics:** ${summary.analyticsDetected.length ? summary.analyticsDetected.join(', ') : 'None detected'}`,
    `- **Schema Types Found:** ${summary.schemaTypesFound.length ? summary.schemaTypesFound.join(', ') : 'None'}`,
    '',
    '## Category Scores',
    '',
    '| Category | Score | Grade | Weight | Issues |',
    '| --- | ---: | :---: | ---: | ---: |',
  ];

  for (const cat of Object.values(categories)) {
    const scoreTxt = cat.score === null || cat.measured === false ? 'N/A (not measured)' : cat.score;
    lines.push(`| ${cat.label} | ${scoreTxt} | ${cat.grade} | ${Math.round(cat.weight * 100)}% | ${cat.issueCount} |`);
  }

  lines.push('', '## Live Multi-Crawler Matrix (Homepage)', '');
  lines.push('| Client | Kind | Status | TTFB | Words | Content-Type | WAF |');
  lines.push('| --- | --- | ---: | ---: | ---: | --- | --- |');
  for (const c of crawlerMatrix || []) {
    lines.push(
      `| ${c.name} | ${c.kind} | ${c.status || 'ERR'} | ${c.ttfbMs}ms | ${c.wordCount} | ${(c.contentType || '').split(';')[0]} | ${c.wafChallenged ? 'CHALLENGED' : 'ok'} |`
    );
  }

  if (browserChecks?.some((b) => b.comparison)) {
    lines.push('', '## Headless Chrome vs Raw HTML Comparison', '');
    for (const bc of browserChecks) {
      if (!bc.comparison) continue;
      const cmp = bc.comparison;
      lines.push(
        `### ${bc.url}`,
        `- **Rendering Mode:** \`${cmp.renderingMode}\``,
        `- **Browser Words / Raw HTML Words:** ${cmp.browserWords} / ${cmp.crawlerWords} (${Math.round(cmp.missingRatio * 100)}% JS-only)`,
        `- **Headings (Browser / Raw):** ${cmp.browserHeadings} / ${cmp.crawlerHeadings}`,
        `- **Links (Browser / Raw):** ${cmp.browserLinks} / ${cmp.crawlerLinks}`,
        `- **Schema injected by JS:** ${cmp.schemaInjectedByJs ? 'Yes' : 'No'}`,
        ''
      );
    }
  }

  lines.push('', '## Agent Readiness & Directory Check', '');
  lines.push(`- **llms.txt:** ${agentReadiness.llmsTxt.valid ? `Valid (${agentReadiness.llmsTxt.bytes} B)` : `Missing/Invalid (status ${agentReadiness.llmsTxt.status}${agentReadiness.llmsTxt.soft404 ? ', soft-404 HTML' : ''})`}`);
  if ((agentReadiness.llmsLinkChecks || []).length > 0) {
    lines.push(`- **llms.txt Link Health:** ${agentReadiness.llmsLinkChecks.length - brokenLlms.length}/${agentReadiness.llmsLinkChecks.length} OK (${brokenLlms.length} broken)`);
  }
  lines.push(`- **llms-full.txt:** ${agentReadiness.llmsFullTxt.ok ? `Valid (${agentReadiness.llmsFullTxt.bytes} B)` : `Not found (${agentReadiness.llmsFullTxt.status})`}`);
  lines.push(`- **Markdown negotiation (\`Accept: text/markdown\`):** ${agentReadiness.markdownNegotiation ? 'Supported' : 'Not supported'}`);
  lines.push(`- **MCP Server Detected:** ${agentReadiness.mcpFound ? 'Yes' : 'No'}`);
  if ((agentReadiness.contentSignals || []).length > 0) {
    lines.push(`- **Content-Signal:** \`${agentReadiness.contentSignals.map((s) => s.raw).join('; ')}\``);
  }
  if (agentReadiness.linkHeader) {
    lines.push(`- **HTTP Link Header:** \`${agentReadiness.linkHeader}\``);
  }

  lines.push('', '## All Issues (Zero Paywall)', '');
  issues.forEach((issue, idx) => {
    lines.push(`### #${idx + 1} [${issue.severity.toUpperCase()}] ${issue.title}`);
    lines.push(`- **ID:** \`${issue.id}\` | **Category:** \`${issue.category}\` | **Effort:** ${issue.effort} | **Impact:** ${issue.impact}`);
    lines.push(`- **Summary:** ${issue.summary}`);
    if (issue.affectedUrls.length) {
      lines.push(`- **Affected URLs (${issue.affectedUrls.length}):** ${issue.affectedUrls.slice(0, 8).map((u) => `\`${u}\``).join(', ')}${issue.affectedUrls.length > 8 ? ` (+${issue.affectedUrls.length - 8} more)` : ''}`);
    }
    if (issue.fixSteps.length) {
      lines.push('- **Fix Steps:**');
      for (const s of issue.fixSteps) lines.push(`  1. ${s}`);
    }
    if (issue.codeSnippet) {
      lines.push('', '```', issue.codeSnippet, '```');
    }
    lines.push('');
  });

  lines.push('## Crawled Pages', '');
  lines.push('| URL | Status | TTFB | Words | H1 | Meta Desc Len | Robots | JSON-LD |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |');
  for (const p of pages) {
    const shortUrl = p.url.replace(target.origin, '') || '/';
    const robotsNote = p.xRobotsTag || p.robotsMeta || 'index';
    lines.push(
      `| \`${shortUrl}\` | ${p.status} | ${p.ttfbMs}ms | ${p.wordCount} | ${p.h1Count} | ${p.metaDescriptionLength} | ${robotsNote} | ${p.schemaTypes.length ? p.schemaTypes.join(', ') : '—'} |`
    );
  }

  return lines.join('\n') + '\n';
}
