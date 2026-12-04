// Now Playing presentation (src/player/npPresentation.ts): from stable device traits, never flipping while mounted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextNowPlayingPresentation, nowPlayingPresentation } from '../src/player/npPresentation.ts';

const base = { isTV: false, isPad: false, hasHinge: false };

test('phones get the swipe-down sheet in either orientation', () => {
  assert.equal(nowPlayingPresentation({ ...base, screen: { width: 393, height: 852 } }), 'modal');
  assert.equal(nowPlayingPresentation({ ...base, screen: { width: 852, height: 393 } }), 'modal'); // landscape: same
  assert.equal(nowPlayingPresentation({ ...base, screen: { width: 440, height: 956 } }), 'modal'); // Pro Max
});

test('devices that can have a regular-width window always get a full-screen modal', () => {
  assert.equal(nowPlayingPresentation({ ...base, isTV: true, screen: { width: 960, height: 540 } }), 'fullScreenModal');
  // iPad (also in a narrow Split View pane: the trait, not the pane, decides).
  assert.equal(nowPlayingPresentation({ ...base, isPad: true, screen: { width: 1024, height: 1366 } }), 'fullScreenModal');
  // Foldable seen folded (cover screen) but reporting a hinge.
  assert.equal(nowPlayingPresentation({ ...base, hasHinge: true, screen: { width: 466, height: 678 } }), 'fullScreenModal');
  // Unfolded Fold / Duo inner, either orientation.
  assert.equal(nowPlayingPresentation({ ...base, screen: { width: 626, height: 890 } }), 'fullScreenModal');
  assert.equal(nowPlayingPresentation({ ...base, screen: { width: 890, height: 626 } }), 'fullScreenModal');
});

test('re-evaluation only upgrades, and never while Now Playing is in the stack', () => {
  assert.equal(nextNowPlayingPresentation('modal', 'fullScreenModal', true), 'modal'); // unfolded with NP open: keep
  assert.equal(nextNowPlayingPresentation('modal', 'fullScreenModal', false), 'fullScreenModal');
  assert.equal(nextNowPlayingPresentation('fullScreenModal', 'modal', false), 'fullScreenModal'); // folded again: keep
  assert.equal(nextNowPlayingPresentation('modal', 'modal', false), 'modal');
});
