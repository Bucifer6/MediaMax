// Radio plays plain: no Mix mode, no preset (src/player/radioOptions.ts, radioFailure.ts, crossfadeLabel.ts, topUp.ts).
// Run: npm test in apps/mobile.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/api/client.ts';
import { syncLocale } from '../src/i18n/index.ts';
import { radioRequest, radioStartRequest, radioTopUpRequest } from '../src/player/radioOptions.ts';
import { isNothingMatched } from '../src/player/radioFailure.ts';
import { crossfadeLabel } from '../src/player/crossfadeLabel.ts';
import { effectiveFadeSec } from '../src/player/crossfade.ts';
import { lowOnQueue } from '../src/player/topUp.ts';
import { isEarlySkip, SKIP_FEEDBACK_MS } from '../src/player/skipFeedback.ts';

test('a radio start request is always mode radio, with no preset, whatever the choice or old settings', () => {
  const req = radioStartRequest(radioRequest({ seed: { id: 's1', title: 'Song' }, mood: 'party' }));
  assert.equal(req.mode, 'radio');
  assert.equal('presetId' in req, false);
  assert.equal(req.seedItemId, 's1');
  assert.equal(req.harmonic, true);
  // A request that carried a mix mode or a preset (an old caller) is made plain.
  const old = radioStartRequest({ genres: ['House'], mode: 'mix', presetId: 'p1' });
  assert.equal(old.mode, 'radio');
  assert.equal('presetId' in old, false);
  assert.deepEqual(old.genres, ['House']);
});

test('a radio top-up asks the same plain request, from the resolved anchor, without the seed', () => {
  const resolved = { harmonic: true, curve: 'steady', seedItemId: 'gone', anchorIds: ['a1'], mode: 'mix', presetId: 'p' };
  const r = radioTopUpRequest(resolved, ['x', 'y']);
  assert.equal(r.mode, 'radio');
  assert.equal('presetId' in r, false);
  assert.equal(r.seedItemId, undefined);
  assert.deepEqual(r.anchorIds, ['a1']);
  assert.deepEqual(r.history, ['x', 'y']);
  assert.equal(r.count, 10);
  assert.equal(radioTopUpRequest({}, Array.from({ length: 3000 }, (_, i) => String(i))).history.length, 2000, 'the last 2000 played');
});

test('the queue running low asks for more', () => {
  assert.equal(lowOnQueue(5, 0, 5), true, '4 left of 5');
  assert.equal(lowOnQueue(6, 0, 5), false, '5 left');
  assert.equal(lowOnQueue(10, 9, 5), true, 'the last track is playing');
  assert.equal(lowOnQueue(0, 0, 5), false, 'an empty queue asks for nothing');
});

test('radioFailure still tells "nothing matched" apart without the DJ presets', () => {
  assert.equal(isNothingMatched(new Error('No music matches those filters')), true);
  assert.equal(isNothingMatched(new Error('Seed item not found')), false);
  assert.equal(isNothingMatched('No music matches'), false);
  assert.equal(isNothingMatched(new ApiError(400, 'bad_request', 'No music matches those filters')), true);
});

test('the playback settings crossfade row reads the server\'s 0 as 5 s until a value is picked on this phone', () => {
  syncLocale('en');
  const label = (pref, chosen) => crossfadeLabel(effectiveFadeSec(pref, chosen));
  assert.equal(label(undefined, false), crossfadeLabel(5));
  assert.equal(label(0, false), 'Crossfade · 5 s');
  assert.equal(label(0, true), 'Crossfade · off (gapless)');
  assert.equal(label(0, true), crossfadeLabel(0));
  assert.equal(label(99, true), crossfadeLabel(12), 'clamped like playback');
  const pb = readFileSync(new URL('../app/settings/playback.tsx', import.meta.url), 'utf8');
  assert.match(pb, /value=\{crossfadeLabel\(fadeSec\)\}/);
  assert.match(pb, /selected: n === fadeSec/);
});

test('the Mix and Automix settings are gone from the app', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const pb = src('app/settings/playback.tsx');
  assert.doesNotMatch(pb, /automixStyle|advancedDj|MIX_STYLES|p\.automix\b|AUTOMIX_DEFAULT/);
  const music = src('src/state/music.tsx');
  assert.doesNotMatch(music, /playAsMix|mixSession|endless|djOrder/i);
  assert.doesNotMatch(music, /mode: stRef/);
});

test('a top-up sends the last 2000 played ids in order and carries energyPct and the anchor', () => {
  const played = Array.from({ length: 2500 }, (_, i) => `t${i}`);
  const r = radioTopUpRequest({ harmonic: true, curve: 'steady', energyPct: 0.2, anchorIds: ['a1', 'a2'] }, played);
  assert.equal(r.energyPct, 0.2);
  assert.deepEqual(r.anchorIds, ['a1', 'a2']);
  assert.equal(r.history.length, 2000);
  assert.deepEqual(r.history, played.slice(500));
});

test('isEarlySkip: under 30 s in and not within 3 s of the end', () => {
  assert.equal(SKIP_FEEDBACK_MS, 30000);
  assert.equal(isEarlySkip(5000, 200000), true);
  assert.equal(isEarlySkip(31000, 200000), false);
  assert.equal(isEarlySkip(30000, 200000), false, 'exactly 30 s is not early');
  assert.equal(isEarlySkip(198000, 200000), false, 'within 3 s of the end');
  assert.equal(isEarlySkip(20000, 22000), false, 'a short track nearly over');
  assert.equal(isEarlySkip(5000, 0), true, 'unknown duration: only the 30 s rule');
  assert.equal(isEarlySkip(5000, undefined), true);
  assert.equal(isEarlySkip(40000, 0), false);
});
