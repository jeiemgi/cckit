// Answering from a chat: a signed-in chat app lists the person's pending cards and drafts an answer; only the
// person's own desk session turns a draft into an answer.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { makeDesk } from './helpers.mjs';
import { ORIGIN, csrfIn, seedCard, send, signIn } from './session-helpers.mjs';

const REDIRECT = 'http://127.0.0.1:33418/callback';
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const noExecutor = () => ({ execute: async () => ({ result: null }) });

async function raw(d, method, path, { body, form, token } = {}) {
  const headers = { accept: 'application/json, text/event-stream' };
  let payload;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(form).toString();
  }
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body: payload, redirect: 'manual' }), d.env, d.ctx);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, res, text, json };
}

// The access token of a chat app that `role` approved.
async function chatToken(d, role = 'superadmin') {
  const client = (await raw(d, 'POST', '/oauth/register', { body: { client_name: 'Grok Build', redirect_uris: [REDIRECT] } })).json;
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = { response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's' };
  const jar = await signIn(d, role);
  const page = await send(d, 'GET', `/oauth/authorize?${new URLSearchParams(q)}`, { jar });
  const ok = await send(d, 'POST', '/oauth/authorize', { jar, form: { ...q, csrf: csrfIn(page.text), decision: 'allow' } });
  const code = new URL(ok.res.headers.get('location')).searchParams.get('code');
  const t = await raw(d, 'POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier } });
  return { access: t.json.access_token, jar };
}

const count = async (d, table) => (await d.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
const draftPath = (r) => new URL(r.json.confirm_url).pathname;

test('my_pending lists the open cards the person may answer, with links', async () => {
  const d = await makeDesk();
  const { card: label } = await seedCard(d, { title: 'Label this' });
  const { card: kit } = await seedCard(d, { kind: 'kit_change', title: 'Kit change' }, 'kit');
  const admin = await chatToken(d, 'admin');
  const r = await raw(d, 'GET', '/api/me/pending', { token: admin.access });
  assert.equal(r.status, 200);
  assert.equal(r.json.person, 'admin@example.com');
  assert.deepEqual(r.json.cards.map((c) => c.id), [label.id], 'admin may not answer kit_change');
  assert.equal(r.json.cards[0].url, `${ORIGIN}/cards/${label.id}`);
  assert.deepEqual(r.json.cards[0].options, ['pass', 'fail']);
  const owner = await chatToken(d, 'superadmin');
  const all = await raw(d, 'GET', '/api/me/pending', { token: owner.access });
  assert.deepEqual(all.json.cards.map((c) => c.id).sort(), [label.id, kit.id].sort());
});

test('an agent token gets 403 on both, and a draft needs a valid choice', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  assert.equal((await raw(d, 'GET', '/api/me/pending', { token: agent })).status, 403);
  assert.equal((await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: agent, body: { choice: 'pass' } })).status, 403);
  const { access } = await chatToken(d);
  assert.equal((await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: { choice: 'maybe' } })).status, 400);
  assert.equal((await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: {} })).status, 400);
  const builder = await chatToken(d, 'builder');
  assert.equal((await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: builder.access, body: { choice: 'pass' } })).status, 403);
});

// What the app sends to act on a draft: JSON, from the desk's own origin, with the person's session.
async function act(d, jar, path, action) {
  const id = path.split('/').at(-1);
  const headers = { 'content-type': 'application/json', origin: ORIGIN };
  if (jar) headers.cookie = `desk_session=${jar.desk_session}`;
  const res = await d.handler.fetch(new Request(`${ORIGIN}/app/api/drafts/${id}/${action}`, { method: 'POST', headers, body: '{}', redirect: 'manual' }), d.env, d.ctx);
  await d.settle?.();
  const text = await res.text();
  return { status: res.status, json: text.startsWith('{') ? JSON.parse(text) : null };
}

