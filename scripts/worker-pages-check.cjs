#!/usr/bin/env node
/**
 * The page of Vibe Worker, as it is built (web/worker/dist), behind its own small server (worker/page.ts), in Chromium.
 *
 *   npm run build && node scripts/worker-pages-check.cjs [states | away | guard] [--pictures <folder>]
 *
 * states: everything that it can say (the made-up pages of web/test/worker-states.ts), in five languages, on a phone's width and on a computer's: the words and
 *         the buttons are there, nothing sticks out, everything can be hit, a field has an edge, and the console stays empty. Then the same way by keyboard alone, and what a tab does
 *         with its secret. --pictures: keeps a picture of each.
 * away:   the program behind the page is gone and comes back, there or elsewhere, or as another version; the computer has slept while a code was shown.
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
const { approvalLines, doneLines, hardwareLines, serverLines, serverOf, statusLines } = require('../web/worker/lines.ts');
const { PAGES, approval, looksOn, server } = require('../web/test/worker-states.ts');
const { lineText, codeText } = require('../web/src/admin/computerLines.ts');
const { createTranslator } = require('../web/src/i18n/core.ts');

const LANGUAGES = { en: 'en-GB', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', ro: 'ro-RO' };
const WIDTHS = [360, 1100];
const LINES = { welcome: () => [], server: serverLines, approval: approvalLines, hardware: hardwareLines, done: doneLines, status: statusLines };
const translators = Object.fromEntries(Object.keys(LANGUAGES).map((l) => {
  const { [l]: catalogue } = require(`../web/src/i18n/locales/${l}.ts`);
  return [l, createTranslator(l, catalogue, require('../web/src/i18n/locales/en.ts').en)];
}));
const STATES = { ...PAGES, 'welcome, only looking': looksOn(PAGES.welcome) };
/** Where the field for an address is open by itself, and what stands in it. */
const FIELD_OPEN = {
  'server: none for 10 s': '', 'server: the one that was left couldn\'t be told': '', 'server: elsewhere': '', 'server: typed': '192.168.1.20', 'server: typed, no address': '\\\\NAS', 'server: typed, not at home': 'vibe.example.com',
  'server: typed, certificate': 'https://192.168.1.20', 'server: typed, nothing there': '192.168.1.99', 'server: typed, blocked': '192.168.1.20:80',
  'approval: elsewhere': '', 'approval: elsewhere, asking the typed address': '192.168.1.99', 'approval: elsewhere, nothing at the typed address': '192.168.1.99',
  'status: away, typed another server': '192.168.1.30',
};
/** What a hardware test has found, for "Details". */
const works = { works: true, error: null, fps: 100 };
const fails = { works: false, error: 'No capable devices found' };
const method = (more) => ({
  device: null, gpuIndex: null, deviceName: null, available: true, works: true, error: null, encode: { h264: works, hevc: works, av1: fails }, decode: works, tenBit: works,
  toneMapping: { path: null, tried: [] }, notes: [], ...more,
});
const REPORT = {
  ranAt: '2026-01-02T10:00:00.000Z', durationMs: 4200, platform: 'win32', arch: 'x64', ffmpeg: { path: 'ffmpeg', version: '8.0', hwaccels: [], encoders: [], filters: [] }, devices: [],
  methods: [
    method({ id: 'nvenc:0', hwAccel: 'nvenc', label: 'NVIDIA NVENC', deviceName: 'NVIDIA GeForce RTX 4070', toneMapping: { path: 'libplacebo', tried: [] } }),
    method({ id: 'qsv:1', hwAccel: 'qsv', label: 'Intel Quick Sync', deviceName: 'Intel UHD Graphics 630', works: false, error: 'No capable devices found', encode: { h264: fails, hevc: fails, av1: fails } }),
    method({ id: 'amf', hwAccel: 'amf', label: 'AMD AMF', available: false, works: false, error: 'No AMD GPU found' }),
    method({ id: 'none', hwAccel: 'none', label: 'Software (CPU)', deviceName: 'Intel Core i5-8500' }),
  ],
  recommendation: { id: 'nvenc:0', hwAccel: 'nvenc', device: null, gpuIndex: 0, reason: '' },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, is, ms = 8000) {
  for (const end = Date.now() + ms; ; await sleep(20)) {
    if (await is()) return;
    if (Date.now() > end) throw new Error(`Waited ${ms} ms: ${what}`);
  }
}

