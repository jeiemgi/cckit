// What the desk tells an agent: MCP instructions at initialize, the how_to_use tool, the /connect page, and
// the stdio bridge for clients that cannot send a header.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeDesk } from './helpers.mjs';
import { send, signIn } from './session-helpers.mjs';

const ORIGIN = 'https://desk.example.com';
const BRIDGE = fileURLToPath(new URL('../scripts/desk-mcp-bridge.mjs', import.meta.url));

async function rpc(d, token, method, params) {
  const res = await d.handler.fetch(
    new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
    d.env,
    d.ctx,
  );
  return { status: res.status, body: await res.json() };
}

const noExecutor = () => ({ execute: async () => ({ result: null }) });

test('initialize sends instructions that name the tools, the fields and this host', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const r = await rpc(d, await d.agentToken(), 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  });
  assert.equal(r.status, 200);
  const text = r.body.result.instructions;
  assert.equal(typeof text, 'string');
  for (const word of ['health', 'cards_create', 'wait_for_answer', 'requested_from', 'conversation_id', 'conversation_title', 'use its title as conversation_id', 'never the conversation title', 'never answer', `${ORIGIN}/cards/<id>`, `${ORIGIN}/connections`]) {
    assert.ok(text.includes(word), word);
  }
});

test('how_to_use returns the same text as the instructions', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const token = await d.agentToken();
  const init = await rpc(d, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  const r = await rpc(d, token, 'tools/call', { name: 'how_to_use', arguments: {} });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.content[0].text, init.body.result.instructions);
});

test('/connect is public, shows every client for this host, and holds no token', async () => {
  const d = await makeDesk();
  await d.agentToken();
  const res = await d.handler.fetch(new Request(`${ORIGIN}/connect`), d.env, d.ctx);
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const name of ['Claude Code', 'Codex', 'Grok Build', 'Cursor', 'stdio bridge', 'bearer_token_file', 'bearer_token_env_var', `${ORIGIN}/mcp`]) {
    assert.ok(html.includes(name), name);
  }
  assert.ok(!/dsk_[A-Za-z0-9_-]{8,}/.test(html), 'no token value');
  assert.ok(res.headers.get('content-security-policy').includes("script-src 'self'"));
});

const SIGN_IN = [
  `claude mcp add --transport http --scope user review-desk ${ORIGIN}/mcp`,
  `codex mcp add review-desk --url ${ORIGIN}/mcp\ncodex mcp login review-desk`,
  `grok mcp add --transport http review-desk ${ORIGIN}/mcp`,
  'Add custom connector',
];

test('/connect leads with the sign-in command of each client, token setup folded after it', async () => {
  const d = await makeDesk();
  const html = await (await d.handler.fetch(new Request(`${ORIGIN}/connect`), d.env, d.ctx)).text();
  for (const line of SIGN_IN) assert.ok(html.includes(line), line);
  assert.ok(html.indexOf('claude mcp add') < html.indexOf('<details>'), 'sign-in before the token');
  assert.ok(html.indexOf('<details>') < html.indexOf('bearer_token_file'), 'token setup folded');
});

test('Settings shows the steps to connect an agent when nothing is connected; /connections opens it too', async () => {
  const d = await makeDesk();
  const jar = await signIn(d, 'superadmin');
  const page = await send(d, 'GET', '/connections', { jar });
  assert.equal(page.status, 200);
  for (const line of SIGN_IN) assert.ok(page.text.includes(line), line);
  assert.ok(page.text.indexOf('claude mcp add') < page.text.indexOf('None yet.'), 'steps first when empty');
  assert.ok(page.text.includes('<details class="connect" open>'), 'the steps are open while nothing is connected');
  assert.ok((await send(d, 'GET', '/', { jar })).text.includes('href="/preferences"'));
});

test('the bridge forwards a message with the token from the file and writes the answer to stdout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-bridge-'));
  const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'dsk_fromfile\n');
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const msg = JSON.parse(body);
      seen.push({ auth: req.headers.authorization, msg });
      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [] } })}\n\n`);
      } else if (msg.id === undefined) {
        res.writeHead(202).end();
      } else {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"no"}');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  try {
    const child = spawn(process.execPath, [BRIDGE, url], { env: { ...process.env, DESK_TOKEN_FILE: tokenFile } });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (err += c));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: {} })}\n`);
    child.stdin.end();
    const code = await new Promise((r) => child.on('close', r));
    assert.equal(code, 0);
    const lines = out.trim().split('\n').map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id);
    assert.deepEqual(lines[0], { jsonrpc: '2.0', id: 7, result: { tools: [] } });
    assert.equal(lines[1].id, 8);
    assert.match(lines[1].error.message, /401/);
    assert.equal(lines.length, 2, 'the notification gets no line');
    assert.ok(seen.every((s) => s.auth === 'Bearer dsk_fromfile'));
    assert.ok(!out.includes('dsk_fromfile') && !err.includes('dsk_fromfile'), 'the token is never printed');
  } finally {
    server.close();
  }
});
