// The subtitle text filter as the app runs it (src/player/profanity.ts, synced from shared/src; run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textFilter, textFilterKey } from '../src/player/profanity.ts';
import { cleanCueText } from '../src/player/playerPrefs.ts';

test('swear words masked and word replacements applied before the SDH clean-up', () => {
  const f = textFilter({ profanity: true, replacements: [{ from: 'damn', to: 'darn' }] });
  assert.equal(cleanCueText(f('[MUSIC] Damn, what the fuck?'), { stripSdh: true }), 'Darn, what the f***?');
  assert.equal(f('A classic in Scunthorpe.'), 'A classic in Scunthorpe.');
  assert.equal(textFilter({ profanity: false }), null, 'off: the cues are used as they are');
  assert.equal(textFilterKey(undefined), '');
});
