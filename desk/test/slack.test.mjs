import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDesk, png } from './helpers.mjs';
import { csrfIn, send, signIn } from './session-helpers.mjs';
import { slackSignature, toMrkdwn, verifySlackRequest } from '../src/slack.js';

const SIGNING = 'example-slack-signing-secret';
const USER = 'U0EXAMPLE1';
const RESPONSE_URL = 'https://hooks.slack.com/actions/T0/1/abc';

// A desk with Slack configured. Slack API calls are answered here and recorded in `slack`.
async function slackDesk(extraEnv = {}) {
  const slack = [];
  let n = 0;
  const d = await makeDesk({
    callbackFetch: async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      slack.push({ url, body, auth: init.headers?.authorization });
      if (url.startsWith('https://slack.com/api/chat.postMessage')) {
        n += 1;
        return Response.json({ ok: true, channel: 'D0DM', ts: `1700000000.00000${n}` });
      }
      if (url.startsWith('https://slack.com/api/')) return Response.json({ ok: true });
      return new Response('ok');
    },
  });
  Object.assign(d.env, {
    SLACK_BOT_TOKEN: 'xoxb-example',
    SLACK_SIGNING_SECRET: SIGNING,
    DESK_ORIGIN: 'https://desk.example.com',
    SLACK_INVITE_USER_IDS: USER,
    ...extraEnv,
  });
  return { d, slack };
}

const cron = (d) => d.handler.scheduled({ cron: '*/5 * * * *' }, d.env, d.ctx).then(() => d.settle());

async function interact(d, payload, { secret = SIGNING, skew = 0, signature } = {}) {
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const ts = String(Math.floor(d.clock.t / 1000) + skew);
  const headers = {
    'content-type': 'application/x-www-form-urlencoded',
    'x-slack-request-timestamp': ts,
    'x-slack-signature': signature ?? (await slackSignature(secret, ts, body)),
  };
  const res = await d.handler.fetch(new Request('https://desk.example.com/slack/interactions', { method: 'POST', headers, body }), d.env, d.ctx);
  const text = await res.text();
  await d.settle();
  return { status: res.status, text };
}

const click = (cardId, i, user = USER, version = 1) => ({
  type: 'block_actions',
  user: { id: user, team_id: 'T0' },
  response_url: RESPONSE_URL,
  trigger_id: 'trigger-1',
  actions: [{ action_id: `answer_${i}`, value: `${cardId}:${version}:${i}` }],
});

// Links USER to a person with `role` through the invitation and the link page.
async function link(d, slack, role = 'superadmin') {
  await cron(d);
  const invite = slack.find((c) => c.url.endsWith('chat.postMessage') && c.body.channel === USER);
  const url = invite.body.blocks.flatMap((b) => b.elements || []).find((e) => e.action_id === 'link').url;
  const path = new URL(url).pathname + new URL(url).search;
  const jar = await signIn(d, role);
  const page = await send(d, 'GET', path, { jar });
  assert.equal(page.status, 200);
  const t = new URL(url).searchParams.get('t');
  const done = await send(d, 'POST', '/slack/link', { jar, form: { csrf: csrfIn(page.text), t } });
  assert.equal(done.status, 200);
  return { jar, t, path };
}

async function blockingCard(d, over = {}) {
  const agent = await d.agentToken('planner');
  const { body } = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'plan_draft', title: 'Ship it?', body_md: '## Plan\n\n**Bold** <b>x</b>', options: ['Yes', 'No'], blocking: true, ...over },
  });
  await d.settle();
  return { card: body, agent };
}

const posts = (slack) => slack.filter((c) => c.url.endsWith('chat.postMessage') && c.body.channel === USER && c.body.text !== undefined && !c.body.blocks.some((b) => b.elements?.some((e) => e.action_id === 'link')));
const updates = (slack) => slack.filter((c) => c.url.endsWith('chat.update'));

