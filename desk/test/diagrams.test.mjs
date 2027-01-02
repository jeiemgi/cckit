// Diagrams and code in a card: a `flow` block draws steps with a start and an end, a code block keeps
// its own bar and Copy button, and the API warns when a code block holds a diagram drawn with text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagramWarnings, MAX_FLOW_STEPS, renderMarkdown } from '../src/markdown.js';
import { makeDesk } from './helpers.mjs';

const fence = (lang, lines) => ['```' + lang, ...lines, '```'].join('\n');
const drawn = fence('', ['Vault: add the key', '      │', '      ▼', 'Console: generate the token']);

test('a flow block is one component: a bar with the step count, then one daisyUI step per line, the first marked as the start and the last as the end', () => {
  const html = renderMarkdown(fence('flow', ['Vault: **add** the key', '', 'Console: generate the token', 'Vault: value saved']));
  const steps = html.match(/<li class="step step-primary">/g);
  assert.equal(steps.length, 3, 'blank lines are not steps');
  assert.match(html, /^<figure class="flowblock"><figcaption class="codebar"><span>[^<]+<\/span><span>3 [^<]+<\/span><\/figcaption><ol class="steps steps-vertical flow">/);
  assert.match(html, /<li class="step step-primary"><span class="flow-step"><span class="flow-tag">[^<]+<\/span><span>Vault: <strong>add<\/strong> the key/);
  assert.match(html, /<span class="flow-step"><span>Console: generate the token<\/span><\/span>/, 'a middle step has no tag');
  assert.match(html, /<span class="flow-tag">[^<]+<\/span><span>Vault: value saved<\/span><\/span><\/li><\/ol><\/figure>$/);
  const escaped = renderMarkdown(fence('flow', ['<SCRIPT>x</script>']));
  assert.ok(escaped.includes('&lt;SCRIPT&gt;x&lt;/script&gt;'), 'steps are escaped');
  assert.ok(!escaped.toLowerCase().includes('<script'), 'no raw tag in any case');
});

test('a code block keeps its language bar and a daisyUI Copy button', () => {
  const html = renderMarkdown(fence('sh', ['npm test']));
  assert.match(html, /^<div class="codeblock"><div class="codebar"><span>sh<\/span><button type="button" class="copy-code btn btn-ghost btn-xs"/);
});

test('a code block with a diagram drawn with text is warned about; code, flows and pipes are not', () => {
  assert.equal(diagramWarnings(drawn).length, 1);
  assert.match(diagramWarnings(drawn)[0], /^body_md: .*```flow/);
  assert.equal(diagramWarnings(fence('', ['A', '  |', 'B'])).length, 1, 'a line that is only a bar draws an arrow');
  assert.deepEqual(diagramWarnings(fence('sh', ['git log | head -3', 'echo "a -> b"'])), []);
  assert.deepEqual(diagramWarnings(fence('flow', ['A', 'B', 'C'])), []);
  assert.deepEqual(diagramWarnings('Outside a block, → is just text.'), []);
  const long = fence('flow', Array.from({ length: MAX_FLOW_STEPS + 1 }, (_, i) => `Step ${i + 1}`));
  assert.match(diagramWarnings(long)[0], /has 8 steps; keep it to 7 or fewer/);
});

test('creating or editing a card answers warnings for each body that breaks the rule, and saves the card', async () => {
  const d = await makeDesk();
  const token = await d.agentToken('t3');
  const items = [
    { id: 'one', label: 'One', options: ['Yes', 'No'], body_md: drawn },
    { id: 'two', label: 'Two', options: ['Yes', 'No'], body_md: 'Plain text.' },
  ];
  const made = await d.call('POST', '/api/cards', { token, body: { kind: 'plan_draft', title: 'Steps', body_md: drawn, items } });
  assert.equal(made.status, 201);
  const bodies = (w) => (w ?? []).filter((x) => /body_md: /.test(x));
  assert.equal(bodies(made.body.warnings).length, 2);
  assert.match(bodies(made.body.warnings)[0], /^body_md: /);
  assert.match(bodies(made.body.warnings)[1], /^items\[0\]\.body_md: /);

  const clean = await d.call('POST', '/api/cards', { token, body: { kind: 'plan_draft', title: 'Steps', body_md: fence('flow', ['A', 'B']) } });
  assert.equal(clean.status, 201);
  assert.deepEqual(bodies(clean.body.warnings), [], 'no body warning on a clean body');

  const edited = await d.call('PATCH', `/api/cards/${clean.body.id}`, { token, body: { body_md: drawn, note: 'diagram' } });
  assert.equal(edited.status, 200);
  assert.equal(bodies(edited.body.warnings).length, 1);
});
