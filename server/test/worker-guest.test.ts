// How a worker's computer is used, as the worker sees it (worker/guest.ts): from what the icons of those who are signed in report, and what the program beside it
// says of the battery, of who is signed in and of other programs' work. What the server hears of that and when, and which tests wait. What pause and free memory do:
// worker-socket.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionReport } from '../src/worker/guest.ts';
import type { WatchState } from '../src/worker/watch.ts';
import type { GuestState } from '../src/services/workers/protocol.ts';

const { speedWatch } = await import('../src/services/hwdetect.ts');
const { setKv } = await import('../src/services/settings.ts');
const { hasEncoder } = await import('../src/services/transcoder.ts');
const { freeMemory } = await import('../src/util/freeMemory.ts');
const { Guest } = await import('../src/worker/guest.ts');
const { sleep } = await import('./film-fake.ts');
const { program, say, upToDate } = await import('./worker-program.ts');

/** The icon of the first session: nobody has touched anything there for an hour. */
const quiet = (more: Partial<SessionReport> = {}): SessionReport => ({ session: 1, idleMs: 3_600_000, fullScreen: false, locked: false, remote: false, ...more });
/** The program beside the worker: somebody is signed in, and the computer is plugged in. */
const copySays = (more: Partial<WatchState> = {}): WatchState => ({ battery: false, awake: false, cpu: [], sessions: [[1, false]], ...more });

/** A guest with a clock of its own, and what it has said to the server, and when. */
function guestOf(t: TestContext) {
  let clock = 1_000_000;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(freeMemory, 'bytes', () => 8e9);
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const said: (GuestState & { at: number })[] = [];
  const starts = () => {
    const guest = new Guest((g) => void said.push({ ...g, at: clock }));
    t.after(() => guest.close());
    return guest;
  };
  t.after(() => ['workerPaused', 'workerOnlyWhenUnused'].forEach((key) => setKv(key, false)));
  const pass = (ms: number, each = () => {}) => {
    for (const till = clock + ms; clock < till; ) {
      const step = Math.min(1000, till - clock);
      clock += step;
      t.mock.timers.tick(step);
      each();
    }
  };
  const guest = starts();
  /** Other programs use this part of the processor for so long: it is told every second, with what the icon and the program beside the worker say. */
  const othersUse = (others: number, ms: number, free = 1 - others) => pass(ms, () => {
    guest.watched(copySays());
    guest.report(quiet());
    guest.load({ others, free });
  });
  return { guest, starts, said, pass, othersUse };
}

test('a key or the mouse in the last 5 minutes: in use after 299 s, not after 301 s, whether another report comes or not', (t) => {
  const { guest, pass, said } = guestOf(t);
  guest.watched(copySays());
  guest.report(quiet({ idleMs: 299_000 }));
  assert.deepEqual([guest.busy, guest.state.inUse, guest.rests], ['input', true, false]);
  pass(2000);
  guest.watched(copySays());
  assert.deepEqual([guest.busy, guest.state.inUse], [null, false]);
  guest.report(quiet({ idleMs: 0 }));
  assert.equal(guest.busy, 'input');
  guest.report(quiet({ idleMs: 301_000 }));
  assert.equal(guest.busy, null);
  // (The first one: nobody's icon had said anything yet.)
  assert.deepEqual(said.map((g) => g.inUse), [true, false, true, false]);
});

test('a full-screen program: in use, and no test of speed or line meanwhile. Behind a lock nobody sees it', (t) => {
  const { guest, said } = guestOf(t);
  guest.watched(copySays());
  guest.report(quiet({ fullScreen: true }));
  assert.deepEqual([guest.busy, guest.rests, said.at(-1)!.fullScreen, said.at(-1)!.inUse], ['fullScreen', true, true, true]);
  guest.report(quiet({ fullScreen: true, locked: true }));
  assert.deepEqual([guest.busy, guest.rests, said.at(-1)!.fullScreen, said.at(-1)!.inUse], [null, false, false, false]);
});

