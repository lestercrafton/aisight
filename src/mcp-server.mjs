/**
 * Zero-dependency stdio MCP server (JSON-RPC 2.0 over newline-delimited JSON).
 * Supports protocolVersion negotiation, ping, tool annotations, compact scan output,
 * and SSRF protection by default.
 */

import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { VERSION } from './version.mjs';
import { auditPage, checkAgentReadiness, checkRobotsOnly, scanSite, summarizeScan } from './scanner.mjs';
import { diffScans, renderDiffMarkdown } from './diff.mjs';

const SUPPORTED_PROTOCOLS = new Set(['2025-03-26', '2024-11-05']);

export const MCP_TOOLS = [
  {
    name: 'scan_site',
    description:
      'Run a full zero-paywall aisight SEO, AEO, GEO, and AI-agent visibility audit (8 categories, 28 crawlers, live multi-crawler matrix, headless Chrome SSR/CSR diff, llms.txt + link health, MCP discovery). Returns a compact summary by default.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public site URL or domain (e.g. example.com)' },
        max_pages: { type: 'integer', description: 'Max internal pages to crawl (default 20)' },
        use_browser: { type: 'boolean', description: 'Run headless Chrome DOM comparison (default true)' },
        compact: { type: 'boolean', description: 'Return compact LLM-friendly summary (default true)' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Full Site AI Visibility Scan',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'audit_page',
    description:
      'Fast single-URL SEO/AEO/GEO audit (1 HTML fetch + robots.txt + security headers + noindex/canonical/schema/citability checks).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Exact public page URL to audit' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Single-Page Audit',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'check_robots',
    description: 'Evaluate robots.txt rules against 28 search and AI crawlers (strict RFC 9309 + Content-Signal).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public site URL or domain' },
        path: { type: 'string', description: 'Optional path to evaluate (default /)' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Check AI Crawler Access (robots.txt)',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'check_agent_readiness',
    description:
      'Check llms.txt (+ link health), llms-full.txt, Accept: text/markdown parity, MCP/agent-card discovery, Content-Signal, and AI crawler robots.txt status.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public site URL or domain' },
      },
      required: ['url'],
    },
    annotations: {
      title: 'Check AI Agent Readiness',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'diff_scans',
    description: 'Compare two aisight scan JSON files and report score deltas, resolved issues, URL-count deltas, and regressions.',
    inputSchema: {
      type: 'object',
      properties: {
        before_path: { type: 'string', description: 'Absolute path to baseline scan.json' },
        after_path: { type: 'string', description: 'Absolute path to new scan.json' },
      },
      required: ['before_path', 'after_path'],
    },
    annotations: {
      title: 'Diff Two Scans',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(req) {
  const { id, method, params } = req || {};
  const allowPrivate = process.env.AISIGHT_MCP_ALLOW_LOCAL === '1';

  if (method === 'initialize') {
    const clientVersion = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOLS.has(clientVersion) ? clientVersion : '2025-03-26';
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'aisight', version: VERSION },
      },
    });
  }

  if (method === 'notifications/initialized') return;

  if (method === 'ping') {
    return send({ jsonrpc: '2.0', id, result: {} });
  }

  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    try {
      let text = '';
      if (name === 'scan_site') {
        const res = await scanSite(args.url, {
          maxPages: Math.min(Math.max(1, Number(args.max_pages) || 20), 50),
          useBrowser: args.use_browser !== false,
          allowPrivateNetwork: allowPrivate,
        });
        const payload = args.compact === false ? res : summarizeScan(res);
        text = JSON.stringify(payload, null, 2);
      } else if (name === 'audit_page') {
        const res = await auditPage(args.url, { allowPrivateNetwork: allowPrivate });
        text = JSON.stringify(res, null, 2);
      } else if (name === 'check_robots') {
        const res = await checkRobotsOnly(args.url, args.path || '/', {
          allowPrivateNetwork: allowPrivate,
        });
        text = JSON.stringify(res, null, 2);
      } else if (name === 'check_agent_readiness') {
        const res = await checkAgentReadiness(args.url, {
          allowPrivateNetwork: allowPrivate,
        });
        text = JSON.stringify(res, null, 2);
      } else if (name === 'diff_scans') {
        const before = JSON.parse(readFileSync(args.before_path, 'utf8'));
        const after = JSON.parse(readFileSync(args.after_path, 'utf8'));
        text = renderDiffMarkdown(diffScans(before, after));
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }
      return send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text }] },
      });
    } catch (err) {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err?.message || String(err) }],
        },
      });
    }
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

export function startMcpServer() {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
      return;
    }
    Promise.resolve(handleRequest(req)).catch((err) => {
      if (req?.id !== undefined) {
        send({
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32603, message: err?.message || 'Internal error' },
        });
      }
    });
  });
}
