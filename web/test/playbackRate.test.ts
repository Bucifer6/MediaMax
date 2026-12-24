// The speed that the video player sends with its progress reports (src/player/VideoPlayer.tsx): the server estimates how
// much of a converted film the player has in hand. The app sends its own: apps/mobile/tests/playback-rate.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const player = readFileSync(new URL('../src/player/VideoPlayer.tsx', import.meta.url), 'utf8');
/** The body of `const <name> = useCallback((…) => {…}`. Nothing in it is TypeScript only. */
const body = (name: string) => {
  const m = player.match(new RegExp(`const ${name} = useCallback\\(\\(.*\\) => \\{\\n([\\s\\S]*?)\\n  \\}, \\[`));
  assert.ok(m, name);
  return m[1];
};

/** What `report` sends. `video`: the element, or null when there is none. */
const sends = (video: { playbackRate: number } | null, casting = false, state = 'playing') => {
  const sent: Record<string, unknown>[] = [];
  const around = {
    state, keepalive: false, skippedTo: undefined, sessionRef: { current: 's1' }, attached: { current: true }, endedEarly: { current: false }, durationMs: 7_200_000,
    currentMs: () => 60_000, itemId: 'film', subtitleIndexRef: { current: null }, castingRef: { current: casting }, videoRef: { current: video },
    api: { playback: { progress: async (_id: string, b: Record<string, unknown>) => void sent.push(b) } },
  };
  new Function(...Object.keys(around), body('report'))(...Object.values(around));
  assert.equal(sent.length, 1);
  return sent[0];
};

test('a report says how fast the video plays, unless that is the normal speed', () => {
  assert.equal(sends({ playbackRate: 2 }).playbackRate, 2);
  assert.equal(sends({ playbackRate: 0.5 }, false, 'paused').playbackRate, 0.5);
  assert.equal(sends({ playbackRate: 1.03 }).playbackRate, 1.03, 'watching together: what it really plays at, not the speed that was chosen');
  assert.deepEqual(sends({ playbackRate: 1 }), { positionMs: 60_000, durationMs: 7_200_000, state: 'playing', sessionId: 's1', itemId: 'film', subtitleIndex: null });
  assert.ok(!('playbackRate' in sends(null, false, 'stopped')), 'no video element any more');
});

test('a Cast device plays at its own speed: nothing is said about it', () => {
  assert.ok(!('playbackRate' in sends({ playbackRate: 2 }, true)));
  assert.doesNotMatch(body('reportCast'), /playbackRate/);
});
