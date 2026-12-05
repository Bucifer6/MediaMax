/**
 * TV mode for the web app (Samsung Tizen, LG webOS, Hisense VIDAA, Fire TV/Android TV browsers, set-top boxes).
 *
 * Turned on by `?tv=1` (remembered), a TV user agent, or the Tizen/webOS/VIDAA wrapper apps in /tv.
 * - Arrow keys move focus to the nearest focusable element in that direction (spatial navigation).
 * - Enter/OK clicks; the remote's Back key goes back (or closes a dialog). On the home screen the first Back shows
 *   "Press Back again to exit" and a second Back within 2 s leaves the app (web/src/tv/backExit.ts).
 * - Media keys (play/pause/stop/ff/rew) are forwarded as the keyboard shortcuts the players already understand.
 * - `html.tv` enables the 10-foot CSS (bigger focus rings, larger hit targets, no hover-only controls).
 */

import { isVidaaUa } from '../player/capabilities';
import { createBackToExit, EXIT_WINDOW_MS, exitApp, isHomeScreen } from './backExit';
import { t as tr } from '../i18n';
import { createKeyGate, gridNeighbor, pickInDirection, type Dir } from './nav';
import { isCalm } from '../theme/fx';

const KEY = 'mm.tv';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), video[controls]';

// Remote key codes: Tizen (10009 back, 10182 exit), webOS (461 back), plus Backspace (VIDAA's Back on most firmware;
// some VIDAA versions send 461 like webOS). A few VIDAA firmwares are reported to send Escape (27) for Back, so on
// VIDAA, Escape counts as Back too (dialogs and players treat it as Escape either way; on a page it goes back).
const BACK = new Set([10009, 461, 8]);
let vidaa = false;
const isBack = (code: number) => BACK.has(code) || (code === 27 && vidaa);

/**
 * TV remote / HDMI-CEC / Bluetooth remote keys, normalised to KeyboardEvent.key names. Browsers on Android TV and
 * Fire TV already send the standard `key` values; Tizen and webOS send vendor key codes. VIDAA uses the same
 * DTV/HbbTV codes as webOS (415 play, 19 pause, 413 stop, 417/412 ff/rew, 403–406 colours, 457 info, 427/428
 * channel) and 48–57 for the digits, without any key registration.
 */
const REMOTE: Record<number, string> = {
  10252: 'MediaPlayPause', 179: 'MediaPlayPause', 415: 'MediaPlay', 19: 'MediaPause', 413: 'MediaStop', 178: 'MediaStop',
  417: 'MediaFastForward', 228: 'MediaFastForward', 412: 'MediaRewind', 227: 'MediaRewind',
  10233: 'MediaTrackNext', 176: 'MediaTrackNext', 10232: 'MediaTrackPrevious', 177: 'MediaTrackPrevious',
  427: 'ChannelUp', 428: 'ChannelDown',
  403: 'ColorF0Red', 404: 'ColorF1Green', 405: 'ColorF2Yellow', 406: 'ColorF3Blue',
  457: 'Info', 458: 'Guide', 10221: 'ClosedCaptionToggle', 10073: 'ChannelList',
};
const REMOTE_KEYS = new Set(Object.values(REMOTE).concat(['MediaPlay', 'MediaPause', 'Subtitle']));

/** Keys the Tizen wrapper / web app register (`tizen.tvinputdevice.registerKey`); unknown names are skipped. */
export const TIZEN_KEYS = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind', 'MediaTrackNext', 'MediaTrackPrevious',
  'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info', 'Guide', 'Caption', 'ChannelList',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** On-screen help for the remote (TV mode help dialog / Settings). */
