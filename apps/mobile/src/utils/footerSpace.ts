/**
 * How far up from the bottom of the window the screen in front pins its own footer (an admin page's save bar or
 * Apply button, with the tab bar or home indicator under it), 0 when it has none. AdminPage reports it while its
 * screen is focused; the toast (components/Toast.tsx) reads it so it doesn't land on Save and take its taps.
 *
 * Each footer reports under its own `owner` token, so a screen that loses focus only clears what it set itself (the
 * next screen may already have reported its own).
 */
type Listener = () => void;
let owner: object | null = null;
let height = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

export function setPinnedFooter(who: object, px: number) {
  const next = Math.max(0, Math.round(px));
  if (owner === who && next === height) return;
  owner = who;
  height = next;
  emit();
}

export function clearPinnedFooter(who: object) {
  if (owner !== who) return;
  owner = null;
  height = 0;
  emit();
}

export const getPinnedFooter = () => height;

export function subscribePinnedFooter(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/**
 * Where a toast's card sits, measured up from the bottom of the window: clear of whatever covers the bottom right
 * now (the app's bar, a pinned footer, the keyboard, which iOS draws above every app window) and of the home
 * indicator, plus a gap.
 */
export function toastBottom(covers: { bar: number; footer: number; keyboard: number; inset: number }, gap: number): number {
  return Math.max(covers.bar, covers.footer, covers.keyboard, covers.inset) + gap;
}
