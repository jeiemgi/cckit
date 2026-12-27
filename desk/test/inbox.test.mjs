import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAISYUI_NAMES, DAISYUI_TEXT, makeDesk, png } from './helpers.mjs';
import { DESK_THEMES } from '../src/desk-theme.js';
import { ORIGIN, csrfIn, seedCard, send, signIn } from './session-helpers.mjs';

const rowsOf = (html) => [...html.matchAll(/class="row [^"]*"[^>]*>[\s\S]*?<span class="title">(?:<span class="tag[^"]*">[^<]*<\/span>)*([^<]*)</g)].map((m) => m[1]);

async function desk(cards) {
  const d = await makeDesk();
  const seeded = {};
  for (const [title, over] of cards) {
    d.clock.t += 1000;
    seeded[title] = (await seedCard(d, { title, ...over })).card;
  }
  const jar = await signIn(d, 'admin');
  const get = async (path) => (await send(d, 'GET', path, { jar })).text;
  const answer = async (card, { hx = false } = {}) => {
    const csrf = csrfIn(await get(`/cards/${card.id}`));
    return send(d, 'POST', `/cards/${card.id}/answer`, { jar, hx, form: { csrf, choice: 'pass' } });
  };
  return { d, jar, get, answer, cards: seeded };
}

test('the inbox holds only open cards that ask for a decision; the rest stay reachable', async () => {
  const { d, get, answer, cards } = await desk([
    ['Decide', {}],
    ['No options, still a question', { kind: 'plan_draft', options: [] }],
    ['A trace note', { kind: 'trace_note' }],
    ['Probe (Ignorar)', {}],
    ['Probe (ignore)', {}],
    ['Closed', {}],
    ['Answered', {}],
  ]);
  await d.call('POST', `/api/cards/${cards.Closed.id}/close`, { token: await d.personToken('admin') });
  await answer(cards.Answered);

  // A card just answered stays in its place for a while, marked Sent, then leaves for the history.
  const inbox = await get('/');
  assert.deepEqual(rowsOf(inbox).sort(), ['Answered', 'Decide', 'No options, still a question']);
  assert.match(inbox, /<span class="tag s-answered">Sent · just now<\/span>Answered/);
  d.clock.t += 11 * 60 * 1000;
  assert.deepEqual(rowsOf(await get('/')).sort(), ['Decide', 'No options, still a question']);
  assert.deepEqual(rowsOf(await get('/?view=other')).sort(), ['A trace note', 'Probe (Ignorar)', 'Probe (ignore)']);
  const history = await get('/?view=history');
  assert.ok(history.includes('Answered') && history.includes('Closed'));
});

test('after an answer comes the next card of the inbox, then "Nothing to decide"', async () => {
  const { get, answer, cards } = await desk([['Oldest', {}], ['Middle', {}], ['Newest', {}], ['Noise', { kind: 'trace_note' }]]);

  const first = await answer(cards.Middle);
  assert.equal(first.status, 303);
  assert.equal(first.res.headers.get('location'), `/cards/${cards.Oldest.id}?done=1`);
  const next = await get(`/cards/${cards.Oldest.id}?done=1`);
  assert.ok(next.includes('Your answer was sent to the agent.'));

  // The last one of the list wraps to the top.
  // With htmx the page stays on the card and its status line links the next one.
  const second = await answer(cards.Oldest, { hx: true });
  assert.equal(second.status, 200);
  assert.ok(second.text.includes(`<a href="/cards/${cards.Newest.id}">Next card</a>`));
  assert.equal((await answer(cards.Newest)).res.headers.get('location'), '/?done=1');

  const empty = await get('/?done=1');
  assert.ok(empty.includes('<p class="empty nothing">Nothing to decide</p><h2>Just sent, still open to correct</h2>'));
  assert.deepEqual(rowsOf(empty).sort(), ['Middle', 'Newest', 'Oldest']);
  assert.ok(empty.includes('Your answer was sent to the agent.'));
});

