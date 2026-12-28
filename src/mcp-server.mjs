/**
 * Zero-dependency stdio MCP server (JSON-RPC 2.0 over newline-delimited JSON).
 * Exposes: scan_site, check_robots, diff_scans.
 */

import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { checkRobotsOnly, scanSite } from './scanner.mjs';
import { diffScans, renderDiffMarkdown } from './diff.mjs';

const TOOLS = [
  {
    name: 'scan_site',
    description:
      'Run a full zero-paywall aisight SEO, AEO, GEO, and AI-agent visibility audit (8 categories, 23 crawlers, live multi-crawler matrix, headless Chrome SSR/CSR diff, llms.txt/MCP checks).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Site URL or domain (e.g. example.com)' },
        max_pages: { type: 'integer', description: 'Max internal pages to crawl (default 20)' },
        use_browser: { type: 'boolean', description: 'Run headless Chrome DOM comparison (default true)' },
      },
      required: ['url'],
    },
  },
  {
    name: 'check_robots',
    description: 'Check robots.txt rules against 23 search and AI crawlers (RFC 9309).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Site URL or domain' },
        path: { type: 'string', description: 'Optional path to evaluate (default /)' },
      },
      required: ['url'],
    },
  },
  {
    name: 'diff_scans',
    description: 'Compare two aisight scan JSON files and report score deltas, resolved issues, and regressions.',
    inputSchema: {
      type: 'object',
      properties: {
        before_path: { type: 'string', description: 'Absolute path to baseline scan.json' },
        after_path: { type: 'string', description: 'Absolute path to new scan.json' },
      },
      required: ['before_path', 'after_path'],
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(req) {
  const { id, method, params } = req;

  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'aisight', version: '1.0.0' },
      },
    });
  }

  if (method === 'notifications/initialized') return;

  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    try {
      let text = '';
      if (name === 'scan_site') {
        const res = await scanSite(args.url, {
          maxPages: args.max_pages || 20,
          useBrowser: args.use_browser !== false,
        });
        text = JSON.stringify(res, null, 2);
      } else if (name === 'check_robots') {
        const res = await checkRobotsOnly(args.url, args.path || '/');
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
    try {
      const req = JSON.parse(trimmed);
      handleRequest(req);
    } catch {
      // ignore malformed lines
    }
  });
}
