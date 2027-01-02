// What the page of Vibe Worker is told of everything that the program behind it knows: for each source, what each of its states becomes there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HwDetectReport, HwMethodResult } from '@mediamax/shared';
import { asksAgainAt, cardsThatStay, cardsThere, goesOnTo, isUntested, KEPT, readCards, readKept, readSession, refusedBy, seenServer, sessionAnswer, startsAgain, testLimits, testsAgain, workerPage, type PageParts, type Pairing } from '../src/worker/pageData.ts';
import { nameOfProcessor, plainName } from '../src/util/deviceName.ts';
import { Guest } from '../src/worker/guest.ts';
type FoundServer = import('../src/worker/search.ts').FoundServer;
type LinkNow = import('../src/worker/main.ts').LinkNow;
type WorkerProgram = import('../src/worker/main.ts').WorkerProgram;
type ServerProblem = import('../src/worker/workerPage.ts').ServerProblem;
type GuestState = import('../src/services/workers/protocol.ts').GuestState;
type SessionAnswer = import('../src/worker/pageData.ts').SessionAnswer;

const NOW = 1_767_081_600_000;
const MINUTE = 60_000;

const HOME: FoundServer = { id: 'srv1', name: 'Vibe at home', version: '1.0.70', protocol: 1, address: '192.168.1.20', port: 8484, url: 'http://192.168.1.20:8484', state: 'ready' };
const SEEN = { key: 'srv1@192.168.1.20:8484', id: 'srv1', name: 'Vibe at home', address: '192.168.1.20', url: 'http://192.168.1.20:8484', version: '1.0.70', checking: false, problem: null };
const PAIRED = { id: 'srv1', name: 'Vibe at home', key: 'k', at: { url: 'http://192.168.1.20:8484', found: true } };
const IDLE: GuestState = { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: null, freeMemory: null };

const works = { ok: true, works: true, error: null, fps: 100 };
const method = (more: Partial<HwMethodResult>): HwMethodResult => ({
  id: 'nvenc:0', hwAccel: 'nvenc', label: 'NVIDIA NVENC', device: null, gpuIndex: 0, deviceName: 'NVIDIA GeForce RTX 4070', deviceKey: 'pci:0000:01:00.0', available: true, works: true, error: null,
  encode: { h264: works, hevc: works, av1: works }, decode: null, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 100, recommended: false, notes: [], ...more,
} as unknown as HwMethodResult);
const figure = (times: number) => ({ times, others: 0 }) as NonNullable<NonNullable<HwMethodResult['speed']>['fullHd']>;
const processor = (more: Partial<HwMethodResult> = {}) => method({ id: 'none', hwAccel: 'none', label: 'CPU', deviceName: 'CPU (Intel(R) Core(TM) i5-8500 CPU @ 3.00GHz, 6 threads)', deviceKey: 'cpu', gpuIndex: null, speed: { fullHd: figure(3) }, ...more });
const CARD = method({ speed: { fullHd: figure(9.5), hdr4k: figure(3) } });
const FAILS = method({ id: 'qsv:0', hwAccel: 'qsv', deviceName: 'Intel(R) UHD Graphics 630', deviceKey: 'pci:0000:00:02.0', works: false, error: 'No capable devices found' });
const report = (methods: HwMethodResult[], more: Partial<HwDetectReport> = {}) => ({
  ranAt: '', durationMs: 1, platform: 'win32', arch: 'x64', ffmpeg: { path: '', version: '8.0', hwaccels: [], encoders: [], filters: [] }, devices: [], methods, recommendation: { id: 'none', hwAccel: 'none', device: null, gpuIndex: null, reason: '' }, ...more,
}) as HwDetectReport;

/** A program that knows nothing yet, but for what a test says. */
const parts = (more: Partial<PageParts> = {}): PageParts => ({
  version: '1.0.71', startId: 'start1', hostname: 'GARAGE', thisComputer: false,
  kept: () => ({ name: 'Garage PC', at: 'hardware', setupAt: NOW, mode: null, chosen: null, stays: [] }), started: 'background', mode: () => 'background', person: () => null, guest: () => ({ state: IDLE, busy: null, rests: false, remote: false }), search: () => null, chosen: () => null, typed: () => null,
  pairing: () => null, paired: () => null, program: () => null, about: () => null, serverVersion: () => null, complete: () => true, report: () => null, detecting: () => false, testBegan: () => null, keptFromTest: () => false,
  remote: () => false, cardsThere: () => null, sleepAfterS: () => null, left: () => null, updateFailed: () => null, choice: () => null, ...more,
});
const program = (link: LinkNow, more: Partial<WorkerProgram> = {}) => () => ({ link, lostMs: null, runs: [], testing: false, line: null, ...more });
const CONNECTED = program({ state: 'connected' });
/** One that is through with everything. */
const helps = (more: Partial<PageParts> = {}) => parts({ kept: () => ({ name: 'Garage PC', at: 'status', setupAt: NOW, mode: null, stays: [] }), paired: () => PAIRED, program: CONNECTED, report: () => report([processor(), CARD]), ...more });
const pairing = (now: Pairing['now'], more: Partial<Pairing> = {}): (() => Pairing) => () => ({ server: SEEN, at: { url: SEEN.url, found: true }, key: null, since: NOW, now, ...more });

