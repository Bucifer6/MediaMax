// What Admin says of a computer that helps convert films (shared/src/computerLines.ts): what it is doing, what it manages, its network and
// what holds it back, in every language. And of one that asks to help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canUpdate, computerLines, filmsAtOnce, lineText, listDecides, removeLines, requestLine, twiceHere, updateLine, waitsFor, type ComputerFacts, type Line } from '../src/admin/computerLines.ts';
import { createTranslator, type Catalog } from '../src/i18n/core.ts';
import { en } from '../src/i18n/locales/en.ts';
import { es } from '../src/i18n/locales/es.ts';
import { fr } from '../src/i18n/locales/fr.ts';
import { it } from '../src/i18n/locales/it.ts';
import { ro } from '../src/i18n/locales/ro.ts';

const CATALOGUES: Record<string, Catalog> = { en, es, fr, it, ro };
type Language = 'en' | 'es' | 'fr' | 'it' | 'ro';
/** A time as the server says it. This page writes it as 22:10. */
const AT = '2026-12-29T21:10:00.000Z';
const time = (iso: string) => (iso === AT ? '22:10' : iso);
/** `waits`: what is missing before it gets films at all, as waitsFor says it. */
const linesOf = (c: ComputerFacts, waits?: string | null) => computerLines(c, { time, waits });
/** What people read of a computer, line by line. `because`: how the page words what a card's test has found; here as it is. */
const reads = (c: ComputerFacts, language: Language = 'en', because = (error: string) => error) =>
  linesOf(c).map((line) => lineText(line, createTranslator(language, CATALOGUES[language], en), because));

const READY: ComputerFacts = { online: true, state: 'ready' };
const PROCESSOR = { name: 'Intel Core i5-8500', cores: 6, fullHd: 3 };
const CARD = { name: 'NVIDIA GeForce RTX 4070', works: true, fullHd: 9.5, fourKHdr: 3 };
const withProcessor = (more: Partial<typeof PROCESSOR> | { cores: null } | { fullHd: null }): ComputerFacts => ({ ...READY, processor: { ...PROCESSOR, ...more } });
const withCard = (more: Partial<typeof CARD> | { fullHd: null } | { fourKHdr: null }): ComputerFacts => ({ ...READY, cards: [{ ...CARD, ...more }] });

/** One computer for each state, what is said of it, and in which tone. */
const STATES: [ComputerFacts, string, Line['tone']][] = [
  [{ online: false, state: 'new' }, 'Not connected yet. Run the command on that computer. If you no longer have it, remove this computer and pair it again.', undefined],
  [{ online: false, state: 'testing', paired: 'approved' }, 'Approved, but not connected yet.', undefined],
  [{ online: false, state: 'asleep', since: AT }, 'Asleep since 22:10', undefined],
  [{ online: false, state: 'away', since: AT }, 'Not reachable since 22:10', 'warn'],
  [{ online: true, state: 'paused' }, 'Paused', undefined],
  [{ online: true, state: 'battery' }, 'On battery', undefined],
  [{ online: true, state: 'inUse' }, 'Waiting because somebody uses that computer', undefined],
  [{ online: true, state: 'testing' }, 'It is testing its hardware for the first time.', undefined],
  [{ online: true, state: 'converting', films: 2 }, 'Converting 2 films', 'ok'],
  [READY, 'Ready', 'ok'],
];
/** One computer for each line about what it converts with, its network and what holds it back, and that line. */
const LINES: [ComputerFacts, string][] = [
  [withProcessor({}), 'Processor: Intel Core i5-8500, 6 cores · about 2 Full HD films at a time'],
  [withProcessor({ cores: null }), 'Processor: Intel Core i5-8500 · about 2 Full HD films at a time'],
  [withProcessor({ fullHd: null }), 'Processor: Intel Core i5-8500, 6 cores'],
  [withProcessor({ fullHd: 1.2 }), 'Processor: Intel Core i5-8500, 6 cores · one Full HD film when the other computers are busy'],
  [withProcessor({ fullHd: 0.8 }), 'Processor: Intel Core i5-8500, 6 cores · helps with films smaller than Full HD'],
  [withCard({}), 'NVIDIA GeForce RTX 4070 · about 6 Full HD films at a time · good for 4K films'],
  [withCard({ fourKHdr: 1.5 }), 'NVIDIA GeForce RTX 4070 · about 6 Full HD films at a time · good for 4K films'],
  [withCard({ fourKHdr: 1.49 }), 'NVIDIA GeForce RTX 4070 · about 6 Full HD films at a time'],
  [{ ...READY, cards: [{ ...CARD, fullHd: null, fourKHdr: null }] }, 'NVIDIA GeForce RTX 4070'],
  [{ ...READY, cards: [{ name: 'Intel UHD Graphics 630', works: false, fullHd: null, fourKHdr: null }] }, 'Intel UHD Graphics 630 can\'t convert films.'],
  [{ ...READY, networkMbps: 640 }, 'Network to this server: 640 Mbit/s'],
  [{ ...READY, last: 'lostOften' }, 'Helps only when the others are busy: it was lost three times within an hour.'],
  [{ ...READY, last: 'fullScreen' }, 'Helps only when the others are busy: a full-screen program is running there.'],
];

