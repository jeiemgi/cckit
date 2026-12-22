#!/usr/bin/env node
// desk-mcp-bridge.mjs - a stdio MCP server that forwards every message to the desk's /mcp endpoint, for an
// MCP client that cannot send an Authorization header itself. No dependencies; Node 18 or newer.
//
//   node desk-mcp-bridge.mjs https://<desk host>/mcp
//
// The token is read from the file named by DESK_TOKEN_FILE, else ~/.config/cckit/desk-agent-token, on every
// request, so a rotated token takes effect without restarting the client. It is never printed.
// stdin and stdout carry newline-delimited JSON-RPC, as the MCP stdio transport does. Diagnostics go to stderr.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const url = process.argv[2];
if (!url || !/^https?:\/\//.test(url)) {
  process.stderr.write('usage: desk-mcp-bridge.mjs https://<desk host>/mcp\n');
  process.exit(2);
}
const tokenFile = process.env.DESK_TOKEN_FILE || join(homedir(), '.config', 'cckit', 'desk-agent-token');

function token() {
  const t = readFileSync(tokenFile, 'utf8').trim();
  if (!t) throw new Error(`token file ${tokenFile} is empty`);
  return t;
}

const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

// A JSON-RPC error for a request (a message with an id); notifications get nothing back.
function fail(msg, message) {
  process.stderr.write(`desk-mcp-bridge: ${message}\n`);
  for (const m of Array.isArray(msg) ? msg : [msg]) {
    if (m && m.id !== undefined && m.method) write({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message } });
  }
}

// Server-sent events: each `data:` block is one JSON-RPC message.
function writeEvents(body) {
  for (const block of body.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (data) write(JSON.parse(data));
  }
}

async function forward(msg) {
  let auth;
  try {
    auth = `Bearer ${token()}`;
  } catch (e) {
    fail(msg, `cannot read the token: ${e.message}`);
    return;
  }
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { authorization: auth, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(msg),
    });
  } catch (e) {
    fail(msg, `cannot reach the desk: ${e.message}`);
    return;
  }
  const body = await res.text();
  if (!res.ok) {
    fail(msg, `the desk answered ${res.status}: ${body.slice(0, 200)}`);
    return;
  }
  if (!body.trim()) return;
  try {
    if ((res.headers.get('content-type') || '').includes('text/event-stream')) writeEvents(body);
    else {
      const out = JSON.parse(body);
      for (const m of Array.isArray(out) ? out : [out]) write(m);
    }
  } catch (e) {
    fail(msg, `unreadable answer from the desk: ${e.message}`);
  }
}

const pending = new Set();
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
    return;
  }
  const p = forward(msg).finally(() => pending.delete(p));
  pending.add(p);
});
rl.on('close', async () => {
  await Promise.all(pending);
});