export const REMOTE_HELP: { keys: string; action: string }[] = [
  { get keys() { return tr('web.remoteHelp.key.playPauseStop'); }, get action() { return tr('web.remoteHelp.action.playPauseStop'); } },
  { get keys() { return tr('web.remoteHelp.key.ffRew'); }, get action() { return tr('web.remoteHelp.action.ffRew'); } },
  { get keys() { return tr('web.remoteHelp.key.nextPrev'); }, get action() { return tr('web.remoteHelp.action.nextPrev'); } },
  { get keys() { return tr('web.remoteHelp.key.channel'); }, get action() { return tr('web.remoteHelp.action.channel'); } },
  { keys: '0–9', get action() { return tr('web.remoteHelp.action.digits'); } },
  { get keys() { return tr('web.remoteHelp.key.info'); }, get action() { return tr('web.remoteHelp.action.info'); } },
  { get keys() { return tr('web.remoteHelp.key.guide'); }, get action() { return tr('web.remoteHelp.action.guide'); } },
  { get keys() { return tr('web.remoteHelp.key.red'); }, get action() { return tr('web.remoteHelp.action.red'); } },
  { get keys() { return tr('web.remoteHelp.key.green'); }, get action() { return tr('web.remoteHelp.action.green'); } },
  { get keys() { return tr('web.remoteHelp.key.yellow'); }, get action() { return tr('web.remoteHelp.action.yellow'); } },
  { get keys() { return tr('web.remoteHelp.key.blue'); }, get action() { return tr('web.remoteHelp.action.blue'); } },
  { get keys() { return tr('web.remoteHelp.key.back'); }, get action() { return tr('web.remoteHelp.action.back'); } },
];

const send = (target: Element | null, key: string, shiftKey = false) =>
  (target ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));

function goTo(path: string) {
  // React Router (BrowserRouter) follows popstate.
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Translate a remote key into the shortcuts the players already understand. Returns true when handled. */
function handleRemote(key: string, target: Element | null): boolean {
  const video = document.querySelector('video');
  const live = !!document.querySelector('.live-player');
  const player = !!video && !!document.querySelector('.player, .live-player, .mv-shell');
  const clickSkip = () => {
    const b = document.querySelector<HTMLButtonElement>('.skip-btn');
    if (b) b.click();
    return !!b;
  };
  switch (key) {
    case 'MediaPlayPause': if (!player) return false; send(target, ' '); return true;
    case 'MediaPlay': if (!player) return false; if (video?.paused) send(target, ' '); return true;
    case 'MediaPause': if (!player) return false; if (video && !video.paused) send(target, ' '); return true;
    case 'MediaStop': if (!player) return false; send(target, 'Escape'); return true;
    case 'MediaFastForward': if (!player) return false; send(target, 'ArrowRight'); return true;
    case 'MediaRewind': if (!player) return false; send(target, 'ArrowLeft'); return true;
    case 'MediaTrackNext': if (!player) return false; send(target, live ? 'ChannelDown' : 'n'); return true;
    case 'MediaTrackPrevious': if (!player) return false; send(target, live ? 'ChannelUp' : 'ArrowLeft', !live); return true;
    case 'ChannelUp': case 'ChannelDown':
      if (live) { send(target, key); return true; }
      return false;
    case 'Info': case 'ColorF3Blue':
      if (player) { send(target, 'i'); return true; }
      return false;
    case 'Guide': case 'ChannelList':
      if (live && key === 'ChannelList') { send(target, 'l'); return true; }
      goTo('/livetv/guide');
      return true;
    case 'ColorF0Red': case 'ClosedCaptionToggle': case 'Subtitle': case 'Caption':
      if (player) { send(target, 'c'); return true; }
      return false;
    case 'ColorF1Green':
      if (player && !live) { send(target, 'a'); return true; }
      // Outside the players: "Can't decide? Spin" (Roulette).
      if (!player) { goTo('/roulette'); return true; }
      return false;
    case 'ColorF2Yellow':
      return player ? clickSkip() : false;
  }
  return false;
}

export function detectTv(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('tv');
    if (q === '1') localStorage.setItem(KEY, '1');
    if (q === '0') localStorage.removeItem(KEY);
    if (localStorage.getItem(KEY) === '1') return true;
  } catch {
    /* storage blocked */
  }
  return /SMART-TV|Tizen|Web0S|WebOS|NetCast|AFT[A-Z]|BRAVIA|HbbTV|CrKey|GoogleTV|Android TV/i.test(navigator.userAgent) || isVidaaUa(navigator.userAgent);
}