const full = (p: PageParts, now = NOW) => workerPage(p, 'full', now).full!;
const statusOf = (more: Partial<PageParts>) => workerPage(helps(more), 'full', NOW).status!;

/* ---------------------------------- the steps ---------------------------------- */

test('the steps, in their order: a name, a server, its yes, the test, done, and the status from then on', () => {
  const step = (more: Partial<PageParts>) => workerPage(parts(more), 'full', NOW).step;
  const nobody = () => ({ name: '', at: 'hardware' as const, setupAt: NOW, mode: null, stays: [] });
  assert.equal(step({ kept: nobody }), 'welcome');
  assert.equal(step({ kept: nobody, pairing: pairing({ state: 'asking' }), paired: () => PAIRED }), 'welcome', 'nothing goes before the name');
  assert.equal(step({}), 'server');
  assert.equal(step({ pairing: pairing({ state: 'asking' }) }), 'approval');
  assert.equal(step({ pairing: pairing({ state: 'declined' }) }), 'approval', 'until somebody has seen it');
  assert.equal(step({ pairing: pairing({ state: 'trying' }) }), 'approval');
  assert.equal(step({ paired: () => PAIRED }), 'hardware');
  for (const at of ['done', 'status'] as const) assert.equal(step({ paired: () => PAIRED, kept: () => ({ name: 'Garage PC', at, setupAt: NOW, mode: null, stays: [] }) }), at);
  assert.equal(step({ paired: () => PAIRED, kept: () => ({ name: 'Garage PC', at: 'status', setupAt: NOW, mode: null, stays: [] }), pairing: pairing({ state: 'waiting', code: '123456', until: NOW + MINUTE }) }), 'approval', 'it asks its server again');
});

test('"Continue" leads from the test to the status, and only from the step at which it was pressed', () => {
  assert.equal(goesOnTo('hardware', 'hardware'), 'done');
  assert.equal(goesOnTo('done', 'done'), 'status');
  assert.equal(goesOnTo('done', 'hardware'), null, 'pressed twice');
  for (const at of ['welcome', 'server', 'approval', 'status'] as const) assert.equal(goesOnTo(at, at), null, at);
  assert.equal(goesOnTo('hardware', undefined), null);
});

test('what is kept of the page is read as it was written, and something else counts as nothing', () => {
  assert.deepEqual(readKept(null), KEPT);
  assert.deepEqual(readKept({ format: 1, name: 'Garage PC', at: 'done', setupAt: 5, mode: 'tray', chosen: 'a word', stays: ['a card'], later: true }), { name: 'Garage PC', at: 'done', setupAt: 5, mode: 'tray', chosen: 'a word', stays: ['a card'] });
  assert.deepEqual(readKept({ format: 1, name: 7, at: 'elsewhere', setupAt: 'yesterday', mode: 'both', chosen: 7, stays: ['a card', 7] }), KEPT);
});

test('the name is the computer\'s own until somebody gives it one', () => {
  assert.equal(workerPage(parts({ kept: () => KEPT }), 'full', NOW).name, 'GARAGE');
  assert.equal(workerPage(parts(), 'full', NOW).name, 'Garage PC');
});

test('whoever may only look gets the status and nothing else', () => {
  for (const p of [parts(), parts({ pairing: pairing({ state: 'waiting', code: '123456', until: NOW + MINUTE }) }), helps()]) {
    const page = workerPage(p, 'view', NOW);
    assert.deepEqual([page.access, page.full], ['view', null]);
    assert.doesNotMatch(JSON.stringify(page), /123456|192\.168/);
  }
  assert.equal(workerPage(helps(), 'view', NOW).status?.link, 'ok');
});

/* ---------------------------------- the server ---------------------------------- */

test('what the search finds: each state is a line of the page', () => {
  const states: Record<FoundServer['state'], [checking: boolean, problem: ServerProblem | null]> = {
    checking: [true, null], ready: [false, null], 'this-pc': [false, 'self'], 'not-set-up': [false, 'notSetUp'], unreachable: [false, 'blocked'],
  };
  for (const [state, [checking, problem]] of Object.entries(states)) {
    const found = [{ ...HOME, state: state as FoundServer['state'] }];
    assert.deepEqual(full(parts({ search: () => ({ sinceMs: 1234, found }) })).search, { sinceMs: 1234, found: [{ ...SEEN, checking, problem }] }, state);
  }
  assert.equal(seenServer({ ...HOME, state: 'this-pc' }, true).problem, null, 'for tests it may help a server on the same computer');
});

test('what somebody has typed, the server that is there, and one that names another address', () => {
  assert.deepEqual(full(parts({ typed: () => ({ text: '192.168.1.99', problem: 'nothing', seen: null }) })).typed, { text: '192.168.1.99', problem: 'nothing' });
  assert.deepEqual(full(parts({ chosen: () => HOME })).server, SEEN);
  const { typed, confirm } = full(helps({ typed: () => ({ text: '192.168.1.20', problem: null, seen: '172.17.0.2:8484' }) }));
  assert.deepEqual([typed, confirm], [null, { typed: '192.168.1.20', seen: '172.17.0.2:8484' }]);
});

