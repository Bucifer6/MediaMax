// What the page of Vibe Worker says in each state (web/worker/lines.ts), in every language. The made-up pages are in worker-states.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeText, lineText } from '../src/admin/computerLines.ts';
import { createTranslator, type Catalog, type Message } from '../src/i18n/core.ts';
import { en } from '../src/i18n/locales/en.ts';
import { es } from '../src/i18n/locales/es.ts';
import { fr } from '../src/i18n/locales/fr.ts';
import { it } from '../src/i18n/locales/it.ts';
import { ro } from '../src/i18n/locales/ro.ts';
import { approvalLines, detailLines, doneLines, filledOnStatus, hardwareLines, modeLines, serverLines, statusLines, type PageLine } from '../worker/lines.ts';
import type { PageStatus, PageStep, WorkerPage } from '../worker/workerPage.ts';
import { approval, BROKEN_CARD, CARD, hardware, PAGES, PROCESSOR, server, status } from './worker-states.ts';

const CATALOGUES: Record<string, Catalog> = { en, es, fr, it, ro };
type Language = 'en' | 'es' | 'fr' | 'it' | 'ro';
const LANGUAGES = Object.keys(CATALOGUES) as Language[];
const translator = (language: Language) => createTranslator(language, CATALOGUES[language], en);

const LINES: Record<PageStep, (p: WorkerPage) => PageLine[]> = {
  welcome: () => [], server: serverLines, approval: approvalLines, hardware: hardwareLines, done: doneLines, status: statusLines,
};
const linesOf = (p: WorkerPage) => LINES[p.step](p);
/** What people read, line by line, with the buttons of a line behind it. (Not why something fails: the page words that itself.) */
const shows = (p: WorkerPage, language: Language = 'en', lines = linesOf(p)) => {
  const say = translator(language);
  return lines.map((line) => [lineText({ ...line, error: undefined }, say, String), ...(line.does ?? []).map(({ key }) => `[${say(key)}]`)].join(' '));
};
const keysOf = (lines: PageLine[]) => lines.flatMap((line) => [line, ...(line.more ?? []), ...(line.does ?? [])].map(({ key }) => key));

const HINTS = [
  'Is the computer with Vibe switched on?', 'Are both computers on the same network?', 'Is the network of the computer with Vibe set to Private in Windows\' settings?',
  'Vibe on the server is older than 1.0.71: update it first.', 'Switch off a VPN on either computer. [Type the address]',
];
const NONE = ['No Vibe server found yet. The search goes on. What to check:', ...HINTS];
const FOUND = 'Vibe at home · 192.168.1.20 · Vibe 1.0.70';
const BLOCKED = 'Vibe at home answers, but its page can\'t be reached. A firewall on that computer probably blocks port 8484.';
const OTHER_ADDRESS = [
  'You typed 192.168.1.20, but the server there says that it was reached at 172.17.0.2.',
  'This is normal when Vibe runs in Docker or behind a proxy. If it doesn\'t, stop here. [Stop] [Go on]',
];
const OVER = '[Ask again] [Back]';
const ELSEWHERE = 'Type the address with which you open Vibe at home in your browser. [Type the address] [Back]';
const READY = 'Garage PC is ready to help.';
const OTHERS_4K = '4K HDR films go to other computers when they can.';
const NETWORK = 'Network to Vibe at home: 640 Mbit/s.';
const CARD_4K = 'NVIDIA GeForce RTX 4070 works: good for 4K films.';
const BY_PROCESSOR = 'It converts with its processor: about 2 Full HD films at a time.';
const TESTING = 'Testing Garage PC. It converts a short test picture and measures the network to Vibe at home.';
const PLUG_IN = 'Plug it in: on battery Vibe Worker neither tests its speed nor converts.';
const CANT = 'Vibe Worker can\'t convert on this computer yet.';
const REST = 'Live TV and some other films are still converted on the server.';
const ALL_SET = 'You\'re all set. Garage PC now converts films for Vibe at home when it is needed.';
const CARD_FAILS = 'Its graphics card (Intel UHD Graphics 630) can\'t convert films. [Why?] [Test again]';
const LISTED = 'Vibe at home lists this computer under Admin → Transcoding → Other computers. [It isn\'t there]';
const AWAY = 'Can\'t reach the server';
const ANEW = '[Ask again] [Change server]';
const USE_CARD = 'Intel UHD Graphics 630 works only while you are signed in to Windows. [Stay in the background and use the processor] [Use the card: help only while you are signed in]';
const WAITS = 'The other way has been chosen. It begins when the person who set up Vibe Worker is signed in and allows it. [Leave it as it is]';
const RUN_SETUP = 'The other way has been chosen, but it isn\'t known who could change that from here. Run the setup program again and choose it there. [Leave it as it is]';
const LOOK = 'To change something, open Vibe Worker from the Start menu, signed in as the person who set it up. An administrator of this computer can also right-click the icon next to the clock and choose “Change settings…”.';