type Checkable = HTMLElement & { checkVisibility?: (o?: Record<string, boolean>) => boolean };

/** Shown and not see-through. The size test goes first; checkVisibility (Chromium 105+) is much cheaper than
 *  getComputedStyle per element, which matters on TV chips with hundreds of posters on a page. */
function shown(el: HTMLElement, r: DOMRect): boolean {
  if (r.width < 2 || r.height < 2) return false;
  const c = el as Checkable;
  if (typeof c.checkVisibility === 'function') {
    // Option names changed between Chromium versions; passing both covers each.
    if (!c.checkVisibility({ checkOpacity: true, opacityProperty: true, checkVisibilityCSS: true, visibilityProperty: true })) return false;
    // checkVisibility only rejects opacity 0; keep the old "nearly transparent" rule for fading-out layers.
    const op = el.style.opacity;
    return !op || Number(op) > 0.05;
  }
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
}

function visible(el: Element): el is HTMLElement {
  return el instanceof HTMLElement && shown(el, el.getBoundingClientRect());
}

/** The scope focus should stay in: the top-most open dialog, otherwise the whole document. */
function scope(): ParentNode {
  // Non-modal panels (aria-modal="false", e.g. the "What's new" card) don't capture the D-pad.
  const dialogs = [...document.querySelectorAll('[role="dialog"]:not([aria-modal="false"]), [aria-modal="true"], dialog[open]')].filter(visible);
  return dialogs[dialogs.length - 1] ?? document;
}

interface Candidate { el: HTMLElement; r: DOMRect }

/** Focusable, shown elements in scope, each measured once (one layout read per key press, not three). */
function candidates(): Candidate[] {
  const out: Candidate[] = [];
  for (const node of scope().querySelectorAll(FOCUSABLE)) {
    if (!(node instanceof HTMLElement)) continue;
    // tabindex="-1" marks controls that are deliberately out of the focus order (hover-only card buttons, row arrows).
    if (node.getAttribute('tabindex') === '-1') continue;
    const r = node.getBoundingClientRect();
    if (!shown(node, r) || node.closest('[aria-hidden="true"], [inert]')) continue;
    out.push({ el: node, r });
  }
  return out;
}

function best(from: DOMRect, dir: Dir, els: Candidate[], current: Element | null): HTMLElement | null {
  const others = els.filter((c) => c.el !== current);
  // From inside the page content (<main>), the no-cone fallback stays in it (never to the sidebar / top bar);
  // from the shell it may go anywhere.
  const inMain = !!current?.closest('main');
  const i = pickInDirection(from, dir, others.map((c) => c.r), inMain ? others.map((c) => !!c.el.closest('main')) : undefined);
  return i >= 0 ? others[i].el : null;
}

function isTextInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(el.type);
}

/**
 * Grid fast path (tv/nav.ts gridNeighbor): from a card that is a direct item of a `.grid`, find the neighbour from the
 * grid's own order and a few measurements, instead of measuring every focusable element on the page. A library with
 * 1,500 posters loaded made each press measure ~1,500 cards (and match ~6,000 elements); this keeps a press
 * constant-time. null = not in a grid, or not sure: run the full search.
 */
function gridMove(cur: HTMLElement, dir: Dir): HTMLElement | null {
  const grid = cur.parentElement;
  if (!grid?.classList.contains('grid')) return null;
  // Down from a peeking card enters the peek, and an open dialog keeps focus: both need the full rules.
  if ((cur.dataset.peeking && dir === 'down') || document.querySelector('[role="dialog"]:not([aria-modal="false"]), [aria-modal="true"], dialog[open]')) return null;
  const items = grid.children;
  const i = Array.prototype.indexOf.call(items, cur) as number;
  if (i < 0) return null;
  const rectAt = (j: number) => {
    const el = items[j];
    if (!(el instanceof HTMLElement) || !el.matches(FOCUSABLE) || el.getAttribute('tabindex') === '-1') return null;
    const r = el.getBoundingClientRect();
    return shown(el, r) ? r : null;
  };
  const j = gridNeighbor(i, items.length, rectAt, dir);
  return j == null ? null : (items[j] as HTMLElement);
}

