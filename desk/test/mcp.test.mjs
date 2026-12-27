// The MCP endpoint: auth, the typed client, permissions routed through the desk API, the no-network option.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk, png } from './helpers.mjs';
import { EXEC_TIMEOUT_MS, MAX_MCP_BODY_BYTES, sandboxOptions } from '../src/mcp.js';

const AsyncFunction = (async () => {}).constructor;

// Stands in for DynamicWorkerExecutor: runs the code in this process with `codemode` bound to the host
// functions, and a `fetch` that throws like the sandbox's does. Records every run.
function inProcessExecutor(runs) {
  return {
    async execute(code, providers) {
      runs.push(providers.map((p) => p.name));
      const fns = providers.find((p) => p.name === 'codemode').fns;
      const codemode = new Proxy({}, { get: (_, name) => (...args) => fns[name](...args) });
      const blocked = () => {
        throw new Error('network access is blocked');
      };
      try {
        return { result: await new AsyncFunction('codemode', 'fetch', `return await (${code})()`)(codemode, blocked) };
      } catch (e) {
        return { result: undefined, error: e.message };
      }
    },
  };
}

async function mcpDesk() {
  const runs = [];
  const d = await makeDesk({ makeExecutor: () => inProcessExecutor(runs), loader: {} });
  const rpc = async (token, method, params, { path = '/mcp', verb = 'POST' } = {}) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await d.handler.fetch(
      new Request(`https://desk.example.com${path}`, {
        method: verb,
        headers,
        body: verb === 'POST' ? JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) : undefined,
      }),
      d.env,
      d.ctx,
    );
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const run = async (token, code) => {
    const r = await rpc(token, 'tools/call', { name: 'code', arguments: { code } });
    assert.equal(r.status, 200);
    const { content, isError } = r.body.result;
    return { text: content[0].text, isError: isError === true };
  };
  return { d, rpc, run, runs };
}

test('no token, a bad token, a person token and a cookie are refused with 401', async () => {
  const { d, rpc } = await mcpDesk();
  assert.equal((await rpc(undefined, 'tools/list', {})).status, 401);
  assert.equal((await rpc('dsk_notstored', 'tools/list', {})).status, 401);
  assert.equal((await rpc(await d.personToken('superadmin'), 'tools/list', {})).status, 401);
  const res = await d.handler.fetch(
    new Request('https://desk.example.com/mcp', { method: 'POST', headers: { cookie: 'desk_session=x', 'content-type': 'application/json' }, body: '{}' }),
    d.env,
    d.ctx,
  );
  assert.equal(res.status, 401);
});

test('a revoked agent token is refused', async () => {
  const { d, rpc } = await mcpDesk();
  const token = await d.agentToken();
  assert.equal((await rpc(token, 'tools/list', {})).status, 200);
  await d.db.prepare('UPDATE agent_tokens SET revoked_at = ?').bind('2026-12-01T00:00:00.000Z').run();
  assert.equal((await rpc(token, 'tools/list', {})).status, 401);
});

test('only POST is served, and a missing LOADER answers 503', async () => {
  const { d, rpc } = await mcpDesk();
  const token = await d.agentToken();
  assert.equal((await rpc(token, 'tools/list', {}, { verb: 'GET' })).status, 405);
  delete d.env.LOADER;
  assert.equal((await rpc(token, 'tools/list', {})).status, 503);
});