test('the paired server stands there as it is stored, with the version that it says', () => {
  assert.deepEqual(full(helps()).server, { ...SEEN, version: '' });
  assert.deepEqual(full(helps({ serverVersion: () => '1.0.71' })).server, { ...SEEN, version: '1.0.71' });
  assert.equal(workerPage(helps(), 'view', NOW).serverName, 'Vibe at home');
  assert.equal(full(helps({ paired: () => ({ ...PAIRED, at: { url: 'https://nas', found: false } }) })).server?.key, 'srv1@nas:443');
});

/* ---------------------------------- the approval ---------------------------------- */

test('a code is there for as long as it can be approved', () => {
  const waits = parts({ pairing: pairing({ state: 'waiting', code: '123456', until: NOW + MINUTE }) });
  assert.deepEqual(full(waits).pairing, { code: '123456', ended: null, againInMs: null });
  const asked = (key: string | null, paired: typeof PAIRED | null) => full(parts({ paired: () => paired, pairing: pairing({ state: 'waiting', code: '123456', until: NOW + MINUTE }, { key }) })).pairing!.insteadOf;
  assert.deepEqual([asked('k', PAIRED), asked('another', { ...PAIRED, name: 'Vibe from before' }), asked('another', null), asked(null, PAIRED)], [undefined, 'Vibe from before', undefined, undefined]);
  assert.equal(full(waits, NOW + MINUTE).pairing?.code, null);
  for (const state of ['asking', 'trying', 'declined', 'expired', 'off', 'brokenOff'] as const) assert.equal(full(parts({ pairing: pairing({ state }) })).pairing?.code, null, state);
  assert.equal(full(parts()).pairing, null);
});

test('how a pairing ends: a word for it, or what is wrong with the server', () => {
  const says = (now: Pairing['now'], more: Partial<Pairing> = {}, at = NOW) => {
    const { pairing: its, server, confirm } = full(parts({ pairing: pairing(now, more) }), at);
    return [its!.ended, its!.againInMs, server!.problem, confirm];
  };
  for (const state of ['declined', 'expired', 'off', 'brokenOff'] as const) assert.deepEqual(says({ state }), [state, null, null, null]);
  const refused = (why: string, againMs: number | null = null) => says({ state: 'refused', why, againMs });
  assert.deepEqual(refused('pairing_off'), ['off', null, null, null]);
  assert.deepEqual(refused('too_many_codes', 30_000), ['tooOften', 30_000, null, null]);
  for (const why of ['too_many_waiting', 'too_many_begun', 'too_many_lines', 'rate_limited']) assert.deepEqual(refused(why, 30_000), ['full', 30_000, null, null], why);
  assert.deepEqual(says({ state: 'refused', why: 'too_many_begun', againMs: 30_000 }, {}, NOW + 20_000).slice(0, 2), ['full', 10_000], 'it counts down');
  assert.deepEqual(says({ state: 'refused', why: 'too_many_begun', againMs: 30_000 }, {}, NOW + MINUTE).slice(0, 2), ['full', 0]);
  const problems = { this_computer: 'self', not_set_up: 'notSetUp', not_home: 'notHome', proxied: 'proxied', certificate: 'certificate', another: 'another' };
  for (const [why, problem] of Object.entries(problems)) assert.deepEqual(refused(why), [null, null, problem, null], why);
  assert.deepEqual(refused('a_new_word'), ['brokenOff', null, null, null], 'one that this version doesn\'t know');
});

test('two versions that don\'t understand each other: which one is too old', () => {
  const problem = (server: string | null) => full(parts({ pairing: pairing({ state: 'version', server }) })).server!.problem;
  assert.deepEqual(['1.0.67', '1.0.72', null].map(problem), ['serverTooOld', 'workerTooOld', 'serverTooOld']);
});

test('a server that names another address: whoever has typed it is asked, and one that was found can\'t be believed', () => {
  const now = { state: 'otherAddress', says: '172.17.0.2:8484', dialled: '192.168.1.20:8484' } as const;
  const typed = full(parts({ pairing: pairing(now, { at: { url: SEEN.url, found: false, typed: '192.168.1.20' } }) }));
  assert.deepEqual([typed.confirm, typed.server!.problem, typed.pairing!.ended], [{ typed: '192.168.1.20', seen: '172.17.0.2:8484' }, null, null]);
  // It is the stored one, which was typed once, so only the address is known.
  assert.deepEqual(full(parts({ pairing: pairing(now, { at: { url: SEEN.url, found: false } }) })).confirm, { typed: SEEN.url, seen: '172.17.0.2:8484' });
  const found = full(parts({ pairing: pairing(now) }));
  assert.deepEqual([found.confirm, found.server!.problem, found.pairing!.ended], [null, 'elsewhere', null]);
});

/* ---------------------------------- the line ---------------------------------- */

