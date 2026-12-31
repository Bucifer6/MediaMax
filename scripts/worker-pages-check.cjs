#!/usr/bin/env node
/**
 * The page of Vibe Worker, as it is built (web/worker/dist), behind its own small server (worker/page.ts), in Chromium.
 *
 *   npm run build && node scripts/worker-pages-check.cjs [states | guard] [--pictures <folder>]
 *
 * states: everything that it can say on the way to the approval (the made-up pages of web/test/worker-states.ts), in five languages, on a phone's width and on a
 *         computer's: the words and the buttons are there, nothing sticks out, everything can be hit, and the console stays empty. Then the same way by keyboard
 *         alone, and what a tab does with its secret. --pictures: keeps a picture of each.
 * guard:  the page works under its own rules, another website can neither show it in a frame nor do anything with it, and it isn't too large.
 *
 * Requires the `playwright` package with Chromium available.
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
require('tsx/cjs/api').register();

const root = path.resolve(__dirname, '..');
// (The page's server writes a log, as the whole program does.)
const settings = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-worker-pages-'));
process.env.MEDIAMAX_DATA = settings;
process.on('exit', () => fs.rmSync(settings, { recursive: true, force: true }));
const files = path.join(root, 'web', 'worker', 'dist');
const { approvalLines, serverLines } = require('../web/worker/lines.ts');
const { PAGES, approval, looksOn, server } = require('../web/test/worker-states.ts');
const { lineText, codeText } = require('../web/src/admin/computerLines.ts');
const { createTranslator } = require('../web/src/i18n/core.ts');

const LANGUAGES = { en: 'en-GB', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', ro: 'ro-RO' };
const WIDTHS = [360, 1100];
const LINES = { welcome: () => [], server: serverLines, approval: approvalLines };
const translators = Object.fromEntries(Object.keys(LANGUAGES).map((l) => {
  const { [l]: catalogue } = require(`../web/src/i18n/locales/${l}.ts`);
  return [l, createTranslator(l, catalogue, require('../web/src/i18n/locales/en.ts').en)];
}));
const STATES = { ...PAGES, 'welcome, only looking': looksOn(PAGES.welcome) };
/** Where the field for an address is open by itself, and what stands in it. */
const FIELD_OPEN = {
  'server: none for 10 s': '', 'server: elsewhere': '', 'server: typed': '192.168.1.20', 'server: typed, no address': '\\\\NAS', 'server: typed, not at home': 'vibe.example.com',
  'server: typed, certificate': 'https://192.168.1.20', 'server: typed, nothing there': '192.168.1.99', 'server: typed, blocked': '192.168.1.20:80',
  'approval: elsewhere': '', 'approval: elsewhere, asking the typed address': '192.168.1.99', 'approval: elsewhere, nothing at the typed address': '192.168.1.99',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, is, ms = 8000) {
  for (const end = Date.now() + ms; ; await sleep(20)) {
    if (await is()) return;
    if (Date.now() > end) throw new Error(`Waited ${ms} ms: ${what}`);
  }
}

/** The page's server with a made-up program behind it. `now.page`: what it shows. `looks`: with which access each question for the state came. */
async function program({ key = crypto.randomBytes(32), firstPort = 0 } = {}) {
  const { startPage } = await import('../server/dist/worker/page.js');
  const { makeTicket } = await import('../server/dist/worker/pageKeys.js');
  const startId = crypto.randomUUID();
  const p = { key, now: { page: PAGES.welcome }, looks: [], pressed: [], paused: false, onPress: () => {} };
  const { port, close } = await startPage({
    files, key, startId, firstPort, report: () => null,
    state: (access) => {
      p.looks.push(access);
      return p.now.page;
    },
    act: (what, body) => {
      p.pressed.push([what, body]);
      p.onPress(what, body);
    },
    pause: (on) => { p.paused = on; },
  });
  return Object.assign(p, { port, close, origin: `http://127.0.0.1:${port}`, address: () => `http://127.0.0.1:${port}/#ticket=${makeTicket(key, { startId, port })}` });
}

