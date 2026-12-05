// Unit tests for src/player/station.ts (Live TV radio stations in the music player) and src/utils/explicit.ts.
// Run with `npm test` in apps/mobile.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isStation, playStation, setStationPlayer, stationChannelId, stationItem } from '../src/player/station.ts';
import { explicitTitle, isExplicit } from '../src/utils/explicit.ts';

const channel = {
  id: 'ch-1', sourceId: 's', number: 801, name: 'Radio One', logoUrl: '/api/v1/images/logo', categoryId: null, categoryName: 'Radio',
  hasArchive: false, archiveDays: 0, favorite: true, hidden: false, epgChannelId: null, radio: true,
  nowPlaying: { id: 'p', channelId: 'ch-1', title: 'Breakfast Show', start: '2026-01-01T07:00:00Z', end: '2026-01-01T10:00:00Z' },
};

test('a radio station becomes a queue item the music player can start live', () => {
  const it = stationItem(channel);
  assert.equal(it.id, 'livech:ch-1');
  assert.equal(it.type, 'station');
  assert.ok(isStation(it));
  assert.equal(stationChannelId(it), 'ch-1');
  assert.equal(it.title, 'Radio One');
  assert.equal(it.grandparentTitle, 'Breakfast Show', 'what is on air shows where a track shows its artist');
  assert.equal(it.durationMs, null, 'live: no duration');
  assert.equal(it.posterUrl, channel.logoUrl);
  assert.equal(isStation({ type: 'track' }), false);
});

test('playStation hands the station to the registered music player only', () => {
  setStationPlayer(null);
  assert.equal(playStation(channel), false, 'no music player yet: the caller opens the live player instead');
  const got = [];
  setStationPlayer((c) => got.push(c.id));
  assert.equal(playStation(channel), true);
  assert.deepEqual(got, ['ch-1']);
  setStationPlayer(null);
});

test('explicit titles for text-only surfaces (lock screen, CarPlay, Android Auto)', () => {
  assert.equal(explicitTitle('Song', { music: { advisory: 'explicit' } }), 'Song 🅴');
  assert.equal(explicitTitle('Song', { music: { advisory: 'clean' } }), 'Song');
  assert.equal(explicitTitle('Song', {}), 'Song');
  assert.equal(isExplicit(null), false);
});
