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

/**
 * One per mounted tabs navigator, oldest first: the last is the one on screen. A second one can be stacked over the
 * first for a moment (a sign-in finishing over the app); when it goes, the first one's bridge takes over again.
 * `press` stays the same for a navigator's lifetime, so it tells them apart.
 */
const bridges: { bridge: TabsBridge; history: string[] }[] = [];
let current: TabsBridge | null = null;
const listeners = new Set<Listener>();

function update() {
  const top = bridges[bridges.length - 1]?.bridge ?? null;
  if (top === current) return;
  current = top;
  for (const l of listeners) l();
}

/** Publishes a tabs navigator's bridge, or its newly opened tab. */
export function setTabsBridge(next: TabsBridge) {
  const entry = bridges.find((b) => b.bridge.press === next.press);
  if (!entry) bridges.push({ bridge: next, history: [next.active] });
  else if (entry.bridge.active === next.active) return;
  else {
    entry.bridge = next;
    entry.history = openedTab(entry.history, next.active);
  }
  update();
}

/** A tabs navigator going away withdraws its own bridge (not the one of a navigator still on screen). */
export function clearTabsBridge(press: TabsBridge['press']) {
  const i = bridges.findIndex((b) => b.bridge.press === press);
  if (i === -1) return;
  bridges.splice(i, 1);
  update();
}

export const getTabsBridge = () => current;

export function subscribeTabsBridge(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The tabs in the order they were last opened, each once, the open one last. */
export function openedTab(history: readonly string[], name: string): string[] {
  return [...history.filter((n) => n !== name), name];
}

/** Back from the open tab `name`: the tab opened before it (undefined if none), and the history without `name`. */
export function tabBack(history: readonly string[], name: string): { to: string | undefined; history: string[] } {
  if (history[history.length - 1] !== name) return { to: undefined, history: [...history] };
  const rest = history.slice(0, -1);
  return { to: rest[rest.length - 1], history: rest };
}

/**
 * Where Back goes from Settings, Downloads or Discover while they are not in the bar (More lists them): the tab they
 * were opened from (Home's account button opens Settings), which the tabs navigator itself does not keep (its Back
 * always goes to Home). Undefined when they were opened first (a link), so the caller falls back to More; also on
 * TV, which has no bridge.
 */
export function backFromTab(name: string): string | undefined {
  const entry = bridges[bridges.length - 1];
  if (!entry) return undefined;
  const back = tabBack(entry.history, name);
  entry.history = back.history;
  return back.to;
}