function move(dir: Dir): boolean {
  const active0 = document.activeElement;
  const fast = active0 instanceof HTMLElement && active0 !== document.body ? gridMove(active0, dir) : null;
  if (fast) {
    fast.focus({ preventScroll: true });
    fast.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: isCalm() ? 'auto' : 'smooth' });
    return true;
  }
  const els = candidates();
  if (!els.length) return false;
  const active = document.activeElement;
  const curC = active instanceof HTMLElement && active !== document.body ? els.find((c) => c.el === active) : undefined;
  if (!curC) {
    // Nothing focused yet: start in the page content (not the sidebar/top bar), at the first element on screen.
    const onScreen = (c: Candidate) => c.r.top >= 0 && c.r.top < window.innerHeight;
    const main = document.querySelector('main');
    const first = els.find((c) => main?.contains(c.el) && onScreen(c) && c.el.matches('.btn-primary')) ?? els.find((c) => main?.contains(c.el) && onScreen(c)) ?? els.find(onScreen) ?? els[0];
    first.el.focus({ preventScroll: false });
    return true;
  }
  const cur = curC.el;
  // An open peek card (components/Peek.tsx) sits over its poster: Down from the poster enters it, Up leaves it.
  if (dir === 'down' && cur.dataset.peeking) {
    const action = document.querySelector<HTMLElement>('.peek button, .peek a[href]');
    if (action) {
      action.focus({ preventScroll: true });
      return true;
    }
  }
  if (dir === 'up' && cur.closest('.peek')) {
    const card = document.querySelector<HTMLElement>('[data-peeking]');
    if (card) {
      card.focus({ preventScroll: true });
      return true;
    }
  }
  // A peek card covers its poster's neighbours: from outside it, its buttons are not candidates (only Down from its
  // poster, above, enters it), so Left/Right go to the next poster instead of into the peek.
  const inPeek = !!cur.closest('.peek');
  const next = best(curC.r, dir, inPeek ? els : els.filter((c) => !c.el.closest('.peek')), cur);
  if (!next) return false;
  next.focus({ preventScroll: true });
  // Instant in lite mode (always on in TV mode): a smooth scroll on a TV chip runs behind the remote, so each press
  // seems to land late, and held keys pile up animations.
  next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: isCalm() ? 'auto' : 'smooth' });
  return true;
}

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/**
 * A key from a paired phone remote (`remote.key` over the socket). Synthetic keyboard events are ignored by the
 * TV-mode key handler (it only trusts real key presses), so the phone's keys drive the same logic directly:
 * D-pad → spatial navigation (or the player's seek/volume keys), OK → click, Back → one step back,
 * text → typed into the focused (or the page's search) input. Works with or without TV mode installed.
 */