test('what a computer is doing comes first, one line for each state', () => {
  for (const [c, text, tone] of STATES) assert.deepEqual([reads(c), linesOf(c)[0].tone], [[text], tone], c.state);
});

test('a computer that was approved is never told to run a command, and its first test is one only once it is there', () => {
  const said = (c: Partial<ComputerFacts>) => reads({ online: false, paired: 'approved', ...c });
  assert.deepEqual(said({ state: 'testing' }), ['Approved, but not connected yet.']);
  assert.deepEqual(said({ state: 'testing', online: true }), ['It is testing its hardware for the first time.']);
  assert.deepEqual(said({ state: 'away', since: AT }), ['Not reachable since 22:10']);
  assert.match(said({ state: 'new', paired: 'command' })[0], /^Not connected yet\. Run the command on that computer\./);
});

test('films that are still being converted at a computer that takes no new ones: how many stands behind why it takes none', () => {
  const said = (state: string, films?: number) => reads({ online: true, state, films });
  assert.deepEqual(['paused', 'battery', 'inUse'].map((state) => said(state, 1)), [
    ['Paused · Converting 1 film'], ['On battery · Converting 1 film'], ['Waiting because somebody uses that computer · Converting 1 film'],
  ]);
  assert.deepEqual([said('paused', 2), said('paused', 0), said('paused')], [['Paused · Converting 2 films'], ['Paused'], ['Paused']]);
  // Nobody can convert there now, whatever is still counted.
  assert.deepEqual(['new', 'testing'].map((state) => linesOf({ online: false, state, films: 1 })[0].more), [undefined, undefined]);
});

test('what it converts with, how fast its network is and what holds it back', () => {
  for (const [c, text] of LINES) assert.deepEqual(reads(c), ['Ready', text]);
});

test('all of it, in its order: the state, the processor, each card, the network, what holds it back', () => {
  assert.deepEqual(reads({
    online: true, state: 'converting', films: 1, processor: PROCESSOR, cards: [CARD, { name: 'Intel UHD Graphics 630', works: false, fullHd: null, fourKHdr: null }],
    networkMbps: 94.3, last: 'lostOften',
  }), [
    'Converting 1 film',
    'Processor: Intel Core i5-8500, 6 cores · about 2 Full HD films at a time',
    'NVIDIA GeForce RTX 4070 · about 6 Full HD films at a time · good for 4K films',
    'Intel UHD Graphics 630 can\'t convert films.',
    'Network to this server: 94 Mbit/s',
    'Helps only when the others are busy: it was lost three times within an hour.',
  ]);
});

