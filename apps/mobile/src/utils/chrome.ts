/**
 * What sits at the bottom of the window on phones, tablets and foldables (pure, so it can be tested without React
 * Native). The tab bar (or, on wide windows, the navigation rail) belongs to the whole app, not only to the tab
 * screens: screens opened from a tab (DJ, a title, a library, Settings pages…) keep it, as Apple's and Material's
 * navigation guidelines ask, and the now-playing bar sits just above it. app/_layout.tsx draws it over the root stack.
 *
 * - 'bar':  the tab bar or rail, with the mini player above it.
 * - 'mini': only the floating mini player (screens whose own controls fill the bottom, e.g. a chat box).
 * - 'none': nothing: full-screen players, Now Playing, viewers, sign-in, profile picking and other gates.
 *
 * TVs keep their own top bar (app/(tabs)/_layout.tsx); none of this applies to them.
 */
export type BottomChrome = 'bar' | 'mini' | 'none';

/** Root-stack routes that fill the window themselves (players, viewers) or come before the app (gates). */
const NONE = new Set([
  'index',
  'connect',
  'login',
  'profiles',
  'profile-edit',
  'player/[id]',
  'live/[id]',
  'live/multiview',
  'source-player',
  'music',
  'photo/[id]',
  'settings/wrapped',
  // expo-router's own routes (the container's slot for the app, a missing route, the sitemap).
  '__root',
  '+not-found',
  '_sitemap',
]);

/** Account links (invite, set-password) open before anyone is signed in: no app chrome. */
const NONE_PREFIX = ['invite', 'set-password'];

/** Screens whose own controls are pinned to the bottom of the window: the mini player floats, the tab bar stays away. */
const MINI = new Set<string>([]);

/**
 * Routes that iOS presents as native modals (over the whole window, so over this bar too). On iOS the chrome of the
 * screen underneath stays as it is, so it doesn't vanish and come back around a full-screen player or the Now Playing
 * sheet. Android draws them inside the stack, under anything drawn over it, so there the bar has to go.
 */
const NATIVE_MODALS = new Set(['player/[id]', 'live/[id]', 'live/multiview', 'music', 'photo/[id]', 'settings/wrapped']);

/** Whether a full-screen player, Now Playing or a viewer (presented as a native modal on iOS) is in the stack. */
export function nativeModalOpen(routeNames: readonly string[]): boolean {
  return routeNames.some((n) => NATIVE_MODALS.has(n));
}

/** The chrome one root-stack route asks for (its name as the root stack knows it: 'item/[id]', 'admin'…). */
export function routeChrome(name: string | undefined): BottomChrome {
  if (!name) return 'none';
  if (NONE.has(name) || NONE_PREFIX.some((p) => name === p || name.startsWith(`${p}/`))) return 'none';
  if (MINI.has(name)) return 'mini';
  return 'bar';
}

/**
 * The chrome to draw for the root stack's routes (bottom first, top last). On iOS, native modals on top are looked
 * through to the screen they cover.
 */
export function bottomChrome(routeNames: readonly string[], ios: boolean): BottomChrome {
  for (let i = routeNames.length - 1; i >= 0; i--) {
    const name = routeNames[i];
    if (ios && NATIVE_MODALS.has(name) && i > 0) continue;
    return routeChrome(name);
  }
  return 'none';
}

/** A navigation state, as much of it as these rules read. */
export interface NavState {
  index?: number;
  routes?: readonly { name: string; state?: NavState }[];
}

/**
 * The app's root Stack in the state useRootNavigationState() returns. That is the navigation container's state, in
 * which expo-router wraps the whole app in one '__root' route (its slot for app/_layout.tsx): the app's own stack
 * (`(tabs)`, `dj`, `music`…) is that route's state. A state without the wrapper is taken as the stack itself.
 */
export function appStack(container: NavState | undefined): NavState | undefined {
  const routes = container?.routes ?? [];
  const slot = routes[container?.index ?? 0] ?? routes[0];
  return slot?.name === '__root' ? slot.state : container;
}

/**
 * A stack's route names from the bottom up to the focused one. A stack can keep routes after its index (preloaded,
 * not on screen), so the top is `routes[index]`, not the last route.
 */
export function stackNames(stack: NavState | undefined): string[] {
  const routes = stack?.routes ?? [];
  if (!routes.length) return [];
  const end = Math.min(routes.length - 1, Math.max(0, stack?.index ?? routes.length - 1));
  return routes.slice(0, end + 1).map((r) => r.name);
}

/** Whether a root-stack screen (not the tabs themselves, which do it on their own) is laid out beside the rail. */
export function besideRail(name: string): boolean {
  return name !== '(tabs)' && routeChrome(name) === 'bar';
}

/** The tab open in the tabs route of a root navigation state (the tab the screens above it were opened from). */
export function activeTab(state: NavState | undefined): string | undefined {
  const all = state?.routes ?? [];
  // Up to the focused route (routes after it are only preloaded).
  const routes = all.slice(0, Math.min(all.length, (state?.index ?? all.length - 1) + 1));
  for (let i = routes.length - 1; i >= 0; i--) {
    if (routes[i].name !== '(tabs)') continue;
    const tabs = routes[i].state;
    // Not rendered yet: the tabs open on Home.
    if (!tabs?.routes?.length) return 'index';
    return tabs.routes[tabs.index ?? 0]?.name ?? 'index';
  }
  return undefined;
}

/** The address of a tab (for router.navigate / router.dismissTo from screens above the tabs). */
export function tabHref(name: string): string {
  return name === 'index' ? '/(tabs)' : `/(tabs)/${name}`;
}
