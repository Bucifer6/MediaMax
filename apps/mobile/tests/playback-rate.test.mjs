// The speed that the video player sends with its progress reports (VideoPlayerScreen.tsx): the server estimates how much
// of a converted film the player has in hand. The web player sends its own: web/test/playbackRate.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stallLog } from '../src/player/stallAbr.ts';

const screen = readFileSync(new URL('../src/player/VideoPlayerScreen.tsx', import.meta.url), 'utf8');
/** The body of `report`. Nothing in it is TypeScript only. */
const body = screen.match(/const report = useCallback\(\n\s*\(.*\) => \{\n([\s\S]*?)\n {4}\},\n/)?.[1];

/** What `report` sends to the server. */
const sends = (rate, { casting = false, offlineUri = null } = {}) => {
  assert.ok(body, 'report');
  const sent = [];
  const around = {
    state: 'playing', skippedTo: undefined, posRef: { current: 60_000 }, sourceReady: { current: true }, castingRef: { current: casting }, vodItemId: 'film', offlineUri,
    downloadsRef: { current: { updateLocalPosition: () => undefined } }, infoRef: { current: { sessionId: 's1' } }, durRef: { current: 7_200_000 },
    stalls: { current: stallLog() }, rateRef: { current: rate }, api: { sessionProgress: async (_id, b) => void sent.push(b) },
  };
  new Function(...Object.keys(around), body)(...Object.values(around));
  return sent;
};

test('a report says how fast the video plays, unless that is the normal speed', () => {
  assert.deepEqual(sends(2).map((b) => b.playbackRate), [2]);
  assert.deepEqual(sends(0.5).map((b) => b.playbackRate), [0.5]);
  assert.deepEqual(sends(1), [{ positionMs: 60_000, durationMs: 7_200_000, state: 'playing', sessionId: 's1', itemId: 'film', stalls: 0, stallMs: 0 }]);
});

test('a Cast device plays at its own speed, and a download plays without the server: nothing is said about it', () => {
  assert.deepEqual(sends(2, { casting: true }).map((b) => 'playbackRate' in b), [false]);
  assert.deepEqual(sends(2, { offlineUri: 'file:///film.mp4' }), []);
});
