// A comment on selected text: the person selects part of a card's text, writes a comment, and it joins the
// note that goes with the answer, quoting the text it is about.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { withComment } from '../app/src/lib/text.js';

const read = (name) => readFileSync(new URL(`../app/src/${name}`, import.meta.url), 'utf8');

test('a comment is added to the note as a Markdown quote of the selected text', () => {
  assert.equal(withComment('', 'el total del carrito', 'Falta el IVA'), '> «el total del carrito»\nFalta el IVA');
  assert.equal(withComment(undefined, 'a', 'b'), '> «a»\nb');
  assert.equal(withComment('Ya lo vi.\n', 'a', 'b'), 'Ya lo vi.\n\n> «a»\nb', 'what the note already said stays first');
});

test('the card text offers the comment, and the comment goes to the note that is sent', () => {
  const card = read('Card.svelte');
  assert.equal(card.match(/<SelectComment /g).length, 3, 'the card text, its one-line form in the header, and each question text');
  assert.match(card, /setDraft\(card, it\.id, \{ note: withComment\(/, 'a question keeps the comment in its own note');
  assert.match(card, /setCardNote\(card, withComment\(/, 'the text of a card with several questions uses the card note');
  assert.match(card, /enabled=\{card\.status === 'open'\}/, 'a closed card takes no comments');
});

test('the offer keeps the selection, and an empty comment goes to the field instead of a disabled button', () => {
  const part = read('SelectComment.svelte');
  assert.match(part, /onmousedown=\{\(e\) => e\.preventDefault\(\)\}/);
  assert.match(part, /if \(!comment\) \{ preview = false; tick\(\)\.then\(\(\) => field\?\.focus\(\)\); return; \}/, 'also from the formatted view, which gives the field back first');
  assert.doesNotMatch(part, /disabled=/);
  assert.match(part, /selectionchange/);
});
