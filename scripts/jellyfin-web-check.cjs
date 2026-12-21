#!/usr/bin/env node
/**
 * Headless-browser check of Jellyfin's website served by Vibe at /jellyfin/web/ (Jellyfin apps switched on and the
 * website installed). Signs in, plays the first movie, opens the user-settings pages and, with --admin, the dashboard.
 *
 *   NODE_PATH=$(npm root -g) node scripts/jellyfin-web-check.cjs <baseUrl> <user> <password> [--admin]
 *
 * Fails on: a console message about the Content-Security-Policy or "Refused to", a page error, a response of 500 or
 * more, or a video that never advances. Prints every 404 under /jellyfin/ that is not a static file.
 */
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const admin = args.includes('--admin');
const [rawBase, user, password] = args.filter((a) => a !== '--admin');
if (!rawBase || !user || password === undefined) {
  console.error('Usage: node scripts/jellyfin-web-check.cjs <baseUrl> <user> <password> [--admin]');
  process.exit(2);
}
const origin = rawBase.replace(/\/+$/, '').replace(/\/jellyfin(\/web)?$/i, '');
const web = `${origin}/jellyfin/web/`;

const failures = [];
const notFound = new Set();
let stage = 'start';
const fail = (m) => { failures.push(m); console.log('FAIL ' + m); };

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('console', (m) => {
    const t = m.text();
    if (/Content-Security-Policy|Refused to/i.test(t)) fail('CSP: ' + t.slice(0, 300));
  });
  page.on('pageerror', (e) => {
    const text = String((e && e.stack) || e);
    // Jellyfin's own scroll buttons call scrollHandler on the next frame, which fails when the page has just changed
    // (an upstream race, seen with any server). Printed, not counted.
    if (/scrollHandler is not a function/.test(text)) { console.log('NOTE website race: ' + text.split('\n')[0]); return; }
    fail(`page error (${stage}): ` + String((e && e.stack) || e).split('\n').slice(0, 5).join(' / ').slice(0, 500));
  });
  page.on('response', (r) => {
    const status = r.status();
    const url = r.url();
    if (status >= 500) fail(`${status} ${url}`);
    else if (status === 404 && /\/jellyfin\//i.test(url) && !/\.(js|css|png|jpg|svg|woff2?|ico|map|json|webp|ttf|html|txt)(\?|$)/i.test(url)) notFound.add(url);
  });

  try {
    stage = 'sign-in';
    await page.goto(web, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.btnManual, .manualLoginForm', { timeout: 60000 });
    if (await page.locator('.btnManual').isVisible().catch(() => false)) await page.click('.btnManual');
    await page.fill('#txtManualName', user);
    await page.fill('#txtManualPassword', password);
    await page.click('.manualLoginForm [type=submit]');
    await page.waitForFunction(() => window.ApiClient && window.ApiClient.getCurrentUserId && window.ApiClient.getCurrentUserId() && document.querySelector('.homePage, .skinHeader .headerUserButton:not(.hide)'), null, { timeout: 60000 });
    console.log('PASS signed in');

    stage = 'home page';
    const movieId = await page.evaluate(async () => {
      const c = window.ApiClient;
      const r = await c.getItems(c.getCurrentUserId(), { Recursive: true, IncludeItemTypes: 'Movie', Limit: 1 });
      return r.Items[0] && r.Items[0].Id;
    });
    if (!movieId) throw new Error('the library has no movie to play');
    await page.evaluate((id) => { location.hash = '#/details?id=' + id; }, movieId);
    stage = 'details page';
    await page.waitForSelector('.mainDetailButtons .btnPlay', { state: 'visible', timeout: 30000 });
    stage = 'playback';
    await page.click('.mainDetailButtons .btnPlay');
    const advanced = await page
      .waitForFunction(() => { const v = document.querySelector('video'); return !!v && v.currentTime > 2; }, null, { timeout: 30000 })
      .then(() => true, () => false);
    if (advanced) console.log('PASS the video advanced past 2 s');
    else fail('the video never advanced past 2 s in 30 s');

    const pages = ['mypreferencesmenu', 'mypreferencesdisplay', 'mypreferenceshome', 'mypreferencesplayback', 'mypreferencessubtitles'];
    if (admin) pages.push('dashboard', 'dashboard/users', 'dashboard/libraries');
    const userId = await page.evaluate(() => window.ApiClient.getCurrentUserId());
    for (const p of pages) {
      // The settings pages take the user id in the address, as the menu's own links do.
      stage = p;
      const hash = p.startsWith('mypreferences') && p !== 'mypreferencesmenu' ? `${p}?userId=${userId}` : p;
      await page.evaluate((h) => { location.hash = '#/' + h; }, hash);
      await page.waitForTimeout(3000);
      const shown = await page.evaluate(() => document.querySelectorAll('.page:not(.hide), [data-role=page]:not(.hide), #reactRoot form, .content-primary').length);
      if (!shown) fail(`#/${p} showed no page`);
      else console.log(`PASS opened #/${p}`);
    }
  } catch (e) {
    fail(String(e && e.message ? e.message : e));
    await page.screenshot({ path: 'jellyfin-web-check-failure.png' }).catch(() => {});
  }

  await browser.close();
  if (notFound.size) {
    console.log('\n404 under /jellyfin/ that are not static files (for the PR notes):');
    for (const u of notFound) console.log('  ' + u);
  }
  console.log(failures.length ? `\n${failures.length} problem(s)` : '\nAll checks PASSED');
  process.exit(failures.length ? 1 : 0);
})();