test('a card that can\'t convert films: why stands behind it, in the words of the page', () => {
  const failed = { name: 'Intel UHD Graphics 630', works: false, fullHd: null, fourKHdr: null };
  const inFrench = (error: string) => (error === 'Timed out after 30s' ? 'Délai dépassé après 30 s' : error);
  const said = (error?: string | null) => reads({ ...READY, cards: [{ ...failed, error }, CARD] }, 'fr', inFrench)[1];
  assert.equal(said('Timed out after 30s'), 'Intel UHD Graphics 630 ne peut pas convertir de films. Délai dépassé après 30 s');
  assert.equal(said('No capable devices found'), 'Intel UHD Graphics 630 ne peut pas convertir de films. No capable devices found');
  // Nobody knows it.
  for (const error of [undefined, null, '']) assert.equal(said(error), 'Intel UHD Graphics 630 ne peut pas convertir de films.');
  assert.deepEqual(linesOf({ ...READY, cards: [{ ...failed, error: 'Timed out after 30s' }] })[1], {
    key: 'admin.workers.cardFails', vars: { name: 'Intel UHD Graphics 630' }, tone: 'warn', error: 'Timed out after 30s',
  }, 'a page that shows it in another way finds it here');
});

test('a computer whose processor can\'t convert films says so in its place, with the reason, and where nothing works "Ready" has no green tick', () => {
  const broken = { ...PROCESSOR, fullHd: null, works: false, error: 'ffmpeg didn\'t start' };
  const [works, fails] = [CARD, { name: 'Intel UHD Graphics 630', works: false, fullHd: null, fourKHdr: null, error: 'No capable devices found' }];
  const said = (c: Partial<ComputerFacts>) => [linesOf({ ...READY, ...c })[0].tone, ...reads({ ...READY, ...c })];
  const line = 'Intel Core i5-8500 can\'t convert films. ffmpeg didn\'t start';
  assert.deepEqual(said({ processor: broken }), [undefined, 'Ready', line]);
  assert.deepEqual(said({ processor: broken, cards: [fails] }), [undefined, 'Ready', line, 'Intel UHD Graphics 630 can\'t convert films. No capable devices found']);
  assert.deepEqual(linesOf({ ...READY, processor: broken })[1].tone, 'warn');
  // One of its cards converts them.
  assert.deepEqual(said({ processor: broken, cards: [fails, works] }).slice(0, 3), ['ok', 'Ready', line]);
  // Why isn't known, or an answer doesn't say whether it works.
  assert.equal(said({ processor: { ...broken, error: null } })[2], 'Intel Core i5-8500 can\'t convert films.');
  for (const processor of [PROCESSOR, { ...PROCESSOR, works: true }]) assert.deepEqual(said({ processor }), ['ok', 'Ready', 'Processor: Intel Core i5-8500, 6 cores · about 2 Full HD films at a time']);
  assert.equal(linesOf({ ...READY, cards: [fails] })[0].tone, 'ok', 'nothing is said of its processor');
  assert.equal(linesOf({ online: true, state: 'converting', films: 1, processor: broken })[0].tone, 'ok', 'a film is being converted there all the same');
});

test('a computer that is away is still described, and what isn\'t known is left out', () => {
  assert.deepEqual(reads({ online: false, state: 'asleep', since: AT, processor: PROCESSOR, networkMbps: 640, last: null }), [
    'Asleep since 22:10', 'Processor: Intel Core i5-8500, 6 cores · about 2 Full HD films at a time', 'Network to this server: 640 Mbit/s',
  ]);
  assert.deepEqual(reads({ ...READY, cards: [], networkMbps: null, last: null }), ['Ready']);
});

test('a computer that gets no films at all isn\'t said to help only when the others are busy', () => {
  for (const last of ['lostOften', 'fullScreen'] as const) {
    const keys = (use: string | null | undefined, waits?: string | null) => linesOf({ ...READY, use, last }, waits).slice(1).map(({ key }) => key);
    for (const use of ['auto', 'busy', null, undefined]) {
      for (const nothing of [undefined, null]) assert.deepEqual(keys(use, nothing), [`admin.workers.${last}`], `use: ${use}`);
      for (const waits of ['admin.workers.chooseFirst', 'admin.workers.listFirst']) assert.deepEqual(keys(use, waits), [], `use: ${use}, ${waits}`);
    }
    // Somebody has chosen that it isn't to help: then nothing is missing either.
    for (const waits of [undefined, null, 'admin.workers.listFirst']) assert.deepEqual(keys('never', waits), []);
  }
});

