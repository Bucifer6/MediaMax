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
const crypto = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { WebSocket } = require('ws');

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
  // As released, on a server that nobody has changed: Vibe Worker can be had, and computers may ask.
  const mayAsk = section.getByLabel('New computers may ask to join');
  await mayAsk.waitFor({ timeout: 5000 }).catch(() => must(false, 'there is no switch for new computers'));
  must(await mayAsk.isChecked(), 'new computers may not ask to join');
  // (Which version there is this server can't ask here. Then the link leads to the page with all downloads.)
  await section.getByRole('link', { name: 'Download Vibe Worker' }).waitFor({ timeout: 5000 }).catch(() => must(false, 'there is no download'));
  await section.getByLabel('Update the other computers automatically').waitFor({ timeout: 5000 }).catch(() => must(false, 'there is no switch for updates'));
  must(await section.getByText('Install Vibe Worker there and approve it here.').isVisible(), 'the section doesn\'t say how a computer is added');
  await section.getByText('Linux, Mac or Docker: pair with a command', { exact: true }).click();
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

/** What a server without Vibe Worker says of computers that ask while none does. */
const NOBODY_ASKS = { out: false, mayAsk: true, requests: [], seen: [], limited: [], download: null };

/**
 * A computer that asks this server whether it may help, as far as it takes until an administrator can see that. `code`: as a page shows it. `end`: the last
 * thing that it hears, once it does. `leaves`: it is switched off. `localAddress`: from where (five may ask from one address within ten minutes).
 */
async function computerAsks(name, localAddress = '127.0.0.1') {
  const { addressOf, codeOf, newKeys, openSays, promiseOf, signed } = await import('../server/dist/services/workers/proof.js');
  const bytes = (text) => Buffer.from(text, 'base64url');
  const text = (b) => b.toString('base64url');
  const { publicKey, privateKey } = newKeys();
  const key = bytes(publicKey);
  const nonce = crypto.randomBytes(32);
  const ws = new WebSocket(`${B.replace('http', 'ws')}/api/v1/workers/pair`, { localAddress });
  const say = (m) => ws.send(JSON.stringify(m));
  const [{ socket }] = await once(ws, 'upgrade');
  const [port, address] = [socket.localPort, addressOf(socket.remoteAddress, socket.remotePort)];
  if (ws.readyState !== WebSocket.OPEN) await once(ws, 'open');
  const asker = { code: '', end: null, leaves: () => ws.terminate() };
  let waits;
  const waiting = new Promise((resolve) => (waits = resolve));
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.type === 'ping') return say({ type: 'pong' });
    if (m.type === 'offer') {
      const talk = { serverId: m.id, server: bytes(m.key), worker: key, workerNonce: nonce, serverNonce: bytes(m.nonce), address };
      const code = codeOf(talk);
      asker.code = `${code.slice(0, 3)} ${code.slice(3)}`;
      return say({ type: 'open', nonce: text(nonce), proof: signed(openSays(talk), privateKey) });
    }
    if (m.type !== 'waiting') asker.end = m;
    waits();
  });
  say({ type: 'ask', v: 1, name, host: name, version: '1.0.69', platform: 'win32', arch: 'x64', key: text(key), promise: text(promiseOf(key, nonce)), port });
  await waiting;
  if (asker.end) throw new Error(`${name} may not ask: ${JSON.stringify(asker.end)}`);
  return asker;
}

/**
 * Computers that ask to help, on Overview and in Other computers: the one whose code is on the card is the one that gets in or not, whatever the others do
 * meanwhile, and the page says what has become of it. (Nothing here looks at the words about the home network: in a container a server doesn't know that.)
 */