test('a valid agent token lists the code, describe_api, get_answer_image, get_models_scale, get_theme, health, how_to_use, list_scales, my_pending, propose_answer, set_theme and wait_for_answer tools', async () => {
  const { d, rpc } = await mcpDesk();
  const r = await rpc(await d.agentToken(), 'tools/list', {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.result.tools.map((t) => t.name).sort(), ['code', 'describe_api', 'get_answer_image', 'get_models_scale', 'get_theme', 'health', 'how_to_use', 'list_scales', 'my_pending', 'propose_answer', 'set_theme', 'wait_for_answer']);
  const code = r.body.result.tools.find((t) => t.name === 'code');
  for (const name of ['cards_list', 'cards_get', 'cards_create', 'cards_close', 'edit_card', 'cards_set_keep_as_example', 'answers_list', 'answers_unread', 'images_upload', 'upload_prototype', 'images_marked_svg_path']) {
    assert.ok(code.description.includes(name), name);
  }
});

test('describe_api searches the typed client', async () => {
  const { d, rpc } = await mcpDesk();
  const token = await d.agentToken();
  const r = await rpc(token, 'tools/call', { name: 'describe_api', arguments: { query: 'IMAGES_' } });
  const found = JSON.parse(r.body.result.content[0].text);
  assert.deepEqual(found.map((f) => f.name), ['codemode.images_upload', 'codemode.images_move', 'codemode.images_replace', 'codemode.images_delete', 'codemode.images_marked_svg_path']);
  assert.deepEqual(found[0].input_schema.required, ['card_id', 'content_type', 'data_base64']);
  const all = JSON.parse((await rpc(token, 'tools/call', { name: 'describe_api', arguments: {} })).body.result.content[0].text);
  assert.equal(all.length, 22);
});

test('code creates, lists, reads and closes cards through the typed client', async () => {
  const { d, run } = await mcpDesk();
  const token = await d.agentToken('planner');
  const out = await run(
    token,
    `async () => {
      const card = await codemode.cards_create({ kind: 'plan_draft', title: 'Pick a plan', options: ['a', 'b'] });
      const listed = await codemode.cards_list({ status: 'open', kind: 'plan_draft' });
      const got = await codemode.cards_get({ id: card.id });
      const answers = await codemode.answers_list({ card_id: card.id });
      const closed = await codemode.cards_close({ id: card.id });
      return { created_by: card.created_by, listed: listed.cards.length, title: got.title, answers, status: closed.status };
    }`,
  );
  assert.equal(out.isError, false);
  assert.deepEqual(JSON.parse(out.text), { created_by: 'planner', listed: 1, title: 'Pick a plan', answers: [], status: 'closed' });
});

test('permissions are the API\'s: an agent cannot keep an example or close another agent\'s card', async () => {
  const { d, run } = await mcpDesk();
  const mine = await d.agentToken('agent-a');
  const other = await d.agentToken('agent-b');
  const card = (await d.call('POST', '/api/cards', { token: other, body: { kind: 'trace_note', title: 'Theirs' } })).body;

  const keep = await run(mine, `async () => codemode.cards_set_keep_as_example({ id: '${card.id}', keep_as_example: true })`);
  assert.equal(keep.isError, true);
  assert.equal(keep.text, 'Error: desk API 403: only an admin may change this');

  const close = await run(mine, `async () => codemode.cards_close({ id: '${card.id}' })`);
  assert.equal(close.isError, true);
  assert.equal(close.text, 'Error: desk API 403: you may not close this card');

  const missing = await run(mine, `async () => codemode.cards_get({ id: 'nope' })`);
  assert.equal(missing.text, 'Error: desk API 404: no such card');

  const row = await d.db.prepare('SELECT keep_as_example, status FROM cards WHERE id = ?').bind(card.id).first();
  assert.deepEqual({ ...row }, { keep_as_example: 0, status: 'open' });
});

test('the client carries the caller\'s token: another agent token is a different identity', async () => {
  const { d, run } = await mcpDesk();
  const a = await d.agentToken('agent-a');
  const b = await d.agentToken('agent-b');
  const out = await run(a, `async () => (await codemode.cards_create({ kind: 'trace_note', title: 'Mine' })).created_by`);
  assert.equal(out.text, 'agent-a');
  const closeAsB = await run(b, `async () => codemode.cards_close({ id: (await codemode.cards_list({}) ).cards[0].id })`);
  assert.equal(closeAsB.text, 'Error: desk API 403: you may not close this card');
});

test('answers_list returns a person\'s answers with their marks', async () => {
  const { d, run } = await mcpDesk();
  const token = await d.agentToken();
  const card = (await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'Look', options: ['ok', 'bad'] } })).body;
  const image = (await d.upload(card.id, png(100, 50), { token })).body;
  const person = await d.personToken('admin');
  const answered = await d.call('POST', `/api/cards/${card.id}/answers`, {
    token: person,
    body: { choice: 'bad', marks: [{ image_id: image.id, kind: 'point', x: 0.5, y: 0.5, note: 'here' }] },
  });
  assert.equal(answered.status, 201);
  const out = await run(token, `async () => (await codemode.answers_list({ card_id: '${card.id}' })).map((a) => [a.choice, a.marks[0].note])`);
  assert.deepEqual(JSON.parse(out.text), [['bad', 'here']]);
  const svg = await run(token, `async () => codemode.images_marked_svg_path({ answer_id: '${answered.body.answer.id}', image_id: '${image.id}' })`);
  assert.deepEqual(JSON.parse(svg.text), { path: `/api/answers/${answered.body.answer.id}/marked/${image.id}.svg` });
  const gone = await run(token, `async () => codemode.images_marked_svg_path({ answer_id: 'x', image_id: 'y' })`);
  assert.equal(gone.text, 'Error: desk API 404: no such answer');
});

