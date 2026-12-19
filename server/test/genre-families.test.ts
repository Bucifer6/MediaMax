import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyOf, familiesOf } from '../src/services/music/genres.js';

const cases: [string, string | null][] = [
  ['Rock', 'Rock'], ['australian indie rock', 'Rock'], ['mexican rock', 'Rock'], ['soft rock', 'Rock'],
  ['punk rock', 'Punk'], ['pop rock', 'Pop'], ['turkish pop', 'Pop'], ['chicago house', 'Electronic'],
  ['uk drill', 'Hip Hop'], ['german hip hop', 'Hip Hop'], ['rap francais', 'Hip Hop'], ['Rap/Hip-Hop', 'Hip Hop'],
  ['smooth jazz', 'Jazz'], ['chicago soul', 'R&B & Soul'], ['reggaeton', 'Latin'], ['Rocksteady', 'Reggae'],
  ['manele', 'World'], ['muzica populara romaneasca', 'World'],
  ['Death By Plane Crash', null], ['_clean', null], ['Songs', null], ['Trapped', null], ['', null],
];
for (const [tag, fam] of cases) test(`familyOf(${JSON.stringify(tag)})`, () => assert.equal(familyOf(tag), fam));
test('familiesOf splits a combined tag', () => assert.deepEqual(familiesOf('Rock, Hip-Hop/Rap'), ['Rock', 'Hip Hop']));