export function handleRemoteKey(key: string, text?: string): boolean {
  const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const target: Element = active ?? document.body;
  const inPlayer = !!document.querySelector('video') && !!document.querySelector('.player, .live-player, .mv-shell');
  const typeInto = (fn: (el: HTMLInputElement | HTMLTextAreaElement) => string) => {
    let el = isTextInput(active) ? active : null;
    if (!el) {
      // No field focused: use the page's search box, else open Search.
      el = document.querySelector<HTMLInputElement>('input[type="search"], .search-input input, input.search-input, input[name="q"]');
      if (!el) {
        goTo(`/search${text ? `?q=${encodeURIComponent(text)}` : ''}`);
        return false;
      }
      el.focus();
    }
    // React tracks the value itself: set it through the native setter, then fire `input`.
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, fn(el));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  switch (key) {
    case 'up': case 'down': case 'left': case 'right': {
      const dir = key as Dir;
      const arrow = `Arrow${dir[0].toUpperCase()}${dir.slice(1)}`;
      // In the player (no menu focused), arrows are the player's own seek / volume keys; sliders step themselves.
      if ((inPlayer && (!active || active.tagName === 'VIDEO') && scope() === document) || active?.getAttribute('role') === 'slider' || (active instanceof HTMLInputElement && active.type === 'range')) {
        send(target, arrow);
        return true;
      }
      if (isTextInput(active) && (dir === 'left' || dir === 'right')) return false;
      return move(dir);
    }
    case 'ok':
      if (active instanceof HTMLSelectElement) {
        try { active.showPicker(); } catch { /* unsupported */ }
        return true;
      }
      if (inPlayer && (!active || active.tagName === 'VIDEO')) {
        send(target, ' ');
        return true;
      }
      if (active && isTextInput(active)) {
        send(active, 'Enter');
        active.form?.requestSubmit?.();
        return true;
      }
      if (active) {
        active.click();
        return true;
      }
      return move('down');
    case 'back':
      if (inPlayer && document.fullscreenElement && scope() === document) void document.exitFullscreen().catch(() => undefined);
      else if (scope() !== document || inPlayer) target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      else if (window.history.length > 1) window.history.back();
      return true;
    case 'home':
      goTo('/');
      return true;
    case 'playPause': return handleRemote('MediaPlayPause', target);
    case 'rewind': return handleRemote('MediaRewind', target);
    case 'forward': return handleRemote('MediaFastForward', target);
    case 'info': return handleRemote('Info', target);
    case 'text': return text ? typeInto((el) => el.value + text) : false;
    case 'backspace': return typeInto((el) => el.value.slice(0, -1));
    case 'submit':
      if (isTextInput(active)) {
        send(active, 'Enter');
        active.form?.requestSubmit?.();
        return true;
      }
      return false;
  }
  return false;
}

/** Wakes the ambient slideshow (tv/Ambient.tsx); set only while it is on screen. */
let ambientWake: ((e: KeyboardEvent) => void) | null = null;
/**
 * Ambient mode registers its wake here while the slideshow shows: this listener runs before any other, so a key
 * then only dismisses the slideshow (no focus move, no Back navigation or exit behind it).
 */
export function setAmbientWake(fn: ((e: KeyboardEvent) => void) | null) {
  ambientWake = fn;
}

/**
 * Remote activity: the TV key handler stops Back / media keys before other window listeners see them, so idle timers
 * (ambient mode, the marathon's "still watching" check) subscribe here instead. Called for every key.
 */
const activityListeners = new Set<() => void>();
export function onTvActivity(fn: () => void): () => void {
  activityListeners.add(fn);
  return () => {
    activityListeners.delete(fn);
  };
}
function notifyActivity() {
  activityListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* a listener's failure shouldn't break the remote */
    }
  });
}

