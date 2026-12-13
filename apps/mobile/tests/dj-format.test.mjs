// DJ booth figures and the saved mix's name follow the interface language, not the device's (src/player/djFormat.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLocale } from '../src/i18n/index.ts';
import { djBpm, djDecimal, djMixPlaylistName } from '../src/player/djFormat.ts';

test('one decimal place, signed gains and percentages', () => {
  syncLocale('en');
  assert.equal(djDecimal(124.46), '124.5');
  assert.equal(djDecimal(128), '128.0');
  assert.equal(djDecimal(2, { signed: true }), '+2.0');
  assert.equal(djDecimal(-1.24, { signed: true }), '-1.2');
  assert.equal(djDecimal(0.012, { percent: true, signed: true }), '+1.2%');
  assert.equal(djBpm(124.46), '124.5 BPM');
  assert.equal(djBpm(1.5, true), '+1.5 BPM');
  syncLocale('fr');
  assert.equal(djDecimal(124.46), '124,5');
  assert.match(djDecimal(0.012, { percent: true, signed: true }), /^\+1,2\s%$/u);
  syncLocale('en');
});

test('the saved mix is named in the interface language', () => {
  const d = new Date(2026, 11, 13, 21, 41);
  syncLocale('en');
  assert.match(djMixPlaylistName(d), /^DJ mix · Dec 13, 2026 /);
  syncLocale('fr');
  assert.match(djMixPlaylistName(d), /^Mix DJ · 13 déc\. 2026 /);
  syncLocale('en');
});