test('the line to the server: each state, and why', () => {
  const line = (link: LinkNow, more: Partial<PageParts> = {}) => {
    const { link: is, why } = statusOf({ program: program(link), ...more });
    return [is, why];
  };
  assert.deepEqual(line({ state: 'connected' }), ['ok', null]);
  for (const state of ['connecting', 'lost', 'left'] as const) assert.deepEqual(line({ state }), ['away', null], state);
  const refused = (why: Extract<LinkNow, { state: 'refused' }>['why']) => line({ state: 'refused', why });
  assert.deepEqual([refused('removed'), refused('unknown'), refused('changed'), refused('taken')], [['removed', null], ['unknown', null], ['posing', null], ['twice', null]]);
  const away = { otherAddress: 'elsewhere', not_home: 'notHome', proxied: 'proxied', this_computer: 'self', certificate: 'certificate' } as const;
  for (const [why, problem] of Object.entries(away)) assert.deepEqual(refused(why as keyof typeof away), ['away', problem], why);
  assert.deepEqual(line({ state: 'refused', why: 'version' }, { serverVersion: () => '1.0.67' }), ['versions', 'serverTooOld']);
  assert.deepEqual(line({ state: 'refused', why: 'version' }, { serverVersion: () => '1.0.72' }), ['versions', 'workerTooOld']);
  assert.deepEqual(line({ state: 'connected' }, { program: () => null }), ['away', null], 'it doesn\'t run');
  assert.equal(statusOf({ program: program({ state: 'lost' }, { lostMs: 31_000 }) }).lostMs, 31_000);
  assert.equal(workerPage(parts(), 'full', NOW).status, null, 'without a server there is none');
});

test('who has refused the line: its own server only with a word that needs its signature', () => {
  const words = { unknown: 'itsOwn', removed: 'itsOwn', changed: 'anybody', taken: 'anybody', otherAddress: null, version: null, not_home: null, proxied: null, this_computer: null, certificate: null } as const;
  for (const [why, who] of Object.entries(words)) assert.equal(refusedBy({ state: 'refused', why: why as keyof typeof words }), who, why);
  for (const state of ['connecting', 'connected', 'lost', 'left'] as const) assert.equal(refusedBy({ state }), null, state);
});

test('where "Ask again" goes: every combination of who has refused the line and what is known of the last request', () => {
  const none = null;
  const found = { typed: false, isGone: false };
  const foundGone = { typed: false, isGone: true };
  const typed = { typed: true, isGone: false };
  const typedGone = { typed: true, isGone: true };
  const table = [
    ['itsOwn', none, 'refused'], ['itsOwn', found, 'refused'], ['itsOwn', foundGone, 'refused'], ['itsOwn', typed, 'refused'], ['itsOwn', typedGone, 'refused'],
    ['anybody', none, 'refused'], ['anybody', found, 'refused'], ['anybody', foundGone, 'refused'], ['anybody', typed, 'last'], ['anybody', typedGone, 'refused'],
    [null, none, null], [null, found, 'last'], [null, foundGone, 'last'], [null, typed, 'last'], [null, typedGone, 'last'],
  ] as const;
  for (const [refused, last, where] of table) assert.equal(asksAgainAt(refused, last), where, JSON.stringify([refused, last]));
});

test('what the server says of this computer', () => {
  const about = { type: 'about' as const, name: 'Garage PC', server: 'Vibe at home', version: '1.0.72', films: 2, othersHaveCard: true, update: { to: '1.0.72', waits: 'films' as const } };
  const { films, othersHaveCard, update } = statusOf({ about: () => about });
  assert.deepEqual([films, othersHaveCard, update], [2, true, { to: '1.0.72', waits: 'films' }]);
  const none = statusOf({ program: program({ state: 'connected' }, { runs: [{ jobId: 'a', pid: 1, onCard: false, stillSince: null }] }) });
  assert.deepEqual([none.films, none.othersHaveCard, none.update], [1, false, null]);
  // This computer knows itself that an update of it has gone wrong, also while its server is away.
  const failed = { to: '1.0.73', waits: null, failed: true };
  for (const more of [{ about: () => about }, { program: program({ state: 'lost' }) }]) assert.deepEqual(statusOf({ ...more, updateFailed: () => '1.0.73' }).update, failed);
  assert.equal(sessionAnswer(helps({ updateFailed: () => '1.0.73' }), 'background').message, 'update');
});

test('what keeps this computer from helping', () => {
  const guest = (state: Partial<GuestState>, busy: 'input' | 'noReport' | null = null) => statusOf({ guest: () => ({ state: { ...IDLE, ...state }, busy, rests: false, remote: false }) });
  assert.deepEqual([guest({ paused: true }).paused, guest({ battery: true }).battery], [true, true]);
  const uses = ({ inUse, noIcon }: { inUse: boolean; noIcon: boolean }) => [inUse, noIcon];
  assert.deepEqual(uses(guest({ inUse: true }, 'input')), [false, false], 'it helps all the same');
  assert.deepEqual(uses(guest({ inUse: true, onlyWhenUnused: true }, 'input')), [true, false]);
  assert.deepEqual(uses(guest({ inUse: true, onlyWhenUnused: true }, 'noReport')), [true, true]);
  assert.equal(statusOf({ program: program({ state: 'connected' }, { testing: true }) }).testing, true);
  assert.equal(statusOf({}).broken, null);
  assert.equal(statusOf({ complete: () => false }).broken, 'ffmpeg');
  assert.equal(statusOf({ report: () => report([processor({ works: false, speed: undefined }), FAILS]) }).broken, 'nothing');
  assert.equal(statusOf({ report: () => report([processor({ works: false, speed: undefined }), FAILS], { incomplete: true }) }).broken, null, 'the test isn\'t over');
  assert.deepEqual([statusOf({}).hasCard, statusOf({ report: () => report([processor(), FAILS]) }).hasCard], [true, false]);
});