const SAYS: Record<keyof typeof PAGES, string[]> = {
  'welcome': [],

  'server: searching': ['Looking for your Vibe server…'],
  'server: none for 10 s': NONE,
  'server: one': [`${FOUND} [Connect]`],
  'server: several': ['More than one Vibe server answers. Pick the one that this computer is to help.', `${FOUND} [Connect]`, 'Holiday house · 192.168.1.30 · Vibe 1.0.70 [Connect]'],
  'server: one from two addresses': ['More than one Vibe server answers. Pick the one that this computer is to help.', `${FOUND} [Connect]`, 'Vibe at home · 192.168.1.21 · Vibe 1.0.70 [Connect]'],
  'server: checking': [FOUND, 'Asking Vibe at home…'],
  'server: blocked': [FOUND, BLOCKED],
  'server: proxied': [FOUND, 'Something between the two computers passed the request on (a proxy or a second router). Type the server\'s own address, or try again.'],
  'server: elsewhere': [FOUND, 'Type the address with which you open Vibe at home in your browser. [Type the address]'],
  'server: self': [FOUND, 'Vibe Worker is for other computers: here it wouldn\'t take any load off.'],
  'server: not set up': [FOUND, 'Open http://192.168.1.20:8484 and finish setting it up first.'],
  'server: server too old': [FOUND, 'Vibe on Vibe at home is too old for Vibe Worker 1.0.71: update it first.'],
  'server: worker too old': [FOUND, 'Vibe Worker is too old for this server. Get the new one there under Admin → Transcoding → Other computers.'],
  'server: the one that was left couldn\'t be told': [...NONE, 'Holiday house couldn\'t be told that this computer has left it. Remove this computer there, under Admin → Transcoding → Other computers.'],
  'server: typed': [...NONE, 'Asking 192.168.1.20…'],
  'server: typed, no address': [...NONE, 'This isn\'t an address. Example: 192.168.1.20'],
  'server: typed, not at home': [...NONE, 'vibe.example.com isn\'t an address at home. Type the server\'s address at home. For everything else pair with a command.'],
  'server: typed, certificate': [...NONE, 'The certificate of https://192.168.1.20 isn\'t accepted here. Type the plain address that you use at home.'],
  'server: typed, nothing there': [...NONE, 'No Vibe server answers at 192.168.1.99.'],
  'server: typed, blocked': [...NONE, '192.168.1.20:80 answers, but its page can\'t be reached. A firewall on that computer probably blocks port 80.'],
  'server: names another address': OTHER_ADDRESS,

  'approval: asking': ['Asking Vibe at home… [Back]'],
  'approval: waiting': [
    'Waiting for approval [Back]', 'On Vibe at home, an admin opens Admin → Overview and approves this computer. Both must show the same code.',
    'In a browser, or in the newest version of Vibe\'s phone app.',
  ],
  'approval: waiting, at another server than before': [
    'Waiting for approval [Back]', 'This isn\'t the server that this computer has helped until now (Vibe at home). If you have set up your server anew, that is right. If you haven\'t, press Back.',
    'On Holiday house, an admin opens Admin → Overview and approves this computer. Both must show the same code.', 'In a browser, or in the newest version of Vibe\'s phone app.',
  ],
  'approval: declined': [`Vibe at home said no. ${OVER}`],
  'approval: expired': [`Nobody approved it within 10 minutes. ${OVER}`],
  'approval: full': [`Too many computers have asked there. Try again in 3 minutes. ${OVER}`],
  'approval: too often': [`You have asked five times. Try again in 1 minute. ${OVER}`],
  'approval: off': [`Vibe at home takes no new computers now. An admin can switch that on under Admin → Transcoding → Other computers. ${OVER}`],
  'approval: broken off': [`The connection to Vibe at home broke off. ${OVER}`],
  'approval: a problem of the server': [`192.168.1.20 isn't an address at home. Type the server's address at home. For everything else pair with a command. [Type the address] ${OVER}`],
  'approval: elsewhere': [ELSEWHERE],
  'approval: certificate': [`The certificate of 192.168.1.20 isn't accepted here. Type the plain address that you use at home. [Type the address] ${OVER}`],
  'approval: proxied': [
    `Something between the two computers passed the request on (a proxy or a second router). Type the server's own address, or try again. [Type the address] ${OVER}`,
  ],
  'approval: server too old': [`Vibe on Vibe at home is too old for Vibe Worker 1.0.71: update it first. ${OVER}`],
  'approval: elsewhere, asking the typed address': [ELSEWHERE, 'Asking 192.168.1.99…'],
  'approval: elsewhere, nothing at the typed address': [ELSEWHERE, 'No Vibe server answers at 192.168.1.99.'],
  'approval: names another address': OTHER_ADDRESS,

  'hardware: testing': [TESTING],
  'hardware: testing goes on behind the figure': [READY, BY_PROCESSOR],
  'hardware: processor, 3.0': [READY, BY_PROCESSOR, OTHERS_4K, NETWORK],
  'hardware: processor, 1.5': [READY, 'It converts with its processor: about 1 Full HD film at a time.', OTHERS_4K, NETWORK],
  'hardware: processor, 1.49': [READY, 'It converts with its processor: one Full HD film when the other computers are busy.', OTHERS_4K, NETWORK],
  'hardware: processor, 0.99': [READY, 'Full HD films are too much for this computer. It helps with smaller ones.', OTHERS_4K, NETWORK],
  'hardware: processor, no figure': [READY, 'It converts with its processor.', NETWORK],
  'hardware: card for 4K': [READY, CARD_4K, NETWORK],
  'hardware: card': [READY, 'NVIDIA GeForce RTX 4070 works: about 6 Full HD films at a time.', NETWORK],
  'hardware: card, no figures': [READY, 'NVIDIA GeForce RTX 4070 works.', NETWORK],
  'hardware: card fails': [READY, BY_PROCESSOR, 'Its graphics card (Intel UHD Graphics 630) can\'t convert films. [Why?] [Test again]', OTHERS_4K, NETWORK],
  'hardware: card fails, and nobody knows why': [READY, BY_PROCESSOR, 'Its graphics card (Intel UHD Graphics 630) can\'t convert films. [Test again]', OTHERS_4K, NETWORK],
  'hardware: card over Remote Desktop': [
    READY, BY_PROCESSOR, 'The graphics card can\'t be tested over Remote Desktop. Vibe Worker tests it when you sign in at the computer. Until then it converts with its processor.', OTHERS_4K, NETWORK,
  ],
  'hardware: card needs somebody signed in': [
    READY, BY_PROCESSOR, USE_CARD, OTHERS_4K, NETWORK,
  ],
  'hardware: card needs somebody signed in, and it stays in the background': [READY, BY_PROCESSOR, USE_CARD, OTHERS_4K, NETWORK],
  'hardware: the card is to be used, which waits for somebody': [READY, BY_PROCESSOR, USE_CARD, WAITS, OTHERS_4K, NETWORK],
  'hardware: the card is to be used, and nobody is known for that': [READY, BY_PROCESSOR, USE_CARD, RUN_SETUP, OTHERS_4K, NETWORK],
  'hardware: slow network': [READY, CARD_4K, 'Network to Vibe at home: 149 Mbit/s.', 'Large 4K films go to other computers or stay on the server. A cable helps.'],
  'hardware: battery': [PLUG_IN],
  'hardware: unfinished': ['Garage PC helps with what was tested so far.', 'It converts with its processor.', 'The test starts again in 10 minutes.'],
  'hardware: unfinished, and it waits': ['Garage PC helps with what was tested so far.', 'It converts with its processor.'],
  'hardware: broken': [`${CANT} [Why?] [Test again]`],

  'done': ['You\'re all set. Garage PC now converts films for Vibe at home when it is needed.', REST, LISTED],
  'done: goes to sleep': [
    'You\'re all set. Garage PC now converts films for Vibe at home when it is needed.', REST, LISTED,
    'Windows puts this computer to sleep after 30 minutes without use. It helps only while it is awake.',
  ],
  'done: battery': ['Garage PC is approved, and helps Vibe at home as soon as it is plugged in.', PLUG_IN, REST, LISTED],
  'done: broken, battery': ['Garage PC is approved, but can\'t convert films yet.', LISTED],
  'done: broken': ['Garage PC is approved, but can\'t convert films yet.', LISTED],
  'done: card needs somebody signed in': [ALL_SET, REST, LISTED, USE_CARD],
  'done: card needs somebody signed in, and it stays in the background': [ALL_SET, REST, LISTED],
  'done: card fails': [ALL_SET, REST, LISTED],

  'status: ready': ['Ready'],
  'status: ready without a card': ['Ready', 'Helps when the other computers are busy.'],
  'status: converting': ['Converting 2 films'],
  'status: testing': [TESTING],
  'status: in use': ['Waiting because somebody uses this computer'],
  'status: in use, no icon': [
    'Waiting because somebody uses this computer',
    'Vibe Worker\'s icon is closed for somebody who is signed in, so this computer counts as in use. Open Vibe Worker from the Start menu.',
  ],
  'status: battery': ['On battery'],
  'status: paused': ['Paused'],
  'status: paused with films': ['Paused', '2 films are finished here first.'],
  'status: away': [AWAY],
  'status: away for 30 s': [AWAY, ...HINTS],
  'status: away, not at home': [AWAY, 'This computer isn\'t at home now.'],
  'status: away, not at home for 30 s': [AWAY, 'This computer isn\'t at home now.', 'Switch off a VPN on either computer. [Type the address]'],
  'status: away, blocked': [AWAY, `${BLOCKED} [Type the address]`],
  'status: away, nothing there': [AWAY, 'No Vibe server answers at 192.168.1.20.', ...HINTS],
  'status: away, typed another server': [AWAY, 'This is another Vibe server. To help that one, press Change server.'],
  'status: away, names another address': [AWAY, ...OTHER_ADDRESS],
  'status: no device passes': [`${CANT} [Test again]`],
  'status: no device passes, and why': [`${CANT} [Why?] [Test again]`],
  'status: FFmpeg is missing': ['A part of Vibe Worker is missing. A virus scanner may have removed it. Run the setup program again.'],
  'status: server too old': ['Vibe on Vibe at home is too old for Vibe Worker 1.0.71: update it first.'],
  'status: worker too old': ['Vibe Worker is too old for this server. Get the new one there under Admin → Transcoding → Other computers.'],
  'status: twice': ['Another computer uses the same pairing. Was this disk copied? [Pair this computer anew] [Change server]'],
  'status: posing': [`Vibe at home was set up again, or another computer is posing as it. ${ANEW}`, 'Press Ask again only if you have set up the server anew.'],
  'status: unknown': [`Vibe at home doesn't recognise this computer any more. ${ANEW}`],
  'status: removed': [`An admin has removed this computer. ${ANEW}`],
  'status: update waits for films': ['Converting 1 film', 'Update ready · Vibe 1.0.72 comes when no film is converted here.'],
  'status: update waits for an admin': ['Ready', 'Update ready · An admin can update it under Admin → Transcoding → Other computers.'],
  'status: update ready': ['Ready', 'Update ready'],
  'status: update failed': ['Ready', 'The update to 1.0.72 didn\'t work. It is tried again tomorrow.'],
  'status: card needs somebody signed in': ['Ready', 'Helps when the other computers are busy.', USE_CARD],
  'status: the card is to be used, which waits for somebody': ['Ready', USE_CARD, WAITS],
  'status: card needs somebody signed in, and it stays in the background': ['Ready'],
  'status: card fails': ['Ready', CARD_FAILS],
  'status: card fails, and it is tested again': [TESTING],
  'status: card over Remote Desktop': ['Ready', 'The graphics card can\'t be tested over Remote Desktop. Vibe Worker tests it when you sign in at the computer. Until then it converts with its processor.'],
  // (That stands under "Settings", beside the choice.)
  'status: the other way to run waits for somebody': ['Ready'],
  'status: the other way to run, and nobody is known for that': ['Ready'],

  'server, only looking': [LOOK],
  'approval, only looking': [LOOK],
  'hardware, only looking': [LOOK],
  'done, only looking': [LOOK],
  'status, only looking': ['Converting 1 film', LOOK],
  'status: removed, only looking': ['An admin has removed this computer.', LOOK],
  'status: posing, only looking': ['Vibe at home was set up again, or another computer is posing as it.', LOOK],
  // (It isn't told where the server is.)
  'status: blocked, only looking': [AWAY, LOOK],
  'status: away, server too old, only looking': [AWAY, 'Vibe on Vibe at home is too old for Vibe Worker 1.0.71: update it first.', LOOK],
  'status: away, not at home, only looking': [AWAY, 'This computer isn\'t at home now.', 'Switch off a VPN on either computer.', LOOK],
};
const EACH = Object.entries(PAGES) as [keyof typeof PAGES, WorkerPage][];