test('the signature check refuses a wrong secret, a changed body and an old timestamp', async () => {
  const now = Date.UTC(2026, 11, 1);
  const ts = String(now / 1000);
  const sig = await slackSignature(SIGNING, ts, 'a=1');
  assert.equal(await verifySlackRequest(SIGNING, ts, 'a=1', sig, now), true);
  assert.equal(await verifySlackRequest('other', ts, 'a=1', sig, now), false);
  assert.equal(await verifySlackRequest(SIGNING, ts, 'a=2', sig, now), false);
  assert.equal(await verifySlackRequest(SIGNING, ts, 'a=1', sig, now + 6 * 60 * 1000), false);
  assert.equal(await verifySlackRequest(SIGNING, ts, 'a=1', undefined, now), false);
});

test('without the Slack settings nothing is sent and the route does not exist', async () => {
  const { d, slack } = await slackDesk({ SLACK_BOT_TOKEN: '' });
  await blockingCard(d);
  await cron(d);
  assert.equal(slack.filter((c) => new URL(c.url).host === 'slack.com').length, 0);
  assert.equal((await interact(d, { type: 'block_actions' })).status, 404);
});

test('the invitation goes once; the link works once, signed in, and stores the role', async () => {
  const { d, slack } = await slackDesk();
  const { jar, t, path } = await link(d, slack);
  await cron(d);
  assert.equal(slack.filter((c) => c.url.endsWith('chat.postMessage') && c.body.channel === USER).length, 1);
  const row = await d.db.prepare('SELECT * FROM slack_links').first();
  assert.equal(row.slack_user_id, USER);
  assert.equal(row.person_id, 'superadmin@example.com');
  assert.equal(row.role, 'superadmin');
  assert.equal((await send(d, 'GET', path, { jar })).status, 410);
  const again = await send(d, 'GET', '/', { jar });
  const reuse = await send(d, 'POST', '/slack/link', { jar, form: { csrf: csrfIn(again.text), t } });
  assert.equal(reuse.status, 403); // csrf of another scope
  assert.equal((await send(d, 'GET', path)).status, 302); // not signed in: to the sign-in page
});

test('a link token expires after 10 minutes', async () => {
  const { d, slack } = await slackDesk();
  await cron(d);
  const invite = slack.find((c) => c.url.endsWith('chat.postMessage'));
  const url = new URL(invite.body.blocks.flatMap((b) => b.elements || []).find((e) => e.action_id === 'link').url);
  d.clock.t += 11 * 60 * 1000;
  const jar = await signIn(d, 'superadmin');
  assert.equal((await send(d, 'GET', url.pathname + url.search, { jar })).status, 410);
});

test('a blocking card is one message with its options as buttons; a click answers it and updates that message', async () => {
  const { d, slack } = await slackDesk();
  await link(d, slack);
  const { card } = await blockingCard(d);
  const sent = posts(slack);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].auth, 'Bearer xoxb-example');
  const elements = sent[0].body.blocks.find((b) => b.block_id === 'answer').elements;
  assert.deepEqual(elements.map((e) => e.text.text), ['Yes', 'No', 'Add a note', 'Open on the desk']);
  const section = sent[0].body.blocks.find((b) => b.type === 'section');
  assert.equal(section.text.text, '*Plan*\n\n*Bold* &lt;b&gt;x&lt;/b&gt;');

  const res = await interact(d, click(card.id, 1));
  assert.equal(res.status, 200);
  const answer = await d.db.prepare('SELECT * FROM answers WHERE card_id = ?').bind(card.id).first();
  assert.equal(answer.choice, 'No');
  assert.equal(answer.answered_by, 'superadmin@example.com');
  assert.equal(answer.answered_by_role, 'superadmin');
  assert.equal(answer.answered_via, 'slack');
  assert.equal(answer.slack_user_id, USER);
  const up = updates(slack);
  assert.equal(up.length, 1);
  assert.equal(up[0].body.channel, 'D0DM');
  assert.ok(!up[0].body.blocks.some((b) => b.block_id === 'answer'));
  assert.ok(JSON.stringify(up[0].body.blocks).includes('Answered by superadmin@example.com from Slack: No'));
  assert.equal(posts(slack).length, 1); // never sent again

  await d.call('POST', `/api/cards/${card.id}/close`, { token: await d.agentToken('planner2') });
  await d.call('POST', `/api/cards/${card.id}/close`, { token: await d.personToken('superadmin') });
  await d.settle();
  assert.equal(updates(slack).length, 2);
  assert.ok(JSON.stringify(updates(slack)[1].body.blocks).includes('This card is closed.'));
});

