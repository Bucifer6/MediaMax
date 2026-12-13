import test from 'node:test';
import assert from 'node:assert/strict';
import { mark, markedParts } from '../src/utils/richText.ts';
import { createTranslator } from '../src/i18n/core.ts';

test('markedParts splits a sentence around its marks, in the order the translation puts them', () => {
  const tr = createTranslator('ro', { k: 'Accesează {url} sau alege {menu}, apoi introdu:' });
  assert.deepEqual(markedParts(tr('k', { url: mark(0), menu: mark(1) })), ['Accesează ', 0, ' sau alege ', 1, ', apoi introdu:']);
  const swapped = createTranslator('xx', { k: '{menu} first, then {url}' });
  assert.deepEqual(markedParts(swapped('k', { url: mark(0), menu: mark(1) })), [1, ' first, then ', 0]);
});

test('markedParts leaves unmarked text whole', () => {
  assert.deepEqual(markedParts('No marks here — “quoted” ș ț 😀'), ['No marks here — “quoted” ș ț 😀']);
  assert.deepEqual(markedParts(''), []);
  assert.deepEqual(markedParts(`${mark(0)}${mark(1)}`), [0, 1]);
});
