// Server settings -> Transcoding, the list of entries: the ways of balancing that can be chosen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BALANCING } from '../src/admin/balancing.ts';
import { en } from '../src/i18n/locales/en.ts';
import { es } from '../src/i18n/locales/es.ts';
import { fr } from '../src/i18n/locales/fr.ts';
import { it } from '../src/i18n/locales/it.ts';
import { ro } from '../src/i18n/locales/ro.ts';

test('load balancing: Automatic is offered first, then the ways of before in their order', () => {
  assert.deepEqual(BALANCING, ['automatic', 'priority', 'least-busy', 'proportional']);
});

test('every way of balancing has a name and a hint in each language', () => {
  for (const [code, texts] of Object.entries({ en, es, fr, it, ro })) {
    const missing = BALANCING.flatMap((b) => [`admin.targets.balancing.${b}`, `admin.targets.balancing.${b}.hint`]).filter((key) => !(key in texts));
    assert.deepEqual(missing, [], `${code}: texts missing`);
  }
});