/** What somebody sees and can press, and what sticks out. (A new width counts for the styles only from the next picture on.) */
const look = (page) => page.evaluate(async () => {
  await document.fonts.ready;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const card = document.querySelector('.setup-card');
  const inner = card.getBoundingClientRect();
  const shown = (el) => el.getClientRects().length > 0;
  const named = (el) => (el.labels?.[0] ?? el).innerText.trim();
  const hit = (el) => (el.type === 'radio' ? el.labels[0] : el).getBoundingClientRect();
  const all = [...card.querySelectorAll('*')].filter(shown);
  const words = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && getComputedStyle(el).fontSize !== '0px');
  return {
    text: card.innerText.replace(/\s+/g, ' '),
    buttons: all.filter((el) => el.matches('button, a')).map(named),
    fields: all.filter((el) => el.matches('input:not([type=radio])')).map((el) => ({ label: el.labels[0]?.innerText.trim(), value: el.value })),
    wrong: [
      ...(document.scrollingElement.scrollWidth > innerWidth ? ['the page scrolls sideways'] : []),
      ...all.filter((el) => el.getBoundingClientRect().left < inner.left || el.getBoundingClientRect().right > inner.right + 0.5).map((el) => `sticks out: ${el.outerHTML.slice(0, 120)}`),
      ...words.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline').map((el) => `its words stick out: ${el.outerHTML.slice(0, 120)}`),
      ...all.filter((el) => el.matches('button, a, input') && (hit(el).height < 44 || hit(el).width < 44)).map((el) => `too small to hit: ${el.outerHTML.slice(0, 120)}`),
      ...all.filter((el) => el.matches('input:not([type=radio])') && parseFloat(getComputedStyle(el).fontSize) < 16).map(() => 'a phone zooms into this field'),
      ...(all.filter((el) => el.matches('.btn-primary')).length > 1 ? ['more than one filled button'] : []),
    ],
  };
});

/** What has to be on the page in a state: the words of its lines, and all of its buttons. */
function expected(name, state, language) {
  const t = translators[language];
  const lines = LINES[state.step](state);
  const open = name in FIELD_OPEN;
  const ofLines = lines.flatMap(({ does = [] }) => does).filter(({ what }) => !(open && what === 'address')).map(({ key }) => key);
  const connects = ofLines.filter((key) => key === 'app.connect.connect');
  // (Of several servers one is picked, and there is one button for all.)
  const buttons = [...ofLines.filter((key) => !connects.includes(key)), ...connects.slice(0, 1)];
  const texts = lines.map((line) => lineText(line, t, String));
  if (state.step === 'welcome') {
    texts.push(t('worker.welcome.text'));
    if (state.full) buttons.push('web.setupWizard.getStarted');
    else texts.push(t('worker.page.viewOnly'));
  }
  if (state.step === 'server' && state.full && !state.full.confirm) buttons.push('worker.do.searchAgain', ...(open ? [] : ['worker.do.typeAddress']));
  if (open) buttons.push('item.continue');
  const names = buttons.map((key) => t(key));
  const code = state.full?.pairing?.code;
  if (code) {
    texts.push(codeText(code));
    names.push(t('worker.do.open', { server: 'Vibe at home' }));
  }
  const fields = state.step === 'welcome' && state.full ? [{ label: t('admin.workers.pairName'), value: state.name }] : open ? [{ label: t('worker.server.address'), value: FIELD_OPEN[name] }] : [];
  return { texts: texts.map((text) => text.replace(/\s+/g, ' ')), buttons: names, fields };
}