test('how many films a computer manages at once: 0 is never said', () => {
  const said = (fullHd: number) => reads(withProcessor({ fullHd }))[1].split(' · ')[1];
  const [small, whenBusy, films] = ['helps with films smaller than Full HD', 'one Full HD film when the other computers are busy', (n: string) => `about ${n} at a time`];
  assert.deepEqual([0.01, 0.8, 0.99, 1, 1.49, 1.5, 2.9, 3].map(said), [
    small, small, small, whenBusy, whenBusy, films('1 Full HD film'), films('1 Full HD film'), films('2 Full HD films'),
  ]);
  assert.deepEqual([1.49, 1.5, 2.9, 3, 9.5].map(filmsAtOnce), [0, 1, 1, 2, 6]);
});

test('an older server says only whether a computer is connected; and a state that this page doesn\'t know is no gap either', () => {
  // As 1.0.60 to 1.0.66 answer, with more in it that these lines don't read.
  const older = { id: 'w', name: 'Garage', lastSeenAt: null, detecting: false, activeJobs: 2, report: null };
  for (const [online, text, tone] of [[true, 'Connected', 'ok'], [false, 'offline', undefined]] as const) {
    assert.deepEqual([reads({ ...older, online } as ComputerFacts), linesOf({ ...older, online } as ComputerFacts)[0].tone], [[text], tone]);
    assert.deepEqual(reads({ online, state: 'dreaming' }), [text]);
  }
  assert.deepEqual(['asleep', 'away'].map((state) => reads({ online: false, state })), [['offline'], ['offline']], 'nobody knows since when');
});

test('what is missing before a computer gets films: in Basic mode a choice, or a newer server, in Advanced mode an entry of the list that is on', () => {
  const [garage, attic] = [{ workerId: 'garage', enabled: true }, { workerId: 'attic', enabled: true }];
  const here = { workerId: null, enabled: true };
  const asks = (use: string | null | undefined, transcoding: Parameters<typeof waitsFor>[1]) => waitsFor({ id: 'garage', use }, transcoding);
  const [choose, list, newer] = ['admin.workers.chooseFirst', 'admin.workers.listFirst', 'admin.workers.advancedOnly'];
  // (Settings that were never saved with a mode are Basic. An entry of the list counts for nothing there.)
  for (const basic of [{}, { mode: 'basic' }, { mode: 'basic', targets: [garage] }]) {
    assert.deepEqual([null, 'auto', 'busy', 'never'].map((use) => asks(use, basic)), [choose, null, null, null]);
    assert.equal(asks(undefined, basic), newer, 'an older server knows no choice, and in Basic mode it uses no other computers');
  }
  const inAdvanced = (use: string | null | undefined) =>
    [undefined, [], [here, attic], [{ ...garage, enabled: false }], [here, garage], [{ ...garage, enabled: false }, garage]].map((targets) => asks(use, { mode: 'advanced', targets }));
  for (const use of [null, 'auto', 'busy', undefined]) assert.deepEqual(inAdvanced(use), [list, list, list, list, null, null], `use: ${use}`);
  // With an entry it would get no films either.
  assert.deepEqual(inAdvanced('never'), Array(6).fill(null));
  for (const [language, texts] of Object.entries(CATALOGUES)) for (const key of [choose, list, newer]) assert.ok(key in texts, `${language}: ${key}`);
});