async function computersAsk(page, api) {
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const until = async (is, what) => {
    for (const end = Date.now() + 5000; !(await is()); await page.waitForTimeout(25)) if (Date.now() > end) throw new Error(what);
  };
  const cards = page.getByRole('group', { name: 'Laptop wants to help convert films' });
  const card = (asker) => cards.filter({ hasText: asker.code });
  const button = (asker, name) => card(asker).getByRole('button', { name });
  // (The section asks every 5 s.)
  const comes = (asker, where) => card(asker).waitFor({ timeout: 8000 }).catch(() => must(false, `${where}: no card with the code ${asker.code}`));
  const goes = (asker, what) => card(asker).waitFor({ state: 'detached', timeout: 8000 }).catch(() => must(false, what));
  const hears = (asker, type, name) => until(() => asker.end?.type === type && asker.end.name === name, `a computer should hear "${type}" ${name ?? ''}`).catch((e) => must(false, `${e.message}, not ${JSON.stringify(asker.end)}`));
  const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
  const says = (text) => page.getByText(text, { exact: true }).waitFor({ timeout: 8000 }).catch(() => must(false, `nothing says "${text}"`));
  const noLongerAsks = 'Laptop no longer asks to help. If it has been approved, it is listed under Admin → Transcoding → Other computers.';
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Other computers', exact: true }) });
  /** It stands in the list, and helps. */
  const helps = async (name) => {
    const use = section.getByRole('group', { name, exact: true }).getByLabel('Use it');
    await use.waitFor({ timeout: 8000 }).catch(() => must(false, `${name} isn't in the list`));
    must((await use.locator('option:checked').textContent()) === 'Automatically', `${name} doesn't help automatically`);
  };
  /** The next Approve only gets to the server when this is called. */
  const holdApprove = async () => {
    let go;
    const gone = new Promise((resolve) => (go = resolve));
    await page.route('**/api/v1/admin/workers/asking/*/approve', async (route) => {
      await gone;
      await route.continue();
    }, { times: 1 });
    return go;
  };
  /** Its buttons can be pressed, or its card has gone. (They can't within the first moment after the cards have changed.) */
  const ready = (asker) => until(() => button(asker, 'Approve').evaluateAll((all) => all.every((b) => !b.hasAttribute('aria-disabled'))), 'the buttons of a card can\'t be pressed');
  /**
   * From now on somebody presses as soon as the card of `gone` has gone, in the place where its Approve was, or without `gone` on the first card as soon as it
   * comes, and once more as late as the second press of a slow double click. Answers what tells whether that was Approve on the card that is the first one then,
   * and whether it was within 8 s.
   */
  const pressesThen = async (gone) => {
    if (gone) await button(gone, 'Approve').scrollIntoViewIfNeeded();
    await page.evaluate((code) => {
      const approve = (of) => [...document.querySelectorAll('.oc-asks .oc-card')].find((el) => !of || el.querySelector('.oc-code').textContent.replace(/\s/g, ' ') === of)?.querySelector('.btn-primary');
      const box = code && approve(code).getBoundingClientRect();
      window.pressed = new Promise((resolve) => {
        const watch = new MutationObserver(() => {
          const first = approve();
          if (code ? approve(code) : !first) return;
          watch.disconnect();
          const press = () => {
            const under = box ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('button') : first;
            under?.click();
            return !!under && under === first;
          };
          const atOnce = press();
          setTimeout(() => resolve(press() && atOnce), 600);
        });
        watch.observe(document.body, { childList: true, subtree: true });
        setTimeout(() => resolve(false), 8000);
      });
    }, gone?.code);
    return () => page.evaluate(() => window.pressed);
  };
  let approvals = 0;
  page.on('request', (r) => {
    if (/\/asking\/[^/]+\/approve$/.test(r.url())) approvals++;
  });

  await api('/admin/workers/asking', { method: 'PUT', body: JSON.stringify({ mayAsk: true }) });
  await page.goto(`${B}/admin`, { waitUntil: 'networkidle' });
  must((await cards.count()) === 0, 'a card is there before anybody asks');
  const cameUnderThePointer = await pressesThen(null);
  const first = await computerAsks('Laptop');
  // (By itself Overview would ask only after 15 s: this comes with the line in the bell.)
  must(await cameUnderThePointer(), 'Overview: no card to press Approve on');
  await ready(first);
  must(approvals === 0 && first.end === null, 'a press counts on a card that has just come under the pointer');
  await comes(first, 'Overview');
  await card(first).getByText('Approve only if that computer shows the same code. It can then read the films it converts.').waitFor({ timeout: 1000 });
  await button(first, 'Approve').focus();
  await page.keyboard.press('Enter');
  await hears(first, 'approved', 'Laptop');
  await goes(first, 'a request that was answered stays on Overview');
  await says('Laptop is approved. It is now listed under Admin → Transcoding → Other computers.');
  must((await page.getByText(noLongerAsks).count()) === 0, 'what was answered here is said to have gone');
  must(await focused(page.getByRole('heading', { level: 1 })), 'after Approve on Overview nothing has the focus');

  await page.goto(`${B}/admin/settings?tab=transcoding`, { waitUntil: 'networkidle' });
  must((await page.getByRole('radiogroup', { name: 'Configuration mode' }).locator('[aria-checked="true"]').textContent({ timeout: 3000 })) === 'Basic', 'the page is not in Basic mode');
  await helps('Laptop');

  // Two with one name: the later one is approved, and the other one goes away before the server hears of that.
  const [second, third] = [await computerAsks('Laptop'), await computerAsks('Laptop')];
  await comes(second, 'Other computers');
  await comes(third, 'Other computers');
  const codes = await cards.locator('.oc-code').allTextContents();
  must(codes.map((code) => code.replace(/\s/g, ' ')).join() === [second.code, third.code].join(), `not the oldest first: ${codes}`);
  const go = await holdApprove();
  await button(third, 'Approve').click();
  await until(async () => (await button(third, 'Decline').getAttribute('aria-disabled')) === 'true', 'Decline looks as if it could be pressed while Approve is on its way');
  await button(third, 'Decline').click({ force: true });
  must((await button(second, 'Approve').getAttribute('aria-disabled')) === 'true', 'another computer can be approved while an answer is on its way');
  second.leaves();
  await goes(second, 'the card of a computer that has gone stays');
  await says(noLongerAsks);
  go();
  await hears(third, 'approved', 'Laptop (2)');
  await goes(third, 'a request that was answered stays in Other computers');
  await helps('Laptop (2)');
  must(second.end === null, 'the computer that was not pressed has heard something');
  must((await section.getByRole('group', { name: /^Laptop/ }).count()) === 2, 'there aren\'t two laptops in the list');
  must(await focused(section.getByRole('heading', { name: 'Other computers', exact: true })), 'after Approve in Other computers nothing has the focus');

  const fourth = await computerAsks('Laptop');
  await comes(fourth, 'Other computers');
  await button(fourth, 'Decline').click();
  await hears(fourth, 'declined');
  await goes(fourth, 'a request that was declined stays');
  await says('Laptop is declined.');

  // The next card moves up under the pointer: whoever presses twice, or just then, hasn't compared its code.
  const three = [];
  for (let n = 0; n < 3; n++) three.push(await computerAsks('Laptop', '127.0.0.2'));
  for (const asker of three) await comes(asker, 'Other computers');
  await ready(three[0]);
  const sent = approvals;
  const afterAnswer = await pressesThen(three[0]);
  await button(three[0], 'Approve').dblclick();
  await hears(three[0], 'approved', 'Laptop (3)');
  const movedUp = await afterAnswer();
  await ready(three[1]);
  must(approvals === sent + 1 && three[1].end === null, 'a double click on Approve approves the next computer too');
  must(movedUp, 'the next card didn\'t move up under the pointer after an answer');
  const afterLeaving = await pressesThen(three[1]);
  three[1].leaves();
  const movedUpToo = await afterLeaving();
  await ready(three[2]);
  must(approvals === sent + 1 && three[2].end === null, 'a press approves the computer whose card has just moved up');
  must(movedUpToo, 'the next card didn\'t move up under the pointer when a computer had gone');
  // (Pressed on its icon, which the wheel replaces, and the page hears once more of those that ask before the answer is there.)
  const letGo = await holdApprove();
  await button(three[2], 'Approve').locator('svg').click();
  await page.waitForResponse((r) => r.url().endsWith('/admin/workers/asking'), { timeout: 8000 });
  await page.waitForTimeout(200);
  letGo();
  await hears(three[2], 'approved', 'Laptop (4)');
  await goes(three[2], 'a request that was answered stays in Other computers');
  must(await focused(section.getByRole('heading', { name: 'Other computers', exact: true })), 'after Approve pressed on its icon nothing has the focus');

  // It is approved, but the answer about that never gets here: its card goes, and nobody is told that it came to nothing.
  const lost = await computerAsks('Laptop', '127.0.0.2');
  await comes(lost, 'Other computers');
  await ready(lost);
  await page.locator('.toast').first().waitFor({ state: 'detached', timeout: 8000 });
  await page.route('**/api/v1/admin/workers/asking/*/approve', async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await button(lost, 'Approve').click();
  await hears(lost, 'approved', 'Laptop (5)');
  await says('Cannot reach the server');
  await goes(lost, 'a request that was answered stays when the answer about that is lost');
  await says(noLongerAsks);
  await helps('Laptop (5)');

  // It goes away, and the page only hears of that when somebody presses.
  const fifth = await computerAsks('Laptop');
  await comes(fifth, 'Other computers');
  await page.locator('.toast').first().waitFor({ state: 'detached', timeout: 8000 });
  await page.route('**/api/v1/admin/workers/asking', (route) => route.abort());
  fifth.leaves();
  await until(async () => (await api('/admin/workers/asking')).requests.length === 0, 'the server keeps the request of a computer that has gone');
  await button(fifth, 'Approve').click();
  await says(noLongerAsks);
  await goes(fifth, 'a request that is gone stays after Approve');

  // What the server knows of a computer already. (Made up: here it knows none of them.)
  const request = { name: 'Laptop', host: 'laptop', platform: 'win32', arch: 'x64', version: '1.0.69', address: '192.168.1.31', via: null, place: 'home', askedAt: new Date().toISOString(), expiresAt: '', before: null, helpsAlready: null, namesake: false };
  await page.route('**/api/v1/admin/workers/asking', (route) => route.fulfill({ json: { ...NOBODY_ASKS, requests: [
    { ...request, id: 'a', code: '111111', helpsAlready: 'Study' }, { ...request, id: 'b', code: '222222', namesake: true }, { ...request, id: 'c', code: '333333', before: 'Old laptop' },
  ] } }));
  for (const [code, text] of [
    ['111 111', 'Study already helps, started by command. After Approve only this one gets films.'],
    ['222 222', 'Another computer with this name helps already. If it is this same PC, set the other entry to Never after Approve.'],
    ['333 333', 'It was approved before as Old laptop.'],
  ]) {
    await comes({ code }, 'Other computers');
    must(await card({ code }).getByText(text).isVisible(), `the card doesn't say "${text}"`);
  }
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
  let [computers, silent, asksSilent, out, version] = [[{ ...garage, update: 'wanted' }], true, true, false, '1.0.70'];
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
  await page.route('**/api/v1/admin/workers/asking', (route) => (asksSilent ? route.abort() : route.fulfill({ json: { ...NOBODY_ASKS, out } })));
  await page.route('**/api/v1/system/info', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), version } });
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
  const says = (text) => card.getByText(text, { exact: true }).waitFor({ timeout: 3000 }).catch(() => must(false, `nothing says "${text}"`));
  await says('Vibe 1.0.70 is ready for it.');

  // Nothing is heard of new computers yet: one can be paired by the command all the same, and what somebody has written there stays when the answer comes.
  const pairName = section.locator('form').getByLabel('Name of the computer');
  await pairName.fill('Attic', { timeout: 3000 }).catch(() => must(false, 'no computer can be paired while nothing is heard of new ones'));
  asksSilent = false;
  const program = section.getByRole('link', { name: 'Download Vibe Worker' });
  const nowItSays = async (isOut) => {
    out = isOut;
    await Promise.all([page.waitForResponse((r) => r.url().endsWith('/admin/workers/asking'), { timeout: 5000 }), askNow()]);
    await page.waitForTimeout(100);
    must((await program.isVisible()) === isOut, `the program is ${isOut ? 'out, and there is no download' : 'not out, and there is a download'}`);
  };
  await nowItSays(false);
  must((await pairName.inputValue()) === 'Attic', 'what was written for the command is gone');
  // And the program is out after all, so that the form stands in another place: whoever is at it goes on there, and the command, which is shown only once, stays.
  await nowItSays(true);
  must((await pairName.isVisible()) && (await pairName.inputValue()) === 'Attic', 'what was written for the command is gone once the program is out');
  must(await focused(pairName), 'whoever writes the name can\'t go on once the program is out');
  await page.keyboard.type(' PC');
  must((await pairName.inputValue()) === 'Attic PC', `the name is "${await pairName.inputValue()}" when somebody goes on writing`);
  await page.keyboard.press('Enter');
  const command = section.getByText(/^vibe worker --server \S+ --key smoke-key$/);
  await command.waitFor({ timeout: 3000 }).catch(() => must(false, 'the command isn\'t shown'));
  for (const isOut of [false, true]) {
    await nowItSays(isOut);
    must(await command.isVisible(), `the command that was just made is gone once the program is ${isOut ? 'out' : 'not out'}`);
  }
  await section.getByRole('button', { name: 'Done' }).click();
  await nowItSays(false);

  silent = true;
  await askNow();
  await page.waitForTimeout(100);
  must((await noAnswer.count()) === 0, 'one question that fails is no reason for a word');
  await askNow();
  await noAnswer.waitFor({ timeout: 3000 }).catch(() => must(false, 'the last states stand there as if they were those of now'));
  must(await card.isVisible(), 'the last known states are gone');
  // (It comes back with another version, and so does what is said of the update.)
  version = '1.0.71';
  silent = false;
  await askNow();
  await noAnswer.waitFor({ state: 'detached', timeout: 3000 }).catch(() => must(false, 'the server answers again, and the page says it doesn\'t'));
  await says('Vibe 1.0.71 is ready for it.');
  version = '1.0.72';
  computers = [{ ...garage, update: 'running' }];
  await askNow();
  await says('It is updating to Vibe 1.0.72. It installs it once no film is being converted there.');
  computers = [garage];
  await askNow();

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

