/**
 * TV mode: artwork loads only once it is near the screen.
 *
 * `<img loading="lazy">` doesn't do this on TVs: Chromium loads everything within 1,250–2,500 px of the screen, in
 * the sideways rows too (nearly every card on Home), and the older Samsung TVs (Tizen 5 and earlier, Chromium < 76)
 * ignore the attribute and fetch and decode every image on the page at once. Here an image gets its `src` when:
 * - on the page: it is within VIEW_MARGIN above or below the screen;
 * - in a sideways row (.row-scroller): the row is within VIEW_MARGIN of the screen and the image is within ROW_MARGIN
 *   of the row's visible part, i.e. a few cards ahead of the D-pad. (One observer can't do both: the row's overflow
 *   clips what the page's observer sees, so it would only report a card once it was already on screen.)
 */

/** One to two rows of posters ahead, up and down. */
const VIEW_MARGIN = '540px 0px';
/** About four cards ahead, left and right, in a row. */
const ROW_MARGIN = '0px 760px';

interface Pending {
  load: () => void;
  row: Element | null;
  /** In a row: within ROW_MARGIN of its visible part. */
  across: boolean;
}

const pending = new Map<Element, Pending>();
/** Rows (scrollers) with pending images → near the screen vertically. */
const rowNear = new Map<Element, boolean>();
const rowObservers = new Map<Element, IntersectionObserver>();
let page: IntersectionObserver | null = null;

function done(el: Element) {
  const p = pending.get(el);
  if (!p) return;
  pending.delete(el);
  if (!p.row) {
    page?.unobserve(el);
    return;
  }
  rowObservers.get(p.row)?.unobserve(el);
  for (const q of pending.values()) if (q.row === p.row) return;
  // The row's last pending image.
  rowObservers.get(p.row)?.disconnect();
  rowObservers.delete(p.row);
  rowNear.delete(p.row);
  page?.unobserve(p.row);
}

function fire(el: Element) {
  const p = pending.get(el);
  if (!p) return;
  done(el);
  p.load();
}

function pageObserver(): IntersectionObserver {
  return (page ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (rowNear.has(e.target)) {
        rowNear.set(e.target, e.isIntersecting);
        if (e.isIntersecting) for (const [el, p] of [...pending]) if (p.row === e.target && p.across) fire(el);
      } else if (e.isIntersecting) fire(e.target);
    }
  }, { rootMargin: VIEW_MARGIN }));
}

function rowObserver(row: Element): IntersectionObserver {
  let io = rowObservers.get(row);
  if (!io) {
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const p = pending.get(e.target);
        if (!p) continue;
        p.across = e.isIntersecting;
        if (p.across && rowNear.get(row)) fire(e.target);
      }
    }, { root: row, rootMargin: ROW_MARGIN });
    rowObservers.set(row, io);
    rowNear.set(row, false);
    pageObserver().observe(row);
  }
  return io;
}

/** Whether TV-mode lazy loading applies (TV mode on, and the browser has IntersectionObserver). */
export function lazyArtwork(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('tv') && typeof IntersectionObserver !== 'undefined';
}

/** Call `load` once `el` is near the screen (see above). Returns a function that stops watching. */
export function whenNear(el: Element, load: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    load();
    return () => undefined;
  }
  const row = el.closest('.row-scroller');
  pending.set(el, { load, row, across: false });
  if (row) rowObserver(row).observe(el);
  else pageObserver().observe(el);
  return () => done(el);
}