test('other programs take more than half of the processor over 60 s: in use, and for 5 minutes after that', (t) => {
  const { guest, othersUse } = guestOf(t);
  othersUse(0.49, 200_000);
  assert.equal(guest.busy, null);
  othersUse(0.51, 20_000);
  assert.equal(guest.busy, null, 'over 60 s it is still less than half');
  othersUse(0.51, 40_000);
  assert.deepEqual([guest.busy, guest.state.inUse, guest.rests], ['programs', true, false]);
  othersUse(0, 299_000);
  assert.equal(guest.busy, 'programs');
  othersUse(0, 10_000);
  assert.equal(guest.busy, null);
});

test('a short burst isn\'t that, nor what was left out: it counts as if nobody had used anything', (t) => {
  const { guest, pass, othersUse } = guestOf(t);
  othersUse(1, 25_000);
  pass(60_000, () => {
    guest.watched(copySays());
    guest.report(quiet());
    guest.load(null);
  });
  othersUse(1, 25_000);
  assert.equal(guest.busy, null);
  othersUse(1, 10_000);
  assert.equal(guest.busy, 'programs');
});

test('somebody\'s icon says nothing for 15 s: that computer counts as in use, but not when the session is locked or nobody is signed in any more', (t) => {
  const { guest, pass } = guestOf(t);
  const sessions = (...list: WatchState['sessions']) => guest.watched(copySays({ sessions: list }));
  sessions([1, false]);
  assert.equal(guest.busy, 'noReport', 'none has come yet');
  guest.report(quiet());
  pass(15_000, () => sessions([1, false]));
  assert.equal(guest.busy, null);
  pass(1000, () => sessions([1, false]));
  assert.deepEqual([guest.busy, guest.state.inUse], ['noReport', true]);
  sessions([1, true]);
  assert.equal(guest.busy, null, 'locked');
  sessions([1, null]);
  assert.equal(guest.busy, 'noReport', 'whether it is locked isn\'t known');
  sessions();
  assert.equal(guest.busy, null, 'signed out');
});

test('what the icon of somebody who has signed out had reported counts for 15 s at most', (t) => {
  const { guest, pass } = guestOf(t);
  guest.watched(copySays());
  guest.report(quiet({ idleMs: 0, fullScreen: true }));
  pass(16_000, () => guest.watched(copySays({ sessions: [] })));
  assert.deepEqual([guest.busy, guest.state.inUse, guest.state.fullScreen], [null, false, false]);
});

test('two sessions: one in use is enough, and each needs its own report', (t) => {
  const { guest } = guestOf(t);
  guest.watched(copySays({ sessions: [[1, true], [2, false]] }));
  guest.report(quiet({ session: 1, locked: true }));
  assert.equal(guest.busy, 'noReport');
  guest.report(quiet({ session: 2 }));
  assert.equal(guest.busy, null);
  guest.report(quiet({ session: 2, idleMs: 0 }));
  guest.report(quiet({ session: 1, locked: true }));
  assert.equal(guest.busy, 'input');
});

test('on battery: told at once, and neither speed nor line is tested', (t) => {
  const { guest, said } = guestOf(t);
  guest.report(quiet());
  guest.watched(copySays({ battery: true }));
  assert.deepEqual([said.map((g) => g.battery), guest.rests, guest.busy], [[true], true, null]);
  guest.watched(copySays());
  assert.deepEqual([said.map((g) => g.battery), guest.rests], [[true, false], false]);
});

test('the program beside it ends: what it has said last of the battery still counts, until the next one says something else', (t) => {
  const { guest, said } = guestOf(t);
  guest.watched(null);
  assert.deepEqual([guest.state.battery, guest.rests], [false, false], 'nobody has said anything yet');
  guest.watched(copySays({ battery: true }));
  guest.watched(null);
  assert.deepEqual([guest.state.battery, guest.rests, said.at(-1)!.battery], [true, true, true]);
  guest.watched(copySays());
  guest.watched(null);
  assert.deepEqual([guest.state.battery, guest.rests, said.at(-1)!.battery], [false, false, false]);
});

