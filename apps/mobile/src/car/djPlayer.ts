import type { DjValue } from '@/state/dj';

/** Use the same deck as lock-screen metadata, including the second half of a transition.
 * While the first deck loads, never fall through to the paused regular player. */
export function djPlayer(dj: DjValue) {
  if (!dj.active) return null;
  const live = dj.decks[dj.liveDeck];
  const other = dj.decks[dj.liveDeck === 'A' ? 'B' : 'A'];
  const deck = dj.audibleItemId && other.track?.item.id === dj.audibleItemId ? other : live;
  const current = dj.audibleItemId && deck.track?.item.id === dj.audibleItemId ? deck.track.item : null;
  return {
    current, playing: deck.playing, buffering: deck.loading, positionMs: deck.positionMs, durationMs: deck.durationMs,
    spoken: false, longTrack: false, rate: 1, error: dj.error,
    // The decks cannot jump to an arbitrary position in the regular player's queue.
    queue: current ? [current] : [], index: 0,
  };
}