/* ---------------------------------- the icon ---------------------------------- */

test('what the icon of a session is told: a word for each state, and the first that counts', () => {
  const says = (more: Partial<PageParts> = {}) => sessionAnswer(helps(more));
  const guest = (state: Partial<GuestState>) => ({ guest: () => ({ state: { ...IDLE, ...state }, busy: null, rests: false, remote: false }) });
  const refused = (why: string) => ({ program: program({ state: 'refused', why } as LinkNow) });
  const about = (more: object) => ({ about: () => ({ type: 'about' as const, name: 'Garage PC', server: 'Vibe at home', version: '1.0.72', films: 0, othersHaveCard: false, ...more }) });
  assert.deepEqual(says(), { state: 'ready', films: 0, serverName: 'Vibe at home', paused: false, onlyWhenUnused: false, message: null, switchTo: null, choice: null, tryCards: false });
  assert.deepEqual(sessionAnswer(parts()), { state: 'setup', films: 0, serverName: null, paused: false, onlyWhenUnused: false, message: null, switchTo: null, choice: null, tryCards: false });

  const states: [SessionAnswer['state'], Partial<PageParts>, SessionAnswer['message']?][] = [
    ['removed', { ...refused('removed'), complete: () => false }, 'removed'],
    ['unknown', refused('unknown'), 'unknown'],
    ['changed', refused('changed'), 'changed'],
    ['twice', refused('taken')],
    ['versions', refused('version')],
    ['broken', { program: () => null, complete: () => false }],
    ['away', { program: program({ state: 'lost' }), ...guest({ paused: true }) }],
    ['paused', { ...about({ films: 2 }), ...guest({ paused: true, battery: true }) }],
    ['battery', guest({ battery: true, inUse: true, onlyWhenUnused: true })],
    ['inUse', guest({ inUse: true, onlyWhenUnused: true })],
    ['testing', { program: program({ state: 'connected' }, { testing: true }) }],
    ['converting', about({ films: 2, update: { to: '1.0.73', waits: 'films' } })],
    ['update', about({ update: { to: '1.0.73', waits: 'admin' } })],
    ['ready', about({ update: { to: '1.0.73', waits: null, failed: true } }), 'update'],
    ['ready', guest({ inUse: true })],
  ];
  for (const [state, more, message = null] of states) {
    const its = says(more);
    assert.deepEqual([its.state, its.message], [state, message]);
  }
  assert.deepEqual([says(states[7]![1]).films, says(states[7]![1]).paused, says(states[9]![1]).onlyWhenUnused], [2, true, true]);
});

test('somebody has chosen another way to run: the icon hears which, until it is so', () => {
  const chosen = (mode: 'background' | 'tray', started: 'background' | 'tray') => sessionAnswer(helps({ mode: () => mode, started })).switchTo;
  assert.deepEqual([chosen('background', 'background'), chosen('tray', 'background'), chosen('background', 'tray'), chosen('tray', 'tray')], [null, 'tray', 'background', null]);
  assert.equal(sessionAnswer(helps({ mode: () => 'tray', choice: () => 'the second' })).choice, 'the second');
});

test('what an icon reports is taken field by field, and only whole', () => {
  const good = { session: 1, idleMs: 4000, fullScreen: false, locked: false, remote: true };
  assert.deepEqual(readSession({ ...good, later: 'x' }), good);
  for (const going of ['sleep', 'shutdown']) assert.deepEqual(readSession({ ...good, going }), { ...good, going });
  const bad = [
    null, 'report', [], {}, ...Object.keys(good).map((left) => ({ ...good, [left]: undefined })),
    { ...good, session: -1 }, { ...good, session: 1.5 }, { ...good, session: 2 ** 32 }, { ...good, session: '1' },
    { ...good, idleMs: -1 }, { ...good, idleMs: null }, { ...good, idleMs: Infinity }, { ...good, fullScreen: 1 }, { ...good, locked: 'no' }, { ...good, going: 'stop' }, { ...good, going: null },
  ];
  for (const body of bad) assert.equal(readSession(body), null, JSON.stringify(body));
});

test('what is chosen for this computer, whether the server it has left knows that, and when it goes to sleep', () => {
  const said = ([name, heard]: [string, boolean]) => {
    const { leaveHeard, left } = full(parts({ left: () => ({ name, heard }) }));
    return [leaveHeard, left];
  };
  assert.deepEqual([said(['Holiday house', true]), said(['Holiday house', false])], [[true, undefined], [false, 'Holiday house']]);
  assert.ok(!('leaveHeard' in full(parts())) && !('left' in full(parts())), 'none was left');
  const p = full(helps({ guest: () => ({ state: { ...IDLE, onlyWhenUnused: true }, busy: null, rests: false, remote: false }), sleepAfterS: () => 1800 }));
  assert.deepEqual([p.mode, p.modeWaits, p.onlyWhenUnused, p.sleepsAfterMin], ['background', undefined, true, 30]);
  assert.deepEqual([null, 0, 20].map((s) => full(helps({ sleepAfterS: () => s })).sleepsAfterMin), [null, 0, 1]);
});

