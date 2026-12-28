import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { VERSION } from '../src/version.mjs';

const execFileAsync = promisify(execFile);
const BIN = resolve('bin/aisight.mjs');

test('CLI --version, page, agent, --format sarif, and --fail-under exit code 2', async () => {
  const { stdout: vOut } = await execFileAsync(process.execPath, [BIN, '--version']);
  assert.equal(vOut.trim(), VERSION);

  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\n');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html lang="en"><head><title>Thin</title></head><body><h1>Hi</h1><p>Short.</p></body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  try {
    const { stdout: pageOut } = await execFileAsync(
      process.execPath,
      [BIN, 'page', `http://127.0.0.1:${port}/`, '--json', '--allow-local']
    );
    const pageJson = JSON.parse(pageOut);
    assert.equal(pageJson.mode, 'page');
    assert.equal(pageJson.version, VERSION);

    const { stdout: agentOut } = await execFileAsync(
      process.execPath,
      [BIN, 'agent', `http://127.0.0.1:${port}/`, '--json', '--allow-local']
    );
    const agentJson = JSON.parse(agentOut);
    assert.equal(agentJson.llmsTxt.valid, false);

    const { stdout: sarifOut } = await execFileAsync(
      process.execPath,
      [BIN, 'scan', `http://127.0.0.1:${port}`, '--no-browser', '--format', 'sarif', '--allow-local']
    );
    const sarif = JSON.parse(sarifOut);
    assert.equal(sarif.version, '2.1.0');

    let exitCode = 0;
    try {
      await execFileAsync(
        process.execPath,
        [BIN, 'scan', `http://127.0.0.1:${port}`, '--no-browser', '--fail-under', '100', '--allow-local']
      );
    } catch (err) {
      exitCode = err.code;
    }
    assert.equal(exitCode, 2, 'should exit with code 2 when below --fail-under');
  } finally {
    server.close();
  }
});

test('stdio MCP server supports initialize, ping, tools/list annotations, and SSRF-safe tools/call', async () => {
  const child = spawn(process.execPath, [BIN, 'mcp'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const responses = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n');
  const waitForId = async (id) => {
    const start = Date.now();
    while (Date.now() - start < 5000) {
      const hit = responses.find((r) => r.id === id);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`Timed out waiting for MCP response id=${id}`);
  };

  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    const init = await waitForId(1);
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.equal(init.result.serverInfo.version, VERSION);

    send({ jsonrpc: '2.0', id: 2, method: 'ping' });
    const ping = await waitForId(2);
    assert.deepEqual(ping.result, {});

    send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const list = await waitForId(3);
    assert.equal(list.result.tools.length, 5);
    for (const tool of list.result.tools) {
      assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} should declare readOnlyHint: true`);
      assert.equal(tool.annotations?.idempotentHint, true, `${tool.name} should declare idempotentHint: true`);
    }

    // SSRF guard in MCP mode must block 127.0.0.1
    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'check_robots', arguments: { url: 'http://127.0.0.1:9/' } },
    });
    const ssrfRes = await waitForId(4);
    const parsed = JSON.parse(ssrfRes.result.content[0].text);
    assert.equal(parsed.ssrfBlocked, true, 'MCP server must block loopback addresses by default');
  } finally {
    child.kill();
  }
});
