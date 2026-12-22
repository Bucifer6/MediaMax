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
import { createKeyGate, pickScored, settled, sideRoom, type Dir, type View } from './nav';
import { canOpenSelectList, openSelectList } from './selectList';
import { isCalm } from '../theme/fx';

const KEY = 'mm.tv';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), video[controls]';
const HIDDEN = '[aria-hidden="true"], [inert]';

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

/** Whether the viewer has Live TV (Layout sets it, as for its nav): the Guide key opens the guide only then. */
let liveTvAllowed = true;
export function setRemoteLiveTv(on: boolean) {
  liveTvAllowed = on;
}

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
    // data-live-hold: live TV paused itself to fill up after a hiccup (LivePlayer): still playing to the viewer.
    case 'MediaPlay': if (!player) return false; if (video?.paused && !video.dataset.liveHold) send(target, ' '); return true;
    case 'MediaPause': if (!player) return false; if (video && (!video.paused || video.dataset.liveHold)) send(target, ' '); return true;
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
      if (!liveTvAllowed) return false;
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

const DIALOG = '[role="dialog"]:not([aria-modal="false"]), [aria-modal="true"], dialog[open]';

/**
 * Elements that are (or were) dialogs, kept up to date by a MutationObserver so a key press doesn't query the whole
 * document for them (on a library grid with thousands of cards that query alone took tens of ms on a TV).
 * Every element in the document matching DIALOG is in the set: it matched when the set was built, or it matched when
 * its subtree was inserted, or it came to match through one of the attributes the selector reads. The set may also
 * hold elements that no longer match or are gone; dialogs() filters those out.
 */
let dialogSet: Set<Element> | null = null;
let dialogWatch: MutationObserver | null = null;

function noteDialogs(records: MutationRecord[]) {
  const set = dialogSet!;
  for (const rec of records) {
    if (rec.type === 'attributes') {
      if (rec.target instanceof Element && rec.target.matches(DIALOG)) set.add(rec.target);
      continue;
    }
    for (const n of rec.addedNodes) {
      if (!(n instanceof Element)) continue;
      if (n.matches(DIALOG)) set.add(n);
      if (n.firstElementChild) for (const d of n.querySelectorAll(DIALOG)) set.add(d);
    }
  }
}

/** The document's dialogs (DIALOG), in document order, as `document.querySelectorAll(DIALOG)` would list them. */
function dialogs(): Element[] {
  if (!dialogSet || !dialogWatch) {
    dialogSet = new Set(document.querySelectorAll(DIALOG));
    dialogWatch = new MutationObserver(noteDialogs);
    dialogWatch.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['role', 'aria-modal', 'open'] });
  } else {
    // Changes made earlier in this same task haven't been delivered yet.
    noteDialogs(dialogWatch.takeRecords());
  }
  const out: Element[] = [];
  for (const d of dialogSet) {
    if (d.isConnected && d.matches(DIALOG)) out.push(d);
    else dialogSet.delete(d);
  }
  return out.length > 1 ? out.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)) : out;
}

/** The scope focus should stay in: the top-most open dialog, otherwise the whole document. */
function scope(): ParentNode {
  // Non-modal panels (aria-modal="false", e.g. the "What's new" card) don't capture the D-pad.
  const open = dialogs().filter(visible);
  return open[open.length - 1] ?? document;
}

/**
 * A focusable element in scope with its rect. Whether it is shown is asked lazily (ok()): pickScored only asks about
 * the few elements that would become the pick, so a press doesn't run checkVisibility over every card on the page.
 */
interface Candidate { el: HTMLElement; r: DOMRect; main?: boolean; ok?: boolean }

const ok = (c: Candidate) => (c.ok ??= shown(c.el, c.r) && !c.el.closest(HIDDEN));
const inMain = (c: Candidate) => (c.main ??= !!c.el.closest('main'));

/** Focusable elements in scope (document order), each measured once, plus what a band search left out (see near()). */
interface Gathered { list: Candidate[]; above: number; below: number }

/** Every focusable element in scope. */
function all(root: ParentNode): Gathered {
  const list: Candidate[] = [];
  for (const node of root.querySelectorAll(FOCUSABLE)) {
    if (!(node instanceof HTMLElement)) continue;
    // tabindex="-1" marks controls that are deliberately out of the focus order (hover-only card buttons, row arrows).
    if (node.getAttribute('tabindex') === '-1') continue;
    const r = node.getBoundingClientRect();
    if (r.width >= 2 && r.height >= 2) list.push({ el: node, r });
  }
  return { list, above: -Infinity, below: Infinity };
}

