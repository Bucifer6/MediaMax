// What the video player does when playback goes wrong (src/player/failurePolicy.ts): reconnect a stream that had been
// playing within the budget, re-encode a live channel this device can't take as sent (once), otherwise a steady error.
// A failed play request (tuner busy, no signal…) is never retried or re-encoded on its own. A film goes on with another
// file (or the same one converted) when its file is the trouble. Run: npm test in apps/mobile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureAction } from '../src/player/failurePolicy.ts';
import { reconnectBudget } from '../src/player/reconnect.ts';

const base = { played: false, copyPlayed: false, liveNow: true, offline: false, casting: false, reencoded: false, streamFailed: false, canPlayOther: false };
/** A film: `played` is about the file, in any load of this film. */
const film = { ...base, liveNow: false };
const budget = (n) => () => n-- > 0;
const never = () => assert.fail('take() is only called when a reconnect would be the answer');

test('a failed play request fails at once: no retry, no re-encode (another tuner or encoder slot)', () => {
  for (const played of [false, true]) for (const liveNow of [false, true]) {
    assert.equal(failureAction({ ...base, source: 'request', played, liveNow, take: never }), 'fail');
  }
});

test('a live channel that errors before any picture: once more re-encoded, then a steady error', () => {
  assert.equal(failureAction({ ...base, source: 'player', take: never }), 'reencode');
  assert.equal(failureAction({ ...base, source: 'player', reencoded: true, take: never }), 'fail');
});

test('a live channel with no picture after 20 s: re-encoded once; after that, keep waiting (no error of its own)', () => {
  assert.equal(failureAction({ ...base, source: 'noPicture', take: never }), 'reencode');
  assert.equal(failureAction({ ...base, source: 'noPicture', reencoded: true, take: never }), 'wait');
  assert.equal(failureAction({ ...base, source: 'noPicture', played: true, take: never }), 'wait', 'it played: a pause, not a decode problem');
  assert.equal(failureAction({ ...base, source: 'noPicture', casting: true, take: never }), 'wait');
  assert.equal(failureAction({ ...base, source: 'noPicture', liveNow: false, take: never }), 'wait', 'catch-up and VOD');
});

test('a stream that had been playing reconnects within the budget (5 per 10 minutes), then fails', () => {
  let now = 0;
  const rb = reconnectBudget(5, 600_000, () => (now += 1000));
  const take = () => rb.take();
  for (let i = 0; i < 5; i++) {
    assert.equal(failureAction({ ...base, source: i % 2 ? 'stall' : 'player', played: true, take }), 'reconnect', `reconnect ${i + 1}`);
  }
  assert.equal(failureAction({ ...base, source: 'player', played: true, take }), 'fail', 'budget spent: a steady error, not a re-encode');
  assert.equal(failureAction({ ...base, source: 'stall', played: true, take }), 'fail');
  rb.reset();
  assert.equal(failureAction({ ...base, source: 'player', played: true, take }), 'reconnect', 'Retry resets the budget');
});

test('catch-up and VOD never re-encode on their own', () => {
  assert.equal(failureAction({ ...base, liveNow: false, source: 'player', take: never }), 'fail');
  assert.equal(failureAction({ ...base, liveNow: false, source: 'player', played: true, take: budget(1) }), 'reconnect');
  assert.equal(failureAction({ ...base, liveNow: false, source: 'stall', played: true, take: budget(0) }), 'fail');
});

test('a downloaded file or a Chromecast never reconnects or re-encodes', () => {
  assert.equal(failureAction({ ...base, liveNow: false, offline: true, source: 'player', played: true, take: never }), 'fail');
  assert.equal(failureAction({ ...base, casting: true, source: 'player', played: true, take: never }), 'fail');
  assert.equal(failureAction({ ...base, casting: true, source: 'player', take: never }), 'fail');
});

test('a reconnect of a channel whose copy already played here: the network, never "needs the re-encode"', () => {
  // A dropout on a played copy reconnects (a new load); that load errors, or shows no picture in 20 s, before its first
  // frame. The copy decodes on this device, so: another reconnect from the budget, then a steady error.
  for (const source of ['player', 'noPicture']) {
    assert.equal(failureAction({ ...base, source, copyPlayed: true, take: budget(1) }), 'reconnect', source);
    assert.equal(failureAction({ ...base, source, copyPlayed: true, take: budget(0) }), 'fail', `${source}: budget spent`);
    assert.equal(failureAction({ ...base, source, copyPlayed: false, take: never }), 'reencode', `${source}: never played here`);
  }
  assert.equal(failureAction({ ...base, source: 'noPicture', copyPlayed: true, played: true, take: never }), 'wait', 'it played: a pause');
  assert.equal(failureAction({ ...base, source: 'noPicture', copyPlayed: true, casting: true, take: never }), 'wait');
  assert.equal(failureAction({ ...base, source: 'request', copyPlayed: true, take: never }), 'fail', 'a failed play request still fails at once');
});

test('a film whose file shows nothing: another file or a conversion next, without using up a reconnect', () => {
  assert.equal(failureAction({ ...film, source: 'player', canPlayOther: true, take: never }), 'otherFile');
  assert.equal(failureAction({ ...film, source: 'player', canPlayOther: false, take: never }), 'fail', 'nothing left to try');
});

test('a film whose file has been shown: the network, unless that file is gone', () => {
  const shown = { ...film, played: true, canPlayOther: true };
  for (const source of ['player', 'stall']) {
    assert.equal(failureAction({ ...shown, source, take: budget(1) }), 'reconnect', source);
    assert.equal(failureAction({ ...shown, source, take: budget(0) }), 'fail', `${source}: budget spent`);
    assert.equal(failureAction({ ...shown, source, gone: true, take: never }), 'otherFile', `${source}: gone`);
  }
});

test('a film\'s play request: only stream_failed is about the file', () => {
  const request = (o) => failureAction({ ...film, source: 'request', canPlayOther: true, take: never, ...o });
  assert.equal(request({ streamFailed: true }), 'otherFile');
  assert.equal(request({ streamFailed: true, canPlayOther: false }), 'fail');
  assert.equal(request({ streamFailed: true, played: true }), 'fail', 'it has been shown and no other file is left');
  assert.equal(request({ streamFailed: true, played: true, mainLeft: true }), 'otherFile', 'the copy that played is gone, the main file isn\'t');
  for (const played of [false, true]) for (const mainLeft of [false, true]) assert.equal(request({ played, mainLeft }), 'fail', 'busy, forbidden, no network');
});

test('a Chromecast, a downloaded file and live TV never take another file', () => {
  for (const o of [{ casting: true }, { offline: true }]) {
    assert.equal(failureAction({ ...film, ...o, source: 'player', canPlayOther: true, take: never }), 'fail');
    assert.equal(failureAction({ ...film, ...o, source: 'request', streamFailed: true, canPlayOther: true, take: never }), 'fail');
  }
  assert.equal(failureAction({ ...base, source: 'request', streamFailed: true, canPlayOther: true, take: never }), 'fail');
  assert.equal(failureAction({ ...base, source: 'player', canPlayOther: true, take: never }), 'reencode');
});