/** The page's server with a made-up program behind it. `now.page`: what it shows. `looks`: with which access each question for the state came. `report`: what it answers when it is asked for the hardware report. (Its state isn't cut for somebody who only looks: the server does that.) */
async function program({ key = crypto.randomBytes(32), firstPort = 0 } = {}) {
  const { startPage } = await import('../server/dist/worker/page.js');
  const { makeTicket } = await import('../server/dist/worker/pageKeys.js');
  const startId = crypto.randomUUID();
  const p = { key, now: { page: PAGES.welcome }, looks: [], pressed: [], paused: false, onPress: () => {}, report: () => REPORT };
  const { port, close } = await startPage({
    files, key, startId, firstPort, report: () => p.report(),
    state: (access) => {
      p.looks.push(access);
      return p.now.page;
    },
    act: (what, body) => {
      p.pressed.push([what, body]);
      p.onPress(what, body);
    },
    pause: (on) => {
      p.paused = on;
      if (p.now.page.status) p.now.page = { ...p.now.page, status: { ...p.now.page.status, paused: on } };
    },
  });
  return Object.assign(p, { port, close, origin: `http://127.0.0.1:${port}`, address: () => `http://127.0.0.1:${port}/#ticket=${makeTicket(key, { startId, port })}` });
}

/** What somebody sees and can press, and what sticks out. (A new width counts for the styles only from the next picture on.) */
const look = (page, of = '.setup-card') => page.evaluate(async (of) => {
  await document.fonts.ready;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const card = document.querySelector(of);
  // (A dialog grows into its place.)
  await Promise.all(card.getAnimations().map(({ finished }) => finished));
  const inner = card.getBoundingClientRect();
  const shown = (el) => el.getClientRects().length > 0;
  const named = (el) => (el.labels?.[0] ?? el).innerText.trim();
  const isPicked = (el) => el.matches('[type=radio], [type=checkbox]');
  const hit = (el) => (isPicked(el) ? el.labels[0] : el).getBoundingClientRect();
  const all = [...card.querySelectorAll('*')].filter(shown);
  const isField = (el) => el.matches('input') && !isPicked(el);
  /** The brightness of these colours, one laid over the other. */
  const pen = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const brightness = (colours) => {
    for (const colour of colours) {
      pen.fillStyle = colour;
      pen.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const fills = (el) => (el ? [...fills(el.parentElement), getComputedStyle(el).backgroundColor] : ['#000']);
  /** How much the edge of a field stands out from what is around it: 1 (not at all) to 21. */
  const edge = (el) => {
    const [a, b] = [[...fills(el), getComputedStyle(el).borderTopColor], fills(el.parentElement)].map(brightness).sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  };
  const words = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && getComputedStyle(el).fontSize !== '0px');
  return {
    text: card.innerText.replace(/\s+/g, ' '),
    buttons: all.filter((el) => el.matches('button, a')).map(named),
    fields: all.filter(isField).map((el) => ({ label: el.labels[0]?.innerText.trim(), value: el.value })),
    choices: all.filter((el) => el.matches('input') && isPicked(el)).map((el) => ({ label: el.labels[0]?.innerText.trim().replace(/\s+/g, ' '), on: el.checked })),
    wrong: [
      ...(document.scrollingElement.scrollWidth > innerWidth ? ['the page scrolls sideways'] : []),
      ...all.filter((el) => el.getBoundingClientRect().left < inner.left || el.getBoundingClientRect().right > inner.right + 0.5).map((el) => `sticks out: ${el.outerHTML.slice(0, 120)}`),
      ...words.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline').map((el) => `its words stick out: ${el.outerHTML.slice(0, 120)}`),
      ...all.filter((el) => el.matches('button, a, input') && (hit(el).height < 44 || hit(el).width < 44)).map((el) => `too small to hit: ${el.outerHTML.slice(0, 120)}`),
      ...all.filter((el) => isField(el) && parseFloat(getComputedStyle(el).fontSize) < 16).map(() => 'a phone zooms into this field'),
      ...all.filter((el) => isField(el) && edge(el) < 3).map((el) => `the edge of this field can hardly be seen: ${edge(el).toFixed(2)} to 1, instead of 3`),
      ...(all.filter((el) => el.matches('.btn-primary')).length > 1 ? ['more than one filled button'] : []),
    ],
  };
}, of);

/** What has to be on the page in a state: the words of its lines, and all of its buttons. */
function expected(name, state, language) {
  const t = translators[language];
  const lines = LINES[state.step](state);
  const open = name in FIELD_OPEN;
  const does = lines.flatMap(({ does = [] }) => does);
  // (Those of a choice are no buttons.)
  const ofLines = lines.flatMap(({ does = [], picked }) => (picked === undefined ? does : [])).filter(({ what }) => !(open && what === 'address')).map(({ key }) => key);
  /** One button for each thing: where a line has it, the page has no second one. */
  const further = (what, key) => (does.some((button) => button.what === what) ? [] : [key]);
  const connects = ofLines.filter((key) => key === 'app.connect.connect');
  // (Of several servers one is picked, and there is one button for all.)
  const buttons = [...ofLines.filter((key) => !connects.includes(key)), ...connects.slice(0, 1)];
  // (Why something fails is said when somebody asks for it.)
  const texts = lines.map((line) => lineText({ ...line, error: undefined }, t, String));
  if (state.step === 'welcome') {
    texts.push(t('worker.welcome.text'));
    if (state.full) buttons.push('web.setupWizard.getStarted');
    else texts.push(t('worker.page.viewOnly'));
  }
  if (state.step === 'server' && state.full && !state.full.confirm) buttons.push('worker.do.searchAgain', ...(open ? [] : ['worker.do.typeAddress']));
  const [{ hardware } = {}, { status }] = [state.full ?? undefined, state];
  if (state.step === 'hardware' && state.full) {
    buttons.push('item.continue', ...(lines[0].key === 'worker.hardware.testing' ? [] : ['common.details']), ...(hardware.test === 'running' ? [] : further('test', 'worker.do.testAgain')));
  }
  if (state.step === 'done' && state.full) buttons.push('worker.do.showStatus');
  if (state.step === 'status') {
    if (!state.full?.confirm) buttons.push(status.paused ? 'admin.workers.goOn' : 'admin.workers.pause');
    if (state.full) buttons.push(...(status.testing ? [] : further('test', 'worker.do.testAgain')), ...further('forget', 'worker.do.changeServer'), 'nav.settings');
  }
  if (open) buttons.push('item.continue');
  const names = buttons.map((key) => t(key));
  const code = state.full?.pairing?.code;
  if (code) {
    texts.push(codeText(code));
    names.push(t('worker.do.open', { server: serverOf(state) }));
  }
  const fields = state.step === 'welcome' && state.full ? [{ label: t('admin.workers.pairName'), value: state.name }] : open ? [{ label: t('worker.server.address'), value: FIELD_OPEN[name] }] : [];
  const choices = [
    ...lines.filter(({ picked }) => picked !== undefined).flatMap(({ does, picked }) => does.map(({ key, body }) => ({ label: t(key), on: body.mode === picked }))),
    ...(state.step === 'hardware' && state.full ? [{ label: t('worker.hardware.onlyWhenUnused'), on: state.full.onlyWhenUnused }] : []),
    ...(ofLines.length && connects.length > 1 ? lines.filter(({ does }) => does?.some(({ what }) => what === 'connect')).map((line) => ({ label: lineText(line, t, String), on: false })) : []),
  ];
  return { texts: texts.map((text) => text.replace(/\s+/g, ' ')), buttons: names, fields, choices };
}

async function everyState(browser, pictures) {
  const of = Object.entries(STATES);
  assert.ok(of.length > 90, 'the made-up pages are there');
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
        for (const what of ['buttons', 'fields', 'choices']) {
          const [a, b] = [is[what], want[what]].map((list) => JSON.stringify(list.map((x) => JSON.stringify(x)).sort()));
          if (a !== b) wrong.push(`${what} ${a} instead of ${b}`);
        }
        bad.push(...wrong.map((text) => `${language}, ${width} px, ${name}: ${text}`));
        if (pictures) await page.screenshot({ path: path.join(pictures, `${name.replace(/\W+/g, '-')}.${width}.${language}.png`), fullPage: true });
      }
    }
    bad.push(...(await whatOpens(p, page, language, pictures, said).catch((e) => [e.message])).map((text) => `${language}, ${text}`));
    assert.deepEqual(said, []);
    if (language === 'en') {
      p.now.page = PAGES.welcome;
      await page.reload();
      await page.waitForSelector('.setup-card');
      await noticesWhatIsWrong(page);
    }
    await page.context().close();
    await p.close();
  }));
  assert.deepEqual(bad, []);
  console.log(`ok: ${of.length} states in ${Object.keys(LANGUAGES).length} languages at ${WIDTHS.join(' and ')} px`);
}