test('an answer on the desk page updates the Slack message too', async () => {
  const { d, slack } = await slackDesk();
  await link(d, slack);
  const { card } = await blockingCard(d);
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('superadmin'), body: { choice: 'Yes' } });
  await d.settle();
  assert.ok(JSON.stringify(updates(slack)[0].body.blocks).includes('on the desk: Yes'));
  const answer = await d.db.prepare('SELECT answered_via FROM answers').first();
  assert.equal(answer.answered_via, 'desk');
});

test('a card that blocks nothing stays off Slack until an agent waits on it', async () => {
  const { d, slack } = await slackDesk();
  await link(d, slack);
  const { card, agent } = await blockingCard(d, { blocking: false });
  assert.equal(posts(slack).length, 0);
  const res = await d.get(`/api/cards/${card.id}/wait?timeout=0`, { token: agent });
  assert.equal(res.status, 204);
  await d.settle();
  assert.equal(posts(slack).length, 1);
  assert.equal((await d.call('GET', `/api/cards/${card.id}`, { token: agent })).body.blocking, true);
});

test('SLACK_SEND=all sends every new card on the next sync', async () => {
  const { d, slack } = await slackDesk({ SLACK_SEND: 'all' });
  await link(d, slack);
  await blockingCard(d, { blocking: false });
  await cron(d);
  assert.equal(posts(slack).length, 1);
});

test('refused: a bad signature, an old request, an unlinked user, a paused link, a role without permission', async () => {
  const { d, slack } = await slackDesk();
  const { card } = await blockingCard(d);
  assert.equal((await interact(d, click(card.id, 0), { secret: 'wrong' })).status, 401);
  assert.equal((await interact(d, click(card.id, 0), { skew: -400 })).status, 401);
  assert.equal((await interact(d, click(card.id, 0), { signature: 'v0=00' })).status, 401);

  await interact(d, click(card.id, 0));
  const replies = () => slack.filter((c) => c.url === RESPONSE_URL).map((c) => c.body.text);
  assert.match(replies().at(-1), /not linked/);

  await link(d, slack, 'trainer'); // trainers do not answer plan drafts
  await interact(d, click(card.id, 0));
  assert.match(replies().at(-1), /Role trainer may not answer/);

  // The same person is promoted; the link still holds the old role until they sign in again.
  await d.db.prepare('UPDATE slack_links SET person_id = ?').bind('superadmin@example.com').run();
  d.clock.t += 31 * 24 * 60 * 60 * 1000;
  await interact(d, click(card.id, 0));
  assert.match(replies().at(-1), /paused/);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);

  await signIn(d, 'superadmin'); // a sign-in refreshes the link and its role
  const row = await d.db.prepare('SELECT * FROM slack_links').first();
  assert.equal(row.role, 'superadmin');
  await interact(d, click(card.id, 0));
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 1);
});

test('a wrong workspace is refused when SLACK_TEAM_ID is set', async () => {
  const { d, slack } = await slackDesk({ SLACK_TEAM_ID: 'T9' });
  await link(d, slack);
  const { card } = await blockingCard(d);
  await interact(d, click(card.id, 0));
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
  assert.match(slack.filter((c) => c.url === RESPONSE_URL).at(-1).body.text, /workspace/);
});

test('irreversible, long and visual cards show only a link to the desk, and refuse a click', async () => {
  const { d, slack } = await slackDesk();
  await link(d, slack);
  const one = await blockingCard(d, { irreversible: true });
  const two = await blockingCard(d, { body_md: 'x'.repeat(2600) });
  const three = await blockingCard(d);
  await d.upload(three.card.id, png(10, 10), { token: three.agent });
  await d.settle();
  for (const c of posts(slack).slice(0, 2)) assert.ok(!c.body.blocks.some((b) => b.block_id === 'answer'));
  assert.ok(updates(slack).length >= 1);
  assert.ok(!updates(slack).at(-1).body.blocks.some((b) => b.block_id === 'answer'));
  for (const { card } of [one, two, three]) await interact(d, click(card.id, 0));
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
  assert.match(slack.filter((c) => c.url === RESPONSE_URL).at(-1).body.text, /on the desk/);
});