test('without the program beside it nobody knows what others use: in use as long as only an unused computer is to convert, and not else', (t) => {
  const { guest, othersUse, said } = guestOf(t);
  assert.deepEqual([guest.busy, guest.state.inUse, guest.state.free], [null, false, null], 'as a worker by command');
  guest.onlyWhenUnused = true;
  assert.deepEqual([guest.busy, said.at(-1)!.inUse, said.at(-1)!.onlyWhenUnused], ['noReport', true, true]);
  othersUse(0.2, 10_000);
  assert.deepEqual([guest.busy, guest.state.inUse, guest.state.free], [null, false, 0.8]);
  guest.watched(null);
  assert.deepEqual([guest.busy, guest.state.inUse, guest.state.free], ['noReport', true, null], 'it is gone');
  guest.onlyWhenUnused = false;
  assert.deepEqual([guest.busy, guest.state.inUse], [null, false]);
});

test('nor does anybody know it when somebody goes on counting without that program: what our own films use would look like others\' work', (t) => {
  const { guest, pass, othersUse } = guestOf(t);
  othersUse(0.2, 20_000);
  assert.equal(guest.state.free, 0.8);
  guest.watched(null);
  pass(90_000, () => {
    guest.report(quiet());
    guest.load({ others: 1, free: 0 });
  });
  assert.deepEqual([guest.busy, guest.state.inUse, guest.state.free], [null, false, null]);
  othersUse(0.2, 20_000);
  assert.deepEqual([guest.busy, guest.state.free], [null, 0.8], 'it is back');
});

test('pause and "only when unused" are there again after a restart', (t) => {
  const { guest, starts } = guestOf(t);
  guest.onlyWhenUnused = true;
  guest.paused = true;
  const { paused, onlyWhenUnused, inUse } = starts().state;
  assert.deepEqual([paused, onlyWhenUnused, inUse], [true, true, true]);
  guest.onlyWhenUnused = false;
  const again = starts();
  assert.deepEqual([again.paused, again.onlyWhenUnused, again.rests], [true, false, true]);
});

test('over Remote Desktop, until an icon says something else', (t) => {
  const { guest, pass } = guestOf(t);
  assert.equal(guest.remote, null, 'nobody has said anything yet');
  guest.report(quiet({ remote: true }));
  assert.equal(guest.remote, true);
  // (Its session has been left, and nobody uses it.)
  pass(60_000, () => guest.watched(copySays({ sessions: [] })));
  assert.equal(guest.remote, true, 'nobody has said that it is over');
  guest.report(quiet());
  assert.equal(guest.remote, false);
});

test('what others leave is told when it has changed by 0.05, over 10 s, and at most every 5 s; all else at once, and with all there is to say', (t) => {
  const { guest, othersUse, said } = guestOf(t);
  othersUse(0, 20_000);
  assert.deepEqual([said.at(-1)!.free, said.filter((g) => g.free !== null).length], [1, 1]);
  said.length = 0;
  othersUse(0.04, 30_000);
  assert.deepEqual(said, [], 'too little');
  othersUse(0.4, 30_000);
  const at = said.map((g) => g.at);
  assert.ok(said.length >= 2 && said.length <= 3, `${said.length} times`);
  assert.ok(at.every((ms, i) => !i || ms - at[i - 1] >= 5000), at.join());
  assert.ok(Math.abs(said.at(-1)!.free! - 0.6) < 0.05, `${said.at(-1)!.free}`);
  // It has to wait, and something else comes.
  othersUse(0.9, 2000);
  said.length = 0;
  guest.report(quiet({ fullScreen: true }));
  assert.deepEqual([said.length, said[0].fullScreen, said[0].free === guest.state.free], [1, true, true]);
  guest.report(quiet({ fullScreen: true }));
  assert.equal(said.length, 1, 'nothing new');
});

/* --------------------------- with the real program -------------------------- */

const SPEED = { timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] };
const NEEDS = { skip: !hasEncoder('libx264') && 'no libx264' };