/** What is there only after a press: the report behind "Details", why something fails, the settings of the status page, and the question before a server is left. */
async function whatOpens(p, page, language, pictures, said) {
  const t = translators[language];
  const bad = [];
  const cases = [
    ['hardware: card for 4K', 'common.details', ['NVIDIA NVENC', 'NVIDIA GeForce RTX 4070', 'Intel UHD Graphics 630', 'Intel Core i5-8500', t('admin.sessionText.software'), t('worker.hardware.processorFilms', { count: 2 }), t('admin.hardwareDetect.works'), t('admin.serverImport.failed'), 'No capable devices found']],
    ['hardware: broken', 'worker.do.why', ['No capable devices found']],
    ['status: ready', 'nav.settings', [t('worker.mode.title'), t('worker.mode.background'), t('worker.mode.tray'), t('worker.hardware.onlyWhenUnused')]],
    ['status: the other way to run waits for somebody', 'nav.settings', [t('worker.mode.tray'), t('worker.mode.waitsPerson'), t('worker.do.leaveMode')]],
    ['status: the other way to run, and nobody is known for that', 'nav.settings', [t('worker.mode.tray'), t('worker.mode.waitsSetup'), t('worker.do.leaveMode')]],
    ['done', 'worker.do.isntThere', [t('worker.leave.title', { server: 'Vibe at home' }), t('worker.leave.text'), t('worker.leave.yes'), t('player.cancel')], '.modal'],
  ];
  const open = async (name, button, texts, where, as = name) => {
    p.now.page = PAGES[name];
    await page.reload();
    await page.getByRole('button', { name: t(button), exact: true }).click();
    // (What doesn't come is named below.)
    await page.locator(where ?? '.setup-card').getByText(texts.at(-1)).first().waitFor({ timeout: 8000 }).catch(() => {});
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      const { text, wrong } = await look(page, where);
      const missing = texts.map((one) => one.replace(/\s+/g, ' ')).filter((one) => !text.includes(one));
      bad.push(...[...wrong, ...missing.map((one) => `not there: ${one}`), ...(text.includes('AMD AMF') ? ['what this computer has not is there'] : [])].map((one) => `${width} px, ${as}, opened: ${one}`));
      if (pictures) await page.screenshot({ path: path.join(pictures, `${as.replace(/\W+/g, '-')}-opened.${width}.${language}.png`), fullPage: true });
    }
  };
  for (const one of cases) await open(...one);

  // Without a report "Details" says so, and shows it as soon as it can be had: nobody has to press anything for that.
  const noReport = [
    ['hardware: broken', 'nothing tested', () => null, 'worker.report.none'],
    ['hardware: card for 4K', 'no answer', () => { throw new Error('made up'); }, 'worker.report.failed'],
  ];
  assert.deepEqual(said, []);
  for (const [name, why, report, key] of noReport) {
    p.report = report;
    const as = `${name}, ${why}`;
    await open(name, 'common.details', [t(key)], undefined, as);
    if (await page.locator('.worker-report .spinner').count()) bad.push(`${as}: it looks as if the report were on its way`);
    p.report = () => REPORT;
    await page.locator('.worker-report').getByText('Intel Core i5-8500').waitFor({ timeout: 8000 }).catch(() => bad.push(`${as}: the report doesn't come later`));
    if (await page.getByText(t(key)).count()) bad.push(`${as}: it still says that there is none`);
  }
  // (The browser notes the refused questions by itself.)
  const refused = said.splice(0);
  assert.ok(refused.length > 0 && refused.every((text) => text.includes('500')), refused.join('\n'));
  return bad;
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
    Object.assign(body.querySelector('.small').style, { fontSize: '14px', height: '50px', border: '1px solid rgb(255 255 255 / 0.1)' });
  });
  const { wrong } = await look(page);
  for (const what of [/^sticks out.*wide/, /^its words stick out.*long/, /^too small to hit.*low/, /zooms/, /hardly be seen/, /more than one filled/]) assert.ok(wrong.some((text) => what.test(text)), `${what} in ${wrong.join('\n')}`);
}