test('a card page shows the list beside the card, and only the list keeps itself current', async () => {
  const { d, jar, get, cards } = await desk([['One', {}], ['Two', {}]]);
  const html = await get(`/cards/${cards.One.id}`);
  assert.ok(html.includes('<main class="split at-card" data-l-resize-rail="Menu width" data-l-resize-list="List width"><div class="pane">'));
  assert.match(html, new RegExp(`class="row [^"]*" aria-current="page" href="/cards/${cards.One.id}"`));
  assert.deepEqual(rowsOf(html), ['Two', 'One']);
  assert.ok(html.includes(`<div id="cards" hx-get="/?current=${cards.One.id}" hx-trigger="every 20s, desk-visible" data-live="20">`));
  assert.ok(!html.includes('/static/refresh.js') && !html.includes('data-l-pull'), 'no pull to reload over a draft');
  assert.ok((await get('/')).includes('<main class="split at-list" '));

  const version = /data-version="([\w-]+)"/.exec(html)[1];
  const poll = (headers) => d.handler.fetch(new Request(`https://desk.example.com/?current=${cards.One.id}&limit=20`, { headers }), d.env, d.ctx);
  const cookie = `desk_session=${jar.desk_session}`;
  assert.equal((await poll({ cookie, 'hx-request': 'true', 'x-desk-version': version })).status, 204);

  d.clock.t += 1000;
  await seedCard(d, { title: 'Three' }, 'other');
  const fresh = await poll({ cookie, 'hx-request': 'true', 'x-desk-version': version });
  const body = await fresh.text();
  assert.deepEqual(rowsOf(body), ['Three', 'Two', 'One']);
  assert.ok(!body.includes('<form') && !body.includes('<textarea'), 'the open card is not sent again');

  // Signed out: the poll must not take the person away from what they typed.
  const signedOut = await poll({ 'hx-request': 'true' });
  assert.equal(signedOut.status, 204);
  assert.equal(signedOut.headers.get('hx-redirect'), null);
});

test('daisyUI is served by the desk and the CSP opens styles to the desk only', async () => {
  const d = await makeDesk();
  const css = await send(d, 'GET', '/static/daisyui.css');
  assert.equal(css.status, 200);
  assert.equal(css.res.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(css.text, DAISYUI_TEXT);
  assert.equal([...css.text.matchAll(/daisyUI 5\.8\.3 - MIT License/g)].length, DAISYUI_NAMES.length, 'every file keeps its header');
  // The desk's themes come right after daisyUI's, so their values win.
  assert.ok(css.text.indexOf(DESK_THEMES) > css.text.indexOf('[data-theme=dark]{color-scheme:dark'));
  assert.ok(css.text.indexOf(DESK_THEMES) < css.text.indexOf('.btn{'));
  const jar = await signIn(d, 'admin');
  const { res, text } = await send(d, 'GET', '/', { jar });
  assert.ok(text.includes('<link rel="stylesheet" href="/static/daisyui.css">'));
  assert.match(res.headers.get('content-security-policy'), /; style-src 'self' 'sha256-[^']+';/);
});

test('a multipart answer with an image keeps it and links the next card', async () => {
  const { d, jar, get, cards } = await desk([['Older', {}], ['Newer', {}]]);
  const form = new FormData();
  form.set('csrf', csrfIn(await get(`/cards/${cards.Newer.id}`)));
  form.set('choice', 'pass');
  form.append('images', new File([png(5, 5)], 'shot.png', { type: 'image/png' }));
  const res = await d.handler.fetch(
    new Request(`${ORIGIN}/cards/${cards.Newer.id}/answer`, {
      method: 'POST',
      headers: { cookie: `desk_session=${jar.desk_session}`, origin: ORIGIN, 'hx-request': 'true' },
      body: form,
    }),
    d.env,
    d.ctx,
  );
  await d.settle();
  // An image belongs to the answer it came with: the whole section is redrawn, with the next card linked.
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('hx-retarget'), '#answers');
  const body = await res.text();
  assert.ok(body.startsWith('<section id="answers">') && body.includes(`<a href="/cards/${cards.Older.id}">Next card</a>`));
  assert.equal((await d.db.prepare('SELECT count(*) AS n FROM answer_images').first()).n, 1);
});

