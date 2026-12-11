// The song menu's actions (src/player/songActions.ts, shown by src/components/SongMenu.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addToQueueAt, songActions, startsNow, upNextAt } from '../src/player/songActions.ts';

const song = { parentId: 'album1', grandparentId: 'artist1' };
const base = { music: true, downloads: true, downloaded: false };

test('a song row offers play next, queue, playlist, radio, album, artist, download and report', () => {
  assert.deepEqual(songActions(song, base), ['next', 'queue', 'playlist', 'radio', 'album', 'artist', 'download', 'damaged']);
});

test('Now Playing leaves out play next, queue and report (it has its own Report chip)', () => {
  assert.deepEqual(songActions(song, { ...base, playing: true }), ['playlist', 'radio', 'album', 'artist', 'download']);
});

test('no link back to the page the menu is on', () => {
  assert.ok(!songActions(song, { ...base, hereId: 'album1' }).includes('album'));
  assert.ok(!songActions(song, { ...base, hereId: 'artist1' }).includes('artist'));
  assert.ok(!songActions({ parentId: null, grandparentId: null }, base).some((a) => a === 'album' || a === 'artist'));
});

test('downloads: remove when already downloaded, nothing where downloads do not work; radio only on music servers', () => {
  assert.ok(songActions(song, { ...base, downloaded: true }).includes('undownload'));
  assert.ok(!songActions(song, { ...base, downloads: false }).some((a) => a === 'download' || a === 'undownload'));
  assert.ok(!songActions(song, { ...base, music: false }).includes('radio'));
});

const ids = (...x) => x.map((id) => ({ id }));

test('Play next goes right after the song playing, or after the song fading in during a crossfade', () => {
  const q = ids('a', 'b', 'c');
  assert.equal(upNextAt(q, 0, undefined), 1);
  assert.equal(upNextAt(q, 0, 'b'), 2);
  // The fading-in song is not next any more (the queue changed): right after the current one.
  assert.equal(upNextAt(q, 0, 'c'), 1);
});

test('Add to queue goes after the songs added before it, not at the end of a long radio queue', () => {
  const q = ids('now', 'mine1', 'mine2', 'r1', 'r2', 'r3');
  assert.equal(addToQueueAt(q, 0, undefined, new Set(['mine1', 'mine2'])), 3);
  assert.equal(addToQueueAt(q, 0, undefined, new Set()), 1);
  assert.equal(addToQueueAt(ids('now'), 0, undefined, new Set()), 1);
});

test('Play next / Add to queue start the song when nothing would play it', () => {
  const playingMid = { loaded: true, station: false, playing: true, last: false, positionMs: 1000, durationMs: 200000 };
  assert.equal(startsNow(playingMid), false);
  assert.equal(startsNow({ ...playingMid, playing: false }), false, 'paused mid-queue: queued');
  assert.equal(startsNow({ ...playingMid, loaded: false }), true, 'nothing loaded');
  assert.equal(startsNow({ ...playingMid, station: true }), true, 'a live station never ends');
  assert.equal(startsNow({ ...playingMid, playing: false, last: true, positionMs: 199500 }), true, 'the queue ran out');
  assert.equal(startsNow({ ...playingMid, playing: false, last: true, positionMs: 50000 }), false, 'paused on the last song');
});

test('on iOS the playlist sheet opens only once the menu has closed (iOS shows no second sheet before)', () => {
  const src = readFileSync(new URL('../src/components/SongMenu.tsx', import.meta.url), 'utf8');
  assert.match(src, /if \(Platform\.OS === 'ios'\) playlistNext\.current = s;\s*else setPlaylistFor\(s\);/);
  assert.match(src, /onDismiss=\{\(\) => \{[\s\S]{0,120}setPlaylistFor\(s\)/);
  assert.match(readFileSync(new URL('../src/components/OptionSheet.tsx', import.meta.url), 'utf8'), /onDismiss=\{onDismiss\}/);
});