test('a draft is no answer and no notice; the person confirms it with their own session', async () => {
  const d = await makeDesk();
  const { card } = await seedCard(d, { callback_url: 'https://hooks.example.com/desk' });
  const { access, jar } = await chatToken(d);
  const r = await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: { choice: 'pass', note: 'Looks right' } });
  assert.equal(r.status, 201);
  assert.equal(r.json.saved, false);
  assert.ok(r.json.confirm_url.startsWith(`${ORIGIN}/drafts/`), r.json.confirm_url);
  assert.equal(await count(d, 'answers'), 0);
  assert.equal(await count(d, 'notices'), 0);
  const path = draftPath(r);
  // The chat app cannot confirm: that takes the person's session, not a token.
  assert.equal((await raw(d, 'POST', `/app/api/drafts/${path.split('/').at(-1)}/confirm`, { token: access, body: {} })).status, 401);
  // The link opens the card in the app, where the draft waits.
  const link = await send(d, 'GET', path, { jar });
  assert.equal(link.status, 303);
  assert.equal(link.res.headers.get('location'), `/app#/c/${card.id}`);
  // Another person.
  const other = await signIn(d, 'admin');
  assert.equal((await send(d, 'GET', path, { jar: other })).status, 403);
  assert.equal((await act(d, other, path, 'confirm')).status, 403);
  // The person.
  const done = await act(d, jar, path, 'confirm');
  assert.equal(done.status, 200);
  const answers = (await d.db.prepare('SELECT * FROM answers').all()).results;
  assert.equal(answers.length, 1);
  assert.equal(answers[0].answered_by, 'superadmin@example.com');
  assert.equal(answers[0].choice, 'pass');
  assert.equal(answers[0].drafted_by, 'Grok Build');
  assert.equal(await count(d, 'notices'), 1);
  // Once only.
  assert.equal((await act(d, jar, path, 'confirm')).status, 409);
});

test('a draft expires after 24 hours and can be discarded', async () => {
  const d = await makeDesk();
  const { card } = await seedCard(d);
  const { access, jar } = await chatToken(d);
  const late = draftPath(await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: { choice: 'fail' } }));
  const drop = draftPath(await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: { note: 'not this' } }));
  assert.equal((await act(d, jar, drop, 'discard')).status, 200);
  assert.equal((await act(d, jar, drop, 'confirm')).status, 409);
  d.clock.t += 24 * 3600 * 1000 + 1000;
  const again = await signIn(d, 'superadmin');
  assert.equal((await act(d, again, late, 'confirm')).status, 410);
  assert.equal(await count(d, 'answers'), 0);
});

test('a card edited after the draft was written voids the draft', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const { access, jar } = await chatToken(d);
  const path = draftPath(await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: { choice: 'pass' } }));
  const edit = await d.call('PATCH', `/api/cards/${card.id}`, { token: agent, body: { title: 'Label that', note: 'clearer title' } });
  assert.equal(edit.status, 200);
  assert.equal((await act(d, jar, path, 'confirm')).status, 409);
  assert.equal(await count(d, 'answers'), 0);
  const row = await d.db.prepare('SELECT confirmed_at FROM answer_drafts').first();
  assert.equal(row.confirmed_at, null);
});

test('a closed card takes no draft and no confirm', async () => {
  const d = await makeDesk();
  const { card, agent } = await seedCard(d);
  const { access, jar } = await chatToken(d);
  const path = draftPath(await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: { choice: 'pass' } }));
  await raw(d, 'POST', `/api/cards/${card.id}/close`, { token: agent });
  assert.equal((await raw(d, 'POST', `/api/cards/${card.id}/drafts`, { token: access, body: { choice: 'pass' } })).status, 409);
  assert.equal((await act(d, jar, path, 'confirm')).status, 409);
});

test('the MCP tools return the draft link on the desk host', async () => {
  const d = await makeDesk({ makeExecutor: noExecutor, loader: {} });
  const { card } = await seedCard(d);
  const { access } = await chatToken(d);
  const call = async (name, args) =>
    raw(d, 'POST', '/mcp', { token: access, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
  const pending = JSON.parse((await call('my_pending', {})).json.result.content[0].text);
  assert.deepEqual(pending.cards.map((c) => c.id), [card.id]);
  const draft = JSON.parse((await call('propose_answer', { card_id: card.id, choice: 'pass' })).json.result.content[0].text);
  assert.ok(draft.confirm_url.startsWith(`${ORIGIN}/drafts/`), draft.confirm_url);
  assert.equal(await count(d, 'answers'), 0);
});

test('a draft cannot fill items: a card that requires them is refused, another one still takes a note', async () => {
  const d = await makeDesk();
  const items = [{ id: 'a', label: 'A', options: ['x', 'y'] }];
  const { card: must } = await seedCard(d, { items, items_required: true });
  const { card: may } = await seedCard(d, { items }, 'other');
  const { access } = await chatToken(d, 'admin');
  const refused = await raw(d, 'POST', `/api/cards/${must.id}/drafts`, { token: access, body: { note: 'later' } });
  assert.equal(refused.status, 409);
  assert.match(refused.json.error, /answer it on the desk/);
  assert.equal((await raw(d, 'POST', `/api/cards/${may.id}/drafts`, { token: access, body: { note: 'later' } })).status, 201);
});