/**
 * The same section in all it can say: how another computer is added, what is switched there, and a computer with an older version. What is switched is saved
 * at once, and "Save changes" has nothing to do with it. (The download and the computers are made up. The switches are this server's own.)
 */
async function anotherComputer(page, url, api) {
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const until = async (is, what) => {
    for (const end = Date.now() + 5000; !(await is()); await page.waitForTimeout(25)) if (Date.now() > end) throw new Error(what);
  };
  const { version } = await (await fetch(`${B}/api/v1/system/info`)).json();
  const at = new Date().toISOString();
  let download = { version: '1.0.70', url: 'https://example.com/vibe-worker-1.0.70-setup.exe' };
  await page.route('**/api/v1/admin/workers/asking', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), seen: [{ name: 'Study PC', address: '192.168.1.44', at }], limited: [{ address: '192.168.1.77', count: 2, at }], download } });
  });
  const here = { online: true, state: 'ready', use: 'auto', paused: false, report: null, detecting: false, activeJobs: 0, createdAt: at, lastSeenAt: null };
  const garage = { ...here, id: 'command', name: 'Garage', host: 'GARAGE', platform: 'win32', paired: 'command', use: 'never' };
  const app = { ...garage, id: 'app', name: 'Garage PC', paired: 'approved', use: 'auto', update: 'wanted' };
  const attic = { ...here, id: 'attic', name: 'Attic PC', paired: 'approved', online: false, state: 'testing' };
  const cellar = { ...here, id: 'cellar', name: 'Cellar PC', paired: 'approved', update: 'failed' };
  let computers = [garage, app, attic, cellar];
  await page.route('**/api/v1/admin/workers', (route) =>
    route.fulfill({ json: route.request().method() === 'POST' ? { worker: { ...garage, id: 'nas', name: 'NAS' }, key: 'smoke-key' } : computers }));
  const updated = [];
  /** An update is only answered once this has ended. */
  let held;
  await page.route('**/api/v1/admin/workers/*/update', async (route) => {
    updated.push(new URL(route.request().url()).pathname.split('/').at(-2));
    await held;
    computers = computers.map((c) => (c.id === updated.at(-1) ? { ...c, update: 'running' } : c));
    return route.fulfill({ json: { ok: true } });
  });

  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Other computers', exact: true }) });
  const card = (name) => section.getByRole('group', { name, exact: true });
  const says = (where, text) => where.getByText(text, { exact: true }).waitFor({ timeout: 5000 }).catch(() => must(false, `nothing says "${text}"`));
  const saveChanges = page.getByRole('button', { name: 'Save changes', exact: true });
  const ask = section.getByLabel('New computers may ask to join');
  const follow = section.getByLabel('Update the other computers automatically');
  const open = async () => {
    await page.goto(url, { waitUntil: 'networkidle' });
    await ask.waitFor({ timeout: 5000 }).catch(() => must(false, 'there is no switch for new computers'));
  };

  let noUpdates = true;
  await page.route('**/api/v1/admin/updates', (route) => (noUpdates ? route.abort() : route.continue()));

  await api('/admin/workers/asking', { method: 'PUT', body: JSON.stringify({ mayAsk: true }) });
  await open();
  must((await follow.count()) === 0, 'there is a switch for updates before the server has said how it stands');
  noUpdates = false;
  await follow.waitFor({ timeout: 8000 }).catch(() => must(false, 'the switch for updates never comes when the server hasn\'t answered once'));
  await says(section, 'Press Connect there. Its request then appears here: press Approve if both show the same code.');
  must((await section.getByRole('link', { name: 'Download Vibe Worker 1.0.70' }).getAttribute('href', { timeout: 1000 })) === download.url, 'the download leads somewhere else');
  must(await section.getByText('Install Vibe Worker there and approve it here.').isVisible(), 'the section still says how it goes without the program');
  await says(section, 'Study PC has Vibe Worker, but nobody has pressed Connect there yet.');
  await says(section, 'A computer at 192.168.1.77 couldn\'t ask, because there were too many requests. It can try again in 10 minutes at the latest.');

  // The command is for the others: it is folded.
  const pair = section.getByRole('button', { name: 'Pair', exact: true });
  must(!(await pair.isVisible()), 'the form for the command is open');
  await section.getByText('Linux, Mac or Docker: pair with a command', { exact: true }).click();
  await pair.click({ timeout: 1000 });
  await section.getByText(/^vibe worker --server \S+ --key smoke-key$/).waitFor({ timeout: 5000 }).catch(() => must(false, 'the command isn\'t shown where it is asked for'));

  // Both switches, one after the other, and as they are after a reload.
  const switched = async (name, toggle, stored) => {
    must(await toggle.isChecked(), `"${name}" is off before anybody has switched it off`);
    await toggle.click();
    await until(async () => (await stored()) === false, `"${name}" isn't saved at once`);
    // (As it was chosen it is shown until the answer is there, and then as the server has it.)
    await page.waitForTimeout(300);
    must(!(await toggle.isChecked()), `"${name}" jumps back`);
    must(await saveChanges.isDisabled(), `"${name}" waits for "Save changes"`);
    await open();
    await until(async () => !(await toggle.isChecked()), `"${name}" is on again after a reload`);
    await toggle.click();
    await until(stored, `"${name}" can't be switched on again`);
  };
  await switched('New computers may ask to join', ask, async () => (await api('/admin/workers/asking')).mayAsk);
  await switched('Update the other computers automatically', follow, async () => (await api('/settings')).updates.autoInstall);

  // Update, and what is said of computers that came in another way.
  await says(card('Garage PC'), `Vibe ${version} is ready for it.`);
  for (const name of ['Garage', 'Garage PC']) await says(card(name), 'This computer is in the list twice.');
  for (const name of ['Garage', 'Attic PC']) must((await card(name).getByRole('button', { name: 'Update' }).count()) === 0, `${name} can be updated`);
  must(await card('Cellar PC').getByRole('button', { name: 'Update' }).isEnabled(), 'an update that went wrong can\'t be tried again');
  await card('Garage PC').getByRole('button', { name: 'Update' }).focus();
  await page.keyboard.press('Enter');
  await says(card('Garage PC'), `It is updating to Vibe ${version}. It installs it once no film is being converted there.`);
  must(updated.join() === 'app', `the update was asked of: ${updated}`);
  must((await card('Garage PC').getByRole('button', { name: 'Update' }).count()) === 0, 'Update can be pressed while it is on its way');
  must(await page.evaluate(() => document.activeElement !== document.body), 'after Update nothing has the focus');
  // The answer can take a while: whoever writes something meanwhile goes on writing.
  let answerNow;
  held = new Promise((resolve) => (answerNow = resolve));
  const field = card('Cellar PC').getByLabel('Name of the computer');
  await card('Cellar PC').getByRole('button', { name: 'Rename' }).click();
  await card('Cellar PC').getByRole('button', { name: 'Update' }).click();
  await until(() => updated.length === 2, 'Update sends nothing');
  await field.focus();
  answerNow();
  await says(card('Cellar PC'), `It is updating to Vibe ${version}. It installs it once no film is being converted there.`);
  must(await field.evaluate((el) => el === document.activeElement), 'the answer to Update takes the focus out of the field where somebody writes');
  await says(card('Attic PC'), 'Approved, but not connected yet.');
  for (const [name, text] of [['Garage', /^Its key stops working at once/], ['Attic PC', 'It stops helping at once. To use it again, approve it again.']]) {
    await card(name).getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('dialog').getByText(text).waitFor({ timeout: 3000 }).catch(() => must(false, `Remove doesn't say what becomes of ${name}`));
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  }

  // Nobody knows where the program is, and this server updates itself: that has its switch on another page.
  download = null;
  await page.route('**/api/v1/admin/updates', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), canSelfUpdate: true } });
  });
  await open();
  must((await section.getByRole('link', { name: 'Download Vibe Worker' }).getAttribute('href', { timeout: 1000 })) === 'https://github.com/Bucifer6/MediaMax/releases', 'without a download there is no way to the releases');
  must((await follow.count()) === 0, 'a server that updates itself has the switch for updates twice');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
}