/* ----------------------------- by keyboard ----------------------------- */

/** What has the focus, as a screen reader names it. */
const focused = (page) => page.evaluate(() => {
  const el = document.activeElement;
  // (The page itself has it after the last button.)
  return el === document.body ? '' : (el.labels?.[0] ?? el).innerText.trim();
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

/** The same from the hardware test on. */
async function laterByKeyboard(browser) {
  const p = await program();
  const page = await (await browser.newContext({ locale: 'en-GB' })).newPage();
  const { press } = page.keyboard;
  const key = press.bind(page.keyboard);
  const change = (more) => { p.now.page = { ...p.now.page, full: { ...p.now.page.full, ...more } }; };
  const next = {
    test: () => { p.now.page = p.now.page.step === 'status' ? PAGES['status: testing'] : PAGES['hardware: testing']; },
    onlyWhenUnused: ({ on }) => change({ onlyWhenUnused: on }),
    mode: ({ mode, stays }) => {
      const { hardware } = p.now.page.full;
      change({ mode, ...(stays && { hardware: { ...hardware, cards: hardware.cards.map((card) => ({ ...card, stays })) } }) });
    },
    continue: ({ step }) => { p.now.page = PAGES[step === 'hardware' ? 'done' : 'status: ready']; }, forget: () => { p.now.page = PAGES['server: searching']; },
    askAgain: () => { p.now.page = PAGES['approval: asking']; }, address: ({ text }) => change({ typed: { text, problem: null } }),
  };
  p.onPress = (what, body) => next[what](body);
  const last = () => p.pressed.at(-1);
  const becomes = async (name, text) => {
    p.now.page = PAGES[name];
    await reads(page, text);
  };

  // It goes on whatever the test does.
  p.now.page = PAGES['hardware: testing'];
  await page.goto(p.address());
  await reads(page, 'Testing Garage PC.');
  await tabTo(page, 'Continue');
  await key('Enter');
  await reads(page, 'You\'re all set.');
  assert.deepEqual(last(), ['continue', { step: 'hardware' }]);

  await becomes('hardware: card needs somebody signed in', 'works only while you are signed in to Windows.');
  const [stay, use] = ['Stay in the background', 'Use the card'].map((name) => page.getByRole('radio', { name }));
  assert.deepEqual([await stay.isChecked(), await use.isChecked()], [false, false], 'nobody has chosen yet');
  await tabTo(page, 'Stay in the background');
  await key('Space');
  await until('the answer', () => last()[0] === 'mode');
  assert.deepEqual([last(), await stay.isChecked()], [['mode', { mode: 'background', stays: true }], true]);
  await key('ArrowDown');
  await until('its other choice', () => last()[1].mode === 'tray');
  assert.deepEqual([last(), await use.isChecked()], [['mode', { mode: 'tray' }], true]);

  const unused = page.getByRole('checkbox', { name: 'Convert only when nobody uses this computer' });
  await tabTo(page, 'Convert only when nobody');
  for (const on of [true, false]) {
    await key('Space');
    assert.equal(await unused.isChecked(), on, 'it shows at once');
    await until('it is saved at once', () => last()[0] === 'onlyWhenUnused' && last()[1].on === on);
  }
  // One that isn't saved goes back, and says so.
  p.onPress = () => { throw new Error('made up'); };
  await key('Space');
  await reads(page, 'Nothing was changed.');
  await until('it is as before', async () => !(await unused.isChecked()));
  p.onPress = (what, body) => next[what](body);

  await tabTo(page, 'Details');
  await key('Enter');
  await reads(page, 'Intel Core i5-8500');
  assert.equal(await page.getByRole('button', { name: 'Details' }).getAttribute('aria-expanded'), 'true');
  await becomes('hardware: processor, 3.0', 'about 2 Full HD films at a time');
  await tabTo(page, 'Test again');
  await key('Enter');
  await reads(page, 'Testing Garage PC.');
  assert.deepEqual(last(), ['test', {}]);

  // Whoever doesn't want to leave the server after all is where they were.
  await becomes('done', 'You\'re all set.');
  const dialog = page.getByRole('dialog', { name: 'Leave Vibe at home?' });
  const asked = async () => {
    await key('Enter');
    await dialog.waitFor();
    await until('what changes nothing has the focus', async () => (await focused(page)) === 'Cancel');
  };
  const ask = async (button) => {
    await tabTo(page, button);
    await asked();
  };
  const before = p.pressed.length;
  await ask('It isn\'t there');
  await key('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual([await focused(page), p.pressed.length], ['It isn\'t there', before]);
  await asked();
  await tabTo(page, 'Leave');
  await key('Enter');
  await reads(page, 'Looking for your Vibe server…');
  assert.deepEqual(p.pressed.slice(before), [['forget', {}]]);
  assert.equal(await focused(page), 'Looking for your Vibe server…');

  await becomes('done', 'You\'re all set.');
  await tabTo(page, 'Show the status page');
  await key('Enter');
  await reads(page, 'Ready');
  assert.deepEqual(last(), ['continue', { step: 'done' }]);
  assert.equal(await page.locator('.setup-steps').count(), 0);

  for (const [button, on, then] of [['Pause', true, 'Go on'], ['Go on', false, 'Pause']]) {
    await tabTo(page, button);
    await key('Enter');
    await page.getByRole('button', { name: then }).waitFor();
    assert.equal(p.paused, on);
  }
  await tabTo(page, 'Settings');
  await key('Enter');
  await tabTo(page, 'As a background service');
  await key('ArrowDown');
  await until('how it runs', () => last()[0] === 'mode');
  assert.deepEqual(last(), ['mode', { mode: 'tray' }]);
  await tabTo(page, 'Test again');
  await key('Enter');
  await reads(page, 'Testing Garage PC.');
  assert.deepEqual(last(), ['test', {}]);

  await becomes('status: ready', 'Ready');
  await ask('Change server');
  // What it was about is gone meanwhile, and so is the question.
  await becomes('approval: asking', 'Asking Vibe at home…');
  await dialog.waitFor({ state: 'detached' });

  await becomes('status: away for 30 s', 'Can\'t reach the server');
  await tabTo(page, 'Type the address');
  await key('Enter');
  assert.equal(await focused(page), 'Address of the server');
  await page.keyboard.type('192.168.1.31');
  await key('Enter');
  await until('the address at the status', () => last()[0] === 'address');
  assert.deepEqual(last(), ['address', { text: '192.168.1.31' }]);
  await becomes('status: away, names another address', 'You typed 192.168.1.20');
  await tabTo(page, 'Stop');
  await becomes('status: removed', 'An admin has removed this computer.');
  await tabTo(page, 'Ask again');
  await key('Enter');
  await reads(page, 'Asking Vibe at home…');
  assert.deepEqual(last(), ['askAgain', {}]);

  // Everybody at this computer can pause it, and nothing else.
  const other = await page.context().newPage();
  p.now.page = PAGES['status, only looking'];
  await other.goto(`${p.origin}/`);
  await other.getByRole('button', { name: 'Pause' }).click();
  await other.getByRole('button', { name: 'Go on' }).waitFor();
  assert.deepEqual([p.paused, await other.getByRole('button').count()], [true, 1]);
  await page.context().close();
  await p.close();
  console.log('ok: from the hardware test to the status page by keyboard alone');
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

  // After a press without an answer the next question doesn't bring the secret either.
  await page.route('**/local/do/*', (route) => {
    p.looks.length = 0;
    return route.abort();
  });
  const asked = p.looks.length;
  await until('it has just asked by itself', () => p.looks.length > asked, 5000);
  await page.getByRole('button', { name: 'Get started' }).click();
  await reads(page, 'Nothing was changed.');
  await until('it asks again', () => p.looks.length > 1, 5000);
  assert.deepEqual(p.looks.slice(0, 2), ['view', 'full']);
  await page.unroute('**/local/do/*');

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
  // (By then the step is covered. A press can have begun before that.)
  await page.getByRole('button', { name: 'Get started', includeHidden: true }).evaluate((button) => button.click());
  await page.getByText('Nothing was changed.').waitFor({ state: 'attached' });
  await until('it asks the stranger', () => heard.length > 1);
  assert.deepEqual([...new Set(heard.map(String))], ['/local/state,']);
  await context.close();
  stranger.closeAllConnections();
  await new Promise((resolve) => stranger.close(resolve));
  console.log('ok: what a tab does with its ticket and its secret');
}

/* ----------------------------- the program is away ----------------------------- */

/** Time goes by in the page, in the steps in which it asks. (Its questions take real time.) */
async function pass(page, ms) {
  for (let i = 0; i < ms; i += 2000) {
    await page.clock.runFor(2000);
    await sleep(40);
  }
}

async function whileAway(browser) {
  let p = await program();
  const context = await browser.newContext({ locale: 'en-GB' });
  const page = await context.newPage();
  await page.clock.install();
  const sees = (text) => page.getByText(text).first().isVisible();
  const [starting, silent] = ['Vibe Worker is starting again…', 'Vibe Worker doesn\'t answer. Open it from the Start menu'];

  // Gone for 70 s, and back.
  p.now.page = PAGES['server: none for 10 s'];
  await page.goto(p.address());
  const field = page.getByLabel('Address of the server');
  await field.fill('192.168.1.');
  await p.close();
  await pass(page, 4000);
  assert.deepEqual([await sees(starting), await sees(silent), await field.isVisible()], [true, false, false]);
  await pass(page, 50_000);
  assert.deepEqual([await sees(starting), await sees(silent)], [true, false]);
  await pass(page, 16_000);
  assert.deepEqual([await sees(starting), await sees(silent)], [false, true]);
  p = await program({ key: p.key, firstPort: p.port });
  p.now.page = PAGES['server: none for 10 s'];
  await pass(page, 4000);
  assert.deepEqual([await sees(silent), await field.inputValue(), await focused(page)], [false, '192.168.1.', 'Address of the server'], 'whoever was typing goes on');
  assert.equal(p.looks.at(-1), 'full');

  // The question before a server is left goes with the page that it is about, and nothing is left by that.
  p.now.page = PAGES.done;
  await pass(page, 2000);
  const [leaves, dialog] = [page.getByRole('button', { name: 'It isn\'t there' }), page.getByRole('dialog')];
  await leaves.click();
  await dialog.waitFor();
  await p.close();
  await pass(page, 4000);
  assert.deepEqual([await sees(starting), await dialog.count()], [true, 0], 'the question stands over a page that is covered');
  p = await program({ key: p.key, firstPort: p.port });
  p.now.page = PAGES.done;
  await pass(page, 4000);
  assert.deepEqual([await dialog.count(), await focused(page), p.pressed], [0, 'It isn\'t there', []]);
  await leaves.click();
  await dialog.getByRole('button', { name: 'Leave' }).click();
  await until('it is asked anew', () => p.pressed.length === 1);
  assert.deepEqual(p.pressed, [['forget', {}]]);

  // It is back as another version: the page is loaded anew, once.
  let loads = 0;
  page.on('load', () => loads++);
  p.now.page = { ...PAGES['status: ready'], version: '1.0.72' };
  await pass(page, 2000);
  await until('the new page', () => loads === 1);
  await reads(page, 'Ready');
  await pass(page, 6000);
  assert.deepEqual([loads, p.looks.at(-1)], [1, 'full']);

  // It is back on another port, for somebody else has its own: this tab can't know where. The next one that the icon opens does.
  const { port } = p;
  await p.close();
  const stranger = http.createServer((_req, res) => res.end('{}'));
  await new Promise((resolve) => stranger.listen(port, '127.0.0.1', resolve));
  p = await program({ key: p.key, firstPort: port });
  assert.notEqual(p.port, port);
  p.now.page = PAGES['status: ready'];
  await pass(page, 70_000);
  assert.deepEqual([await sees(silent), await sees('Ready'), p.looks], [true, false, []]);
  await page.goto(p.address());
  await reads(page, 'Ready');
  assert.equal(p.looks.at(-1), 'full');
  // Whoever opens the page while nobody answers reads the same.
  await page.route('**/local/state', (route) => route.abort());
  await page.reload();
  await reads(page, starting);
  await page.unroute('**/local/state');
  await pass(page, 2000);
  await reads(page, 'Ready');
  await context.close();
  stranger.closeAllConnections();
  await new Promise((resolve) => stranger.close(resolve));
  await p.close();
  console.log('ok: the program is gone, and comes back');
}

/** The computer sleeps for 20 minutes while a code is shown. That code is over: it isn't there any more, nor does an answer from before bring it back. */
async function neverAnOldCode(browser) {
  const p = await program();
  const page = await (await browser.newContext({ locale: 'en-GB' })).newPage();
  await page.clock.install();
  // (The limit of a question doesn't count the time in which the computer slept: here it doesn't end any.)
  await page.addInitScript(() => { AbortSignal.timeout = () => new AbortController().signal; });
  p.now.page = PAGES['approval: waiting'];
  await page.goto(p.address());
  const [old, fresh] = ['482\u00a0913', '117\u00a0204'].map((code) => page.getByText(code));
  await old.waitFor();

  // An answer from before is on its way. What is asked for afterwards isn't answered yet.
  const held = [];
  await page.route('**/local/state', async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => held.push(resolve));
    await route.fulfill({ response }).catch(() => {});
  });
  await page.clock.runFor(2000);
  await until('the answer from before', () => held.length === 1);
  p.now.page = approval({ code: '117204' });
  await page.clock.fastForward(20 * 60_000);
  assert.equal(await old.isVisible(), false);
  held[0]();
  await until('it asks anew', () => held.length > 1);
  await sleep(200);
  assert.deepEqual([await old.isVisible(), await fresh.isVisible()], [false, false]);
  held.splice(1).forEach((go) => go());
  await page.unroute('**/local/state');
  await fresh.waitFor();
  assert.equal(await old.count(), 0);
  await page.context().close();
  await p.close();
  console.log('ok: never an old code');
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
  const parts = args.length ? args : ['states', 'away', 'guard'];
  assert.ok(parts.every((part) => ['states', 'away', 'guard'].includes(part)), `states, away or guard, not ${parts.join(' ')}`);
  for (const file of [path.join(files, 'index.html'), path.join(root, 'server', 'dist', 'worker', 'page.js')]) assert.ok(fs.existsSync(file), `${path.relative(root, file)} is missing: npm run build`);
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP elsewhere.test 127.0.0.1'] });
  try {
    if (parts.includes('states')) {
      await everyState(browser, pictures);
      await byKeyboard(browser);
      await laterByKeyboard(browser);
      await itsTab(browser);
    }
    if (parts.includes('away')) {
      await whileAway(browser);
      await neverAnOldCode(browser);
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
