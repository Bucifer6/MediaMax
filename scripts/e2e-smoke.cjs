#!/usr/bin/env node
/**
 * End-to-end smoke test: boots a fresh Vibe server (built server + web), generates sample media
 * with ffmpeg, runs first-time setup, scans libraries, then opens every page of the web app in Chromium.
 * Fails on page errors, console errors, 5xx API responses, blank pages, or a player that never starts.
 *
 *   npm run build && node scripts/e2e-smoke.cjs
 *
 * Requires: ffmpeg, and the `playwright` package with Chromium available.
 */
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const port = 18000 + Math.floor(Math.random() * 1000);
const B = `http://127.0.0.1:${port}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mediamax-e2e-'));
const media = path.join(tmp, 'media');
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);

function makeMedia() {
  const movieDir = path.join(media, 'Movies', 'Smoke Test Movie (2024)');
  const showDir = path.join(media, 'TV', 'Smoke Show (2023)', 'Season 01');
  const musicDir = path.join(media, 'Music', 'Smoke Artist', 'Smoke Album');
  const bookDir = path.join(media, 'Audiobooks', 'Smoke Author', 'Smoke Book');
  for (const d of [movieDir, showDir, musicDir, bookDir]) fs.mkdirSync(d, { recursive: true });
  ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '8', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(movieDir, 'Smoke Test Movie (2024).mp4'));
  fs.writeFileSync(path.join(movieDir, 'Smoke Test Movie (2024).en.srt'), '1\n00:00:01,000 --> 00:00:03,000\nHello\n');
  for (const e of [1, 2]) ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(showDir, `Smoke.Show.S01E0${e}.mkv`));
  ff('-f', 'lavfi', '-i', 'sine=frequency=500:d=5', '-metadata', 'artist=Smoke Artist', '-metadata', 'album=Smoke Album', '-metadata', 'title=Smoke Track', '-metadata', 'track=1', '-c:a', 'libmp3lame', path.join(musicDir, '01 - Smoke Track.mp3'));
  ff('-f', 'lavfi', '-i', 'sine=frequency=200:d=5', '-metadata', 'album=Smoke Book', '-metadata', 'artist=Smoke Author', '-c:a', 'libmp3lame', path.join(bookDir, '01.mp3'));
}

async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await fn()) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Tells the server to stop and waits until it has: until then it still writes to its data folder, which is deleted next. */
async function stop(server) {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  const slow = setTimeout(() => server.kill('SIGKILL'), 15000); // it gives itself 10 s
  await gone;
  clearTimeout(slow);
}

/** The movie library's Sort dropdown with the remote only: OK opens the list, OK on a row picks it, Back only closes. */
async function tvDropdown(page, url) {
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const state = () => page.evaluate(() => {
    const sort = document.querySelector('.lib-sort select');
    const a = document.activeElement;
    return { value: sort.value, onSort: a === sort, row: a?.getAttribute('role') === 'option' ? a.textContent.trim() : null, path: location.pathname, open: !!document.querySelector('[role="dialog"] [role="listbox"]') };
  });
  const rows = page.locator('[role="dialog"] [role="option"]');
  const openList = async () => {
    await page.keyboard.press('Enter');
    await rows.first().waitFor({ timeout: 3000 }).catch(() => must(false, 'OK on a dropdown did not open the list'));
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'option', null, { timeout: 3000 }).catch(() => must(false, 'focus did not go to the open list'));
  };
  await page.goto(url, { waitUntil: 'networkidle' });
  const labels = await page.locator('.lib-sort select').evaluate((el) => {
    el.focus();
    return [...el.options].map((o) => o.text);
  });
  const before = await state();
  await openList();
  must((await rows.allTextContents()).map((t) => t.trim()).join('|') === labels.join('|'), 'the list does not show every choice');
  must(await rows.evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().width > 300)), 'the choices are cut off');
  must((await state()).row === labels[0], `the list opened on "${(await state()).row}", not on the current choice "${labels[0]}"`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForFunction((v) => document.querySelector('.lib-sort select').value !== v, before.value, { timeout: 3000 }).catch(() => must(false, 'OK on a choice did not pick it'));
  let s = await state();
  must(!s.open && s.onSort, 'after picking, the list should close with focus back on the dropdown');
  await openList();
  must((await state()).row === labels[1], 'the list did not open again on the new choice');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(300);
  const after = await state();
  must(!after.open && after.onSort && after.value === s.value && after.path === before.path, 'Back should only close the list');
  // LG's pointer remote clicks. Its first choice is the button's own word ("Year") on the page, which says nothing in a list titled "Year".
  await page.locator('.lib-filters select').last().click();
  await rows.first().waitFor({ timeout: 3000 }).catch(() => must(false, 'a click on a dropdown did not open the list'));
  const title = (await page.locator('[role="dialog"] h2').textContent()).trim();
  must((await rows.first().textContent()).trim() !== title, `the first choice in the "${title}" list only repeats its title`);
  // A phone starting a film, or the Guide key, changes the page while the list is open: the list goes with its page.
  await page.evaluate(() => {
    history.pushState({}, '', '/');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.waitForFunction(() => !document.querySelector('[role="listbox"]') && !document.body.classList.contains('modal-open'), null, { timeout: 3000 }).catch(() => must(false, 'the list stayed open over the next page'));
}

/** A dropdown inside a player panel, which keeps keys and clicks to itself and closes on a press outside it. */
async function tvDropdownInPlayer(page, url) {
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const select = page.locator('.vp-panel .segment-submit select');
  const rows = page.locator('[role="dialog"] [role="listbox"] [role="option"]');
  const value = () => select.inputValue({ timeout: 1000 }).catch(() => 'nothing: the panel closed');
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.vp-av-btn', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('video').pause()); // paused, the controls stay up
  await page.locator('.vp-av-btn').click();
  await page.locator('.vp-panel').getByRole('button', { name: /sync/i }).first().click();
  await select.focus();
  await page.keyboard.press('Enter');
  await rows.first().waitFor({ timeout: 3000 }).catch(() => must(false, 'OK did not open the list'));
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'option', null, { timeout: 3000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await rows.first().waitFor({ state: 'detached', timeout: 3000 });
  must((await value()) === 'recap', `OK picked ${await value()}`);
  await select.click();
  await rows.last().waitFor({ timeout: 3000 }).catch(() => must(false, 'a click did not open the list'));
  await rows.last().click();
  await rows.first().waitFor({ state: 'detached', timeout: 3000 });
  must((await value()) === 'credits', `a click picked ${await value()}`);
}

/**
 * Server settings → Transcoding → Other computers, in Basic mode: what is chosen for a computer is saved at once, and it stays so when the page is
 * loaded again and when settings are saved on it.
 */
async function otherComputers(page, url) {
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Other computers', exact: true }) });
  const use = section.getByLabel('Use it');
  const saveChanges = page.getByRole('button', { name: 'Save changes', exact: true });
  const atOnce = page.getByLabel('Max concurrent transcodes');
  const answered = (method, path) => page.waitForResponse((r) => r.request().method() === method && new URL(r.url()).pathname.startsWith(`/api/v1${path}`), { timeout: 5000 });
  const open = async () => {
    await page.goto(url, { waitUntil: 'networkidle' });
    must((await page.getByRole('radiogroup', { name: 'Configuration mode' }).locator('[aria-checked="true"]').textContent({ timeout: 3000 })) === 'Basic', 'the page is not in Basic mode');
    await section.waitFor({ timeout: 3000 }).catch(() => must(false, 'there is no section "Other computers" in Basic mode'));
  };
  const choice = () => use.locator('option:checked').textContent();
  const choose = async (label) => {
    const saved = answered('PATCH', '/admin/workers/');
    await use.selectOption({ label });
    must((await saved).ok(), `"${label}" was refused`);
    must(await saveChanges.isDisabled(), 'the choice waits for "Save changes"');
  };
  const still = async (label, when) => {
    await use.waitFor({ timeout: 3000 }).catch(() => must(false, `${when}: the computer is gone`));
    must((await choice()) === label, `${when}: "Use it" is "${await choice()}", not "${label}"`);
    must(await section.getByText('Garage PC', { exact: true }).isVisible(), `${when}: the computer has another name`);
  };
  await open();
  await section.getByLabel('Name of the computer').fill('Garage PC');
  await section.getByRole('button', { name: 'Pair', exact: true }).click();
  await section.getByText(/^vibe worker --server \S+ --key \S+$/).waitFor({ timeout: 5000 }).catch(() => must(false, 'the command for that computer is not shown'));
  must((await choice()) === 'Not chosen yet', `"Use it" is "${await choice()}" before anybody has chosen`);
  await choose('Automatically');
  await open();
  await still('Automatically', 'after a reload');
  // Chosen after the page has loaded its settings: saving those must not bring the choice of before back.
  await choose('Only when the server is busy');
  await atOnce.fill('7');
  const stored = answered('PUT', '/settings');
  await saveChanges.click();
  must((await stored).ok(), 'the settings were refused');
  await open();
  must((await atOnce.inputValue()) === '7', 'the changed setting was not saved');
  await still('Only when the server is busy', 'after saving other settings');
}

/**
 * The same section when the server is slow or silent. One request at a time for a computer: what is pressed meanwhile does nothing, but of several choices
 * the last is sent once the first is answered, what was chosen stays to be seen, and when nobody answers the card can be used again. The keyboard keeps its place. And the page says that it gets no answer, only until it
 * gets one. (The computer is made up, and this decides when the server answers. The page asks every 5 s: its clock stands still, but for what `askNow`
 * lets go by.)
 */
async function otherComputersWithoutAnswers(page, url) {
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const until = async (is, what) => {
    for (const end = Date.now() + 3000; !(await is()); await page.waitForTimeout(25)) if (Date.now() > end) throw new Error(what);
  };
  const garage = { id: 'garage', name: 'Garage PC', online: true, state: 'ready', use: 'auto', paused: false, report: null, detecting: false, activeJobs: 0, createdAt: '2026-12-29T10:00:00.000Z', lastSeenAt: null };
  let [computers, silent] = [[garage], true];
  let asked = 0;
  /** The requests that wait for their answer. */
  const waiting = [];
  await page.route('**/api/v1/admin/workers', (route) => {
    if (route.request().method() === 'POST') return route.fulfill({ json: { worker: { ...garage, id: 'attic', name: 'Attic' }, key: 'smoke-key' } });
    asked++;
    return silent ? route.abort() : route.fulfill({ json: computers });
  });
  let sent = 0;
  await page.route('**/api/v1/admin/workers/**', (route) => {
    sent++;
    waiting.push(route);
  });
  const answer = async (json, status = 200) => {
    await until(() => waiting.length > 0, 'nothing was sent');
    await waiting.shift().fulfill({ status, json });
  };
  /** The next question of the page is asked now. */
  const askNow = async () => {
    const before = asked;
    await page.clock.fastForward(5000);
    await until(() => asked > before, 'the page no longer asks');
  };
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Other computers', exact: true }) });
  const card = section.getByRole('group', { name: 'Garage PC' });
  const button = (name) => card.getByRole('button', { name });
  const use = card.getByLabel('Use it');
  const choice = () => use.locator('option:checked').textContent();
  const noAnswer = section.getByText('The server doesn\'t answer just now.');
  const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
  const press = async (locator, key) => {
    await locator.focus();
    await page.keyboard.press(key);
  };

  await page.clock.install();
  await page.goto(url);
  await noAnswer.waitFor({ timeout: 5000 }).catch(() => must(false, 'nothing says that the list of computers can\'t be loaded'));
  must((await section.locator('.spinner').count()) === 0, 'the wheel turns beside the error');
  await page.clock.pauseAt(Date.now() + 60_000);
  silent = false;
  await askNow();
  await card.waitFor({ timeout: 3000 }).catch(() => must(false, 'it no longer asks after an error'));
  must((await noAnswer.count()) === 0, 'the error stays when the answer is there');

  silent = true;
  await askNow();
  await page.waitForTimeout(100);
  must((await noAnswer.count()) === 0, 'one question that fails is no reason for a word');
  await askNow();
  await noAnswer.waitFor({ timeout: 3000 }).catch(() => must(false, 'the last states stand there as if they were those of now'));
  must(await card.isVisible(), 'the last known states are gone');
  silent = false;
  await askNow();
  await noAnswer.waitFor({ state: 'detached', timeout: 3000 }).catch(() => must(false, 'the server answers again, and the page says it doesn\'t'));

  // Pause, and more keys than one while it is on its way.
  await press(button('Pause'), 'Enter');
  await until(() => sent === 1, 'Pause sends nothing');
  await page.keyboard.press('Enter');
  must(await focused(button('Pause')), 'the button that was pressed has lost the focus');
  await press(use, 'ArrowDown');
  must((await choice()) === 'Automatically', 'a choice is shown that isn\'t sent');
  await press(button('Test hardware again'), 'Enter');
  // (A request that is sent all the same takes a moment to get here.)
  await page.waitForTimeout(100);
  must(sent === 1, `${sent} requests for one computer at the same time`);
  computers = [{ ...garage, state: 'paused', paused: true }];
  await answer(computers[0]);
  await button('Go on').waitFor({ timeout: 3000 });

  // Choices, step by step with the arrow keys: each is to be seen at once, and the last is sent when the first is answered. When it is refused, what the
  // server has comes back.
  await press(use, 'ArrowDown');
  await until(() => sent === 2, 'the choice isn\'t sent');
  must((await choice()) === 'Only when the server is busy', `"Use it" shows "${await choice()}" while the choice is on its way`);
  await page.keyboard.press('ArrowDown');
  must((await choice()) === 'Never', `"Use it" shows "${await choice()}" after a second choice`);
  await page.waitForTimeout(100);
  must(sent === 2 && (await focused(use)), 'a second choice is sent meanwhile, or the select has lost the focus');
  await answer({ ...computers[0], use: 'busy' });
  await until(() => sent === 3, 'the last choice is never sent');
  must((await choice()) === 'Never', `"Use it" shows "${await choice()}" while the last choice is on its way`);
  must(waiting[0].request().postData() === '{"use":"never"}', `what is sent last is ${waiting[0].request().postData()}`);
  await answer({ error: 'error', message: 'smoke' }, 500);
  await until(async () => (await choice()) === 'Automatically', 'a choice that was refused stays');

  // Nobody answers: the card can be used again all the same.
  await press(button('Go on'), 'Enter');
  await until(() => sent === 4, 'a request that failed blocks the next one');
  await page.clock.fastForward(20_000);
  await page.getByText('Server unreachable').waitFor({ timeout: 3000 }).catch(() => must(false, 'a request that nobody answers never ends'));
  waiting.length = 0;
  await press(button('Go on'), 'Enter');
  computers = [garage];
  await answer(garage);
  await button('Pause').waitFor({ timeout: 3000 });

  // Rename, pressed again while its field is open.
  const field = card.getByLabel('Name of the computer');
  await button('Rename').click();
  await field.fill('Worksh');
  await button('Rename').click();
  must((await field.inputValue()) === 'Worksh' && (await focused(field)), 'Rename pressed again throws the new name away, or doesn\'t go to its field');
  must((await button('Rename').getAttribute('aria-expanded')) === 'true', 'Rename doesn\'t say that its field is open');
  await button('Cancel').click();
  must((await button('Rename').getAttribute('aria-expanded')) === 'false', 'Rename still says that its field is open');

  // Removed meanwhile in another window: that is said, and the card goes at once.
  await press(button('Pause'), 'Enter');
  await answer({ error: 'worker_unknown', message: 'No such worker' }, 404);
  await page.getByText('That computer isn\'t paired any more: it has been removed.').waitFor({ timeout: 3000 });
  await card.waitFor({ state: 'detached', timeout: 3000 }).catch(() => must(false, 'a computer that was removed in another window stays on the page'));
  await askNow();
  await card.waitFor({ timeout: 3000 });

  // What had the focus goes away: the next Tab must not begin at the top of the page.
  await section.getByRole('button', { name: 'Pair', exact: true }).click();
  await press(section.getByRole('button', { name: 'Done' }), 'Enter');
  must(await focused(section.locator('form').getByLabel('Name of the computer')), 'after Done nothing has the focus');
  await press(button('Remove'), 'Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  computers = [];
  await answer({ ok: true });
  await card.waitFor({ state: 'detached', timeout: 3000 });
  must(await focused(section.getByRole('heading', { name: 'Other computers', exact: true })), 'after Remove nothing has the focus');
}

(async () => {
  makeMedia();
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/dist/index.js'], {
    cwd: root,
    env: { ...process.env, MEDIAMAX_DATA: path.join(tmp, 'data'), MEDIAMAX_PORT: String(port), MEDIAMAX_HOST: '127.0.0.1', MEDIAMAX_NO_SCHEDULER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  const failures = [];
  let browser;
  try {
    await waitFor(async () => (await fetch(`${B}/api/v1/system/info`)).ok, 30000, 'server start');
    const setup = await (await fetch(`${B}/api/v1/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ serverName: 'Smoke Test', username: 'admin', password: 'smoke-pass' }) })).json();
    const token = setup.token;
    if (!token) throw new Error('Setup failed: ' + JSON.stringify(setup));
    const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const api = async (p, init) => (await fetch(`${B}/api/v1${p}`, { headers: H, ...init })).json();
    for (const [name, type, dir] of [['Movies', 'movies', 'Movies'], ['TV', 'shows', 'TV'], ['Music', 'music', 'Music'], ['Audiobooks', 'audiobooks', 'Audiobooks']]) {
      await api('/libraries', { method: 'POST', body: JSON.stringify({ name, type, paths: [path.join(media, dir)], fetchMetadata: false }) });
    }
    await waitFor(async () => {
      const libs = await api('/libraries');
      return libs.length === 4 && libs.every((l) => !l.scanning && l.itemCount > 0);
    }, 60000, 'library scans');
    const pick = async (q) => (await api('/items?' + q)).items?.[0]?.id;
    const movie = await pick('type=movie');
    const ids = [movie, await pick('type=show'), await pick('type=album'), await pick('type=artist'), await pick('type=audiobook'), await pick('type=episode')].filter(Boolean);
    const libs = await api('/libraries');
    const users = await api('/users');
    // Account profiles: a kids profile makes "Who's watching?" and Settings → Profiles show something.
    const kid = await api('/profiles', { method: 'POST', body: JSON.stringify({ displayName: 'Smoke Kid', isKids: true, avatarId: 'panda' }) });
    if (!kid.id) failures.push('profiles: could not create a profile: ' + JSON.stringify(kid).slice(0, 200));
    // Discovery: put the movie on My List and check the new endpoints answer.
    if (movie) await api(`/items/${movie}/watchlist`, { method: 'POST' });
    const list = await api('/watchlist');
    if (!list.items?.some((i) => i.id === movie)) failures.push('discovery: movie missing from /watchlist');
    const cal = await api('/calendar');
    if (!Array.isArray(cal.entries)) failures.push('discovery: /calendar returned no entries array');
    const notes = await api('/notifications');
    if (typeof notes.unread !== 'number') failures.push('discovery: /notifications returned no unread count');
    const pages = ['/', '/search?q=smoke', '/livetv', '/livetv/guide', '/dvr', '/playlists', '/collections', '/link', '/wrapped', '/podcasts', '/dj', '/admin/security', '/watch/multiview', '/settings', '/discover', '/requests', '/my-list', '/calendar', '/settings/browsing',
      ...libs.map((l) => `/library/${l.id}`), ...ids.map((i) => `/item/${i}`),
      '/admin', '/admin/libraries', '/admin/stats', '/admin/users', `/admin/users/${users[0].id}/wrapped`, '/admin/livetv', '/admin/channels', '/admin/guide', '/admin/guide?tab=matching',
      '/admin/branding', '/admin/settings', '/admin/settings?tab=arr', '/admin/downloads', '/admin/plugins', '/admin/plugins?tab=catalog', '/admin/plugins?tab=repositories', '/admin/tasks', '/admin/activity', '/admin/devices',
      '/settings/security', '/profiles', '/settings/profiles', '/issues', '/issues/not-a-real-issue', '/admin/settings?tab=requests', '/admin/settings?tab=notifications', '/admin/invites', '/admin/backups', '/admin/remote', '/invite/not-a-real-code',
      ...libs.filter((l) => l.type === 'audiobooks').map((l) => `/library/${l.id}?series=Smoke%20Series`),
      '/help', '/help?q=subtitles', '/help/why-transcoding', '/help/admin-network', '/help/not-a-real-article'];

    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const page = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
    let current = '';
    page.on('pageerror', (e) => failures.push(`${current}: page error: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/status of 404/.test(m.text())) failures.push(`${current}: console error: ${m.text().slice(0, 200)}`);
    });
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.status() >= 500) failures.push(`${current}: HTTP ${r.status()} ${r.url().replace(B, '').replace(/token=[^&]+/, 'token=…')}`);
    });
    await page.goto(B + '/');
    await page.evaluate((t) => localStorage.setItem('mm.token', t), token);
    for (const p of pages) {
      current = p;
      await page.goto(B + p, { waitUntil: 'networkidle', timeout: 20000 }).catch((e) => failures.push(`${p}: navigation: ${e.message.split('\n')[0]}`));
      await page.waitForTimeout(400);
      const text = (await page.evaluate(() => document.body.innerText || '')).trim();
      if (text.length < 20) failures.push(`${p}: page looks blank`);
      if (/something went wrong/i.test(text)) failures.push(`${p}: error boundary shown`);
    }
    // Player: the video element must start (direct play or HLS).
    current = `/play/${movie}`;
    await page.goto(`${B}/play/${movie}`, { waitUntil: 'networkidle' });
    const started = await page.waitForFunction(() => {
      const v = document.querySelector('video');
      return !!v && (v.readyState >= 2 || v.currentTime > 0);
    }, null, { timeout: 20000 }).then(() => true).catch(() => false);
    if (!started) failures.push('player: video never became ready');
    // TV mode: OK on a dropdown opens Vibe's own list. The TV browser's own one is drawn as narrow as the button, in a
    // corner of the screen, and can't be styled.
    current = 'TV dropdown';
    await tvDropdown(page, `${B}/library/${libs.find((l) => l.type === 'movies').id}?tv=1`).catch((e) => failures.push(`TV dropdown: ${e.message.split('\n')[0]}`));
    current = 'TV dropdown in the player';
    await tvDropdownInPlayer(page, `${B}/play/${movie}?start=0`).catch((e) => failures.push(`TV dropdown in the player: ${e.message.split('\n')[0]}`));
    await page.goto(`${B}/?tv=0`);
    current = 'Other computers';
    await otherComputers(page, `${B}/admin/settings?tab=transcoding`).catch((e) => failures.push(`Other computers: ${e.message.split('\n')[0]}`));
    // (A page of its own: requests that fail are no mistake there.)
    const withoutAnswers = await page.context().newPage();
    withoutAnswers.on('pageerror', (e) => failures.push(`Other computers without answers: page error: ${e.message}`));
    await otherComputersWithoutAnswers(withoutAnswers, `${B}/admin/settings?tab=transcoding`).catch((e) => failures.push(`Other computers without answers: ${e.message.split('\n')[0]}`));
    await withoutAnswers.close();
    // Help Centre API: index, search, an article, and admin-only articles hidden from signed-out readers.
    const helpIdx = await (await fetch(`${B}/api/v1/help`)).json();
    if (!helpIdx.sections?.length) failures.push('help: empty index');
    if ((await fetch(`${B}/api/v1/help/admin-network`)).status !== 404) failures.push('help: admin article visible without signing in');
    const helpSearch = await (await fetch(`${B}/api/v1/help/search?q=subtitels`)).json();
    if (!helpSearch.results?.some((r) => r.slug === 'subtitles')) failures.push('help: typo search found nothing');
    const helpArticle = await (await fetch(`${B}/api/v1/help/welcome`)).json();
    if (!/Smoke Test/.test(helpArticle.title ?? '')) failures.push('help: product name not filled in: ' + helpArticle.title);
    console.log(`Visited ${pages.length + 1} pages.`);
  } catch (e) {
    failures.push(`setup: ${e.message}`);
  } finally {
    await browser?.close();
    await stop(server);
  }
  if (/\[ERROR\]/.test(serverLog)) failures.push('server logged errors:\n' + serverLog.split('\n').filter((l) => l.includes('[ERROR]')).slice(0, 10).join('\n'));
  fs.rmSync(tmp, { recursive: true, force: true });
  if (failures.length) {
    console.error(`E2E smoke test FAILED (${failures.length}):\n - ` + [...new Set(failures)].join('\n - '));
    process.exit(1);
  }
  console.log('E2E smoke test passed.');
})();
