// MCP sign-in: metadata, registration, consent with the desk session, code exchange with PKCE, refresh
// rotation, the token acting as an agent that never answers, disconnecting.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, csrfIn, send, signIn } from './session-helpers.mjs';
import { safeNext } from '../src/signin.js';

const REDIRECT = 'http://127.0.0.1:33418/callback';
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pkce = () => {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
};
const noExecutor = () => ({ execute: async () => ({ result: null }) });

async function raw(d, method, path, { body, form, token, headers = {} } = {}) {
  const h = { ...headers };
  let payload;
  if (body !== undefined) {
    h['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  if (form) {
    h['content-type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(form).toString();
  }
  if (token) h.authorization = `Bearer ${token}`;
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers: h, body: payload, redirect: 'manual' }), d.env, d.ctx);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, res, text, json };
}

const mcp = (d, token, method = 'tools/list') =>
  raw(d, 'POST', '/mcp', {
    token,
    body: { jsonrpc: '2.0', id: 1, method, params: {} },
    headers: { accept: 'application/json, text/event-stream' },
  });

async function register(d, over = {}) {
  const r = await raw(d, 'POST', '/oauth/register', { body: { client_name: 'Grok Build', redirect_uris: [REDIRECT], ...over } });
  return r;
}

// Registers a client, signs `role` in, approves, and exchanges the code. Returns everything a test needs.
async function signedInClient(d, role = 'superadmin', over = {}) {
  const client = (await register(d, over)).json;
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({
    response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT,
    code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', resource: `${ORIGIN}/mcp`,
  });
  const jar = await signIn(d, role);
  const consent = await send(d, 'GET', `/oauth/authorize?${q}`, { jar });
  assert.equal(consent.status, 200, consent.text);
  const form = Object.fromEntries(q);
  const allowed = await send(d, 'POST', '/oauth/authorize', { jar, form: { ...form, csrf: csrfIn(consent.text), decision: 'allow' } });
  assert.equal(allowed.status, 303);
  const back = new URL(allowed.res.headers.get('location'));
  const tokens = await raw(d, 'POST', '/oauth/token', {
    form: { grant_type: 'authorization_code', code: back.searchParams.get('code'), redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier },
  });
  return { client, jar, consent, back, tokens, verifier, form };
}

test('metadata names the resource, the endpoints, PKCE S256 and public clients', async () => {
  const d = await makeDesk();
  const pr = await raw(d, 'GET', '/.well-known/oauth-protected-resource');
  assert.equal(pr.status, 200);
  assert.deepEqual(pr.json.authorization_servers, [ORIGIN]);
  assert.equal(pr.json.resource, `${ORIGIN}/mcp`);
  assert.equal((await raw(d, 'GET', '/.well-known/oauth-protected-resource/mcp')).json.resource, `${ORIGIN}/mcp`);
  const as = await raw(d, 'GET', '/.well-known/oauth-authorization-server');
  assert.equal(as.json.issuer, ORIGIN);
  assert.equal(as.json.registration_endpoint, `${ORIGIN}/oauth/register`);
  assert.deepEqual(as.json.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(as.json.token_endpoint_auth_methods_supported, ['none']);
  assert.equal(as.res.headers.get('access-control-allow-origin'), '*');
});

test('a 401 from /mcp points to the resource metadata', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  for (const token of [undefined, 'dsk_unknown', 'dsa_unknown', 'other']) {
    const r = await mcp(d, token);
    assert.equal(r.status, 401, String(token));
    assert.equal(r.res.headers.get('www-authenticate'), `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`);
  }
});

test('registration takes https or localhost redirect URIs and public clients only', async () => {
  const d = await makeDesk();
  assert.equal((await register(d, { redirect_uris: ['http://evil.example.com/cb'] })).status, 400);
  assert.equal((await register(d, { redirect_uris: [] })).status, 400);
  assert.equal((await register(d, { redirect_uris: ['https://u:p@x.example.com/cb'] })).status, 400);
  assert.equal((await register(d, { token_endpoint_auth_method: 'client_secret_post' })).status, 400);
  const ok = await register(d, { client_name: 'Grok <b>Build</b>', redirect_uris: [REDIRECT, 'https://claude.ai/api/mcp/auth_callback'] });
  assert.equal(ok.status, 201);
  assert.match(ok.json.client_id, /^dsc_/);
  assert.equal(ok.json.client_name, 'Grok bBuildb', 'markup characters are dropped');
});