/** Elements that can match FOCUSABLE without a tabindex attribute. */
const CAN_FOCUS = new Set(['a', 'button', 'input', 'select', 'textarea', 'video']);
/** Containers with at least this many element children are searched by position, not child by child (near()). */
const LIST_MIN = 10;
/** How far a list item's focusables may reach outside the item's own box (focus scale, badges, negative margins). */
const SLACK = 120;

/**
 * Whether a container lays its children out top to bottom in document order (each child's top and bottom no higher
 * than the previous one's), so they can be binary-searched by position: normal flow, flex rows (wrapping down) or a
 * column, a row-flow grid. Not multi-column, reversed or column-flow layouts.
 */
function inVisualOrder(el: Element): boolean {
  const st = getComputedStyle(el);
  switch (st.display) {
    case 'block': case 'flow-root': case 'list-item':
      return st.columnCount === 'auto' && st.columnWidth === 'auto';
    case 'flex': case 'inline-flex':
      return st.flexDirection.startsWith('row') ? st.flexWrap !== 'wrap-reverse' : st.flexDirection === 'column' && st.flexWrap === 'nowrap';
    case 'grid': case 'inline-grid':
      return !/column|dense/.test(st.gridAutoFlow);
  }
  return false;
}

/**
 * Focusable elements in scope in a horizontal band (viewport coordinates), in document order. Long lists (a library
 * grid with thousands of cards, the Home rows, the guide) are binary-searched for the children that reach into the
 * band, so the cost depends on the band, not on the length of the page. What a list leaves out is reported as
 * `above` / `below`: no focusable inside a left-out child reaches lower than `above` or higher than `below`, assuming
 * focusables stay within SLACK of their list item's box. Everything outside lists is visited as usual.
 */
function near(root: ParentNode, top: number, bottom: number): Gathered {
  const out: Gathered = { list: [], above: -Infinity, below: Infinity };
  const start = root instanceof Document ? root.documentElement : (root as Element);
  if (start.parentElement?.closest(HIDDEN)) return out;
  const listSpan = (el: Element): [number, number] | null => {
    // <body> holds portals, toasts and overlays rather than a list.
    if (el === document.body || el === document.documentElement) return null;
    const st = getComputedStyle(el);
    const horizontalRow = (st.display === 'flex' || st.display === 'inline-flex') && st.flexDirection === 'row' && st.flexWrap === 'nowrap';
    if (!horizontalRow && !inVisualOrder(el)) return null;
    const kids = el.children;
    const n = kids.length;
    if (horizontalRow) {
      // Horizontal shelf (.row-scroller): skip the whole row if outside the vertical band; otherwise binary-search
      // horizontally so off-screen cards in long shelves aren't measured on every D-pad press (keep ±1 neighbour).
      const er = el.getBoundingClientRect();
      if (er.bottom < top || er.top > bottom) return [0, 0];
      const vLeft = -SLACK;
      const vRight = window.innerWidth + SLACK;
      let lo = 0;
      let hi = n;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        const r = kids[m].getBoundingClientRect();
        if (!r.width && !r.height) return null;
        if (r.right < vLeft) lo = m + 1;
        else hi = m;
      }
      const from = Math.max(0, lo - 1);
      hi = n;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        const r = kids[m].getBoundingClientRect();
        if (!r.width && !r.height) return null;
        if (r.left <= vRight) lo = m + 1;
        else hi = m;
      }
      return [from, Math.min(n, lo + 1)];
    }
    const rects: (DOMRect | null)[] = [];
    // A child with no box (display:none / contents) or out of the flow (absolute / fixed) says nothing about where its
    // neighbours are (null): the list is then searched child by child instead.
    const at = (i: number) => {
      if (rects[i] !== undefined) return rects[i];
      const r = kids[i].getBoundingClientRect();
      return (rects[i] = (!r.width && !r.height) || /^(absolute|fixed)$/.test(getComputedStyle(kids[i]).position) ? null : r);
    };
    // First child not wholly above the band, then the first one wholly below it.
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      const r = at(m);
      if (!r) return null;
      if (r.bottom < top) lo = m + 1;
      else hi = m;
    }
    const from = lo;
    hi = n;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      const r = at(m);
      if (!r) return null;
      if (r.top <= bottom) lo = m + 1;
      else hi = m;
    }
    const to = lo;
    const before = from > 0 ? at(from - 1) : undefined;
    const after = to < n ? at(to) : undefined;
    if (before === null || after === null) return null;
    if (before) out.above = Math.max(out.above, before.bottom + SLACK);
    if (after) out.below = Math.min(out.below, after.top - SLACK);
    return [from, to];
  };
  const visit = (el: Element, main: boolean) => {
    if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) return;
    const tag = el.localName;
    if (tag === 'main') main = true;
    // Like querySelectorAll, a dialog scope's own element is not one of its candidates. Only elements of these tags or
    // with a tabindex can match FOCUSABLE; matches() is the costly part of the walk.
    if (el !== root && (CAN_FOCUS.has(tag) || el.hasAttribute('tabindex')) && el instanceof HTMLElement && el.matches(FOCUSABLE) && el.getAttribute('tabindex') !== '-1') {
      const r = el.getBoundingClientRect();
      if (r.width >= 2 && r.height >= 2) out.list.push({ el, r, main });
    }
    const n = el.childElementCount;
    if (!n) return;
    const span = n >= LIST_MIN ? listSpan(el) : null;
    if (span) {
      const kids = el.children;
      for (let i = span[0]; i < span[1]; i++) visit(kids[i], main);
    } else {
      for (let c = el.firstElementChild; c; c = c.nextElementSibling) visit(c, main);
    }
  };
  visit(start, !!start.closest('main'));
  return out;
}