/** The real worker, let in at a computer without a card that has never been tested. `first`: how that computer is by then. It looks every second whether there is a speed to be measured. */
async function firstDay(first: { watched?: WatchState; report?: SessionReport }, more: Parameters<typeof program>[0] = {}) {
  // (This server says nothing more by itself. On a slow computer one of these tests takes longer than the 10 s after which the worker would leave it for that.)
  const w = await program({ timing: { silenceMs: 180_000, quietMs: 180_000, ticketMs: 400 }, way: {}, cards: [], speeds: { watch: { lookMs: 1000 }, ...SPEED }, ...more });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.some((m) => m.type === 'hello'));
  await w.until('the program', () => w.own.now !== null);
  w.tell(first);
  await w.until('a word about that', () => link.heard.some((m) => m.type === 'guest'));
  say(link, { type: 'welcome', name: 'Shed', partReports: true, runs: [] });
  /** What the last report says of the processor. (Each is answered, or the next one would wait.) */
  let last: { works: boolean; speed?: { fullHd?: { times: number } | null } } | undefined;
  const processor = () => {
    for (const answered of w.reports.splice(0)) {
      answered();
      if (!answered.report.part) last = answered.report.methods.find((m) => m.hwAccel === 'none');
    }
    return last;
  };
  const asksForTicket = () => link.heard.some((m) => m.type === 'ticket');
  return { w, link, processor, asksForTicket };
}

test('a laptop is set up on battery: its hardware is tested, but neither its speed nor its line. Once it is plugged in both are, within a minute', NEEDS, async () => {
  const { w, link, processor, asksForTicket } = await firstDay({ watched: copySays({ battery: true }) });
  await w.until('the report', () => processor()?.works === true, 60_000);
  say(link, { type: 'line.test' });
  await w.until('no figure for the line', () => link.heard.some((m) => m.type === 'line.tested'));
  await sleep(2500);
  assert.deepEqual([processor()!.speed, asksForTicket()], [undefined, false]);

  w.tell({ watched: copySays() });
  await w.until('its figure', () => !!processor()?.speed?.fullHd, 20_000);
  assert.ok(speedWatch.lookMs <= 60_000);
  say(link, { type: 'line.test' });
  await w.until('the test of the line', asksForTicket);
});

test('a computer begins to help: how fast it is gets measured right after its first hardware test. After a later one that waits for the next look, as ever', NEEDS, async () => {
  const { w, processor } = await firstDay({ report: quiet({ idleMs: 0 }) }, { speeds: { watch: { lookMs: 60_000 }, ...SPEED } });
  await w.until('its figure', () => !!processor()?.speed?.fullHd, 30_000);
  const first = processor()!;
  w.tell({ hardwareTest: true });
  await w.until('the next report', () => processor() !== first, 60_000);
  await sleep(3000);
  assert.deepEqual(processor()!.speed, first.speed);
});

test('a full-screen program holds the speed tests back; that somebody is at the keys doesn\'t', NEEDS, async (t) => {
  const { w, processor } = await firstDay({ report: quiet({ idleMs: 0, fullScreen: true }) });
  let fullScreen = true;
  // (The icon goes on reporting: what it has said counts for 15 s only.)
  const icon = setInterval(() => w.tell({ report: quiet({ idleMs: 0, fullScreen }) }), 1000);
  t.after(() => clearInterval(icon));
  await w.until('the report', () => processor()?.works === true, 60_000);
  await sleep(3000);
  assert.equal(processor()!.speed, undefined);
  fullScreen = false;
  await w.until('its figure', () => !!processor()?.speed?.fullHd, 30_000);
});

test('the plug is pulled during the test of the line: that ends at once, without a figure', async () => {
  let asked = 0;
  const { w, link } = await firstDay({ report: quiet({ idleMs: 0 }) }, {
    ...upToDate(), speeds: undefined, lineTest: { ms: 5000 }, onLine: () => void asked++,
    onWord: (link, m) => void (m.type === 'ticket' && say(link, { type: 'ticket', for: 'network', ticket: 'T' })),
  });
  say(link, { type: 'line.test' });
  await w.until('the test', () => asked === 1);
  const from = performance.now();
  w.tell({ watched: copySays({ battery: true }) });
  await w.until('its end', () => link.heard.some((m) => m.type === 'line.tested'));
  assert.ok(performance.now() - from < 2000, `after ${performance.now() - from} ms`);
  assert.deepEqual([link.heard.findLast((m) => m.type === 'line.tested'), asked], [{ type: 'line.tested', down: null, up: null }, 1]);
});