async function everyState(browser, pictures) {
  const of = Object.entries(STATES).filter(([, { step }]) => step in LINES);
  assert.ok(of.length > 35, 'the made-up pages are there');
  const bad = [];
  await Promise.all(Object.entries(LANGUAGES).map(async ([language, locale]) => {
    const p = await program();
    const page = await (await browser.newContext({ locale, reducedMotion: 'reduce' })).newPage();
    const said = [];
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && said.push(m.text()));
    page.on('pageerror', (e) => said.push(e.message));
    await page.goto(p.address());
    await page.waitForSelector('.setup-card');
    for (const [name, state] of of) {
      p.now.page = state;
      await page.reload();
      await page.waitForSelector('.setup-card');
      const want = expected(name, state, language);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        const is = await look(page);
        const wrong = [
          ...said.splice(0).map((text) => `the console says: ${text}`), ...is.wrong,
          ...want.texts.filter((text) => !is.text.includes(text)).map((text) => `not there: ${text}`),
          ...(/[{}]|\b(worker|admin|web|app)\.\w+\.\w/.test(is.text) ? [`no words for people: ${is.text}`] : []),
        ];
        for (const what of ['buttons', 'fields']) {
          const [a, b] = [is[what], want[what]].map((list) => JSON.stringify(list.map((x) => JSON.stringify(x)).sort()));
          if (a !== b) wrong.push(`${what} ${a} instead of ${b}`);
        }
        bad.push(...wrong.map((text) => `${language}, ${width} px, ${name}: ${text}`));
        if (pictures) await page.screenshot({ path: path.join(pictures, `${name.replace(/\W+/g, '-')}.${width}.${language}.png`), fullPage: true });
      }
    }
    if (language === 'en') await noticesWhatIsWrong(page);
    await page.context().close();
    await p.close();
  }));
  assert.deepEqual(bad, []);
  console.log(`ok: ${of.length} states in ${Object.keys(LANGUAGES).length} languages at ${WIDTHS.join(' and ')} px`);
}

/** The check of a state itself has to see something that sticks out, that is too small, or that is there twice. */
async function noticesWhatIsWrong(page) {
  await page.setViewportSize({ width: 360, height: 800 });
  assert.deepEqual((await look(page)).wrong, []);
  await page.evaluate(() => {
    const body = document.querySelector('.setup-body');
    const add = (html) => body.insertAdjacentHTML('beforeend', html);
    add('<p class="wide">wide</p><p class="long">AVeryLongWordAVeryLongWordAVeryLongWordAVeryLongWord</p><button class="btn-primary low">low</button><button class="btn btn-primary">two</button><input class="small">');
    Object.assign(body.querySelector('.wide').style, { width: '600px' });
    Object.assign(body.querySelector('.long').style, { overflow: 'hidden', overflowWrap: 'normal' });
    Object.assign(body.querySelector('.low').style, { height: '30px', minHeight: '0' });
    Object.assign(body.querySelector('.small').style, { fontSize: '14px', height: '50px' });
  });
  const { wrong } = await look(page);
  for (const what of [/^sticks out.*wide/, /^its words stick out.*long/, /^too small to hit.*low/, /zooms/, /more than one filled/]) assert.ok(wrong.some((text) => what.test(text)), `${what} in ${wrong.join('\n')}`);
}

/* ----------------------------- by keyboard ----------------------------- */

/** What has the focus, as a screen reader names it. */
const focused = (page) => page.evaluate(() => {
  const el = document.activeElement;
  return (el.labels?.[0] ?? el).innerText.trim();
});
/** Goes on with the Tab key until something with this name has the focus. */
async function tabTo(page, name) {
  const passed = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    const now = await focused(page);
    if (now.includes(name)) return;
    passed.push(now.slice(0, 60));
  }
  throw new Error(`The Tab key doesn't lead to "${name}", only to: ${passed.join(' | ')}`);
}
const reads = (page, text) => page.getByText(text).first().waitFor();