test('somebody has chosen another way to run: the page shows how it runs now, and what the other way waits for', () => {
  const shown = (chosen: 'background' | 'tray', person: boolean | null, started: 'background' | 'tray' = 'background') => {
    const { mode, modeWaits } = full(helps({ started, mode: () => chosen, person: () => person }));
    return [mode, modeWaits];
  };
  assert.deepEqual(shown('tray', true), ['background', 'person']);
  assert.deepEqual(shown('tray', null), ['background', 'person'], 'whether setup knows somebody hasn\'t been said yet');
  assert.deepEqual(shown('tray', false), ['background', 'setup']);
  assert.deepEqual(shown('background', true, 'tray'), ['tray', 'person']);
  for (const mode of ['background', 'tray'] as const) assert.deepEqual(shown(mode, false, mode), [mode, undefined]);
});

/* ---------------------------------- the hardware test ---------------------------------- */

const hardware = (methods: HwMethodResult[] | null, more: Partial<PageParts> = {}, now = NOW) => full(helps({ report: () => methods && report(methods), ...more }), now).hardware!;

test('devices have the names that people know, and their figures', () => {
  assert.equal(plainName('Intel(R) UHD Graphics 630'), 'Intel UHD Graphics 630');
  assert.equal(nameOfProcessor(processor()), 'Intel Core i5-8500');
  const h = hardware([processor(), FAILS, CARD]);
  assert.deepEqual(h.processor, { name: 'Intel Core i5-8500', fullHd: 3 });
  assert.deepEqual(h.cards, [
    { name: 'NVIDIA GeForce RTX 4070', works: true, error: null, fullHd: 9.5, fourKHdr: 3 },
    { name: 'Intel UHD Graphics 630', works: false, error: 'No capable devices found', fullHd: null, fourKHdr: null },
  ]);
});

test('a card is one card, however many ways there are to use it, and what is no card isn\'t named', () => {
  const names = (...methods: HwMethodResult[]) => hardware([processor(), ...methods]).cards.map(({ name, works: is, error }) => [name, is, error]);
  const byAmf = method({ id: 'amf:0', hwAccel: 'amf', works: false, error: 'not this one' });
  assert.deepEqual(names(byAmf, CARD), [['NVIDIA GeForce RTX 4070', true, null]]);
  assert.deepEqual(names({ ...FAILS, available: false, error: 'no encoder' }, { ...FAILS, id: 'x' }), [['Intel UHD Graphics 630', false, 'No capable devices found']], 'the one that was tried says why');
  assert.deepEqual(names({ ...FAILS, deviceName: 'Remote Display Adapter' }), []);
  assert.deepEqual(names({ ...FAILS, incomplete: true, encode: { ...FAILS.encode, h264: { ...works, skipped: true } } } as unknown as HwMethodResult), [], 'its turn hasn\'t come');
});

test('the best 4K HDR: that of a card, or what the processor manages', () => {
  assert.equal(hardware([processor(), CARD]).fourKHdr, 3);
  assert.equal(hardware([processor()]).fourKHdr!.toFixed(2), '1.02');
  assert.equal(hardware([processor(), method({ speed: { fullHd: figure(2), hdr4k: figure(0.5) } })]).fourKHdr!.toFixed(2), '1.02');
  assert.equal(hardware([processor({ speed: undefined })]).fourKHdr, null);
});

test('the test runs until the processor has its figure or can\'t be measured, and for three minutes at most', () => {
  const waits = { testBegan: () => NOW };
  assert.equal(hardware(null, waits).test, 'running');
  assert.equal(hardware([processor({ speed: undefined })], waits).test, 'running');
  assert.equal(hardware([processor()], waits).test, 'done');
  assert.equal(hardware([processor({ speed: { fullHd: null } })], waits).test, 'done');
  assert.equal(hardware([processor()], { ...waits, detecting: () => true }).test, 'running', 'the cards are still being tested');
  assert.equal(hardware(null, waits, NOW + testLimits.mostMs - 1).test, 'running');
  const later = hardware(null, waits, NOW + testLimits.mostMs);
  assert.deepEqual([later.test, later.againInMs], ['unfinished', testLimits.againMs]);
  assert.equal(hardware(null, waits, NOW + testLimits.mostMs + MINUTE).againInMs, testLimits.againMs - MINUTE);
  assert.deepEqual([testLimits.mostMs, testLimits.againMs], [3 * MINUTE, 10 * MINUTE]);
});

test('when the test begins again by itself: 10 minutes after it was given up, and never while it isn\'t needed', () => {
  const again = testLimits.mostMs + testLimits.againMs;
  assert.equal(startsAgain(NOW, NOW + again - 1), false);
  assert.equal(startsAgain(NOW, NOW + again), true);
  assert.deepEqual([null, report([processor({ speed: undefined })]), report([processor()]), report([processor({ speed: { fullHd: null } })]), report([processor({ works: false, speed: undefined }), CARD])].map(isUntested), [true, true, false, false, false]);
});

const LATER = NOW + testLimits.mostMs + testLimits.againMs;
const UNMEASURED = report([processor({ speed: undefined }), CARD]);
/** What begins again by then, for one that has waited since `NOW`. */
const again = (more: Partial<PageParts> = {}, now = LATER) => testsAgain(helps({ testBegan: () => NOW, report: () => UNMEASURED, ...more }), now);