test('images_upload takes base64 and the desk checks the bytes', async () => {
  const { d, run } = await mcpDesk();
  const token = await d.agentToken();
  const card = (await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'Pic' } })).body;
  const b64 = Buffer.from(png(32, 16)).toString('base64');
  const ok = await run(token, `async () => codemode.images_upload({ card_id: '${card.id}', content_type: 'image/png', data_base64: '${b64}' })`);
  const image = JSON.parse(ok.text);
  assert.equal(image.width, 32);
  assert.equal(image.height, 16);
  assert.equal(image.path, `/api/cards/${card.id}/images/${image.id}`);
  assert.equal(d.env.IMAGES.objects.size, 1);

  const wrongType = await run(token, `async () => codemode.images_upload({ card_id: '${card.id}', content_type: 'image/jpeg', data_base64: '${b64}' })`);
  assert.equal(wrongType.text, 'Error: desk API 415: the bytes are not the image type the header names');
  const notBase64 = await run(token, `async () => codemode.images_upload({ card_id: '${card.id}', content_type: 'image/png', data_base64: '***' })`);
  assert.equal(notBase64.text, 'Error: data_base64 is not valid base64');
});

test('code that calls fetch fails: the sandbox has no network', async () => {
  const { d, run } = await mcpDesk();
  const out = await run(await d.agentToken(), `async () => { await fetch('https://example.com'); return 'reached'; }`);
  assert.equal(out.isError, true);
  assert.equal(out.text, 'Error: network access is blocked');
});

test('the sandbox is built with no outbound and a time limit', async () => {
  const loader = { name: 'loader' };
  const options = sandboxOptions({ LOADER: loader });
  assert.equal(options.loader, loader);
  assert.equal(options.globalOutbound, null);
  assert.equal(options.timeout, EXEC_TIMEOUT_MS);
  assert.equal(EXEC_TIMEOUT_MS, 30000);
  assert.equal(MAX_MCP_BODY_BYTES, 8 * 1024 * 1024);
});

test('each request gets a fresh executor run with only the codemode provider', async () => {
  const { d, run, runs } = await mcpDesk();
  const token = await d.agentToken();
  await run(token, 'async () => 1');
  await run(token, 'async () => 2');
  assert.deepEqual(runs, [['codemode'], ['codemode']]);
});