test('the note form stores a note with an optional choice', async () => {
  const { d, slack } = await slackDesk();
  await link(d, slack);
  const { card } = await blockingCard(d);
  await interact(d, { type: 'block_actions', user: { id: USER }, response_url: RESPONSE_URL, trigger_id: 'tr', actions: [{ action_id: 'note', value: card.id }] });
  const open = slack.find((c) => c.url.endsWith('views.open'));
  assert.equal(open.body.trigger_id, 'tr');
  assert.equal(open.body.view.private_metadata, `${card.id}:1`);
  const res = await interact(d, {
    type: 'view_submission',
    user: { id: USER },
    view: {
      callback_id: 'desk_note',
      private_metadata: `${card.id}:1`,
      state: { values: { choice: { choice: { selected_option: { value: '0' } } }, note: { note: { value: 'with a tweak' } } } },
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.text, '');
  const answer = await d.db.prepare('SELECT * FROM answers').first();
  assert.equal(answer.choice, 'Yes');
  assert.equal(answer.note, 'with a tweak');
  assert.equal(answer.answered_via, 'slack');
});

test('an agent token cannot use the Slack route, and agents still cannot answer', async () => {
  const { d, slack } = await slackDesk();
  await link(d, slack);
  const { card, agent } = await blockingCard(d);
  const res = await d.handler.fetch(
    new Request('https://desk.example.com/slack/interactions', {
      method: 'POST',
      headers: { authorization: `Bearer ${agent}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ payload: JSON.stringify(click(card.id, 0)) }).toString(),
    }),
    d.env,
    d.ctx,
  );
  assert.equal(res.status, 401);
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answers').first()).n, 0);
});

test('a failed post is retried by the cron, and a missed update too', async () => {
  let down = true;
  const { d, slack } = await slackDesk();
  await link(d, slack);
  // Break Slack: every API call fails.
  const origPush = slack.push.bind(slack);
  slack.push = (c) => {
    origPush(c);
    if (down && c.url.startsWith('https://slack.com/api/')) throw new Error('slack down');
    return slack.length;
  };
  const { card } = await blockingCard(d);
  assert.equal(await d.db.prepare('SELECT count(*) AS n FROM slack_messages').first().then((r) => r.n), 0);
  down = false;
  await cron(d);
  assert.equal(await d.db.prepare('SELECT count(*) AS n FROM slack_messages').first().then((r) => r.n), 1);
  down = true;
  await d.call('POST', `/api/cards/${card.id}/answers`, { token: await d.personToken('superadmin'), body: { choice: 'Yes' } });
  await d.settle();
  down = false;
  await cron(d);
  const row = await d.db.prepare('SELECT state FROM slack_messages').first();
  assert.equal(row.state, 'answered:1:0:v1');
});

test('markdown becomes Slack mrkdwn with the text escaped', () => {
  assert.equal(toMrkdwn('# T\n**a** [l](https://x.example/a|b) <x>'), '*T*\n*a* <https://x.example/a%7Cb|l> &lt;x&gt;');
});

test('a card with items is answered on the desk, not with a Slack button', async () => {
  const { d, slack } = await slackDesk();
  await link(d, slack);
  const { card } = await blockingCard(d, { items: [{ id: 'a', label: 'A', options: ['x', 'y'] }] });
  const sent = posts(slack).at(-1);
  assert.deepEqual(sent.body.blocks.flatMap((b) => (b.type === 'actions' ? b.elements : [])).filter((e) => e.action_id.startsWith('answer_')), []);
  await interact(d, click(card.id, 0));
  assert.equal((await d.db.prepare('SELECT COUNT(*) AS n FROM answers').first()).n, 0);
});