test('"Only when the server is busy" says that it doesn\'t count while a list decides, and nothing else says so', () => {
  const here = [{ workerId: 'garage', enabled: true }];
  const says = (mode: string | undefined, balancing: string | undefined) => ['busy', 'auto', 'never', null, undefined].map((use) => listDecides({ use }, { mode, balancing }));
  const [counts, doesNot] = [Array(5).fill(null), ['admin.workers.listDecides', null, null, null, null]];
  // (Settings that were never saved with a way of balancing go by the order of the list.)
  for (const balancing of ['priority', 'least-busy', 'proportional', undefined]) assert.deepEqual(says('advanced', balancing), doesNot, `balancing: ${balancing}`);
  assert.deepEqual(says('advanced', 'automatic'), counts);
  for (const mode of ['basic', undefined]) for (const balancing of ['automatic', 'priority', undefined]) assert.deepEqual(says(mode, balancing), counts, `${mode}, balancing: ${balancing}`);
  // It gets films: that it was lost often is still true then, and still said.
  const garage = { ...READY, id: 'garage', use: 'busy', last: 'lostOften' as const };
  const advanced = { mode: 'advanced', targets: here, balancing: 'priority' };
  assert.deepEqual([waitsFor(garage, advanced), listDecides(garage, advanced)], [null, 'admin.workers.listDecides']);
  assert.deepEqual(reads(garage), ['Ready', 'Helps only when the others are busy: it was lost three times within an hour.']);
});

test('every text of these lines is in every catalogue, and says all that it is given', () => {
  const computers = [...STATES.map(([c]) => c), ...LINES.map(([c]) => c), { online: true }, { online: false }];
  const lines = computers.flatMap((c) => linesOf(c));
  const keys = [...new Set(lines.flatMap((line) => [line, ...(line.more ?? [])]).map(({ key }) => key))];
  assert.equal(keys.length, 23);
  for (const [language, texts] of Object.entries(CATALOGUES)) {
    assert.deepEqual(keys.filter((key) => !(key in texts)), [], `${language}: texts missing`);
    for (const c of computers) for (const text of reads(c, language as Language)) assert.doesNotMatch(text, /[{}]/, `${language}: ${text}`);
  }
});

test('films and cores have the plural forms of the language', () => {
  const said = (language: Language, count: number, fullHd: number) => {
    const [state, processor] = reads({ online: true, state: 'converting', films: count, processor: { ...PROCESSOR, cores: count, fullHd } }, language);
    return [state, ...processor.replace(/^.*?, /, '').split(' · ')];
  };
  const numbers = [[1, 1.5], [2, 3], [5, 7.5]] as const;
  assert.deepEqual(numbers.map((n) => said('ro', ...n)), [
    ['Convertește 1 film', '1 nucleu', 'aproximativ 1 film Full HD pe rând'],
    ['Convertește 2 filme', '2 nuclee', 'aproximativ 2 filme Full HD simultan'],
    ['Convertește 5 filme', '5 nuclee', 'aproximativ 5 filme Full HD simultan'],
  ]);
  assert.deepEqual(said('ro', 24, 36), ['Convertește 24 de filme', '24 de nuclee', 'aproximativ 24 de filme Full HD simultan']);
  assert.deepEqual(numbers.map((n) => said('fr', ...n)), [
    ['Convertit 1 film', '1 cœur', 'environ 1 film Full HD à la fois'],
    ['Convertit 2 films', '2 cœurs', 'environ 2 films Full HD à la fois'],
    ['Convertit 5 films', '5 cœurs', 'environ 5 films Full HD à la fois'],
  ]);
});

test('a computer without a card is never made to look like less: no "only", "no" or "fallback" about its processor, in any language', () => {
  const less = {
    en: 'only|no|not|fallback', es: 'solo|sólo|solamente|sin|no', fr: 'seulement|uniquement|que|sans|aucune?|secours', it: 'solo|soltanto|senza|non|nessuna?', ro: 'doar|numai|fără|nu|niciun|nicio',
  };
  for (const [language, words] of Object.entries(less) as [Language, string][]) {
    const said = new RegExp(`(?<!\\p{L})(${words})(?!\\p{L})`, 'iu');
    assert.match(reads({ ...READY, last: 'fullScreen' }, language)[1], said, `${language}: these are the words`);
    for (const fullHd of [0.8, 1.2, 3, null]) assert.doesNotMatch(reads(withProcessor({ fullHd }), language).join(' '), said, language);
  }
});