test('authorize sends a person without a session to sign in and back', async () => {
  const d = await makeDesk();
  const client = (await register(d)).json;
  const path = `/oauth/authorize?client_id=${client.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}`;
  const r = await send(d, 'GET', path);
  assert.equal(r.status, 302);
  assert.equal(r.res.headers.get('location'), `/login?next=${encodeURIComponent(path)}`);
  const login = await send(d, 'GET', `/login?next=${encodeURIComponent(path)}`);
  assert.equal(login.status, 302);
  assert.equal(safeNext('//evil.example.com'), '/');
  assert.equal(safeNext('https://evil.example.com'), '/');
  assert.equal(safeNext('/\\evil.example.com'), '/');
  assert.equal(safeNext(path), path);
});

test('an unknown client or redirect URI is an error page; a bad request goes back with an error', async () => {
  const d = await makeDesk();
  const client = (await register(d)).json;
  const jar = await signIn(d, 'superadmin');
  assert.equal((await send(d, 'GET', `/oauth/authorize?client_id=dsc_nope&redirect_uri=${encodeURIComponent(REDIRECT)}`, { jar })).status, 400);
  assert.equal((await send(d, 'GET', `/oauth/authorize?client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:1/other')}`, { jar })).status, 400);
  const noPkce = await send(d, 'GET', `/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&state=s`, { jar });
  assert.equal(noPkce.status, 302);
  const back = new URL(noPkce.res.headers.get('location'));
  assert.equal(back.searchParams.get('error'), 'invalid_request');
  assert.equal(back.searchParams.get('state'), 's');
});

test('consent, code exchange with PKCE, one use per code', async () => {
  const d = await makeDesk();
  const { client, consent, back, tokens, verifier, form } = await signedInClient(d);
  assert.ok(consent.text.includes('Grok Build asks to use this desk as an agent, approved by superadmin@example.com.'));
  assert.ok(consent.res.headers.get('content-security-policy').includes("form-action 'self' http://127.0.0.1:33418"));
  assert.equal(back.searchParams.get('state'), 'st-1');
  assert.equal(back.searchParams.get('iss'), ORIGIN);
  assert.equal(tokens.status, 200);
  assert.match(tokens.json.access_token, /^dsa_/);
  assert.match(tokens.json.refresh_token, /^dsr_/);
  assert.equal(tokens.json.expires_in, 3600);
  const again = await raw(d, 'POST', '/oauth/token', {
    form: { grant_type: 'authorization_code', code: back.searchParams.get('code'), redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier },
  });
  assert.equal(again.json.error, 'invalid_grant');
  // A second approval with the wrong verifier.
  const jar = await signIn(d, 'superadmin');
  const page = await send(d, 'GET', `/oauth/authorize?${new URLSearchParams(form)}`, { jar });
  const ok = await send(d, 'POST', '/oauth/authorize', { jar, form: { ...form, csrf: csrfIn(page.text), decision: 'allow' } });
  const code = new URL(ok.res.headers.get('location')).searchParams.get('code');
  const wrong = await raw(d, 'POST', '/oauth/token', {
    form: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: pkce().verifier },
  });
  assert.equal(wrong.json.error, 'invalid_grant');
});

test('deny goes back with access_denied; a forged form is refused', async () => {
  const d = await makeDesk();
  const client = (await register(d)).json;
  const { challenge } = pkce();
  const form = { response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'x' };
  const jar = await signIn(d, 'trainer');
  const page = await send(d, 'GET', `/oauth/authorize?${new URLSearchParams(form)}`, { jar });
  const denied = await send(d, 'POST', '/oauth/authorize', { jar, form: { ...form, csrf: csrfIn(page.text), decision: 'deny' } });
  assert.equal(new URL(denied.res.headers.get('location')).searchParams.get('error'), 'access_denied');
  assert.equal((await send(d, 'POST', '/oauth/authorize', { jar, form: { ...form, csrf: 'forged', decision: 'allow' } })).status, 403);
  assert.equal((await send(d, 'POST', '/oauth/authorize', { jar, form: { ...form, csrf: csrfIn(page.text), decision: 'allow' }, origin: 'https://evil.example.com' })).status, 403);
});

test('support has no access, so it cannot approve a client', async () => {
  const d = await makeDesk();
  const client = (await register(d)).json;
  const jar = await signIn(d, 'support');
  const r = await send(d, 'GET', `/oauth/authorize?client_id=${client.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}`, { jar });
  assert.equal(r.status, 403);
});

