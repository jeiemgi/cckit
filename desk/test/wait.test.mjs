// Waiting for an answer without an https endpoint: the long poll and the shell script that loops on it.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeDesk } from './helpers.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/desk-wait.sh', import.meta.url));

// A desk with one open card. Sleeping is instant; `onSleep` runs on each, to change the card mid-wait.
async function waiting() {
  const slept = [];
  const hook = { onSleep: null };
  const d = await makeDesk({
    sleep: async (ms) => {
      slept.push(ms);
      await hook.onSleep?.(slept.length);
    },
  });
  const agent = await d.agentToken();
  const { body: card } = await d.call('POST', '/api/cards', { token: agent, body: { kind: 'judge_label', title: 'L', options: ['pass', 'fail'] } });
  const person = await d.personToken('trainer');
  const answer = async (choice) => (await d.call('POST', `/api/cards/${card.id}/answers`, { token: person, body: { choice } })).body.answer;
  const wait = async (query = '', token = agent) => {
    const { status, bytes } = await d.get(`/api/cards/${card.id}/wait${query}`, { token });
    return { status, body: bytes.length ? JSON.parse(Buffer.from(bytes).toString()) : null };
  };
  return { d, agent, card, answer, wait, slept, hook };
}

test('204 when nothing happens before the timeout; the default and the maximum are 25 s', async () => {
  const { wait, slept } = await waiting();
  for (const [query, total] of [['', 25000], ['?timeout=600', 25000], ['?timeout=5', 5000], ['?timeout=0', 0]]) {
    slept.length = 0;
    const res = await wait(query);
    assert.equal(res.status, 204, query);
    assert.equal(slept.reduce((a, b) => a + b, 0), total, query);
    assert.ok(slept.every((ms) => ms <= 2000));
  }
});

test('returns the card as soon as it is answered, and at once when it already is', async () => {
  const { wait, answer, slept, hook } = await waiting();
  hook.onSleep = async (n) => {
    if (n === 3) await answer('pass');
  };
  const res = await wait();
  assert.equal(res.status, 200);
  assert.equal(res.body.answers[0].choice, 'pass');
  assert.equal(slept.length, 3);
  assert.equal((await wait()).status, 200);
  assert.equal(slept.length, 3);
});

test('after= waits for a newer answer', async () => {
  const { wait, answer, hook } = await waiting();
  const first = await answer('pass');
  assert.equal((await wait(`?after=${first.id}&timeout=4`)).status, 204);
  hook.onSleep = async () => {
    hook.onSleep = null;
    await answer('fail');
  };
  const res = await wait(`?after=${first.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.answers.map((a) => a.choice), ['pass', 'fail']);
});

test('a closed card returns at once', async () => {
  const { d, agent, card, wait, slept } = await waiting();
  await d.call('POST', `/api/cards/${card.id}/close`, { token: agent });
  const res = await wait();
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'closed');
  assert.deepEqual(res.body.answers, []);
  assert.equal(slept.length, 0);
});

test('wait refuses no token, a role that may not read, an unknown card and bad parameters', async () => {
  const { d, agent, wait } = await waiting();
  assert.equal((await d.get('/api/cards/x/wait')).status, 401);
  assert.equal((await d.get('/api/cards/x/wait', { token: agent })).status, 404);
  assert.equal((await wait('', await d.personToken('support'))).status, 403);
  assert.equal((await wait('?timeout=soon')).status, 400);
  assert.equal((await wait('?after=nope')).status, 400);
});

// The script, run against the desk behind a real HTTP server. `fail` answers that many requests with 503.
async function serve(d, { fail = 0, down = () => false } = {}) {
  let failures = fail;
  const server = createServer(async (req, res) => {
    if (down(req.url)) {
      res.writeHead(503).end();
      return;
    }
    // The script's health check is answered; only its waits fail.
    if (failures > 0 && req.url !== '/api/health') {
      failures -= 1;
      res.writeHead(503).end();
      return;
    }
    const out = await d.handler.fetch(new Request(`http://desk.test${req.url}`, { headers: req.headers }), d.env, d.ctx);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

const run = (args, env) =>
  new Promise((resolve) => {
    execFile('bash', [SCRIPT, ...args], { env: { PATH: process.env.PATH, no_proxy: '127.0.0.1', ...env }, timeout: 30000 }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stdout, stderr }),
    );
  });

test('desk-wait.sh prints the answer and exits 0, after retrying a 503', async () => {
  const { d, agent, card, answer, hook } = await waiting();
  hook.onSleep = async () => {
    hook.onSleep = null;
    await answer('pass');
  };
  const s = await serve(d, { fail: 1 });
  const res = await run([card.id], { DESK_URL: s.url, DESK_TOKEN: agent });
  s.close();
  assert.equal(res.code, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).answers[0].choice, 'pass');
});

test('desk-wait.sh exits 3 on a card closed without answers, 1 when refused, 4 on --max-seconds, 2 on usage', async () => {
  const { d, agent, card } = await waiting();
  const s = await serve(d);
  const env = { DESK_URL: `${s.url}/`, DESK_TOKEN: agent };
  assert.equal((await run([card.id, '--max-seconds', '1'], env)).code, 4);
  assert.equal((await run([card.id], { ...env, DESK_TOKEN: 'dsk_wrong' })).code, 1);
  await d.call('POST', `/api/cards/${card.id}/close`, { token: agent });
  assert.equal((await run([card.id], env)).code, 3);
  s.close();
  assert.equal((await run([card.id, '--max-seconds', '1'], env)).code, 5, 'no server: the health check fails first');
  assert.equal((await run([card.id], { DESK_TOKEN: agent })).code, 2);
  assert.equal((await run([], env)).code, 2);
});

test('desk-wait.sh exits 5 without waiting when health is not ok', async () => {
  const { d, agent, card } = await waiting();
  const seen = [];
  const s = await serve(d, { down: (url) => seen.push(url) > 0 });
  const res = await run([card.id], { DESK_URL: s.url, DESK_TOKEN: agent });
  s.close();
  assert.equal(res.code, 5);
  assert.equal(res.stderr.trim().split('\n').length, 1);
  assert.deepEqual(seen, ['/api/health']);
});

test('desk-wait.sh checks health again after 3 failures in a row and exits 5 when it is down', async () => {
  const { d, agent, card } = await waiting();
  const seen = [];
  // Healthy for the first check, then down.
  const s = await serve(d, { down: (url) => seen.push(url) > 1 });
  const res = await run([card.id], { DESK_URL: s.url, DESK_TOKEN: agent });
  s.close();
  assert.equal(res.code, 5, res.stderr);
  assert.deepEqual(seen.map((u) => u.split('?')[0]), ['/api/health', ...Array(3).fill(`/api/cards/${card.id}/wait`), '/api/health']);
});
