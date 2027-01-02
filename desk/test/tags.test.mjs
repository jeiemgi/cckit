// Tags are free, within rules (the maintainer, 2026-12-31): a tag names the part of the product a card
// is about. The server leaves out an agent's tag that breaks a rule and says so, keeps a new one and
// says so, refuses a person's, and offers each desk's suggested tags to people and agents.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deskSpelling, tagProblem, tidyTag } from '../src/tag-rules.js';
import { makeDesk } from './helpers.mjs';
import { signIn } from './session-helpers.mjs';

test('a tag is one to three words that name an area, not a number, a date or an id', () => {
  for (const ok of ['API', 'Console', 'Operator', 'Operador v2', 'Design system', 'R&D', 'CI/CD', 'Mesa', 'Diseño']) assert.equal(tagProblem(ok), null, ok);
  assert.equal(tagProblem('x'), 'short');
  assert.equal(tagProblem('a'.repeat(25)), 'long');
  assert.equal(tagProblem('#6903'), 'start');
  assert.equal(tagProblem('urgent!'), 'chars');
  assert.equal(tagProblem('one two three four'), 'words');
  assert.equal(tagProblem('6903'), 'number');
  assert.equal(tagProblem('Release 2026-12'), 'date');
  assert.equal(tagProblem('run 3f9a2c7e'), 'id');
  assert.equal(tidyTag('  Design   system '), 'Design system');
  assert.equal(deskSpelling('api', ['API', 'Console']), 'API');
  assert.equal(deskSpelling('Portal', ['API']), 'Portal');
});

async function desk() {
  const d = await makeDesk();
  const token = await d.agentToken('bot');
  const create = (body) => d.call('POST', '/api/cards', { token, body: { kind: 'plan_draft', title: 'T', options: ['Yes', 'No'], ...body } });
  const jar = await signIn(d, 'superadmin');
  const app = async (method, path, body) => {
    const res = await d.handler.fetch(new Request(`https://desk.example.com${path}`, { method, headers: { cookie: `desk_session=${jar.desk_session}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), d.env, d.ctx);
    return { status: res.status, body: await res.json() };
  };
  return { d, token, create, app };
}

test('an agent\'s card is never refused over a tag: a broken one is left out, a new one is kept, both are said', async () => {
  const { create } = await desk();
  const first = (await create({ tags: ['API', '#6903', '2026-12-31'] })).body;
  assert.deepEqual(first.tags, ['API']);
  assert.equal(first.warnings.filter((w) => /left out/.test(w)).length, 2);
  assert.ok(first.warnings.some((w) => /"API" is new on this desk/.test(w)));
  const second = (await create({ tags: ['api', 'Console'] })).body;
  assert.deepEqual(second.tags, ['API', 'Console'], 'a tag the desk has takes the desk\'s spelling');
  assert.ok(!second.warnings.some((w) => /"API"/.test(w)), 'a tag in use is not new');
  assert.ok(second.warnings.some((w) => /"Console" is new.*Reuse one of these when it fits: API/.test(w)));
});

test('the author, the agent and the kind of card are not tags', async () => {
  const { create } = await desk();
  const card = (await create({ author: 'Claude Code', tags: ['Claude Code', 'bot', 'plan_draft', 'Operator'] })).body;
  assert.deepEqual(card.tags, ['Operator']);
  assert.equal(card.warnings.filter((w) => /which the card shows already/.test(w)).length, 2);
  assert.ok(card.warnings.some((w) => /"plan_draft" was left out/.test(w)));
});

test('a person\'s tag that breaks a rule is refused, and one the desk has takes its spelling', async () => {
  const { create, app } = await desk();
  const card = (await create({ tags: ['Operator'] })).body;
  const bad = await app('PUT', `/app/api/cards/${card.id}/tags`, { tags: ['2026-12-31'] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /holds a date|no letters/);
  const ok = await app('PUT', `/app/api/cards/${card.id}/tags`, { tags: ['operator', 'Portal'] });
  assert.deepEqual(ok.body.tags, ['Operator', 'Portal']);
});

test('each desk keeps suggested tags: a person sets them, the app and agents read them', async () => {
  const { d, token, create, app } = await desk();
  assert.deepEqual((await app('GET', '/app/api/me')).body.tag_suggestions, []);
  d.env.DESK_TAG_SUGGESTIONS = 'API, Console, Operator';
  assert.deepEqual((await app('GET', '/app/api/me')).body.tag_suggestions, ['API', 'Console', 'Operator'], 'the deployment\'s list until a person saves one');
  assert.equal((await app('PUT', '/app/api/tag-suggestions', { tags: ['#1'] })).status, 400);
  const saved = await app('PUT', '/app/api/tag-suggestions', { tags: ['API', 'api', 'Portal'] });
  assert.deepEqual(saved.body.tag_suggestions, ['API', 'Portal']);
  assert.deepEqual((await app('GET', '/app/api/me')).body.tag_suggestions, ['API', 'Portal']);
  const card = (await create({ tags: ['portal'] })).body;
  assert.deepEqual(card.tags, ['Portal'], 'a suggested tag is known: its spelling, no warning');
  assert.deepEqual(card.warnings.filter((w) => /^tags:/.test(w)), []);
  const guide = await d.call('GET', '/api/tags', { token });
  assert.equal(guide.status, 200);
  assert.deepEqual(guide.body.suggested, ['API', 'Portal']);
  assert.deepEqual(guide.body.used, [{ tag: 'Portal', cards: 1 }]);
  assert.ok(guide.body.rules.length >= 3);
});

test('agents are told the rules, and the app filters by no tag, any tag and tags combined', () => {
  const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.match(src('src/guide.js'), /codemode\.tags_list\(\)/);
  assert.doesNotMatch(src('src/guide.js'), /such as the project or the agent's name/);
  assert.match(src('src/mcp.js'), /name: 'tags_list'/);
  const app = src('app/src/App.svelte');
  assert.match(app, /filter === 'none'\) return all\.filter\(\(c\) => !tagsOf\(c\)\.length\)/);
  assert.match(app, /filter === 'any'\) return all\.filter\(\(c\) => tagsOf\(c\)\.length\)/);
  assert.match(app, /picks\.every\(\(k\) => tagsOf\(c\)\.some\(\(t\) => tagKey\(t\) === k\)\)/);
  assert.match(src('app/src/Tags.svelte'), /tagProblem\(fresh\)/);
});