/** What is said of its update, by each of the words that the server has for that. `serverVersion`: the page adds it. */
const update = (word: string | undefined, more: Partial<ComputerFacts> = {}): ComputerFacts => ({ ...READY, update: word, serverVersion: '1.0.70', ...more });
const updateSays = (c: ComputerFacts, language: Language = 'en') => {
  const line = updateLine(c);
  return line && lineText(line, createTranslator(language, CATALOGUES[language], en), String);
};
const UPDATES: [string, string, Line['tone'], boolean][] = [
  ['wanted', 'Vibe 1.0.70 is ready for it.', undefined, true],
  ['running', 'It is updating to Vibe 1.0.70. It installs it once no film is being converted there.', undefined, false],
  ['notYet', 'It can\'t get Vibe 1.0.70 yet. It tries again by itself.', undefined, false],
  ['serverFirst', 'Update this server first.', 'warn', false],
  ['failed', 'The update to Vibe 1.0.70 didn\'t work. Press Update to try it again.', 'warn', true],
];

test('a computer with an older version: what is to be done about that, and where Update can be pressed', () => {
  for (const [word, text, tone, pressed] of UPDATES) assert.deepEqual([updateSays(update(word)), updateLine(update(word))!.tone, canUpdate(update(word))], [text, tone, pressed], word);
  // It has this version, or the server is an older or a newer one than this page.
  for (const word of [undefined, 'dreaming', 'constructor']) assert.deepEqual([updateLine(update(word)), canUpdate(update(word))], [null, false], word);
});

test('a computer that can\'t reach the place of its update says why, as far as that is known', () => {
  assert.equal(updateSays(update('notYet', { updateReason: 'getaddrinfo ENOTFOUND github.com' })), 'It can\'t get Vibe 1.0.70 yet. It tries again by itself. getaddrinfo ENOTFOUND github.com');
  assert.ok(!('error' in updateLine(update('notYet'))!));
});

test('what is said of an update, in every language', () => {
  for (const [language, texts] of Object.entries(CATALOGUES)) {
    for (const [word] of UPDATES) {
      const { key } = updateLine(update(word))!;
      assert.ok(key in texts, `${language}: ${key}`);
      const said = updateSays(update(word), language as Language)!;
      assert.doesNotMatch(said, /[{}]/, `${language}: ${said}`);
      assert.equal(said.includes('1.0.70'), word !== 'serverFirst', `${language}: ${said}`);
    }
  }
});

test('a computer is in the list twice when the one that was approved and the one by command are the same, and both are there', () => {
  const app = { ...READY, host: 'GARAGE', platform: 'win32', paired: 'approved' };
  const command = { ...app, paired: 'command' };
  const twice = (a: ComputerFacts, b: ComputerFacts) => [twiceHere(a, [a, b]), twiceHere(b, [a, b])];
  assert.deepEqual(twice(app, command), [true, true]);
  // Another computer, or another system on it; one of the two isn't there; or nobody knows what it is called.
  for (const other of [{ host: 'ATTIC' }, { platform: 'linux' }, { online: false }, { host: null }]) assert.deepEqual(twice(app, { ...command, ...other }), [false, false], JSON.stringify(other));
  assert.deepEqual(twice({ ...app, host: null }, { ...command, host: null }), [false, false]);
  // Only one Vibe Worker runs on a computer: two that were approved and are both there are two computers with one name.
  assert.deepEqual([twice(app, { ...app }), twice(command, { ...command })], [[false, false], [false, false]]);
  // An older server doesn't say how a computer came.
  assert.deepEqual(twice({ ...app, paired: undefined }, command), [false, false]);
  assert.equal(twiceHere(app, [app]), false);
});