/**
 * Advanced mode: the server puts a new computer's devices on the list while the page is open. They come into it at its end, whatever is changed there
 * meanwhile, and are no change themselves. (The settings and the computer are made up.)
 */
async function newComputersDevices(page, url, api) {
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const entry = (id, name, more) => ({ id, name, enabled: true, hwAccel: 'none', ...more });
  const garage = { id: 'garage', name: 'Garage PC', online: true, state: 'testing', use: 'auto', paused: false, report: null, detecting: false, activeJobs: 0, createdAt: '2026-12-29T10:00:00.000Z', lastSeenAt: null };
  let computers = [garage];
  const settings = await api('/settings');
  Object.assign(settings.transcoding, { mode: 'advanced', targets: [entry('first', 'First'), entry('second', 'Second')], targetsRev: 3 });
  const reported = (id, name) => {
    settings.transcoding.targetsRev++;
    settings.transcoding.targets = [...settings.transcoding.targets, entry(id, name, { workerId: 'garage', added: settings.transcoding.targetsRev, addedFor: 'garage' })];
    computers = [{ ...garage, state: 'ready', report: { ranAt: new Date().toISOString(), ffmpeg: null, methods: [], devices: [] } }];
  };
  let saved = null;
  await page.route('**/api/v1/settings', (route) => {
    if (route.request().method() === 'PUT') saved = route.request().postDataJSON();
    return route.fulfill({ json: settings });
  });
  await page.route('**/api/v1/admin/workers', (route) => route.fulfill({ json: computers }));
  const saveChanges = page.getByRole('button', { name: 'Save changes', exact: true });
  const save = async () => {
    saved = null;
    await saveChanges.click({ timeout: 3000 });
    for (const end = Date.now() + 3000; !saved; await page.waitForTimeout(25)) must(Date.now() < end, 'nothing is saved');
  };
  const names = () => page.locator('.tt-name').evaluateAll((all) => all.map((el) => el.value).join(', '));
  /** (The section asks every 5 s.) */
  const shows = async (what, when) => {
    for (const end = Date.now() + 8000; (await names()) !== what; await page.waitForTimeout(50)) if (Date.now() > end) must(false, `${when}: the list is "${await names()}", not "${what}"`);
  };

  await page.goto(url, { waitUntil: 'networkidle' });
  await shows('First, Second', 'before the computer has reported');
  reported('card', 'Garage card');
  await shows('First, Second, Garage card', 'nothing is changed on the page');
  must(await saveChanges.isDisabled(), 'an entry that the server has added wakes "Save changes"');
  await page.getByLabel('Max concurrent transcodes').fill('9');
  await save();
  must(JSON.stringify(saved) === '{"transcoding":{"maxConcurrent":9}}', `an entry that the server has added is saved as a change of the page: ${JSON.stringify(saved)}`);

  await page.getByLabel('Move up').nth(1).click();
  await page.locator('.tt-name').nth(1).fill('Mine');
  reported('processor', 'Garage processor');
  await shows('Second, Mine, Garage card, Garage processor', 'with a change that isn\'t saved');
  await save();
  const { targets, targetsRev } = saved.transcoding;
  must(targets.map((t) => t.id).join() === 'second,first,card,processor' && targetsRev === 5, `what is saved: ${JSON.stringify(saved.transcoding)}`);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
}

