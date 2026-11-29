// Android TV "Play Next" entries from Home's Continue watching / Next up rows (src/player/watchNextEntries.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchNextEntries } from '../src/player/watchNextEntries.ts';

const ep = { id: 'e1', type: 'episode', title: 'Pilot', grandparentTitle: 'The Show', parentIndex: 1, index: 1, thumbUrl: '/api/v1/images/t1', durationMs: 1000, userData: { positionMs: 400, lastPlayedAt: '2026-01-01T00:00:00Z' } };
const mv = { id: 'm1', type: 'movie', title: 'Film', backdropUrl: '/api/v1/images/b1', durationMs: 2000, userData: { positionMs: 0 } };
const track = { id: 't', type: 'track', title: 'Song', userData: {} };

test('continue + next up become Play Next entries with deep links; duplicates and non-video skipped', () => {
  const rows = [{ type: 'continue', items: [ep, track] }, { type: 'nextup', items: [mv, ep] }, { type: 'recent', items: [mv] }];
  const out = watchNextEntries(rows, 'https://srv', 'kinora', 5);
  assert.deepEqual(out.map((e) => [e.itemId, e.kind]), [['e1', 'continue'], ['m1', 'next']]);
  assert.equal(out[0].title, 'The Show');
  assert.equal(out[0].episodeTitle, 'Pilot');
  assert.equal(out[0].posterUri, 'https://srv/api/v1/images/t1');
  assert.equal(out[0].deepLink, 'kinora://player/e1');
  assert.equal(out[0].lastWatched, Date.parse('2026-01-01T00:00:00Z'));
  assert.equal(out[1].lastWatched, 5);
  const abs = watchNextEntries([{ type: 'nextup', items: [{ ...mv, backdropUrl: 'https://cdn/x.jpg' }] }], 'https://srv', 'kinora');
  assert.equal(abs[0].posterUri, 'https://cdn/x.jpg');
});
