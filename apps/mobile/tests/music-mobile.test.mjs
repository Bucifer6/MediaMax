import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentDownloadUri, validAudioFile, localLoadState, LOCAL_LOAD_TIMEOUT_MS } from '../src/state/localAudio.ts';
import { djClock, djJoin, fitDjJoin, transitionPoints, fxGains } from '../src/player/automix.ts';

test('a saved song follows Documents after an upgrade, keeping its server and profile', () => {
  const documents = 'file:///new/Documents/';
  const song = { serverId: 's', userId: 'u', id: 'song-1', fileUri: 'file:///old/Documents/downloads/s/u/song-1.m4a' };
  const uri = currentDownloadUri(song, documents);
  assert.equal(uri, documents + 'downloads/s/u/song-1.m4a');
  assert.equal(currentDownloadUri({ ...song, fileUri: uri }, documents), uri);
  for (const mismatch of [{ userId: 'other' }, { serverId: 'other' }, { id: 'different' }]) {
    assert.equal(currentDownloadUri({ ...song, ...mismatch }, documents), null);
  }
  const legacy = { ...song, fileUri: 'file:///old/Documents/downloads/s/song-1.mp3' };
  assert.equal(currentDownloadUri(legacy, documents), null);
  assert.equal(currentDownloadUri({ ...legacy, legacy: true }, documents), documents + 'downloads/s/song-1.mp3');
});

test('missing, empty, truncated and rejected downloads do not leave playback waiting', () => {
  assert.equal(validAudioFile({ exists: false, size: 0 }, 100), false);
  assert.equal(validAudioFile({ exists: true, size: 0 }, 0), false);
  assert.equal(validAudioFile({ exists: true, size: 50 }, 100), false);
  assert.equal(validAudioFile({ exists: true, size: 100 }, 100), true);
  assert.equal(localLoadState(false, 50), 'waiting');
  assert.equal(localLoadState(false, 50, true), 'failed');
  assert.equal(localLoadState(false, LOCAL_LOAD_TIMEOUT_MS), 'failed');
  assert.equal(localLoadState(true, LOCAL_LOAD_TIMEOUT_MS), 'ready');
});

test('while locked, two native events per beat of the clock cover a suspended timer only once', () => {
  let now = 0;
  let steps = 0;
  const tick = djClock(() => steps++, 50, () => now);
  tick(false);
  tick(true);
  assert.equal(steps, 1);
  for (let i = 0; i < 14400; i++) { // one hour at a 250 ms status interval
    now += 250;
    tick(true);
    tick(true);
  }
  assert.equal(steps, 14401);
  now += 50;
  tick(false);
  assert.equal(steps, 14402);
});

test('Mix now preserves a quick cut and places a shortened swap inside its actual duration', () => {
  const cut = { style: 'cut', fx: 'none', crossfadeMs: 200 };
  assert.equal(fitDjJoin(cut, 8000).crossfadeMs, 200);
  const swap = { style: 'blend', fx: 'bassSwap', crossfadeMs: 16000, swapAtMs: 8000, beatMs: 500 };
  const shortened = fitDjJoin(swap, 8000);
  const p = transitionPoints(shortened);
  assert.equal(p.kSwap, 0.5);
  assert.equal(p.beatP, 1 / 16);
  assert.ok(fxGains(shortened.fx, 0.6, p.kSwap, p.kCut, p.beatP).inc > 0.94);
  assert.equal(fitDjJoin(swap, 1000).crossfadeMs, 1000);
});

test('unanalysed Auto runs vary, Smooth stays gentle, and short swaps keep the planned end', () => {
  const song = (id) => ({ item: { id, type: 'track', durationMs: 200000 }, analysis: null, transition: null });
  const a = song('start');
  const variants = new Set();
  for (let i = 0; i < 60; i++) {
    const b = song('song' + i);
    const tr = djJoin(a, b, 'auto');
    variants.add(tr.fx);
    assert.equal(tr.mixOutMs + tr.crossfadeMs, 200000);
    assert.equal(tr.tempoRatio, 1);
    assert.equal(djJoin(a, b, 'smooth').fx, 'filter');
    assert.equal(djJoin(a, b, 'energetic').fx, 'bassSwap');
  }
  assert.deepEqual(variants, new Set(['filter', 'none', 'bassSwap']));
});