test('the access token is an agent named after the client and the person: it creates, closes its own, never answers', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const { tokens } = await signedInClient(d);
  const access = tokens.json.access_token;
  assert.equal((await mcp(d, access)).status, 200);
  const card = await raw(d, 'POST', '/api/cards', { token: access, body: { kind: 'plan_draft', title: 'From chat' } });
  assert.equal(card.status, 201);
  assert.equal(card.json.created_by_kind, 'agent');
  assert.equal(card.json.created_by, 'Grok Build (superadmin@example.com)');
  assert.equal((await raw(d, 'POST', `/api/cards/${card.json.id}/answers`, { token: access, body: { note: 'yes' } })).status, 403);
  assert.equal((await raw(d, 'POST', `/api/cards/${card.json.id}/close`, { token: access })).status, 200);
  // A hand-minted token named like the client cannot close the client's cards, nor the reverse.
  const other = await raw(d, 'POST', '/api/cards', { token: await d.agentToken('Grok Build'), body: { kind: 'plan_draft', title: 'Mine' } });
  assert.equal((await raw(d, 'POST', `/api/cards/${other.json.id}/close`, { token: access })).status, 403);
});

test('refresh rotates both tokens; the old ones stop working', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const { client, tokens } = await signedInClient(d);
  const refreshed = await raw(d, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: tokens.json.refresh_token, client_id: client.client_id } });
  assert.equal(refreshed.status, 200);
  assert.notEqual(refreshed.json.access_token, tokens.json.access_token);
  assert.equal((await mcp(d, tokens.json.access_token)).status, 401);
  assert.equal((await mcp(d, refreshed.json.access_token)).status, 200);
  const reuse = await raw(d, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: tokens.json.refresh_token, client_id: client.client_id } });
  assert.equal(reuse.json.error, 'invalid_grant');
  const otherClient = await raw(d, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: refreshed.json.refresh_token, client_id: 'dsc_other' } });
  assert.equal(otherClient.json.error, 'invalid_grant');
});

test('an access token expires after an hour', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const { tokens } = await signedInClient(d);
  d.clock.t += 3601 * 1000;
  assert.equal((await mcp(d, tokens.json.access_token)).status, 401);
});

test('the person sees their connected agents and disconnects one; its tokens stop at once', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const { client, jar, tokens } = await signedInClient(d);
  const app = async (method, path, who) => {
    const headers = { cookie: `desk_session=${who.desk_session}`, origin: ORIGIN, 'content-type': 'application/json' };
    const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body: method === 'POST' ? '{}' : undefined, redirect: 'manual' }), d.env, d.ctx);
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const listed = (await app('GET', '/app/api/settings', jar)).json.agents;
  assert.deepEqual(listed.map((a) => a.name), ['Grok Build']);
  const action = `/app/api/agents/${listed[0].id}/revoke`;
  assert.equal((await app('POST', action, await signIn(d, 'trainer'))).status, 404);
  const done = await app('POST', action, jar);
  assert.equal(done.status, 200);
  assert.deepEqual(done.json.agents, []);
  assert.equal((await mcp(d, tokens.json.access_token)).status, 401);
  const refresh = await raw(d, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: tokens.json.refresh_token, client_id: client.client_id } });
  assert.equal(refresh.json.error, 'invalid_grant');
});

// Chrome sends `Origin: null` on a plain form POST from a page whose Referrer-Policy is no-referrer, and the
// form check then refuses it (the Allow button answered 403 in Chrome). The page must let the origin through.
test('the consent page lets a browser send its origin with the form', async () => {
  const d = await makeDesk();
  const client = (await register(d)).json;
  const { challenge } = pkce();
  const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' });
  const page = await send(d, 'GET', `/oauth/authorize?${q}`, { jar: await signIn(d, 'superadmin') });
  const policy = page.res.headers.get('referrer-policy');
  assert.ok(['same-origin', 'strict-origin', 'strict-origin-when-cross-origin', 'origin', 'origin-when-cross-origin'].includes(policy), policy);
});

// Installing Codex took three sign-ins, each with its own client, and the Agents page listed three copies.
test('signing the same app in again replaces its unused connection, keeps a used one and other apps', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const used = await signedInClient(d);
  assert.equal((await mcp(d, used.tokens.json.access_token)).status, 200);
  const retry = await signedInClient(d);
  const other = await signedInClient(d, 'superadmin', { client_name: 'Codex' });
  const latest = await signedInClient(d);
  const open = async () => (await d.db.prepare('SELECT client_id FROM oauth_grants WHERE revoked_at IS NULL').all()).results.map((r) => r.client_id).sort();
  assert.deepEqual(await open(), [used.client.client_id, other.client.client_id, latest.client.client_id].sort());
  assert.equal((await mcp(d, retry.tokens.json.access_token)).status, 401);
  assert.equal((await mcp(d, used.tokens.json.access_token)).status, 200);
  assert.equal((await mcp(d, latest.tokens.json.access_token)).status, 200);
  // Another person's connection to the same app is theirs.
  const theirs = await signedInClient(d, 'admin');
  assert.equal((await mcp(d, latest.tokens.json.access_token)).status, 200);
  assert.equal((await mcp(d, theirs.tokens.json.access_token)).status, 200);
});
