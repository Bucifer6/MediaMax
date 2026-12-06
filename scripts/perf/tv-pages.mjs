/**
 * How fast each page opens in TV mode, against the seeded large library (see run.mjs / seed.mjs).
 *
 *   node scripts/perf/tv-pages.mjs [--label=after] [--repo=<checkout with built server + web>] [--cpu=4] [--runs=3]
 *                                  [--only=home,movies,...]
 *
 * For each page, a fresh TV-mode tab (?tv=1, 1920×1080, CPU throttled ≈ a TV) loads the page straight from the
 * address bar and records: the time until its content is on screen (a selector per page, timed in the page by a
 * MutationObserver), API and image bytes, image requests, DOM nodes and focusable elements once loaded, and long
 * tasks. Prints medians and writes scripts/perf/results/tv-pages-<label>.json.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { bootServer } from '../screenshots/lib/server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d;
const label = arg('label', 'run');
const serverRepo = path.resolve(arg('repo', repo));
const cpu = Number(arg('cpu', '4'));
const runs = Number(arg('runs', '3'));
const cacheRoot = arg('cache', path.join(os.tmpdir(), 'mediamax-perf'));
const pristine = path.join(cacheRoot, `seed-${arg('scale', '1')}`);
if (!fs.existsSync(path.join(pristine, 'perf-manifest.json'))) {
  console.error(`No seeded data at ${pristine}: run node scripts/perf/run.mjs once first (or pass --cache=).`);
  process.exit(2);
}
const work = path.join(cacheRoot, `tv-pages-${label}`);
fs.rmSync(work, { recursive: true, force: true });
fs.cpSync(pristine, work, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(work, 'perf-manifest.json'), 'utf8'));
const user = manifest.tokens.find((t) => !t.admin && !t.restricted);
const S = manifest.sample;

/** Page → [path, selector that means "its content is on screen"]. */
const PAGES = {
  home: ['/', '.home-rows a.card[href^="/item/"]'],
  movies: [`/library/${manifest.libraries.movies}`, '.grid a.card[href^="/item/"]'],
  shows: [`/library/${manifest.libraries.shows}`, '.grid a.card[href^="/item/"]'],
  movie: [`/item/${S.movie}`, '.tp-actions button'],
  show: [`/item/${S.show}`, '.tp-actions button'],
  episode: [`/item/${S.episode}`, '.tp-actions button'],
  livetv: ['/livetv', '.channel-row'],
  guide: ['/livetv/guide', '.guide-row .guide-prog'],
  search: ['/search?q=the', '.card[href^="/item/"]'],
  mylist: ['/my-list', 'main h1'],
};
const only = arg('only', Object.keys(PAGES).join(',')).split(',');

const server = await bootServer({ repo: serverRepo, data: work });
process.on('exit', () => {
  try {
    server.proc.kill('SIGKILL');
  } catch { /* gone */ }
});
const browser = await chromium.launch();
const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);

async function measure(name, [p, sel]) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addInitScript(([token, sel]) => {
    try {
      localStorage.setItem('mm.token', token);
      localStorage.setItem('mm.whatsNewSeen', '999');
      localStorage.setItem('mm.tv', '1');
    } catch { /* ignore */ }
    window.__lt = [];
    try {
      new MutationObserver((_, obs) => {
        if (document.querySelector(sel)) {
          window.__seen = performance.now();
          obs.disconnect();
        }
      }).observe(document, { childList: true, subtree: true });
    } catch { /* ignore */ }
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) window.__lt.push(e.duration);
      }).observe({ type: 'longtask', buffered: true });
    } catch { /* unsupported */ }
  }, [user.token, sel]);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const bytes = { api: 0, img: 0, imgN: 0, apiN: 0 };
  const apis = new Map();
  page.on('response', async (res) => {
    const u = new URL(res.url());
    if (!u.pathname.startsWith('/api/')) return;
    const len = (await res.body().catch(() => Buffer.alloc(0))).length;
    if (u.pathname.startsWith('/api/v1/images/')) {
      bytes.img += len;
      bytes.imgN++;
    } else {
      bytes.api += len;
      bytes.apiN++;
      const k = u.pathname.replace(/[a-z0-9]{7,}/g, ':id');
      apis.set(k, (apis.get(k) ?? 0) + len);
    }
  });
  await page.goto(`${server.base}${p}${p.includes('?') ? '&' : '?'}tv=1`, { waitUntil: 'commit' });
  await page.waitForSelector(sel, { timeout: 60000, state: 'attached' });
  const contentMs = Math.round(await page.evaluate(() => window.__seen ?? performance.now()));
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(500);
  const dom = await page.evaluate(() => ({
    nodes: document.getElementsByTagName('*').length,
    focusables: document.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"]), input, select').length,
    cards: document.querySelectorAll('.card').length,
    lt: window.__lt,
  }));
  await ctx.close();
  return {
    contentMs, apiKB: Math.round(bytes.api / 1024), apiN: bytes.apiN, imgKB: Math.round(bytes.img / 1024), imgN: bytes.imgN,
    nodes: dom.nodes, focusables: dom.focusables, cards: dom.cards,
    longTaskMs: Math.round(dom.lt.reduce((a, b) => a + b, 0)),
    apis: [...apis].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${Math.round(v / 1024)}KB`),
  };
}

const out = { label, date: new Date().toISOString(), cpuThrottle: cpu, runs, pages: {} };
try {
  // One warm-up load, so the first page doesn't pay for the server's cold caches.
  await measure('warmup', PAGES.home);
  for (const name of only) {
    const all = [];
    for (let r = 0; r < runs; r++) all.push(await measure(name, PAGES[name]));
    const m = (k) => med(all.map((x) => x[k]));
    const row = { contentMs: m('contentMs'), apiKB: m('apiKB'), apiN: m('apiN'), imgKB: m('imgKB'), imgN: m('imgN'), nodes: m('nodes'), focusables: m('focusables'), cards: m('cards'), longTaskMs: m('longTaskMs'), apis: all[0].apis };
    out.pages[name] = row;
    console.log(`${name.padEnd(8)} content ${String(row.contentMs).padStart(5)}ms  API ${row.apiKB}KB/${row.apiN}  img ${row.imgKB}KB/${row.imgN}  DOM ${row.nodes}  focusable ${row.focusables}  cards ${row.cards}  long tasks ${row.longTaskMs}ms   [${row.apis.join(', ')}]`);
  }
} finally {
  await browser.close();
  fs.mkdirSync(path.join(repo, 'scripts/perf/results'), { recursive: true });
  fs.writeFileSync(path.join(repo, `scripts/perf/results/tv-pages-${label}.json`), JSON.stringify(out, null, 1));
  server.proc.kill('SIGKILL');
}
process.exit(0);