test('what the page says in each state, with the buttons of each line', () => {
  for (const [name, page] of EACH) assert.deepEqual(shows(page), SAYS[name], name);
});

test('the first line is the headline, and no other is', () => {
  for (const [name, page] of EACH) {
    if (page.step === 'welcome' || !page.full && page.step !== 'status') continue;
    const lines = linesOf(page);
    assert.ok(lines.length, name);
    assert.deepEqual(lines.map(({ strong }) => !!strong), lines.map((_line, n) => n === 0), name);
  }
});

test('what a button does goes with it', () => {
  const does = (name: keyof typeof PAGES) => linesOf(PAGES[name]).flatMap((line) => line.does ?? []).map(({ what, body }) => (body ? [what, body] : what));
  assert.deepEqual(does('server: several'), [['connect', { key: 'srv1@192.168.1.20:8484' }], ['connect', { key: 'srv2@192.168.1.30:8484' }]]);
  assert.deepEqual(does('server: none for 10 s'), ['address']);
  assert.deepEqual(does('server: names another address'), ['stop', 'goOn']);
  assert.deepEqual([does('approval: asking'), does('approval: waiting')], [['stop'], ['stop']]);
  assert.deepEqual(does('approval: declined'), ['askAgain', 'stop']);
  assert.deepEqual(does('approval: elsewhere'), ['address', 'stop']);
  assert.deepEqual(does('approval: proxied'), ['address', 'askAgain', 'stop']);
  assert.deepEqual(does('hardware: broken'), ['why', 'test']);
  for (const step of ['hardware', 'done', 'status'] as const) assert.deepEqual(does(`${step}: card needs somebody signed in`).filter((what) => what !== 'forget'), [['mode', { mode: 'background', stays: true }], ['mode', { mode: 'tray' }]], step);
  // Taken back beside the card it is the answer about the card.
  assert.deepEqual(does('status: the card is to be used, which waits for somebody').at(-1), ['mode', { mode: 'background', stays: true }]);
  assert.deepEqual(does('done'), ['forget']);
  for (const name of ['status: removed', 'status: unknown', 'status: posing', 'status: twice'] as const) assert.deepEqual(does(name), ['askAgain', 'forget'], name);
});