export function installTvMode() {
  document.documentElement.classList.add('tv');
  vidaa = isVidaaUa(navigator.userAgent);
  // Ask the platforms for the media keys (they're swallowed by the system otherwise).
  const w = window as unknown as { tizen?: { tvinputdevice?: { registerKey?: (k: string) => void } } };
  try {
    // Register one by one so a key a model lacks doesn't fail the whole batch.
    for (const k of TIZEN_KEYS) {
      try {
        w.tizen?.tvinputdevice?.registerKey?.(k);
      } catch {
        /* key not on this model */
      }
    }
  } catch {
    /* not on Tizen */
  }

  const backToExit = createBackToExit();
  const arrowGate = createKeyGate();
  // Live list: checking it costs nothing, where querySelector('video') walked the whole page on every press.
  const videos = document.getElementsByTagName('video');
  window.addEventListener('keydown', (e) => {
    const target = e.target as Element | null;
    const inPlayer = videos.length > 0 && !!document.querySelector('.player, .live-player, .mv-shell');
    notifyActivity();

    // The ambient slideshow is showing: the key only wakes the screen.
    if (ambientWake) {
      e.preventDefault();
      e.stopImmediatePropagation();
      ambientWake(e);
      return;
    }

    // Back key.
    if (isBack(e.keyCode) && !(e.keyCode === 8 && isTextInput(target)) && !(e.keyCode === 27 && !e.isTrusted)) {
      e.preventDefault();
      // One press is one step back: the players also listen for Backspace, and both handling it went back twice
      // (player → home instead of player → title page).
      e.stopImmediatePropagation();
      // An open dialog/picker, or a player (its menus first, then the player itself), handles it as Escape;
      // otherwise go back a page.
      if (inPlayer && document.fullscreenElement && scope() === document) void document.exitFullscreen().catch(() => undefined);
      // An open peek card (components/Peek.tsx) closes first and focus returns to its poster.
      else if (!inPlayer && scope() === document && document.querySelector('.peek')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      else if (scope() !== document || inPlayer) (target ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      else if (isHomeScreen(window.location.pathname, import.meta.env.BASE_URL)) {
        // Home is the root: Back has nowhere left to go in the app, so it asks before leaving it.
        if (backToExit.press() === 'exit') exitApp(window as unknown as Parameters<typeof exitApp>[0]);
        else window.dispatchEvent(new CustomEvent('mm:toast', { detail: { message: tr('web.tv.pressBackAgain'), kind: 'info', ms: EXIT_WINDOW_MS } }));
      } else if (window.history.length > 1) window.history.back();
      return;
    }
    // Remote keys (media, channel, colour, info/guide) → the shortcuts the players use.
    if (!e.isTrusted) return; // our own re-dispatched shortcuts
    const rk = REMOTE[e.keyCode] ?? (REMOTE_KEYS.has(e.key) ? e.key : null);
    if (rk && !DIRS[e.key] && !isTextInput(target)) {
      if (handleRemote(rk, target)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }
    const dir = DIRS[e.key];
    if (!dir || e.altKey || e.ctrlKey || e.metaKey) return;
    // Let text fields keep left/right for the caret, ranges/selects their own arrows, and the video players their seek/volume keys.
    if (isTextInput(target) && (dir === 'left' || dir === 'right')) return;
    // Sliders keep left/right. Selects don't keep any arrow: on a remote that would trap focus in the first select
    // (up/down only changed its value); OK opens the list instead (below).
    if (target instanceof HTMLInputElement && target.type === 'range' && (dir === 'left' || dir === 'right')) return;
    // A focused seek bar (role=slider) steps the position itself, with a trickplay preview.
    if ((dir === 'left' || dir === 'right') && target?.getAttribute?.('role') === 'slider') return;
    // Elements that use the arrows themselves (e.g. the music visualiser stage: left/right switch styles).
    if (target instanceof HTMLElement && target.dataset.ownArrows !== undefined && (dir === 'left' || dir === 'right' || (dir === 'up' && target.dataset.ownArrows === 'all'))) return;
    if (inPlayer && (!target || target === document.body || target.tagName === 'VIDEO')) return;
    // Pressed while the page was busy: one queued press moves, the rest of the burst is dropped (tv/nav.ts).
    if (!arrowGate(e.timeStamp, performance.now(), Date.now())) {
      e.preventDefault();
      return;
    }
    if (move(dir)) e.preventDefault();
  }, true);

  // Enter on a focused non-button element (cards are often divs with onClick + tabindex).
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented) return;
    const el = document.activeElement as HTMLElement | null;
    if (el instanceof HTMLSelectElement) {
      // OK on a select opens its list (TV browsers also do this natively; showPicker covers desktop Chromium).
      try {
        el.showPicker();
        e.preventDefault();
      } catch {
        /* not supported: leave it to the browser */
      }
      return;
    }
    if (el && el !== document.body && el.getAttribute('role') !== 'textbox' && !isTextInput(el) && !(el instanceof HTMLButtonElement) && !(el instanceof HTMLAnchorElement)) {
      e.preventDefault();
      el.click();
    }
  });
}