test('wait_for_answer says not answered, then returns the answers', async () => {
  const { d, rpc } = await mcpDesk();
  const token = await d.agentToken();
  const { body: card } = await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'L' } });
  const ask = async (args) => JSON.parse((await rpc(token, 'tools/call', { name: 'wait_for_answer', arguments: args })).body.result.content[0].text);
  assert.deepEqual(await ask({ card_id: card.id, timeout_seconds: 0 }), { answered: false });
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('trainer'), body: { note: 'ok' } });
  const got = await ask({ card_id: card.id });
  assert.equal(got.answered, true);
  assert.equal(got.answers[0].note, 'ok');
});

test('health returns the desk\'s own report, without running code', async () => {
  const { d, rpc, runs } = await mcpDesk();
  const token = await d.agentToken();
  const read = async () => JSON.parse((await rpc(token, 'tools/call', { name: 'health', arguments: {} })).body.result.content[0].text);
  const report = await read();
  assert.equal(report.ok, true);
  assert.deepEqual(report.notices, { failed: 0, stuck: 0 });
  d.env.IMAGES = undefined;
  assert.equal((await read()).images, 'missing');
  assert.equal(runs.length, 0);
});

test('get_models_scale returns one column of the active scale; list_scales returns them all', async () => {
  const { d, rpc } = await mcpDesk();
  const token = await d.agentToken();
  const tool = async (name, args) => JSON.parse((await rpc(token, 'tools/call', { name, arguments: args })).body.result.content[0].text);
  assert.equal((await tool('get_models_scale', { billing: 'usage', client: 'claude-code' })).judge, null);
  const admin = await d.personToken('admin');
  const body = { active: 'standard', scales: { standard: { label: 'Standard', usage: { 'claude-code': { judge: 'claude-fable-5-2' } } }, saver: { usage: {}, api: { build: 'claude-sonnet-5-6' } } } };
  assert.equal((await d.call('PUT', '/api/settings/models', { token: admin, body })).status, 200);
  const usage = await tool('get_models_scale', { billing: 'usage', client: 'claude-code' });
  assert.equal(usage.scale, 'standard');
  assert.equal(usage.judge, 'claude-fable-5-2');
  assert.equal((await tool('get_models_scale', { billing: 'api', scale: 'saver' })).build, 'claude-sonnet-5-6');
  const all = await tool('list_scales', {});
  assert.deepEqual(Object.keys(all.scales).sort(), ['saver', 'standard']);
  assert.equal(all.active, 'standard');
});

test('edit_card changes the caller\'s own card, and is refused for another agent', async () => {
  const { d, run } = await mcpDesk();
  const mine = await d.agentToken('agent-a');
  const card = (await d.call('POST', '/api/cards', { token: mine, body: { kind: 'trace_note', title: 'Before' } })).body;
  const edit = (token) => run(token, `async () => { const c = await codemode.edit_card({ card_id: '${card.id}', title: 'After', note: 'clearer title' }); return [c.id, c.title, c.version]; }`);

  const refused = await edit(await d.agentToken('agent-b'));
  assert.equal(refused.text, 'Error: desk API 403: only the agent that created a card may edit it');
  assert.deepEqual(JSON.parse((await edit(mine)).text), [card.id, 'After', 2]);
});

test('upload_prototype stores utf8 and base64 files and refuses a path that would leave the route', async () => {
  const { d, run } = await mcpDesk();
  Object.assign(d.env, { PROTO_HOST: 'proto.example.com', DESK_ORIGIN: 'https://desk.example.com' });
  const token = await d.agentToken();
  const out = await run(token, `async () => {
    const card = await codemode.cards_create({ kind: 'plan_draft', title: 'Try it' });
    await codemode.upload_prototype({ card_id: card.id, path: 'index.html', content: '<p>á</p>', encoding: 'utf8' });
    await codemode.upload_prototype({ card_id: card.id, path: 'a.txt', content: 'aGk=', encoding: 'base64' });
    return (await codemode.cards_get({ id: card.id })).prototype.files;
  }`);
  assert.deepEqual(JSON.parse(out.text), ['a.txt', 'index.html']);
  const bad = await run(token, `async () => codemode.upload_prototype({ card_id: 'x', path: '../close', content: '', encoding: 'utf8' })`);
  assert.match(bad.text, /not a valid prototype path/);
});

