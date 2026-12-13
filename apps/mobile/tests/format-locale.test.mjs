// Ratings, percentages and episode codes follow the interface language (src/utils/format.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLocale } from '../src/i18n/index.ts';
import { episodeLabel, formatPercent, formatRating } from '../src/utils/format.ts';

const episode = { type: 'episode', parentIndex: 2, index: 5, title: 'Pilot' };

test('ratings keep one decimal with the language’s separator', () => {
  syncLocale('en');
  assert.equal(formatRating(7.46), '7.5');
  assert.equal(formatRating(8), '8.0');
  syncLocale('fr');
  assert.equal(formatRating(7.46), '7,5');
  syncLocale('ro');
  assert.equal(formatRating(6.04), '6,0');
  syncLocale('en');
});

test('percentages are whole and localised', () => {
  syncLocale('en');
  assert.equal(formatPercent(0.456), '46%');
  syncLocale('fr');
  assert.match(formatPercent(0.456), /^46\s%$/u);
  syncLocale('en');
});

test('episode codes use the translated pattern', () => {
  syncLocale('en');
  assert.equal(episodeLabel(episode), 'S2 E5');
  syncLocale('es');
  assert.equal(episodeLabel(episode), 'T2 E5');
  syncLocale('fr');
  assert.equal(episodeLabel(episode), 'S2 É5');
  syncLocale('en');
  assert.equal(episodeLabel({ type: 'movie', index: 1 }), null);
  assert.equal(episodeLabel({ type: 'episode', index: 3 }), 'S? E3');
});
