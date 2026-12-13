// The Discover person page's filmography rows and facts line (src/utils/person.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncLocale } from '../src/i18n/index.ts';
import { creditRows, longDate, personFacts } from '../src/utils/person.ts';

test('credits come cols to a row under their section heading; empty sections are left out', () => {
  const rows = creditRows(
    [
      { key: 'cast', title: 'Appearances', credits: [1, 2, 3, 4, 5, 6, 7] },
      { key: 'crew', title: 'Crew', credits: [] },
    ],
    3,
  );
  assert.deepEqual(
    rows.map((r) => (r.kind === 'heading' ? r.title : r.cards)),
    ['Appearances', [1, 2, 3], [4, 5, 6], [7]],
  );
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
});

test('a bad column count still gives one card per row', () => {
  const rows = creditRows([{ key: 'cast', title: 'A', credits: ['x', 'y'] }], 0);
  assert.deepEqual(rows.filter((r) => r.kind === 'cards').map((r) => r.cards), [['x'], ['y']]);
});

test('dates are written out in the interface language, on the day TMDB gives', () => {
  syncLocale('en');
  assert.equal(longDate('1948-12-21'), 'December 21, 1948');
  syncLocale('ro');
  assert.equal(longDate('1948-12-21'), '21 decembrie 1948');
  assert.equal(longDate('not a date'), 'not a date');
  syncLocale('en');
});

test('facts say born (and where) and died in words, not raw ISO dates', () => {
  syncLocale('en');
  assert.deepEqual(personFacts({ knownFor: 'Acting', birthday: '1948-12-21', placeOfBirth: 'Knoxville, Tennessee, USA', deathday: null }), [
    'Acting',
    'Born December 21, 1948 in Knoxville, Tennessee, USA',
  ]);
  assert.deepEqual(personFacts({ knownFor: null, birthday: '1930-05-31', placeOfBirth: null, deathday: '2020-01-01' }), ['Born May 31, 1930', 'Died January 1, 2020']);
  assert.deepEqual(personFacts({ knownFor: null, birthday: null, placeOfBirth: 'Paris', deathday: null }), []);
});