/** The focused element is a candidate: focusable, in scope, shown and not hidden. */
function isCandidate(el: HTMLElement, r: DOMRect, root: ParentNode): boolean {
  return (root === document || (root !== el && (root as Element).contains(el))) && el.matches(FOCUSABLE) && el.getAttribute('tabindex') !== '-1' && ok({ el, r });
}

function pick(from: DOMRect, dir: Dir, g: Gathered, current: HTMLElement) {
  // A peek card covers its poster's neighbours: from outside it, its buttons are not candidates (only Down from its
  // poster enters it, in move()), so Left/Right go to the next poster instead of into the peek.
  const inPeek = !!current.closest('.peek');
  const others = g.list.filter((c) => c.el !== current && (inPeek || !c.el.closest('.peek')));
  // From inside the page content (<main>), the no-cone fallback stays in it (never to the sidebar / top bar);
  // from the shell it may go anywhere.
  const region = current.closest('main') ? (i: number) => inMain(others[i]) : undefined;
  const p = pickScored(from, dir, others.map((c) => c.r), { sameRegion: region, accept: (i) => ok(others[i]), view: view() });
  return { p, el: p.i >= 0 ? others[p.i].el : null };
}

/** The screen: Left/Right only leave the focused row for something on it, Up/Down prefer what is within a screen
 *  height (see nav.ts). */
function view(): View {
  return { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
}

/** Picks among the focusables in a band reaching `reach` px past the focused element in `dir` (see near(), settled()). */
function inBand(from: DOMRect, dir: Dir, root: ParentNode, current: HTMLElement, reach: number) {
  // Behind the element: just enough that what a list leaves out there can't overlap it (settled() checks).
  const behind = SLACK + 8;
  const g = near(root, from.top - (dir === 'down' ? behind : reach), from.bottom + (dir === 'up' ? behind : reach));
  const res = pick(from, dir, g, current);
  return { ...res, settled: settled(from, dir, res.p, g.above, g.below, view()) };
}

/**
 * The element to move to. First searched in a band of half a screen ahead of the focused element (both ways for
 * Left/Right), where the next card or row almost always is; settled() then proves from the band's edges that nothing
 * left out could have won. A pick it can't prove gets one wider band that settles it: past the pick's score, or past
 * one screen height (Up/Down: nothing further ahead takes part until the nearer steps come up empty), or past
 * sideRoom() (Left/Right: nothing further off the row can be a target, so this settles dead ends too). An Up/Down
 * dead end, or a pick from more than a screen ahead, searches the whole scope unless the band already reached the
 * end of it. Either way the result is the element a search of the whole scope picks.
 */
function best(from: DOMRect, dir: Dir, root: ParentNode, current: HTMLElement): HTMLElement | null {
  const reach = Math.max(window.innerHeight / 2, 400);
  let res = inBand(from, dir, root, current, reach);
  if (res.settled) return res.el;
  if (dir === 'left' || dir === 'right') {
    res = inBand(from, dir, root, current, sideRoom(from, dir, view()) + SLACK * 2);
    if (res.settled) return res.el;
  } else if (res.p.fallback || (res.p.i >= 0 && !res.p.far)) {
    const screen = window.innerHeight;
    const wider = res.p.fallback ? Math.max(screen, res.p.edge) : Math.min(Math.max(reach * 4, res.p.score), screen);
    res = inBand(from, dir, root, current, wider + SLACK * 2);
    if (res.settled) return res.el;
  }
  return pick(from, dir, all(root), current).el;
}

function isTextInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(el.type);
}