test('get_answer_image and the card reads give an MCP-only agent the attached images', async () => {
  const { d, rpc, run } = await mcpDesk();
  const token = await d.agentToken();
  const card = (await d.call('POST', '/api/cards', { token, body: { kind: 'judge_label', title: 'L' } })).body;
  const answerId = 'answer-1';
  const bytes = png(3, 3);
  await d.db.prepare("INSERT INTO answers (id, card_id, answered_by, answered_by_role, created_at) VALUES (?, ?, 'p@example.com', 'trainer', '2026-12-01')")
    .bind(answerId, card.id).run();
  await d.db.prepare("INSERT INTO answer_images VALUES (?, 1, 'image/png', ?, '2026-12-01')").bind(answerId, bytes.length).run();
  await d.env.IMAGES.put(`answers/${answerId}/1.png`, bytes);
  const url = `/api/cards/${card.id}/answers/${answerId}/images/1`;

  const read = await run(token, `async () => codemode.cards_get({ id: '${card.id}' })`);
  assert.ok(read.text.includes(url));
  const waited = await rpc(token, 'tools/call', { name: 'wait_for_answer', arguments: { card_id: card.id } });
  assert.ok(waited.body.result.content[0].text.includes(url));

  const got = await rpc(token, 'tools/call', { name: 'get_answer_image', arguments: { card_id: card.id, answer_id: answerId, n: 1 } });
  const [image] = got.body.result.content;
  assert.deepEqual(image, { type: 'image', data: Buffer.from(bytes).toString('base64'), mimeType: 'image/png' });
  const code = await run(token, `async () => codemode.get_answer_image({ card_id: '${card.id}', answer_id: '${answerId}', n: 1 })`);
  assert.equal(JSON.parse(code.text).data_base64, image.data);
  const missing = await rpc(token, 'tools/call', { name: 'get_answer_image', arguments: { card_id: card.id, answer_id: answerId, n: 2 } });
  assert.equal(missing.body.result.isError, true);
});

test('cards_create and edit_card take items, and get and wait return the choices', async () => {
  const { d, run } = await mcpDesk();
  const token = await d.agentToken('planner');
  const made = await run(token, `async () => {
    const card = await codemode.cards_create({ kind: 'plan_draft', title: 'Owners', items: [{ id: 'a', label: 'A', options: ['x', 'y'] }] });
    const edited = await codemode.edit_card({ card_id: card.id, items: [{ id: 'b', label: 'B', options: ['x', 'y'] }], items_required: true, note: 'other row' });
    return { id: card.id, first: card.items[0].id, items: edited.items, required: edited.items_required };
  }`);
  assert.equal(made.isError, false, made.text);
  const { id, first, items, required } = JSON.parse(made.text);
  assert.deepEqual([first, items, required], ['a', [{ id: 'b', label: 'B', options: ['x', 'y'] }], true]);
  const extra = await run(token, `async () => codemode.cards_create({ kind: 'kit_change', title: 'T', items: [{ id: 'a', label: 'A', options: ['x', 'y'], hint: 'h' }] })`);
  assert.match(extra.text, /desk API 400: items\[0\]/);

  await d.call('POST', `/api/cards/${id}/answers`, { token: await d.personToken('admin'), body: { choices: { b: 'y' }, version: 2 } });
  const out = await run(token, `async () => {
    const got = await codemode.cards_get({ id: '${id}' });
    const waited = await codemode.wait_for_answer({ card_id: '${id}' });
    return [got.answers[0].choices, waited.answers[0].choices];
  }`);
  assert.deepEqual(JSON.parse(out.text), [{ b: 'y' }, { b: 'y' }]);
});