test('search finds words in the title and the text, among the pending cards or all of them', async () => {
  const { d, get, cards } = await desk([
    ['Rename the billing table', { body_md: 'Plain words.' }],
    ['Another card', { body_md: 'It touches **billing** too.' }],
    ['Closed billing card', {}],
    ['Unrelated', { body_md: '100% sure' }],
  ]);
  await d.call('POST', `/api/cards/${cards['Closed billing card'].id}/close`, { token: await d.personToken('admin') });

  const pending = await get('/?q=billing');
  // A title match comes before a text match; the closed card is left out of the pending ones.
  assert.deepEqual(rowsOf(pending), ['Rename the billing table', 'Another card']);
  assert.ok(pending.includes('<h2>Results for “billing”</h2>'));
  assert.ok(pending.includes('<input type="search" name="q" value="billing"'));
  assert.equal(pending.includes('hx-trigger="every 20s'), false, 'a result list does not reload itself');
  assert.deepEqual(rowsOf(await get('/?q=billing&scope=all')), ['Closed billing card', 'Rename the billing table', 'Another card']);
  // % and _ are matched as themselves, not as wildcards.
  assert.deepEqual(rowsOf(await get('/?q=0%25')), ['Unrelated']);
  assert.deepEqual(rowsOf(await get('/?q=_')), []);
  assert.ok((await get('/?q=nothing-like-this')).includes('<p>Nothing matches.</p>'));
});

test('a row reads like a mail: the kind square, who and when, the title, then the text', async () => {
  const { get } = await desk([['A plan', { kind: 'plan_draft', body_md: '# Heading\n\nSee [the doc](https://x.test) and `code`.' }]]);
  const html = await get('/');
  assert.match(html, /<a class="row card mail k-plan_draft" href="\/cards\/[^"]+"><span class="avatar k-plan_draft"><svg class="icon"[^>]*>.*?<\/svg><span class="sr-only">Plan drafts<\/span><\/span><span class="mail-body"><span class="line1"><span class="from">[^<]+<\/span><time class="time" datetime="[^"]+" title="[^"]+">[^<]+<\/time><\/span><span class="title">A plan<\/span><span class="summary">Heading See the doc and code.<\/span>/);
});

test('the note above the inbox says what the filter shows, for every filter, and closes once', async () => {
  const { get } = await desk([['A plan', { kind: 'plan_draft' }]]);
  const html = await get('/?kind=plan_draft');
  assert.match(html, /<div class="kind-hint k-plan_draft" data-hint="plan_draft">.*?<strong>Plan drafts<\/strong> Plans that wait for your yes/);
  assert.ok(html.includes('data-hint-close aria-label="Close this note" hidden>'));
  assert.match(await get('/'), /<div class="kind-hint k-all" data-hint="all">.*?<strong>All kinds<\/strong> Everything that waits for your answer\./);
});