test('what begins again: everything only where the test didn\'t get to its end, and else the processor\'s speed alone', () => {
  assert.equal(again({}, LATER - 1), null);
  assert.deepEqual(again(), ['cpu'], 'the cards are left alone');
  assert.deepEqual(again({ report: () => report([processor({ speed: undefined }), { ...FAILS, incomplete: true }], { incomplete: true }) }), ['cpu'], 'also while one hangs: that one has its own times');
  assert.equal(again({ report: () => null }), 'all');
  assert.equal(again({ report: () => report([processor({ speed: undefined }), CARD], { incomplete: true, part: true }) }), 'all', 'it was broken off');
  assert.equal(again({ report: () => report([processor({ speed: undefined, incomplete: true }), CARD], { incomplete: true }) }), 'all');
  assert.equal(again({ report: () => report([processor(), CARD]) }), null, 'nothing is missing');
  assert.equal(again({ testBegan: () => null }), null);
});

test('nothing begins again while this computer has its rest or converts a film, and the page doesn\'t say when it will', (t) => {
  const guest = new Guest(() => {});
  t.after(() => {
    guest.paused = false;
    guest.close();
  });
  const icon = (fullScreen: boolean) => guest.report({ session: 1, idleMs: 0, fullScreen, locked: false, remote: false });
  const mains = (battery: boolean) => guest.watched({ battery, awake: false, cpu: [], sessions: [] });
  const run = (stillSince: number | null) => program({ state: 'connected' }, { runs: [{ jobId: 'a', pid: 1, onCard: false, stillSince }] });
  const given = (more: Partial<PageParts> = {}) => {
    const its = { guest: () => guest, ...more };
    const { test: is, againInMs } = hardware([processor({ speed: undefined })], { testBegan: () => NOW, ...its }, NOW + testLimits.mostMs);
    return [again(its), again({ ...its, report: () => null }), is, againInMs];
  };
  const goesOn = [['cpu'], 'all', 'unfinished', testLimits.againMs];
  const waits = [null, null, 'unfinished', null];
  icon(false);
  assert.deepEqual(given(), goesOn, 'somebody only uses the computer');
  guest.paused = true;
  assert.deepEqual(given(), waits, 'paused');
  guest.paused = false;
  icon(true);
  assert.deepEqual(given(), waits, 'a program fills the screen');
  icon(false);
  mains(true);
  assert.deepEqual(given(), waits, 'on battery');
  mains(false);
  assert.deepEqual(given({ program: run(null) }), waits, 'a film is converted');
  assert.deepEqual(given({ program: run(5) }), goesOn, 'its converter stands still');
});

test('this computer went down once when its processor was tested: nothing begins again for want of that figure, and the page says so', () => {
  const asked: string[] = [];
  const kept = { testBegan: () => NOW, keptFromTest: (device: string) => !!asked.push(device) };
  const its = (methods: HwMethodResult[], more = {}, now = LATER) => {
    const h = hardware(methods, { ...kept, ...more }, now);
    return [h.test, h.againInMs];
  };
  assert.equal(again(kept), null);
  assert.deepEqual([...new Set(asked)], ['cpu']);
  assert.deepEqual([NOW + testLimits.mostMs, LATER, LATER + 5 * MINUTE].map((now) => its([processor({ speed: undefined })], {}, now)), Array(3).fill(['unfinished', null]));
  assert.deepEqual(its([processor()]), ['done', null]);
  // What hasn't come to its end is another matter: a hardware test loads nothing for long.
  const broken = report([processor({ speed: undefined }), CARD], { incomplete: true, part: true });
  assert.equal(again({ ...kept, report: () => broken }), 'all');
  assert.equal(again({ ...kept, report: () => null }), 'all');
});

test('no device passes: that is said, with the reason', () => {
  const none = [processor({ works: false, speed: undefined, error: 'no libx264' }), FAILS];
  const h = hardware(none, { testBegan: () => NOW });
  assert.deepEqual([h.test, h.error, h.processor], ['broken', 'no libx264', null]);
  assert.equal(hardware(none, { testBegan: () => NOW, detecting: () => true }).test, 'running', 'it is tried once more');
  const without = hardware([processor()], { complete: () => false });
  assert.deepEqual([without.test, without.error], ['broken', 'ffmpeg was not found.'], 'without FFmpeg nothing converts');
});

