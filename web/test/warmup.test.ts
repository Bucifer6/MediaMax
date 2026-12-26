// Instant play client helpers (src/player/warmupCore.ts): dwell timer, request builders, metered detection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DwellTimer, buildCastRequest, buildPlaybackRequest, canWarmItem, isMeteredConnection, warmStartMs } from '../src/player/warmupCore.ts';
import { fileFields, newFollow } from '../src/player/fileFollow.ts';

function clock() {
  let now = 0;
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let id = 0;
  return {
    opts: {
      now: () => now,
      setTimer: (fn: () => void, ms: number) => {
        timers.push({ fn, at: now + ms, id: ++id });
        return id;
      },
      clearTimer: (t: unknown) => {
        const i = timers.findIndex((x) => x.id === t);
        if (i >= 0) timers.splice(i, 1);
      },
    },
    advance(ms: number) {
      now += ms;
      for (const t of [...timers].filter((x) => x.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    },
  };
}

test('dwell: fires after 400 ms of hover, not when the pointer leaves earlier', () => {
  const c = clock();
  const fired: string[] = [];
  const d = new DwellTimer((k) => fired.push(k), { ...c.opts, delayMs: 400, repeatMs: 25000 });
  d.enter('a');
  c.advance(300);
  d.leave('a');
  c.advance(500);
  assert.deepEqual(fired, []);
  d.enter('a');
  d.enter('a'); // focus + hover together: one timer
  c.advance(400);
  assert.deepEqual(fired, ['a']);
});

test('dwell: an item is not prepared again within the repeat window', () => {
  const c = clock();
  const fired: string[] = [];
  const d = new DwellTimer((k) => fired.push(k), { ...c.opts, delayMs: 400, repeatMs: 25000 });
  d.trigger('a');
  d.enter('a');
  c.advance(1000);
  assert.deepEqual(fired, ['a']);
  c.advance(25000);
  d.enter('a');
  c.advance(400);
  assert.deepEqual(fired, ['a', 'a']);
  d.markFired('b');
  d.enter('b');
  c.advance(400);
  assert.deepEqual(fired, ['a', 'a'], 'markFired counts as fired');
});

test('the player\'s request: a warm-up asks the same as Play without picked tracks', () => {
  const profile = (b: number | null) => ({ videoCodecs: ['h264'], maxBitrate: b });
  const base = { startMs: 1234.4, burn: false, maxBitrate: 8000, kbps: 30000, profile, comforts: {} };
  const auto = buildPlaybackRequest({ ...base, file: fileFields(newFollow(), 'start'), auto: true });
  assert.deepEqual(auto, { startMs: 1234, tracksFrom: 'none', subtitleStreamIndex: undefined, burnSubtitles: undefined, deviceProfile: { videoCodecs: ['h264'], maxBitrate: null }, subtitleFormats: ['srt', 'vtt', 'ass', 'pgs'], adaptive: true, measuredBandwidth: 30000 });
  const file = { mediaId: 'c', tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: 4 };
  const fixed = buildPlaybackRequest({ ...base, file, auto: false, burn: true });
  assert.equal(fixed.deviceProfile?.maxBitrate, 8000);
  assert.equal(fixed.adaptive, undefined);
  assert.deepEqual([fixed.mediaId, fixed.tracksFrom, fixed.audioStreamIndex, fixed.subtitleShown], ['c', 'c', 2, 4]);
  // The subtitle to burn in is the one shown.
  assert.deepEqual([fixed.subtitleStreamIndex, fixed.burnSubtitles], [4, true]);
  const drawn = buildPlaybackRequest({ ...base, file, auto: false });
  assert.deepEqual([drawn.subtitleStreamIndex, drawn.burnSubtitles], [undefined, undefined]);
});

test('a player that can take another size in the middle of a film says so, whatever its quality; a Cast device never does', () => {
  const base = { startMs: 0, file: fileFields(newFollow(), 'start'), burn: false, maxBitrate: null, kbps: null, profile: () => ({ videoCodecs: ['h264'] }), comforts: {} };
  for (const auto of [true, false]) {
    assert.equal(buildPlaybackRequest({ ...base, auto, midFilmSize: true }).midFilmSize, true);
    assert.ok(!('midFilmSize' in buildPlaybackRequest({ ...base, auto, midFilmSize: false })), 'left out');
  }
  const cast = { ...base, midFilmSize: true, deviceProfile: { videoCodecs: ['h264'] } };
  assert.ok(!('midFilmSize' in buildCastRequest(cast)));
});

test('a player that takes a header with each part says so, in Auto too; a Cast device never does', () => {
  const base = { startMs: 0, file: fileFields(newFollow(), 'start'), burn: false, maxBitrate: null, kbps: null, profile: () => ({ videoCodecs: ['h264'] }), comforts: {}, midFilmSize: false };
  for (const auto of [true, false]) {
    assert.equal(buildPlaybackRequest({ ...base, auto, headerPerPart: true }).headerPerPart, true);
    assert.ok(!('headerPerPart' in buildPlaybackRequest({ ...base, auto, headerPerPart: false })), 'left out');
  }
  const cast = { ...base, headerPerPart: true, deviceProfile: { videoCodecs: ['h264'] } };
  assert.ok(!('headerPerPart' in buildCastRequest(cast)));
});

test('a Cast device gets the same file and tracks', () => {
  const file = { tracksFrom: 'c', audioStreamIndex: 2, subtitleShown: 4 };
  const deviceProfile = { videoCodecs: ['h264'] };
  assert.deepEqual(buildCastRequest({ startMs: 1234.4, file, burn: false, deviceProfile }), { startMs: 1234, ...file, subtitleStreamIndex: undefined, burnSubtitles: undefined, deviceProfile });
  const burned = buildCastRequest({ startMs: 0, file, burn: true, deviceProfile });
  assert.deepEqual([burned.subtitleStreamIndex, burned.burnSubtitles], [4, true]);
});

test('start position and warmable items', () => {
  const ud = (positionMs: number, played = false) => ({ positionMs, played, playCount: 0, favorite: false, lastPlayedAt: null, rating: null }) as any;
  assert.equal(warmStartMs({ durationMs: 100000, userData: ud(50000) }), 50000);
  assert.equal(warmStartMs({ durationMs: 100000, userData: ud(99000) }), 0, 'finished: from the start');
  assert.equal(warmStartMs({ durationMs: 100000, userData: ud(50000, true) }), 50000, 're-watched title with saved position resumes (matches isResumable)');
  assert.equal(canWarmItem({ type: 'movie', media: [{ remote: false }] } as any), true);
  assert.equal(canWarmItem({ type: 'movie', media: [{ remote: true }] } as any), false, 'IPTV / remote files are not warmed');
  assert.equal(canWarmItem({ type: 'album' } as any), false);
  assert.equal(canWarmItem({ type: 'episode' } as any), true, 'media unknown: the server decides');
});

test('metered connections', () => {
  assert.equal(isMeteredConnection(undefined), false);
  assert.equal(isMeteredConnection({ saveData: true }), true);
  assert.equal(isMeteredConnection({ type: 'cellular' }), true);
  assert.equal(isMeteredConnection({ type: 'wifi', effectiveType: '4g' }), false);
  assert.equal(isMeteredConnection({ effectiveType: '2g' }), true);
});