async function byKeyboard(browser) {
  const p = await program();
  const page = await (await browser.newContext({ locale: 'en-GB' })).newPage();
  const { full: { search: { found: [home, holiday] } } } = PAGES['server: several'];
  const waiting = PAGES['approval: waiting'];
  /** What the program shows after each press. */
  const next = {
    name: PAGES['server: searching'], connect: PAGES['approval: asking'], address: PAGES['server: typed'], askAgain: PAGES['approval: asking'], stop: PAGES['server: searching'],
    goOn: PAGES['approval: asking'], search: PAGES['server: searching'],
  };
  p.onPress = (what) => { p.now.page = next[what]; };
  /** Something changes at the program: the page comes to know of it by itself. */
  const becomes = async (state, text) => {
    p.now.page = state;
    await reads(page, text);
  };
  const last = () => p.pressed.at(-1);

  await page.goto(p.address());
  await reads(page, 'Name of the computer');
  assert.equal(await focused(page), 'Name of the computer');
  await page.keyboard.press('Control+A');
  await page.keyboard.type(`  Cellar PC ${'x'.repeat(60)}`);
  await tabTo(page, 'Get started');
  await page.keyboard.press('Enter');
  await reads(page, 'Looking for your Vibe server…');
  assert.deepEqual(last(), ['name', { name: `Cellar PC ${'x'.repeat(48)}` }]);
  assert.equal(await focused(page), 'Looking for your Vibe server…', 'the focus goes on to the next step');
  await becomes(PAGES['server: one'], 'Vibe at home');
  await tabTo(page, 'Connect');
  await page.keyboard.press('Enter');
  await reads(page, 'Asking Vibe at home…');
  assert.deepEqual(last(), ['connect', { key: home.key }]);
  await becomes(waiting, '482\u00a0913');
  assert.equal(await page.getByText('482\u00a0913').getAttribute('translate'), 'no');
  await tabTo(page, 'Open Vibe at home');
  const open = page.getByRole('link', { name: 'Open Vibe at home' });
  assert.deepEqual([await open.getAttribute('href'), await open.getAttribute('target')], ['http://192.168.1.20:8484/admin', '_blank']);

  // The other ways to the same place.
  await becomes(PAGES['server: several'], 'More than one Vibe server answers.');
  await tabTo(page, 'Vibe at home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await reads(page, 'Asking Vibe at home…');
  assert.deepEqual(last(), ['connect', { key: holiday.key }]);

  // Whoever has asked the wrong one gets back to the servers, before the code is there and after.
  for (const [state, text] of [[PAGES['approval: asking'], 'Asking Vibe at home…'], [waiting, '482\u00a0913']]) {
    await becomes(state, text);
    const before = p.pressed.length;
    await tabTo(page, 'Back');
    await page.keyboard.press('Enter');
    await reads(page, 'Looking for your Vibe server…');
    assert.deepEqual(p.pressed.slice(before), [['stop', {}]]);
    assert.equal(await focused(page), 'Looking for your Vibe server…');
  }
  await tabTo(page, 'Search again');
  await page.keyboard.press('Enter');
  await until('Search again', () => last()[0] === 'search');
  await tabTo(page, 'Type the address');
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), 'Address of the server', 'who opens the field can type at once');
  await page.keyboard.type(' 192.168.1.20 ');
  // What the search finds meanwhile takes nothing away from whoever is typing.
  await becomes(PAGES['server: one'], 'Vibe at home');
  assert.equal(await focused(page), 'Address of the server');
  await page.keyboard.press('Enter');
  await reads(page, 'Asking 192.168.1.20…');
  assert.deepEqual(last(), ['address', { text: '192.168.1.20' }]);

  await becomes(PAGES['server: names another address'], 'You typed 192.168.1.20');
  await tabTo(page, 'Go on');
  await page.keyboard.press('Enter');
  await reads(page, 'Asking Vibe at home…');
  assert.deepEqual(last(), ['goOn', {}]);

  await becomes(PAGES['approval: declined'], 'Vibe at home said no.');
  await tabTo(page, 'Ask again');
  await page.keyboard.press('Enter');
  await reads(page, 'Asking Vibe at home…');
  assert.deepEqual(last(), ['askAgain', {}]);

  // At the approval the field is there only where an address is asked for.
  await becomes(PAGES['approval: proxied'], 'Something between the two computers');
  const field = page.getByLabel('Address of the server');
  assert.equal(await field.count(), 0);
  await tabTo(page, 'Type the address');
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), 'Address of the server');
  await becomes(waiting, '482\u00a0913');
  assert.equal(await field.count(), 0);
  await becomes(PAGES['approval: elsewhere'], 'Type the address with which you open Vibe at home');
  assert.equal(await field.inputValue(), '');
  assert.notEqual(await focused(page), 'Address of the server', 'what opens by itself takes the focus from nobody');
  await tabTo(page, 'Address of the server');
  await page.keyboard.type('192.168.1.31');
  await page.keyboard.press('Enter');
  await until('the address at the approval', () => last()[0] === 'address');
  assert.deepEqual(last(), ['address', { text: '192.168.1.31' }]);
  await page.context().close();
  await p.close();
  console.log('ok: from Welcome to the code by keyboard alone');
}