test('a card that fails in the background is tried in the session of the person at setup, once; where it works there, that is offered', () => {
  const OTHER = method({ id: 'nvenc:1', deviceName: 'NVIDIA GeForce GTX 970', deviceKey: 'pci:0000:02:00.0', gpuIndex: 1, works: false, error: 'No capable devices found' });
  const failing = (...more: HwMethodResult[]) => report([processor(), FAILS, ...more]);
  const asks = (more: Partial<PageParts>, started: 'background' | 'tray' = 'background') => sessionAnswer(helps({ ...more, started })).tryCards;
  assert.equal(asks({ report: () => failing() }), true);
  assert.equal(asks({ report: () => failing() }, 'tray'), false, 'there it runs in that session itself');
  assert.equal(asks({}), false, 'all cards work');
  assert.equal(asks({ report: () => null }), false);
  assert.equal(asks({ report: () => report([processor(), FAILS], { incomplete: true, part: true }) }), false, 'its own test comes first');
  for (const remote of [true, null]) {
    const guest = () => ({ state: IDLE, busy: null, rests: false, remote });
    assert.equal(asks({ report: () => failing(), guest }), false, `not over Remote Desktop, where Windows may keep the cards from it (${remote})`);
  }
  const told = (cards: object[], now = failing()) => cardsThere(readCards({ cards })!, now);
  const its = { key: FAILS.deviceKey, name: 'Intel(R) UHD Graphics 630', works: true, error: null };
  assert.equal(asks({ report: () => failing(), cardsThere: () => told([its]) }), false, 'not again');
  assert.equal(asks({ report: () => failing(), cardsThere: () => told([]) }), false, 'also when nothing could be said');
  assert.equal(asks({ report: () => failing(OTHER), cardsThere: () => told([its]) }), true, 'but when another one fails');

  const needs = (cards: object[], more: Partial<PageParts> = {}) => full(helps({ report: () => failing(), cardsThere: () => told(cards), ...more })).hardware!.cardNeedsDesktop;
  assert.equal(needs([its]), 'Intel UHD Graphics 630', 'as the page names it');
  assert.equal(full(helps({ report: () => failing(), cardsThere: () => told([its]) })).hardware!.cards[0]!.name, 'Intel UHD Graphics 630');
  assert.equal(needs([{ ...its, works: false }]), null);
  assert.equal(needs([{ ...its, key: 'pci:0000:09:00.0' }]), null, 'one that nobody here knows');
  assert.equal(needs([its], { report: () => report([processor(), { ...FAILS, works: true }]) }), null, 'by now it works in the background as well');
});

test('whoever has chosen to stay in the background is asked about that card once, and about every new one', () => {
  const at = (n: number, more: Partial<HwMethodResult> = {}) => ({ ...FAILS, id: `qsv:${n}`, deviceKey: `pci:0000:0${n}:00.0`, ...more });
  const shown = (stays: string[], failing: HwMethodResult[], more: Partial<PageParts> = {}) => {
    const now = report([processor(), ...failing]);
    const its = { report: () => now, cardsThere: () => cardsThere(failing.map(({ deviceKey }) => deviceKey!), now), ...more };
    const p = helps({ ...its, kept: () => ({ ...KEPT, name: 'Garage PC', at: 'status' as const, stays }) });
    const { cards, cardNeedsDesktop } = full(p).hardware!;
    return { needs: cardNeedsDesktop, stay: cards.map(({ stays: is }) => is), answer: cardsThatStay(p) };
  };
  const first = shown([], [at(1)]);
  assert.deepEqual([first.needs, first.stay, first.answer.length], ['Intel UHD Graphics 630', [undefined], 1]);
  assert.deepEqual(shown(first.answer, [at(1)]), { ...first, stay: [true] });
  assert.deepEqual(shown(first.answer, [at(1)], { cardsThere: () => null }), { needs: null, stay: [true], answer: first.answer }, 'also until its icon has said it again, after a start');
  for (const [what, card] of [['another name', at(1, { deviceName: 'Intel(R) Arc(TM) A380' })], ['another number', at(2)]] as const) assert.deepEqual(shown(first.answer, [card]).stay, [undefined], what);
  const both = shown(first.answer, [at(1), at(2, { deviceName: 'AMD Radeon RX 6600' })]);
  assert.deepEqual([both.needs, both.stay], ['AMD Radeon RX 6600', [true, undefined]], 'the one that nobody has been asked about');
  assert.equal(both.answer.length, 2);
  assert.deepEqual(shown(first.answer, [at(1)], { started: 'tray', cardsThere: () => null }).stay, [undefined], 'it is about the background');
});

test('what an icon says of the cards is looked at field by field', () => {
  const its = { key: 'pnp:x', name: 'A card', works: true, error: null };
  assert.deepEqual(readCards({ cards: [its, { ...its, key: 'pnp:y', works: false, error: 'No' }] }), ['pnp:x']);
  assert.deepEqual(readCards({ cards: [] }), []);
  for (const wrong of [null, 'cards', {}, { cards: {} }, { cards: [null] }, { cards: [{ ...its, key: 1 }] }, { cards: [{ ...its, key: 'x'.repeat(1001) }] }, { cards: [{ ...its, works: 'yes' }] }, { cards: Array(101).fill(its) }]) {
    assert.equal(readCards(wrong), null, JSON.stringify(wrong)?.slice(0, 60));
  }
});

test('what else the test shows', () => {
  const h = hardware([processor()], { remote: () => true, guest: () => ({ state: { ...IDLE, battery: true }, busy: null, rests: true, remote: true }), program: program({ state: 'connected' }, { line: { down: 640, up: 480 } }) });
  assert.deepEqual([h.remote, h.battery, h.networkMbps, h.cardNeedsDesktop], [true, true, 480, null]);
  assert.equal(hardware([processor()], { program: program({ state: 'connected' }, { line: { down: 640, up: null } }) }).networkMbps, 640);
  assert.equal(hardware([processor()]).networkMbps, null);
  assert.equal(full(parts()).hardware, null, 'without a server there is nothing to test');
});