test('"Ask again" is the filled button where nothing speaks against it, and not where the server may be another one', () => {
  const filled = (name: keyof typeof PAGES) => filledOnStatus(PAGES[name]);
  for (const name of ['status: removed', 'status: unknown', 'status: twice'] as const) assert.equal(filled(name), 'askAgain', name);
  for (const name of ['status: posing', 'status: ready', 'status: away', 'status: removed, only looking'] as const) assert.equal(filled(name), undefined, name);
});

test('nothing is picked about a card before somebody has chosen', () => {
  const picked = (name: keyof typeof PAGES) => linesOf(PAGES[name]).flatMap((line) => (line.picked === undefined ? [] : [line.picked]));
  for (const step of ['hardware', 'done', 'status'] as const) assert.deepEqual(picked(`${step}: card needs somebody signed in`), [null], step);
  assert.deepEqual(picked('hardware: card needs somebody signed in, and it stays in the background'), ['background']);
});

test('beside the choice of how it runs stands what the other way waits for, and the button that takes it back', () => {
  const beside = (name: keyof typeof PAGES) => modeLines(PAGES[name].full!);
  assert.deepEqual(shows(PAGES.welcome, 'en', beside('status: ready')), []);
  for (const [name, text, mode] of [['status: the other way to run waits for somebody', WAITS, 'background'], ['status: the other way to run, and nobody is known for that', RUN_SETUP, 'tray']] as const) {
    assert.deepEqual(shows(PAGES.welcome, 'en', beside(name)), [text]);
    assert.deepEqual(beside(name)[0].does!.map(({ what, body }) => [what, body]), [['mode', { mode }]]);
  }
});