/* ----------------------------- the tab ----------------------------- */

async function itsTab(browser) {
  let p = await program();
  const context = await browser.newContext({ locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto(p.address());
  await reads(page, 'Get started');
  assert.equal(page.url(), `${p.origin}/`, 'the ticket is gone from the address');
  await page.reload();
  await reads(page, 'Get started');
  assert.deepEqual([...new Set(p.looks)], ['full']);

  // It asks by itself, and at once when somebody comes back to it.
  const soFar = p.looks.length;
  await sleep(1000);
  assert.ok(p.looks.length <= soFar + 1, 'not all the time');
  await until('it asks every 2 s', () => p.looks.length >= soFar + 2, 5000);
  const before = p.looks.length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await until('it asks at once', () => p.looks.length > before, 500);

  // Another tab hasn't got the secret.
  p.looks.length = 0;
  const other = await context.newPage();
  await other.goto(`${p.origin}/`);
  await reads(other, 'To change something, open Vibe Worker from the Start menu');
  assert.ok(p.looks.includes('view'));
  await other.close();

  // A press that comes to nothing is said, and what follows it takes that away.
  p.onPress = () => { throw new Error('made up'); };
  await page.getByRole('button', { name: 'Get started' }).click();
  await reads(page, 'Nothing was changed.');
  p.onPress = () => {};
  await page.getByRole('button', { name: 'Get started' }).click();
  await page.getByText('Nothing was changed.').waitFor({ state: 'detached' });

  // While the program is away another one can have its port. So the first question afterwards doesn't bring the secret.
  await p.close();
  const refused = page.waitForEvent('requestfailed');
  await refused;
  p = await program({ key: p.key, firstPort: p.port });
  await until('it is back', () => p.looks.includes('full'));
  assert.equal(p.looks[0], 'view');
  await reads(page, 'Get started');

  // The same goes for a press.
  await p.close();
  await page.waitForEvent('requestfailed');
  const heard = [];
  const stranger = http.createServer((req, res) => {
    heard.push([req.url, req.headers['x-vibe-tab']]);
    res.end('{}');
  });
  await new Promise((resolve) => stranger.listen(p.port, '127.0.0.1', resolve));
  await page.getByRole('button', { name: 'Get started' }).click();
  await reads(page, 'Nothing was changed.');
  await until('it asks the stranger', () => heard.length > 1);
  assert.deepEqual([...new Set(heard.map(String))], ['/local/state,']);
  await context.close();
  stranger.closeAllConnections();
  await new Promise((resolve) => stranger.close(resolve));
  console.log('ok: what a tab does with its ticket and its secret');
}

/* ----------------------------- the guard ----------------------------- */

async function guard(browser) {
  const [script, ...more] = fs.readFileSync(path.join(files, 'index.html'), 'utf8').match(/assets\/[\w.-]+\.js/g);
  const size = fs.statSync(path.join(files, script)).size;
  assert.ok(!more.length && size > 100_000 && size < 400_000, `${script}: ${size} bytes`);

  const p = await program();
  const site = http.createServer((_req, res) => res.setHeader('content-type', 'text/html').end('<h1>Another site</h1>'));
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  const elsewhere = `http://elsewhere.test:${site.address().port}/`;
  const context = await browser.newContext({ locale: 'en-GB' });

  // The page itself: nothing that it does is against its rules, and what it asks for happens.
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.broken = [];
    document.addEventListener('securitypolicyviolation', (e) => window.broken.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(p.address());
  await page.getByRole('button', { name: 'Get started' }).click();
  await until('its press', () => p.pressed.length === 1);
  assert.deepEqual(await page.evaluate(() => window.broken), []);
  await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<p style="color: red">x</p>'); });
  await until('the rules are at work', () => page.evaluate(() => window.broken.length > 0));
  const pause = (on) => page.evaluate((body) => fetch('/local/pause', { method: 'POST', body }).then((r) => r.status), JSON.stringify({ on }));
  assert.equal(await pause(true), 204);
  assert.equal(p.paused, true);
  await pause(false);
  await page.close();

  // Another website, in the same browser.
  p.looks.length = p.pressed.length = 0;
  const theirs = await context.newPage();
  const answered = [];
  theirs.on('requestfailed', (request) => answered.push(`${request.method()} ${new URL(request.url()).pathname} ${request.failure().errorText}`));
  theirs.on('response', (response) => answered.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`));
  await theirs.goto(elsewhere);
  const tries = await theirs.evaluate(async (origin) => {
    const said = (request) => request.then((r) => r.type, () => 'refused');
    return [
      await said(fetch(`${origin}/local/state`)), await said(fetch(`${origin}/local/pause`, { method: 'POST', body: '{"on":true}' })),
      await said(fetch(`${origin}/local/pause`, { method: 'POST', mode: 'no-cors', body: '{"on":true}' })),
      await said(fetch(`${origin}/local/do/connect`, { method: 'POST', mode: 'no-cors', body: '{}' })),
    ];
  }, p.origin);
  assert.deepEqual(tries, ['refused', 'refused', 'refused', 'refused'], 'it can read nothing');
  await theirs.evaluate((origin) => {
    document.body.insertAdjacentHTML('beforeend', `<form method="post" enctype="text/plain" action="${origin}/local/pause"><input name='{"on":true,"x":"' value='"}'></form>`);
    document.forms[0].submit();
  }, p.origin);
  await until('its form is refused', () => answered.includes('POST /local/pause 403'));
  // (These did get there, or they would show nothing: what refuses them is the program, not only the browser.)
  for (const at of ['pause', 'do/connect']) assert.ok(answered.includes(`POST /local/${at} net::ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`), answered.join('\n'));
  assert.deepEqual([p.paused, p.pressed, p.looks], [false, [], []]);

  const framed = async (address) => {
    await theirs.goto(elsewhere);
    await theirs.evaluate((src) => new Promise((resolve) => {
      const frame = document.createElement('iframe');
      frame.onload = resolve;
      frame.src = src;
      document.body.append(frame);
    }), address);
    return theirs.frames()[1].evaluate(() => document.querySelector('#root, h1')?.id ?? document.querySelector('h1')?.textContent ?? 'nothing').catch(() => 'nothing');
  };
  assert.notEqual(await framed(elsewhere), 'nothing', 'a frame can show a page that allows it');
  assert.equal(await framed(`${p.origin}/`), 'nothing');
  assert.deepEqual(p.looks, [], 'and there it never began');
  await context.close();
  await p.close();
  site.closeAllConnections();
  await new Promise((resolve) => site.close(resolve));
  console.log(`ok: the page keeps to its rules, and another website can do nothing with it (${Math.round(size / 1000)} KB)`);
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--pictures');
  const pictures = at < 0 ? null : path.resolve(args.splice(at, 2)[1]);
  const parts = args.length ? args : ['states', 'guard'];
  assert.ok(parts.every((part) => ['states', 'guard'].includes(part)), `states or guard, not ${parts.join(' ')}`);
  for (const file of [path.join(files, 'index.html'), path.join(root, 'server', 'dist', 'worker', 'page.js')]) assert.ok(fs.existsSync(file), `${path.relative(root, file)} is missing: npm run build`);
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP elsewhere.test 127.0.0.1'] });
  try {
    if (parts.includes('states')) {
      await everyState(browser, pictures);
      await byKeyboard(browser);
      await itsTab(browser);
    }
    if (parts.includes('guard')) await guard(browser);
  } finally {
    await browser.close();
  }
}
main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
