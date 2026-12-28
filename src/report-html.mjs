/**
 * Self-contained, zero-CDN interactive HTML report generator.
 * Includes search filter, snippet copy buttons, JSON/Markdown download, and @media print PDF styling.
 */

function esc(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function scoreColor(score) {
  if (score >= 90) return '#22c55e';
  if (score >= 80) return '#84cc16';
  if (score >= 60) return '#f59e0b';
  return '#ef4444';
}

export function renderHtmlReport(scan) {
  const { summary, target, platform, categories, issues, crawlerMatrix, browserChecks, agentReadiness, pages, robots } = scan;
  const color = scoreColor(summary.overallScore);
  const circumference = 2 * Math.PI * 54;
  const dashOffset = circumference * (1 - summary.overallScore / 100);
  const dataJson = JSON.stringify(scan).replace(/</g, '\\u003c');
  const crawlerCount = robots?.crawlers?.length || 28;
  const brokenLlms = (agentReadiness?.llmsLinkChecks || []).filter((l) => !l.ok);

  const categoryCards = Object.entries(categories)
    .map(([key, cat]) => {
      const unmeasured = cat.score === null || cat.measured === false;
      const c = unmeasured ? '#64748b' : scoreColor(cat.score);
      const w = unmeasured ? 0 : cat.score;
      return `
      <div class="cat-card" data-cat="${esc(key)}">
        <div class="cat-top">
          <span class="cat-label">${esc(cat.label)}</span>
          <span class="cat-grade" style="color:${c}">${esc(cat.grade)}</span>
        </div>
        <div class="cat-score-row">
          <span class="cat-score">${unmeasured ? 'N/A' : cat.score}</span>
          <span class="cat-weight">${unmeasured ? 'not measured' : `${Math.round(cat.weight * 100)}% wt · ${cat.issueCount} issue${cat.issueCount === 1 ? '' : 's'}`}</span>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${w}%;background:${c}"></div></div>
      </div>`;
    })
    .join('');

  const crawlerRows = (crawlerMatrix || [])
    .map(
      (c) => `
      <tr>
        <td><strong>${esc(c.name)}</strong></td>
        <td><span class="pill pill-muted">${esc(c.kind)}</span></td>
        <td class="${c.ok ? 'ok' : 'bad'}">${c.status || 'ERR'}</td>
        <td>${c.ttfbMs} ms</td>
        <td>${c.wordCount}</td>
        <td><code>${esc((c.contentType || '').split(';')[0])}</code></td>
        <td class="${c.wafChallenged ? 'bad' : 'ok'}">${c.wafChallenged ? esc(c.wafReason || 'Blocked') : 'Allowed'}</td>
      </tr>`
    )
    .join('');

  const robotsRows = (robots?.crawlers || [])
    .map(
      (c) => `
      <tr>
        <td><strong>${esc(c.name)}</strong> <span class="muted">${esc(c.vendor)}</span></td>
        <td><span class="pill pill-muted">${esc(c.purpose)}</span></td>
        <td class="${c.allowed ? 'ok' : 'bad'}">${c.allowed ? 'Allowed' : 'Blocked'}</td>
        <td class="muted">${esc(c.reason)}</td>
      </tr>`
    )
    .join('');

  const pageRows = (pages || [])
    .map((p) => {
      const short = p.url.replace(target.origin, '') || '/';
      return `
      <tr>
        <td class="mono">${esc(short)}</td>
        <td class="${p.ok ? 'ok' : 'bad'}">${p.status}</td>
        <td class="${p.ttfbMs >= 2000 ? 'bad' : p.ttfbMs >= 800 ? 'warn' : ''}">${p.ttfbMs} ms</td>
        <td class="${p.wordCount < 150 ? 'warn' : ''}">${p.wordCount}</td>
        <td>${p.h1Count}</td>
        <td class="${p.metaDescriptionLength < 70 || p.metaDescriptionLength > 170 ? 'warn' : 'ok'}">${p.metaDescriptionLength}</td>
        <td>${p.schemaTypes.length ? esc(p.schemaTypes.join(', ')) : '<span class="muted">none</span>'}</td>
        <td>${p.ogComplete ? '<span class="ok">ok</span>' : '<span class="warn">incomplete</span>'}</td>
      </tr>`;
    })
    .join('');

  const browserHtml = (browserChecks || []).some((b) => b.comparison)
    ? (browserChecks || [])
        .filter((b) => b.comparison)
        .map((bc) => {
          const cmp = bc.comparison;
          return `
        <p style="margin:6px 0"><strong>${esc(bc.url.replace(target.origin, '') || '/')}</strong> — Mode: <code>${esc(cmp.renderingMode)}</code></p>
        <table>
          <tr><th>Metric</th><th>Browser</th><th>Raw HTML</th></tr>
          <tr><td>Words</td><td>${cmp.browserWords}</td><td>${cmp.crawlerWords} (${Math.round(cmp.missingRatio * 100)}% JS-only)</td></tr>
          <tr><td>Headings</td><td>${cmp.browserHeadings}</td><td>${cmp.crawlerHeadings}</td></tr>
          <tr><td>Links</td><td>${cmp.browserLinks}</td><td>${cmp.crawlerLinks}</td></tr>
          <tr><td>JSON-LD Types</td><td>${esc(cmp.browserSchemaTypes.join(', ') || 'none')}</td><td>${esc(cmp.crawlerSchemaTypes.join(', ') || 'none')}</td></tr>
        </table>`;
        })
        .join('')
    : `<p class="muted">${esc(browserChecks?.[0]?.error || 'Headless browser check skipped or unavailable.')}</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>aisight Report — ${esc(target.host)} (${summary.overallScore}/100)</title>
<style>
  :root {
    --bg: #0b1120;
    --surface: #111827;
    --surface-2: #1f2937;
    --border: #273244;
    --text: #e5e7eb;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --ok: #22c55e;
    --warn: #f59e0b;
    --bad: #ef4444;
    --high: #f97316;
    --info: #60a5fa;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
  }
  .wrap { max-width: 1240px; margin: 0 auto; padding: 28px 20px 64px; }
  header.hero {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 24px;
    align-items: center;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 24px;
    margin-bottom: 24px;
  }
  .brand { font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--accent); font-weight: 700; }
  h1 { margin: 4px 0 8px; font-size: 28px; }
  h2 { font-size: 19px; margin: 28px 0 12px; }
  .meta-pills { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .export-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .pill {
    display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
    background: var(--surface-2); border: 1px solid var(--border); color: var(--text);
  }
  .pill-muted { color: var(--muted); font-weight: 500; }
  .pill-accent { background: rgba(56,189,248,0.12); border-color: rgba(56,189,248,0.4); color: var(--accent); }
  .gauge { position: relative; width: 132px; height: 132px; }
  .gauge-num {
    position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  }
  .gauge-num strong { font-size: 34px; line-height: 1; }
  .gauge-num span { font-size: 13px; color: var(--muted); margin-top: 4px; }
  .hero-stats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; min-width: 220px; }
  .stat { background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
  .stat strong { font-size: 18px; display: block; }
  .stat span { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
  .cats { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .cat-card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px;
    cursor: pointer; transition: border-color .15s;
  }
  .cat-card:hover, .cat-card.active { border-color: var(--accent); }
  .cat-top, .cat-score-row { display: flex; justify-content: space-between; align-items: baseline; }
  .cat-label { font-size: 13px; font-weight: 600; }
  .cat-grade { font-size: 14px; font-weight: 700; }
  .cat-score { font-size: 24px; font-weight: 700; margin: 4px 0 8px; }
  .cat-weight { font-size: 11px; color: var(--muted); }
  .bar { height: 6px; background: var(--surface-2); border-radius: 99px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 99px; }
  .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 18px; margin-bottom: 18px; }
  .filters { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; align-items: center; }
  .search-input {
    background: var(--bg); color: var(--text); border: 1px solid var(--border);
    padding: 6px 12px; border-radius: 8px; font-size: 12px; min-width: 220px; flex: 1; max-width: 320px;
  }
  .btn {
    background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
    padding: 6px 12px; border-radius: 8px; cursor: pointer; font-size: 12px; font-weight: 600;
  }
  .btn:hover { border-color: var(--accent); }
  .btn.active { background: var(--accent); color: #06202e; border-color: var(--accent); }
  .issue {
    background: var(--bg); border: 1px solid var(--border); border-radius: 12px; margin-bottom: 10px; overflow: hidden;
  }
  .issue-head {
    display: flex; gap: 10px; align-items: center; padding: 12px 14px; cursor: pointer;
  }
  .sev {
    font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 2px 8px; border-radius: 6px; flex-shrink: 0;
  }
  .sev-critical { background: rgba(239,68,68,.2); color: #fca5a5; }
  .sev-high { background: rgba(249,115,22,.2); color: #fdba74; }
  .sev-medium { background: rgba(245,158,11,.2); color: #fcd34d; }
  .sev-low { background: rgba(56,189,248,.18); color: #7dd3fc; }
  .sev-info { background: rgba(148,163,184,.18); color: #cbd5e1; }
  .issue-title { font-weight: 600; flex: 1; }
  .issue-body { display: none; padding: 0 14px 14px; border-top: 1px solid var(--border); font-size: 13px; }
  .issue.open .issue-body { display: block; padding-top: 12px; }
  .code-wrap { position: relative; }
  .copy-btn {
    position: absolute; top: 8px; right: 8px; background: var(--surface-2); color: var(--text);
    border: 1px solid var(--border); border-radius: 6px; padding: 3px 8px; font-size: 11px; cursor: pointer;
  }
  pre {
    background: #060b14; border: 1px solid var(--border); border-radius: 8px; padding: 12px;
    overflow-x: auto; font-size: 12px; margin: 10px 0 0;
  }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; color: var(--muted); letter-spacing: .04em; }
  .table-scroll { overflow-x: auto; }
  .ok { color: var(--ok); font-weight: 600; }
  .warn { color: var(--warn); font-weight: 600; }
  .bad { color: var(--bad); font-weight: 600; }
  .muted { color: var(--muted); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
  @media (max-width: 780px) { header.hero { grid-template-columns: 1fr; } }
  @media print {
    :root {
      --bg: #ffffff;
      --surface: #ffffff;
      --surface-2: #f1f5f9;
      --border: #cbd5e1;
      --text: #0f172a;
      --muted: #475569;
    }
    body { background: #fff; color: #0f172a; }
    .wrap { max-width: 100%; padding: 0; }
    .filters, .export-bar, .copy-btn { display: none !important; }
    .issue-body { display: block !important; padding-top: 8px !important; }
    pre { background: #f8fafc; color: #0f172a; border: 1px solid #cbd5e1; }
    .panel, .cat-card, header.hero, .issue { break-inside: avoid; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="gauge">
      <svg width="132" height="132" viewBox="0 0 132 132">
        <circle cx="66" cy="66" r="54" stroke="#1f2937" stroke-width="12" fill="none"/>
        <circle cx="66" cy="66" r="54" stroke="${color}" stroke-width="12" fill="none"
          stroke-linecap="round"
          stroke-dasharray="${circumference.toFixed(2)}"
          stroke-dashoffset="${dashOffset.toFixed(2)}"
          transform="rotate(-90 66 66)"/>
      </svg>
      <div class="gauge-num">
        <strong style="color:${color}">${summary.overallScore}</strong>
        <span>Grade ${esc(summary.grade)}</span>
      </div>
    </div>
    <div>
      <div class="brand">aisight v${esc(scan.version || '1.1.0')} · Zero-Paywall AI Visibility Audit</div>
      <h1>${esc(target.host)}</h1>
      <div class="muted">Scanned ${esc(scan.finishedAt)} in ${scan.durationMs}ms · Rendering: <code>${esc(summary.renderingMode)}</code></div>
      <div class="meta-pills">
        ${platform.map((p) => `<span class="pill pill-accent">${esc(p)}</span>`).join('')}
        <span class="pill">${summary.pagesCrawled} pages crawled</span>
        <span class="pill">${summary.analyticsDetected.length ? esc(summary.analyticsDetected.join(', ')) : 'No analytics'}</span>
        <span class="pill">llms.txt: ${agentReadiness.llmsTxt.valid ? 'OK' : agentReadiness.llmsTxt.soft404 ? 'Soft-404!' : 'Missing'}</span>
        <span class="pill">sitemap: ${scan.sitemap.found ? `${scan.sitemap.urlCount} URLs` : 'Missing'}</span>
      </div>
      <div class="export-bar">
        <button class="btn" id="dl-json">Download JSON</button>
        <button class="btn" id="dl-md">Download Markdown</button>
        <button class="btn" onclick="window.print()">Print / PDF</button>
      </div>
    </div>
    <div class="hero-stats">
      <div class="stat"><strong style="color:#fca5a5">${summary.issueCounts.critical + summary.issueCounts.high}</strong><span>Critical / High</span></div>
      <div class="stat"><strong style="color:#fcd34d">${summary.issueCounts.medium}</strong><span>Medium</span></div>
      <div class="stat"><strong style="color:#7dd3fc">${summary.issueCounts.low}</strong><span>Low</span></div>
      <div class="stat"><strong style="color:#cbd5e1">${summary.issueCounts.info}</strong><span>Info</span></div>
    </div>
  </header>

  <h2>8 Category Scores</h2>
  <div class="cats">${categoryCards}</div>

  <h2>All Issues (${summary.totalIssues}) — Zero Paywall</h2>
  <div class="panel">
    <div class="filters">
      <button class="btn active" data-sev="all">All (${summary.totalIssues})</button>
      <button class="btn" data-sev="critical">Critical (${summary.issueCounts.critical})</button>
      <button class="btn" data-sev="high">High (${summary.issueCounts.high})</button>
      <button class="btn" data-sev="medium">Medium (${summary.issueCounts.medium})</button>
      <button class="btn" data-sev="low">Low (${summary.issueCounts.low})</button>
      <button class="btn" data-sev="info">Info (${summary.issueCounts.info})</button>
      <input type="search" id="issue-search" class="search-input" placeholder="Search issues, IDs, or URLs...">
      <span id="cat-filter-label" class="muted" style="font-size:12px"></span>
      <button class="btn" id="clear-cat" style="display:none">Clear Category</button>
    </div>
    <div id="issues-list"></div>
  </div>

  <div class="grid-2">
    <div class="panel">
      <h2 style="margin-top:0">Headless Chrome vs Raw HTML</h2>
      ${browserHtml}
    </div>
    <div class="panel">
      <h2 style="margin-top:0">Agent &amp; Directory Readiness</h2>
      <table>
        <tr><td><strong>/llms.txt</strong></td><td class="${agentReadiness.llmsTxt.valid ? 'ok' : 'bad'}">${agentReadiness.llmsTxt.valid ? `Valid (${agentReadiness.llmsTxt.bytes} B)` : agentReadiness.llmsTxt.soft404 ? 'Soft-404 HTML' : `HTTP ${agentReadiness.llmsTxt.status}`}</td></tr>
        ${(agentReadiness.llmsLinkChecks || []).length ? `<tr><td><strong>llms.txt links</strong></td><td class="${brokenLlms.length ? 'warn' : 'ok'}">${agentReadiness.llmsLinkChecks.length - brokenLlms.length}/${agentReadiness.llmsLinkChecks.length} OK</td></tr>` : ''}
        <tr><td><strong>/llms-full.txt</strong></td><td class="${agentReadiness.llmsFullTxt.ok ? 'ok' : 'muted'}">${agentReadiness.llmsFullTxt.ok ? `Valid (${agentReadiness.llmsFullTxt.bytes} B)` : `HTTP ${agentReadiness.llmsFullTxt.status}`}</td></tr>
        <tr><td><strong>Accept: text/markdown</strong></td><td class="${agentReadiness.markdownNegotiation ? 'ok' : 'muted'}">${agentReadiness.markdownNegotiation ? 'Supported' : 'Not supported'}</td></tr>
        <tr><td><strong>MCP Server</strong></td><td class="${agentReadiness.mcpFound ? 'ok' : 'muted'}">${agentReadiness.mcpFound ? 'Detected' : 'Not detected'}</td></tr>
      </table>
      <p class="muted" style="font-size:12px;margin-top:10px">Directories: ${agentReadiness.directories.map((d) => `${esc(d.directory)} (${esc(d.status)})`).join(' · ')}</p>
    </div>
  </div>

  <h2>Live Multi-Crawler Matrix (Homepage)</h2>
  <div class="panel table-scroll">
    <table>
      <thead><tr><th>Client</th><th>Kind</th><th>Status</th><th>TTFB</th><th>Words</th><th>Content-Type</th><th>WAF</th></tr></thead>
      <tbody>${crawlerRows}</tbody>
    </table>
  </div>

  <h2>Crawled Pages (${pages.length})</h2>
  <div class="panel table-scroll">
    <table>
      <thead><tr><th>Path</th><th>Status</th><th>TTFB</th><th>Words</th><th>H1</th><th>Desc Len</th><th>JSON-LD</th><th>OG</th></tr></thead>
      <tbody>${pageRows}</tbody>
    </table>
  </div>

  <h2>robots.txt Check (${crawlerCount} Search &amp; AI Crawlers)</h2>
  <div class="panel table-scroll">
    <table>
      <thead><tr><th>Crawler</th><th>Purpose</th><th>Status</th><th>Deciding Rule</th></tr></thead>
      <tbody>${robotsRows}</tbody>
    </table>
  </div>
</div>

<script>
const SCAN = ${dataJson};
let activeSev = 'all';
let activeCat = null;
let searchTerm = '';

function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function copyText(btn) {
  const code = btn.parentElement.querySelector('code');
  if (!code) return;
  navigator.clipboard?.writeText(code.textContent).then(() => {
    const old = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = old; }, 1200);
  });
}

function buildMarkdown() {
  const s = SCAN.summary;
  const lines = [
    '# aisight Report: ' + SCAN.target.host,
    '',
    '- **Overall Score:** ' + s.overallScore + '/100 (Grade ' + s.grade + ', ' + s.band + ')',
    '- **Rendering Mode:** ' + s.renderingMode,
    '- **Pages Crawled:** ' + s.pagesCrawled,
    '',
    '## Issues (' + SCAN.issues.length + ')',
    ''
  ];
  SCAN.issues.forEach((i, idx) => {
    lines.push('### #' + (idx + 1) + ' [' + i.severity.toUpperCase() + '] ' + i.title);
    lines.push(i.summary);
    if (i.fixSteps?.length) i.fixSteps.forEach(st => lines.push('- ' + st));
    lines.push('');
  });
  return lines.join('\\n');
}

function downloadFile(name, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function renderIssues() {
  const list = document.getElementById('issues-list');
  const q = searchTerm.trim().toLowerCase();
  const filtered = SCAN.issues.filter(i => {
    if (activeSev !== 'all' && i.severity !== activeSev) return false;
    if (activeCat && i.category !== activeCat) return false;
    if (!q) return true;
    const hay = [i.id, i.title, i.summary, ...(i.affectedUrls || [])].join(' ').toLowerCase();
    return hay.includes(q);
  });
  if (!filtered.length) {
    list.innerHTML = '<p class="muted">No matching issues.</p>';
    return;
  }
  list.innerHTML = filtered.map((i, idx) => {
    const urls = (i.affectedUrls || []).map(u => '<li><code>' + esc(u) + '</code></li>').join('');
    const steps = (i.fixSteps || []).map(s => '<li>' + esc(s) + '</li>').join('');
    const snip = i.codeSnippet
      ? '<div class="code-wrap"><button class="copy-btn" onclick="copyText(this)">Copy</button><pre><code>' + esc(i.codeSnippet) + '</code></pre></div>'
      : '';
    const ev = i.evidence && Object.keys(i.evidence).length
      ? '<details><summary class="muted" style="cursor:pointer;margin-top:8px">Raw evidence</summary><pre>' + esc(JSON.stringify(i.evidence, null, 2)) + '</pre></details>'
      : '';
    return '<div class="issue' + (idx < 3 ? ' open' : '') + '">' +
      '<div class="issue-head" onclick="this.parentElement.classList.toggle(\\'open\\')">' +
        '<span class="sev sev-' + esc(i.severity) + '">' + esc(i.severity) + '</span>' +
        '<span class="issue-title">' + esc(i.title) + '</span>' +
        '<span class="pill pill-muted">' + esc(i.category) + '</span>' +
      '</div>' +
      '<div class="issue-body">' +
        '<p>' + esc(i.summary) + '</p>' +
        (urls ? '<strong>Affected URLs (' + i.affectedUrls.length + '):</strong><ul>' + urls + '</ul>' : '') +
        (steps ? '<strong>Fix steps:</strong><ol>' + steps + '</ol>' : '') +
        snip + ev +
      '</div>' +
    '</div>';
  }).join('');
}

document.querySelectorAll('.filters .btn[data-sev]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filters .btn[data-sev]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeSev = btn.dataset.sev;
    renderIssues();
  });
});

document.getElementById('issue-search').addEventListener('input', (e) => {
  searchTerm = e.target.value;
  renderIssues();
});

document.getElementById('dl-json').addEventListener('click', () => {
  downloadFile('aisight-' + SCAN.target.host + '.json', JSON.stringify(SCAN, null, 2), 'application/json');
});

document.getElementById('dl-md').addEventListener('click', () => {
  downloadFile('aisight-' + SCAN.target.host + '.md', buildMarkdown(), 'text/markdown');
});

document.querySelectorAll('.cat-card').forEach(card => {
  card.addEventListener('click', () => {
    const c = card.dataset.cat;
    activeCat = activeCat === c ? null : c;
    document.querySelectorAll('.cat-card').forEach(x => x.classList.toggle('active', x.dataset.cat === activeCat));
    document.getElementById('cat-filter-label').textContent = activeCat ? 'Category: ' + activeCat : '';
    document.getElementById('clear-cat').style.display = activeCat ? 'inline-block' : 'none';
    renderIssues();
  });
});

document.getElementById('clear-cat').addEventListener('click', () => {
  activeCat = null;
  document.querySelectorAll('.cat-card').forEach(x => x.classList.remove('active'));
  document.getElementById('cat-filter-label').textContent = '';
  document.getElementById('clear-cat').style.display = 'none';
  renderIssues();
});

renderIssues();
</script>
</body>
</html>
`;
}