function move(dir: Dir): boolean {
  const root = scope();
  const active = document.activeElement;
  const from = active instanceof HTMLElement && active !== document.body ? active.getBoundingClientRect() : null;
  if (!(active instanceof HTMLElement) || !from || !isCandidate(active, from, root)) {
    // Nothing focused yet: start in the page content (not the sidebar/top bar), at the first element on screen.
    const els = all(root).list;
    const onScreen = (c: Candidate) => c.r.top >= 0 && c.r.top < window.innerHeight;
    const main = document.querySelector('main');
    const first = els.find((c) => main?.contains(c.el) && onScreen(c) && c.el.matches('.btn-primary') && ok(c)) ?? els.find((c) => main?.contains(c.el) && onScreen(c) && ok(c)) ?? els.find((c) => onScreen(c) && ok(c)) ?? els.find(ok);
    if (!first) return false;
    first.el.focus({ preventScroll: false });
    return true;
  }
  const cur = active;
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
  const next = best(from, dir, root, cur);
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
  let playerOpen: boolean | undefined;
  const inPlayer = () => (playerOpen ??= !!document.querySelector('video') && !!document.querySelector('.player, .live-player, .mv-shell'));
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
      if (((!active || active.tagName === 'VIDEO') && inPlayer() && scope() === document) || active?.getAttribute('role') === 'slider' || (active instanceof HTMLInputElement && active.type === 'range')) {
        send(target, arrow);
        return true;
      }
      if (isTextInput(active) && (dir === 'left' || dir === 'right')) return false;
      return move(dir);
    }
    case 'ok':
      if (active instanceof HTMLSelectElement) {
        openSelectList(active);
        return true;
      }
      if ((!active || active.tagName === 'VIDEO') && inPlayer()) {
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
      if (inPlayer() && document.fullscreenElement && scope() === document) void document.exitFullscreen().catch(() => undefined);
      else if (scope() !== document || inPlayer()) target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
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
  window.addEventListener('keydown', (e) => {
    const target = e.target as Element | null;
    // Asked only where it matters: two document-wide queries per key press are costly on long pages.
    let playerOpen: boolean | undefined;
    const inPlayer = () => (playerOpen ??= !!document.querySelector('video') && !!document.querySelector('.player, .live-player, .mv-shell'));
    notifyActivity();

    // The ambient slideshow is showing: the key only wakes the screen.
    if (ambientWake) {
      e.preventDefault();
      e.stopImmediatePropagation();
      ambientWake(e);
      return;
    }

    // OK held down auto-repeats: the repeats can land on the next page's focused button (a title's Play), so one press
    // of OK only ever presses one thing.
    if (e.key === 'Enter' && e.repeat && !isTextInput(target)) {
      e.preventDefault();
      e.stopImmediatePropagation();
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
      if (inPlayer() && document.fullscreenElement && scope() === document) void document.exitFullscreen().catch(() => undefined);
      // An open peek card (components/Peek.tsx) or guide programme panel (ProgramModal.tsx) closes first and focus
      // returns to its poster / programme.
      else if (!inPlayer() && scope() === document && document.querySelector('.peek, .program-panel')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      else if (scope() !== document || inPlayer()) (target ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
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
    // OK on a select opens our list, not the TV browser's own one (tv/selectList.ts). Here, on the way down: the player's
    // panels keep their keys and clicks to themselves, so nothing arrives on the way back up.
    if (e.key === 'Enter' && target instanceof HTMLSelectElement && openSelectList(target)) {
      e.preventDefault();
      e.stopImmediatePropagation();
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
    if ((!target || target === document.body || target.tagName === 'VIDEO') && inPlayer()) return;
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
    if (el instanceof HTMLSelectElement) return; // opened above
    if (el && el !== document.body && el.getAttribute('role') !== 'textbox' && !isTextInput(el) && !(el instanceof HTMLButtonElement) && !(el instanceof HTMLAnchorElement)) {
      e.preventDefault();
      el.click();
    }
  });

  // LG's pointer remote: a press on a select opens the browser's own list, so stop that and open ours on the click.
  window.addEventListener('mousedown', (e) => {
    if (e.target instanceof HTMLSelectElement && canOpenSelectList(e.target)) e.preventDefault();
  }, true);
  window.addEventListener('click', (e) => {
    if (!(e.target instanceof HTMLSelectElement) || !canOpenSelectList(e.target)) return;
    e.target.focus();
    openSelectList(e.target);
  }, true);
}
