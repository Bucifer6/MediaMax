import { test } from 'node:test';
import assert from 'node:assert/strict';
import { axisEvery, barFractions, dayDate, formatMinutes, importResultsCsv, matchRatio, parseImportPhase, percentOf } from '../src/admin/insights.ts';

test('formatMinutes: minutes, then hours with one decimal under 10 h', () => {
  assert.equal(formatMinutes(0), '0 min');
  assert.equal(formatMinutes(0.4), '0 min');
  assert.equal(formatMinutes(45), '45 min');
  assert.equal(formatMinutes(60), '1 h');
  assert.equal(formatMinutes(150), '2.5 h');
  assert.equal(formatMinutes(720), '12 h');
});

test('axisEvery spaces day labels by range', () => {
  assert.equal(axisEvery(7), 1);
  assert.equal(axisEvery(30), 5);
  assert.equal(axisEvery(90), 15);
  assert.equal(axisEvery(365), 60);
});

test('percentOf and barFractions cope with zero totals', () => {
  assert.equal(percentOf(1, 4), 25);
  assert.equal(percentOf(3, 0), 0);
  assert.deepEqual(barFractions([0, 5, 10]), [0, 0.5, 1]);
  assert.deepEqual(barFractions([0, 0]), [0, 0]);
  assert.deepEqual(barFractions([]), []);
});

test('dayDate reads a bare day at noon', () => {
  const d = dayDate('2026-03-04');
  assert.equal(d.getDate(), 4);
  assert.equal(d.getHours(), 12);
});

test('matchRatio: dash, quick total, matched of total', () => {
  assert.equal(matchRatio({ total: 0, matched: 0 }, false), '—');
  assert.equal(matchRatio({ total: 12, matched: 0 }, true), '12');
  assert.equal(matchRatio({ total: 12, matched: 10 }, false), '10 / 12');
});

test('importResultsCsv quotes and guards against formulas', () => {
  const csv = importResultsCsv([
    { username: '=cmd', displayName: 'A, B', status: 'created', setPasswordUrl: 'http://x/y', setPasswordExpiresAt: null, watched: 1, resume: 2, favorites: 3, playlists: 0, history: 4, unmatched: 5, message: 'say "hi"' },
  ]);
  const [head, row] = csv.split('\r\n');
  assert.ok(head.startsWith('username,display_name,status'));
  assert.equal(row, `'=cmd,"A, B",created,http://x/y,,1,2,3,0,4,5,"say ""hi"""`);
});

test('parseImportPhase maps server phases to message keys', () => {
  assert.deepEqual(parseImportPhase('Finished'), { key: 'finished', vars: {} });
  assert.deepEqual(parseImportPhase('Importing users (2 of 5, last: bob)'), { key: 'importingUsersLast', vars: { n: '2', total: '5', name: 'bob' } });
  assert.deepEqual(parseImportPhase('Reading Plex library Movies (1 of 3)'), { key: 'readingPlexLibrary', vars: { name: 'Movies', n: '1', total: '3' } });
  assert.deepEqual(parseImportPhase('Reading movie metadata from Emby'), { key: 'readingMovieMetadata', vars: { server: 'Emby' } });
  assert.deepEqual(parseImportPhase('Reading Jellyfin'), { key: 'reading', vars: { source: 'Jellyfin' } });
  assert.equal(parseImportPhase('Something new'), null);
});