(async () => {
  makeMedia();
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/dist/index.js'], {
    cwd: root,
    env: { ...process.env, MEDIAMAX_DATA: path.join(tmp, 'data'), MEDIAMAX_PORT: String(port), MEDIAMAX_HOST: '127.0.0.1', MEDIAMAX_NO_SCHEDULER: '1', MEDIAMAX_UPDATE_API: 'http://127.0.0.1:9', VIBE_PAIR_THIS_COMPUTER: '1' },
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
    // (Pages of their own: requests that fail are no mistake there.)
    const asking = await page.context().newPage();
    asking.on('pageerror', (e) => failures.push(`Computers that ask: page error: ${e.message}`));
    await computersAsk(asking, api).catch((e) => failures.push(`Computers that ask: ${e.message.split('\n')[0]}`));
    await asking.close();
    for (const [what, test] of [['Another computer', anotherComputer], ['A new computer\'s devices', newComputersDevices]]) {
      const its = await page.context().newPage();
      its.on('pageerror', (e) => failures.push(`${what}: page error: ${e.message}`));
      await test(its, `${B}/admin/settings?tab=transcoding`, api).catch((e) => failures.push(`${what}: ${e.message.split('\n')[0]}`));
      await its.close();
    }
    // (The last one of these: its clock stands still from then on for every page of this browser, and the others wait for what is asked every 5 s.)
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
