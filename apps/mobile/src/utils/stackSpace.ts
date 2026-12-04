/**
 * How much of the bottom of a stack screen the floating mini player covers (0 when it is hidden). The floating
 * player in app/_layout.tsx reports it; screens read it through useStackBottomSpace() (components/StackSpace.ts) so
 * their last row or button is not stuck under the bar while music plays.
 */
type Listener = () => void;
let covered = 0;
const listeners = new Set<Listener>();

export function setMiniPlayerCover(px: number) {
  const next = Math.max(0, Math.round(px));
  if (next === covered) return;
  covered = next;
  for (const l of listeners) l();
}

export const getMiniPlayerCover = () => covered;

export function subscribeMiniPlayerCover(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Bottom padding for a scroll view: its own `base`, or enough to scroll the last content clear of the mini player. */
export function stackBottomSpace(base: number, cover: number, gap = 16): number {
  return cover > 0 ? Math.max(base, cover + gap) : base;
}