test('before an approved computer is removed: that its worker by command is there too, and stays on Never', () => {
  const app = { ...READY, name: 'Garage PC', host: 'GARAGE', platform: 'win32', paired: 'approved', use: 'auto' };
  const command = { ...app, name: 'Garage', paired: 'command', use: 'never', online: false };
  const asked = (language: Language, c: typeof app, ...others: (typeof app)[]) => removeLines(c, [c, ...others]).map((line) => lineText(line, createTranslator(language, CATALOGUES[language], en), String));
  const ENDS = 'It stops helping at once. To use it again, approve it again.';
  assert.deepEqual(asked('en', app, command), [ENDS, 'Garage is in the list as the same computer, started by command and set to Never. If it is to help that way again, choose Automatically there under Use it.']);
  // One that is chosen helps by itself, and every other is another computer.
  for (const more of [{ use: 'auto' }, { use: 'busy' }, { use: null }, { host: 'ATTIC' }, { platform: 'linux' }, { paired: 'approved' }]) assert.deepEqual(asked('en', app, { ...command, ...more } as typeof app), [ENDS], JSON.stringify(more));
  assert.deepEqual(asked('en', { ...app, host: null as unknown as string }, { ...command, host: null as unknown as string }), [ENDS]);
  assert.deepEqual(asked('en', command, app), ['Its key stops working at once, and it gets no more films. Pair it again to use it later.']);
  for (const language of Object.keys(CATALOGUES) as Language[]) {
    const [, said] = asked(language, app, command);
    for (const key of ['admin.workers.use', 'admin.workers.use.never', 'admin.workers.use.auto']) assert.ok(said.includes(String(CATALOGUES[language][key as keyof Catalog])), `${language}: as the page calls it: ${key}`);
  }
});

/** A computer that asks, and what is said of where it comes from, in every language. `ago`: as the page words a time. */
const ASKS = { platform: 'win32', address: '192.168.1.31', via: null as string | null, place: 'home', askedAt: AT };
const asks = (more: Partial<typeof ASKS>, language: Language = 'en') =>
  lineText(requestLine({ ...ASKS, ...more }, { ago: (iso) => (iso === AT ? 'just now' : iso) }), createTranslator(language, CATALOGUES[language], en), String);

test('a computer that asks: its system, its address, whether that is at home, and since when', () => {
  assert.equal(asks({}), 'Windows · 192.168.1.31 · asked from your home network · just now');
  // In a container nobody knows that for sure.
  assert.equal(asks({ place: 'unknown' }), 'Windows · 192.168.1.31 · just now');
  // What a proxy says isn't seen here, so nothing is promised about home.
  for (const place of ['home', 'unknown']) assert.equal(asks({ place, via: '192.168.1.5' }), 'Windows · 192.168.1.31, passed on by 192.168.1.5 · just now');
  // (Any other word is shown as that computer says it.)
  assert.deepEqual(['linux', 'darwin', 'plan9', 'constructor'].map((platform) => asks({ platform, place: 'unknown' }).split(' · ')[0]), ['Linux', 'macOS', 'plan9', 'constructor']);
});

test('a computer that asks, in every language', () => {
  const said = Object.fromEntries((Object.keys(CATALOGUES) as Language[]).map((language) => [language, [asks({}, language), asks({ place: 'unknown' }, language), asks({ via: '192.168.1.5' }, language)]]));
  assert.deepEqual(said, {
    en: ['Windows · 192.168.1.31 · asked from your home network · just now', 'Windows · 192.168.1.31 · just now', 'Windows · 192.168.1.31, passed on by 192.168.1.5 · just now'],
    es: ['Windows · 192.168.1.31 · lo pide desde tu red doméstica · just now', 'Windows · 192.168.1.31 · just now', 'Windows · 192.168.1.31, reenviado por 192.168.1.5 · just now'],
    fr: ['Windows · 192.168.1.31 · demande faite depuis votre réseau domestique · just now', 'Windows · 192.168.1.31 · just now', 'Windows · 192.168.1.31, relayé par 192.168.1.5 · just now'],
    it: ['Windows · 192.168.1.31 · lo chiede dalla tua rete domestica · just now', 'Windows · 192.168.1.31 · just now', 'Windows · 192.168.1.31, inoltrato da 192.168.1.5 · just now'],
    ro: ['Windows · 192.168.1.31 · cere din rețeaua ta de acasă · just now', 'Windows · 192.168.1.31 · just now', 'Windows · 192.168.1.31, transmis mai departe de 192.168.1.5 · just now'],
  });
});