test('why a card or everything fails goes with the line, as the hardware report has it', () => {
  const why = (name: keyof typeof PAGES) => linesOf(PAGES[name]).flatMap(({ error }) => error ?? []);
  assert.deepEqual(why('hardware: broken'), ['No capable devices found']);
  assert.deepEqual(why('hardware: card fails'), [BROKEN_CARD.error]);
  assert.deepEqual(why('hardware: card for 4K'), []);
  // So "Why?" always has something to show.
  for (const [name, page] of EACH) for (const { does, error } of linesOf(page)) assert.equal(!!does?.some(({ what }) => what === 'why'), !!error, name);
});

test('with a card that works the processor stands under Details, else on the page', () => {
  const details = (page: WorkerPage) => shows(page, 'en', detailLines(page));
  assert.deepEqual(details(hardware({ cards: [CARD] })), [BY_PROCESSOR]);
  assert.deepEqual(details(hardware({ cards: [BROKEN_CARD, CARD] })), [BY_PROCESSOR]);
  for (const page of [hardware({}), hardware({ cards: [BROKEN_CARD] }), hardware({ cards: [CARD], processor: null }), PAGES['hardware, only looking']]) assert.deepEqual(details(page), []);
});

test('the limits: 4K HDR below 1.3, a network below 150 Mbit/s where 4K HDR would work, a server that is away for 30 s', () => {
  const others = (fourKHdr: number) => shows(hardware({ fourKHdr })).includes(OTHERS_4K);
  assert.deepEqual([0.34, 1.29, 1.3, 3].map(others), [true, true, false, false]);
  const slow = (networkMbps: number, fourKHdr: number | null) => shows(hardware({ networkMbps, fourKHdr })).some((line) => line.startsWith('Large 4K films'));
  assert.deepEqual([slow(149.9, 1.3), slow(150, 1.3), slow(94, 1.29), slow(94, null)], [true, false, false, false]);
  const hints = (lostMs: number | null) => shows(status({ link: 'away', lostMs })).length > 1;
  assert.deepEqual([null, 29_999, 30_000].map(hints), [false, false, true]);
});