test('the inbox filters count what is left to answer and drop a kind with nothing left', async () => {
  const { get, answer, cards } = await desk([['Plan one', { kind: 'plan_draft' }], ['Plan two', { kind: 'plan_draft' }], ['Rate it', { kind: 'judge_label' }]]);
  const before = await get('/');
  assert.match(before, /class="all" href="\/" aria-current="true" title="All kinds">.*?<span class="label">All kinds<\/span><span class="dot" role="img" aria-label="3 to answer"><\/span><\/a>/);
  assert.match(before, /class="k-plan_draft only-icon"[^>]*title="Plan drafts">.*?<span class="dot" role="img" aria-label="2 to answer"><\/span>/);
  assert.match(before, /class="k-judge_label only-icon"/);
  await answer(cards['Rate it']);
  const after = await get('/');
  assert.doesNotMatch(after, /class="k-judge_label/);
  assert.match(after, /<span class="dot" role="img" aria-label="2 to answer"><\/span><\/a>/);
  // The kind chosen stays offered even with nothing left in it.
  assert.match(await get('/?kind=judge_label'), /class="k-judge_label" href="\/\?kind=judge_label" aria-current="true"/);
});

test('a card sent in part stays in the inbox, first in its group, until every row is decided', async () => {
  const items = [{ id: 'a', label: 'Row A', options: ['yes', 'no'] }, { id: 'b', label: 'Row B', options: ['yes', 'no'] }];
  const { d, jar, get, cards } = await desk([['Rows', { kind: 'plan_draft', options: undefined, items }], ['Newer', { kind: 'plan_draft' }]]);
  const sendRows = async (form) => {
    const csrf = csrfIn(await get(`/cards/${cards.Rows.id}`));
    return send(d, 'POST', `/cards/${cards.Rows.id}/answer`, { jar, hx: true, form: { csrf, version: '1', ...form } });
  };
  assert.deepEqual(rowsOf(await get('/?kind=plan_draft')), ['Newer', 'Rows']);
  assert.equal((await sendRows({ 'item.a': 'yes' })).status, 200);
  d.clock.t += 11 * 60 * 1000;
  const partly = await get('/');
  assert.match(partly, /<span class="tag s-answered">Partly sent · 1 of 2<\/span>Rows/);
  assert.deepEqual(rowsOf(await get('/?kind=plan_draft')), ['Rows', 'Newer']);
  assert.equal((await sendRows({ 'item.a': 'yes', 'item.b': 'no' })).status, 200);
  d.clock.t += 11 * 60 * 1000;
  assert.deepEqual(rowsOf(await get('/?kind=plan_draft')), ['Newer']);
});

test('an answer with only a note, no row chosen, leaves the inbox like a whole answer', async () => {
  const items = [{ id: 'a', label: 'Row A', options: ['yes', 'no'] }, { id: 'b', label: 'Row B', options: ['yes', 'no'] }];
  const { d, jar, get, cards } = await desk([['Rows', { kind: 'plan_draft', options: undefined, items }], ['Newer', { kind: 'plan_draft' }]]);
  const csrf = csrfIn(await get(`/cards/${cards.Rows.id}`));
  const res = await send(d, 'POST', `/cards/${cards.Rows.id}/answer`, { jar, hx: true, form: { csrf, version: '1', note: 'Redo this card' } });
  assert.equal(res.status, 200);
  d.clock.t += 11 * 60 * 1000;
  const page = await get('/');
  assert.doesNotMatch(page, /Partly sent · 0 of 2/);
  assert.deepEqual(rowsOf(await get('/?kind=plan_draft')), ['Newer']);
});

test('Send all moves on to the next card; a section sent alone stays on the card', async () => {
  const items = [{ id: 'a', label: 'Row A', options: ['yes', 'no'] }, { id: 'b', label: 'Row B', options: ['yes', 'no'] }];
  const { d, jar, get, cards } = await desk([['Other', { kind: 'plan_draft' }], ['Rows', { kind: 'plan_draft', options: undefined, items }]]);
  const csrf = csrfIn(await get(`/cards/${cards.Rows.id}`));
  const one = await send(d, 'POST', `/cards/${cards.Rows.id}/answer`, { jar, hx: true, form: { csrf, version: '1', 'item.a': 'yes' } });
  assert.equal(one.res.headers.get('hx-redirect'), null);
  const all = await send(d, 'POST', `/cards/${cards.Rows.id}/answer`, { jar, hx: true, form: { csrf, version: '1', 'item.a': 'yes', 'item.b': 'no', send_all: '1' } });
  assert.equal(all.res.headers.get('hx-redirect'), `/cards/${cards.Other.id}?done=1`);
});
