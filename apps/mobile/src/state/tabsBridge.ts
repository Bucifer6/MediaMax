/**
 * The tabs navigator's state and its tab-press handling, published for the app-wide navigation bar
 * (src/components/NavBar.tsx), which is drawn over the root stack rather than inside the tabs. app/(tabs)/_layout.tsx
 * renders TabsBridge as its tab bar on phones and tablets; TVs keep their own top bar there.
 */
type Listener = () => void;

export interface TabsBridge {
  /** The open tab's route name. */
  active: string;
  /**
   * Press a tab: emits React Navigation's 'tabPress' (so a tab screen can scroll to top on a second press with
   * useScrollToTop) and switches to it unless it is already open or a listener prevented it.
   */
  press: (name: string) => void;
}

let current: TabsBridge | null = null;
const listeners = new Set<Listener>();

export function setTabsBridge(next: TabsBridge | null) {
  if (next === current || (next && current && next.active === current.active && next.press === current.press)) return;
  current = next;
  for (const l of listeners) l();
}

export const getTabsBridge = () => current;

export function subscribeTabsBridge(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