test('how many films a device manages: 0 is never said', () => {
  const said = (fullHd: number) => shows(hardware({ cards: [{ ...CARD, fullHd, fourKHdr: null }] }))[1];
  assert.deepEqual([1.49, 1.5, 3].map(said), [
    'NVIDIA GeForce RTX 4070 works.', 'NVIDIA GeForce RTX 4070 works: about 1 Full HD film at a time.', 'NVIDIA GeForce RTX 4070 works: about 2 Full HD films at a time.',
  ]);
  assert.equal(shows(hardware({ processor: { ...PROCESSOR, fullHd: 1 } }))[1], 'It converts with its processor: one Full HD film when the other computers are busy.');
});

test('over Remote Desktop: a card that works needs no word about it, and in the background it is tested all the same', () => {
  const remote = (more: Parameters<typeof hardware>[0], mode: 'tray' | 'background' = 'tray') => shows(hardware({ remote: true, ...more }, { mode })).join(' ');
  assert.doesNotMatch(remote({ cards: [CARD, BROKEN_CARD] }), /Remote Desktop|can't convert/);
  assert.doesNotMatch(remote({}), /Remote Desktop/);
  assert.match(remote({ cards: [BROKEN_CARD] }, 'background'), /\(Intel UHD Graphics 630\) can't convert films\./);
});

test('of two states at once the page says the one that counts first', () => {
  const order: [string, Partial<PageStatus>][] = [
    ['An admin has removed this computer.', { link: 'removed' }],
    ['Vibe at home doesn\'t recognise this computer any more.', { link: 'unknown' }],
    ['Vibe at home was set up again, or another computer is posing as it.', { link: 'posing' }],
    ['Another computer uses the same pairing. Was this disk copied?', { link: 'twice' }],
    ['Vibe Worker is too old for this server. Get the new one there under Admin → Transcoding → Other computers.', { link: 'versions', why: 'workerTooOld' }],
    ['Vibe Worker can\'t convert on this computer yet.', { broken: 'nothing' }],
    [AWAY, { link: 'away' }],
    ['Paused', { paused: true }],
    ['On battery', { battery: true }],
    ['Waiting because somebody uses this computer', { inUse: true }],
    [TESTING, { testing: true }],
    ['Converting 2 films', { films: 2 }],
    ['Ready', {}],
  ];
  let pairs = 0;
  for (const [n, [text, first]] of order.entries()) for (const [, second] of order.slice(n + 1)) {
    if (first.link && second.link) continue; // (The line is in one state at a time.)
    pairs++;
    assert.equal(lineText(statusLines(status({ ...second, ...first }))[0], translator('en'), String), text, JSON.stringify([first, second]));
  }
  assert.equal(pairs, 78 - 15);
});

test('the films there are finished first while it takes no new ones; else nothing is said of that', () => {
  const finished = (now: Partial<PageStatus>) => shows(status({ films: 1, ...now })).slice(1);
  for (const now of [{ paused: true }, { battery: true }, { inUse: true }]) assert.deepEqual(finished(now), ['1 film is finished here first.'], JSON.stringify(now));
  for (const now of [{ link: 'away' }, { testing: true }, {}] as Partial<PageStatus>[]) assert.deepEqual(finished(now), [], JSON.stringify(now));
});

test('that it helps when the others are busy: ready, without a card, and only where another one has a card', () => {
  const busy = (now: Partial<PageStatus>) => shows(status({ hasCard: false, ...now })).includes('Helps when the other computers are busy.');
  assert.deepEqual([{}, { hasCard: true }, { othersHaveCard: false }, { films: 1 }].map(busy), [true, false, false, false]);
});

test('what isn\'t known leaves no gap: the server\'s name, when to try again, which of the two is too old', () => {
  const nameless = (p: WorkerPage): WorkerPage => ({ ...p, serverName: null, full: p.full && { ...p.full, server: null } });
  for (const [name, page] of EACH) for (const text of shows(nameless(page))) assert.doesNotMatch(text, /[{}]|null|undefined/, name);
  assert.deepEqual(shows(approval({ ended: 'full' })), [`Too many computers have asked there. Try again in 10 minutes. ${OVER}`]);
  assert.match(shows(status({ link: 'versions' }))[0], /too old for Vibe Worker/);
});

test('a server that somebody has typed stands among the others, once', () => {
  const page = PAGES['server: one'];
  const { found } = page.full!.search!;
  assert.deepEqual(shows(server({ search: { sinceMs: 0, found }, server: found[0] })), SAYS['server: one']);
  assert.deepEqual(shows(server({ search: null, server: found[0] })), SAYS['server: one']);
});

test('a code is written in two halves that stay on one line', () => {
  assert.deepEqual([codeText('482913'), codeText('000001')], ['482\u00a0913', '000\u00a0001']);
});

/** Texts that are the same in another language: names and signs, and a word that this language has too. */
const SAME: Record<string, Language[]> = { 'worker.server.found': ['es', 'fr', 'it', 'ro'], 'worker.step.server': ['it', 'ro'] };

test('every line and every button is in every language, says all that it is given, and is English in none of the others', () => {
  const english = /(?<!\p{L})(the|this|and|with|of|for|your|on)(?!\p{L})/iu;
  assert.match(SAYS['approval: waiting'][1], english);
  for (const [name, page] of EACH) {
    const lines = linesOf(page);
    for (const language of LANGUAGES) {
      const keys = keysOf(lines);
      assert.deepEqual(keys.filter((key) => !(key in CATALOGUES[language])), [], `${language}: ${name}`);
      // (The names of the made-up server and of Windows' things are left out.)
      const texts = shows(page, language).map((text) => text.replaceAll('Vibe at home', '').replaceAll('Holiday house', ''));
      for (const text of texts) {
        assert.doesNotMatch(text, /[{}]/, `${language}: ${name}`);
        if (language !== 'en') assert.doesNotMatch(text, english, `${language}: ${name}`);
      }
    }
  }
});

test('what the page says by itself, whatever its state', () => {
  const say = translator('en');
  assert.deepEqual(['worker.welcome.text', 'worker.page.starting', 'worker.page.silent', 'worker.page.viewOnly', 'worker.page.nothingChanged'].map((key) => say(key)), [
    'This computer will convert films for your Vibe server. It reads each film over the network and keeps no copy.',
    'Vibe Worker is starting again…',
    'Vibe Worker doesn\'t answer. Open it from the Start menu, or from its icon next to the clock (it may be behind the small arrow).',
    LOOK,
    'Nothing was changed.',
  ]);
});

test('all texts of the page, also those that it says by itself, are translated', () => {
  const keys = Object.keys(en).filter((key) => key.startsWith('worker.'));
  assert.ok(keys.includes('worker.do.open'));
  const forms = (message: Message | undefined) => (typeof message === 'object' ? Object.values(message) : [message]);
  for (const language of LANGUAGES) for (const key of keys) {
    if (language === 'en') continue;
    const same = forms(CATALOGUES[language][key]).some((text) => forms((en as Catalog)[key]).includes(text));
    assert.equal(same, SAME[key]?.includes(language) ?? false, `${language}: ${key}`);
  }
});

test('films and minutes have the plural forms of the language', () => {
  const numbers = [1, 2, 5];
  const films = (language: Language, count: number) => [
    shows(hardware({ processor: { ...PROCESSOR, fullHd: count * 1.5 }, fourKHdr: null, networkMbps: null }), language)[1],
    shows(hardware({ cards: [{ ...CARD, fullHd: count * 1.5, fourKHdr: null }], fourKHdr: null, networkMbps: null }), language)[1],
    ...shows(status({ paused: true, films: count }), language).slice(1),
  ];
  assert.deepEqual(numbers.map((n) => films('ro', n)), [
    ['Convertește cu procesorul său: aproximativ 1 film Full HD pe rând.', 'NVIDIA GeForce RTX 4070 funcționează: aproximativ 1 film Full HD pe rând.', 'Mai întâi se termină aici 1 film.'],
    ['Convertește cu procesorul său: aproximativ 2 filme Full HD simultan.', 'NVIDIA GeForce RTX 4070 funcționează: aproximativ 2 filme Full HD simultan.', 'Mai întâi se termină aici 2 filme.'],
    ['Convertește cu procesorul său: aproximativ 5 filme Full HD simultan.', 'NVIDIA GeForce RTX 4070 funcționează: aproximativ 5 filme Full HD simultan.', 'Mai întâi se termină aici 5 filme.'],
  ]);
  assert.deepEqual(films('ro', 20)[2], 'Mai întâi se termină aici 20 de filme.');
  assert.deepEqual(numbers.map((n) => films('fr', n)), [
    ['Il convertit avec son processeur : environ 1 film Full HD à la fois.', 'NVIDIA GeForce RTX 4070 fonctionne : environ 1 film Full HD à la fois.', '1 film est d’abord terminé ici.'],
    ['Il convertit avec son processeur : environ 2 films Full HD à la fois.', 'NVIDIA GeForce RTX 4070 fonctionne : environ 2 films Full HD à la fois.', '2 films sont d’abord terminés ici.'],
    ['Il convertit avec son processeur : environ 5 films Full HD à la fois.', 'NVIDIA GeForce RTX 4070 fonctionne : environ 5 films Full HD à la fois.', '5 films sont d’abord terminés ici.'],
  ]);
  /** The four lines that name minutes. */
  const minutes = (language: Language, count: number) => [
    ...shows(approval({ ended: 'full', againInMs: count * 60_000 }), language), ...shows(approval({ ended: 'tooOften', againInMs: count * 60_000 }), language),
    shows(hardware({ test: 'unfinished', againInMs: count * 60_000 }), language).at(-1)!,
    shows({ ...PAGES.done, full: { ...PAGES.done.full!, sleepsAfterMin: count } }, language).at(-1)!,
  ].map((text) => /\d+ (?:de )?minut\p{L}*/u.exec(text)?.[0]);
  assert.deepEqual([1, 2, 5, 20].map((n) => minutes('ro', n)), ['1 minut', '2 minute', '5 minute', '20 de minute'].map((text) => Array(4).fill(text)));
  assert.deepEqual(numbers.map((n) => minutes('fr', n)), ['1 minute', '2 minutes', '5 minutes'].map((text) => Array(4).fill(text)));
});

test('a computer without a card is never made to look like less: no "only", "no" or "fallback" about its processor, in any language', () => {
  /** `never`: sentences that must be caught, each by one word alone: for "only", for "no", and for the words by which this language says "fallback" in Admin. */
  const less: Record<Language, { words: string; processor: RegExp; never: string[] }> = {
    en: {
      words: 'only|no|not|fallback|falls? back', processor: /processor/i,
      never: ['It converts only with its processor.', 'It converts with its processor: no graphics card.', 'It converts with its processor as a fallback.', 'It falls back to its processor.'],
    },
    es: {
      words: 'solo|sólo|solamente|únicamente|sin|no|ning[uú]n|ninguna|respaldo|reserva|alternativa', processor: /procesador/i,
      never: [
        'Convierte únicamente con su procesador.', 'Convierte con su procesador: ninguna tarjeta gráfica.', 'Convierte con su procesador, como respaldo.',
        'Convierte con su procesador, de reserva.', 'Convierte con su procesador como alternativa.',
      ],
    },
    fr: {
      words: 'seulement|uniquement|que|sans|aucune?|pas|secours|repli|bascul\\p{L}*', processor: /processeur/i,
      never: [
        'Il convertit uniquement avec son processeur.', 'Il convertit avec son processeur : pas de carte graphique.', 'Il convertit avec son processeur, en secours.',
        'Il convertit avec son processeur, solution de repli.', 'Il bascule sur son processeur.', 'Basculer sur le processeur.', 'Basculement sur son processeur.',
      ],
    },
    it: {
      words: 'solo|soltanto|solamente|unicamente|senza|non|nessuna?|riserva|fallback|alternativa|ripieg\\p{L}*', processor: /processore/i,
      never: [
        'Converte unicamente con il suo processore.', 'Converte con il suo processore: nessuna scheda video.', 'Converte con il suo processore, di riserva.',
        'Converte con il suo processore come fallback.', 'Converte con il suo processore come alternativa.', 'Ripiega sul suo processore.', 'Il suo processore è un ripiego.',
      ],
    },
    ro: {
      words: 'doar|numai|fără|nu|niciun|nicio|rezerv[ăa]|rev(?:in|en)\\p{L}*', processor: /procesor/i,
      never: [
        'Convertește doar cu procesorul său.', 'Convertește cu procesorul său: nicio placă video.', 'Convertește cu procesorul său, ca rezervă.', 'Procesorul său este rezerva.', 'Revine la procesorul său.', 'Revenire la procesor.',
      ],
    },
  };
  for (const language of LANGUAGES) {
    const { words, processor, never } = less[language];
    const said = new RegExp(`(?<!\\p{L})(${words})(?!\\p{L})`, 'iu');
    assert.match(shows(PAGES['hardware: card needs somebody signed in'], language)[2], said, `${language}: these are the words`);
    /** The sentences in these texts that name the processor. (What stands behind a colon is said of it too.) */
    const about = (texts: string[]) => texts.flatMap((text) => text.split(/(?<=\.) /)).filter((text) => processor.test(text));
    // (Among other sentences, as in the catalogue.)
    for (const text of never) assert.deepEqual(about([`Vibe. ${text} Vibe.`]).filter((sentence) => said.test(sentence)), [text], language);
    // Every sentence of the page that names the processor, and what is said of one that is slow or whose computer has no card.
    const sentences = about(Object.entries(CATALOGUES[language]).filter(([key]) => key.startsWith('worker.')).flatMap(([, message]) => (typeof message === 'object' ? Object.values(message) : [message!])));
    assert.ok(sentences.length >= 5, language);
    const slow = [0.99, 1.49, 3, null].map((fullHd) => shows(hardware({ processor: { ...PROCESSOR, fullHd } }), language)[1]);
    for (const text of [...sentences, ...slow, shows(PAGES['status: ready without a card'], language)[1]]) assert.doesNotMatch(text, said, `${language}: ${text}`);
  }
});
