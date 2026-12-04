// TV ambient mode (src/tv/ambientPlan.ts) and focus trailers (src/tv/trailerPlan.ts): when the slideshow may start,
// slide order, and which focused titles play a trailer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ambientBlocked, nextAmbientIndex } from '../src/tv/ambientPlan.ts';
import { focusTrailersOn, focusTrailerTarget, pickTrailer } from '../src/tv/trailerPlan.ts';

const home = ['(tabs)'];
const on = (o) => !ambientBlocked({ isTV: true, minutes: 5, segments: home, musicPlaying: false, ...o });

test('ambient: TVs only, and only with an idle time set', () => {
  assert.equal(on({}), true);
  assert.equal(on({ isTV: false }), false);
  assert.equal(on({ minutes: 0 }), false);
  assert.equal(on({ minutes: null }), false);
  assert.equal(on({ minutes: undefined }), false);
});

test('ambient: never while watching, on Live TV, in Now Playing or while music plays', () => {
  for (const s of [['player', '[id]'], ['live', '[id]'], ['source-player'], ['music'], ['photo', '[id]'], ['watch-party'], ['(tabs)', 'live'], ['settings', 'wrapped']]) {
    assert.equal(on({ segments: s }), false, s.join('/'));
  }
  assert.equal(on({ musicPlaying: true }), false);
  // Browsing screens are fine.
  for (const s of [['(tabs)', 'search'], ['item', '[id]'], ['library', '[id]'], ['settings', 'playback']]) {
    assert.equal(on({ segments: s }), true, s.join('/'));
  }
});

test('ambient: slides wrap round', () => {
  assert.equal(nextAmbientIndex(0, 3), 0);
  assert.equal(nextAmbientIndex(4, 3), 1);
  assert.equal(nextAmbientIndex(-1, 3), 2);
  assert.equal(nextAmbientIndex(7, 0), 0);
});

test('focus trailers: movies and shows only', () => {
  assert.equal(focusTrailerTarget({ id: 'm1', type: 'movie' }), 'm1');
  assert.equal(focusTrailerTarget({ id: 's1', type: 'show' }), 's1');
  assert.equal(focusTrailerTarget({ id: 'e1', type: 'episode' }), null);
  assert.equal(focusTrailerTarget(null), null);
});

test('focus trailers: the first trailer extra', () => {
  assert.deepEqual(pickTrailer([{ id: 'a', extraType: 'featurette' }, { id: 'b', extraType: 'trailer' }, { id: 'c', extraType: 'trailer' }]), { id: 'b', extraType: 'trailer' });
  assert.equal(pickTrailer([{ id: 'a', extraType: 'clip' }]), null);
  assert.equal(pickTrailer(undefined), null);
});

test('focus trailers: TV, switched on, no reduced motion', () => {
  assert.equal(focusTrailersOn({ isTV: true, focusTrailers: true, reduceMotion: false }), true);
  assert.equal(focusTrailersOn({ isTV: false, focusTrailers: true, reduceMotion: false }), false);
  assert.equal(focusTrailersOn({ isTV: true, focusTrailers: false, reduceMotion: false }), false);
  assert.equal(focusTrailersOn({ isTV: true, focusTrailers: true, reduceMotion: true }), false);
});
