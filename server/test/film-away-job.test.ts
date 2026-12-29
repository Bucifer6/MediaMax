// A film whose worker is gone: it goes on there when the worker is back in time, moves to the next machine before its player runs
// dry, or its player starts again. The worker is played by the test (film-jobs.ts workerJob), and this server's converter is the fake
// one. The rule by itself: film-away.test.ts; what the registry does with the runs: remote-workers.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { HlsRendition, ServerSettings } from '@mediamax/shared';
import type { ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { FilmFor } from '../src/services/room.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { createRenditionManager } = await import('../src/services/abr.ts');
const { DelayMeter } = await import('../src/services/keepUp.ts');
const { avoid, avoidedIn, isAside, isSuspected, setAside } = await import('../src/services/cardsAside.ts');
const { jobLoad, mbpsOf, softwareTarget, worksOn, SOFTWARE_ENTRY } = await import('../src/services/gpuSelect.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { converterSpawn, filmTiming, firstTarget } = await import('../src/services/transcoder.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const reg = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { FULL_HD, TO_UHD, card, helper, processor, report, takesPlace } = await import('./computers.ts');
const { fakeConverter, until } = await import('./film-fake.ts');
const { CARD, FILM, FMP4, START_AGAIN, answered, ask, body, cleanup, filmJob, from, hurry, left, listOf, open, pass, player, said, skip, still, stillWaits, take, workerJob } = await import('./film-jobs.ts');

type Shed = Awaited<ReturnType<typeof workerJob>>;
const procOf = (job: object) => (job as { proc: InstanceType<typeof reg.RemoteProcess> }).proc;
/** A part that says which run at the worker made it. */
const by = (run: string, n: number) => `part ${n} by the ${run} `.padEnd(400, '.');
/** The worker sends these parts, the first one of a run in fMP4 with its header before it. */
async function gives(w: Shed, first: number, last = first, run = 'worker') {
  if (w.job.segmentExt === 'm4s' && first === w.first().at(-1)) await w.put('init', 'the header');
  for (let n = first; n <= last; n++) assert.equal(await w.put(n, by(run, n)), 200);
}
/** The viewer watches from the film's beginning, and is there now. */
const plays = ({ hand }: FilmFor) => hand.position(0, true, 1, filmTiming.now());
interface Playing extends Partial<TranscodeOptions> {
  /** So many seconds of film have gone out to the player, who has just begun to watch. */
  seconds: number;
  /** The machines after the worker; default: this server's CPU. */
  next?: object[];
  name?: string;
  who?: FilmFor;
  /** `{}`: an older worker, whose runs end with its line. */
  hello?: { runs?: string[] };
}
/** A film that a worker converts. From now on time passes only when the test says so. */
async function playing({ seconds, next = [softwareTarget()], name = 'Garage', who = player(), hello = { runs: [] }, ...o }: Playing) {
  still();
  const w = await workerJob(name, { film: who, ...o }, hello);
  (w.job as unknown as { chain: object[] }).chain.push(...next);
  const fake = fakeConverter();
  w.job.start(0);
  await gives(w, 0, seconds / 4 - 1);
  // (The header goes out first, as to every player.)
  if (w.job.segmentExt === 'm4s') await w.job.initSegment();
  await take(w.job, who, 0, seconds / 4 - 1);
  plays(who);
  return { w, fake, who };
}
/** A film with one stream header for all its parts, which can't go on at the next machine: that has another kind of encoder. */
const ONE_HEADER = { ...FMP4, next: [CARD] };
/** Until the end of the test the admin has set this about converting. */
function set(o: Partial<ServerSettings['transcoding']>) {
  const { transcoding } = getSettings();
  cleanup.push(() => updateSettings({ transcoding }));
  updateSettings({ transcoding: { ...transcoding, ...o } });
}
/** A worker converts three films by this list, whose first entry is its own. Each has so many seconds in hand. */
async function threeFilms(w: Shed, seconds: number, ...next: object[]) {
  const chain = [w.job.entry, ...next];
  for (const [i, job] of [w.job, filmJob({ film: player() }), filmJob({ film: player() })].entries()) {
    Object.assign(job, { chain: [...chain] });
    job.start(0);
    for (let n = 0; n < seconds / 4; n++) assert.equal(await w.put(n, by('worker', n), i + 1), 200);
  }
}
/** The film goes on at this server's CPU, with one run from here. */
async function movedTo(fake: ReturnType<typeof fakeConverter>, part: number) {
  await until('the run here', () => fake.runs.length > 0);
  assert.deepEqual(from(fake), [part]);
}
/**
 * So much film is made, and nothing is converted at the moment: the viewer has skipped far ahead and come back, and the run there was
 * ended when it had made two parts.
 */
async function idle(o: Playing) {
  const film = await playing(o);
  const { w, who } = film;
  skip(who, 300);
  void open(w.job, 300);
  await gives(w, 300, 301);
  await goesTo(w.job, who, 0);
  pass(3000);
  assert.deepEqual([said(w.job, /ended the run .*the player is somewhere else/).length, w.starts().length, w.killed()], [1, 2, 2]);
  return film;
}
/** The viewer skips to finished film, up to the part `to`, and watches it from there on. */
async function goesTo(job: Shed['job'], who: FilmFor, first: number, to = first) {
  skip(who, first);
  await take(job, who, first, to);
  who.hand.position(first * 4000, true, 1, filmTiming.now());
}
/** What the worker heard about its runs when it came back. */
const answers = (w: Shed) => w.welcomes().at(-1).runs.map((r: { do: string }) => r.do);
const MOVED = /^Garage: the worker disconnected; continued on this server's CPU$/;

/* --------------------------------- there again in time --------------------------------- */

test('a drop of 2 s: the film goes on at its worker, and nothing is made twice', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.leaves();
  pass(2000);
  w.returns();
  assert.deepEqual(answers(w), ['keep']);
  await gives(w, 6);
  await ask(w.job, 6);
  assert.deepEqual([w.starts().length, fake.runs.length], [1, 0]);
});

test('ten drops of 2 s in a row: one run, every part once', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  for (let n = 6; n < 16; n++) {
    w.leaves();
    pass(2000);
    w.returns();
    assert.deepEqual(answers(w), ['keep']);
    await gives(w, n);
    await take(w.job, who, n);
    pass(2000);
  }
  assert.deepEqual([w.starts().length, w.killed(), fake.runs.length, w.job.failed], [1, 0, 0, null]);
  assert.deepEqual(Array.from({ length: 16 }, (_, n) => body(w.job, n)), Array.from({ length: 16 }, (_, n) => by('worker', n)));
});

test('a film that fails in the same words each time is given up at the third, also when its worker has said them again after a break', async () => {
  still();
  const w = await workerJob('Says it again', {}, { runs: [] });
  const words = 'Error while opening encoder\n';
  w.job.start(0);
  const request = open(w.job, 0);
  for (const run of [1, 2, 3]) {
    await until(`run ${run}`, () => w.starts().length === run);
    w.say(words);
    if (run === 2) {
      w.leaves();
      w.returns();
      // Nobody knows whether they had arrived.
      w.saysAgain(words);
    }
    w.exit(1);
    pass(5000);
  }
  assert.equal(await answered(request), '410 conversion_failed');
  assert.deepEqual([w.job.failed, w.starts().length], [words.trim(), 3]);
});

test('paused while its worker is away: nothing happens, however long that takes to be back', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  pass(4000);
  w.leaves();
  who.hand.position(4000, false, 1, filmTiming.now());
  pass(50_000);
  assert.deepEqual([from(fake), procOf(w.job).exited, w.job.failed], [[], false, null]);
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['keep'], 1]);
});

test('closed while its worker is away: the worker hears at its return that the run is over', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.leaves();
  pass(2000);
  w.job.stop();
  w.returns();
  pass(1000);
  assert.deepEqual([answers(w), w.starts().length, fake.runs.length], [['end'], 1, 0]);
});

test('the next entry is the same worker\'s: the film waits for it, and goes on in its old run', async () => {
  const second = { entryId: 'second', label: 'Its second card' };
  const { w, fake } = await playing({ seconds: 24, next: [second] });
  const { chain } = w.job as unknown as { chain: object[] };
  Object.assign(second, { ...chain[0], ...second });
  w.leaves();
  pass(20_000);
  w.returns();
  assert.deepEqual([answers(w), w.job.entry.entryId, w.starts().length, fake.runs.length], [['keep'], 'Garage', 1, 0]);
  await gives(w, 6);
  await ask(w.job, 6);
});

/* ------------------------------- no run was at work there ------------------------------- */

/** A worker that keeps its runs, and an older one. */
const BOTH = [{ runs: [] }, {}];

test('nothing was converted when its worker went: with much in hand the film stays there, for 2 s and for longer than 60 s', async () => {
  for (const hello of BOTH) {
    const { w, fake, who } = await idle({ seconds: 400, hello });
    // (An older one says no goodbye.)
    const ways = [[w.leaves, 2000], [w.leaves, 90_000], ...(hello.runs ? [[w.goodbye, 90_000] as const] : [])] as const;
    for (const [goes, ms] of ways) {
      goes();
      pass(ms);
      w.returns();
      pass(1000);
      assert.deepEqual([w.job.entry.entryId, w.job.info!.hwFallback ?? null, w.job.failed, w.starts().length, fake.runs.length], ['Garage', null, null, 2, 0]);
    }
    assert.deepEqual([said(w.job, /no run was at work there/).length, said(w.job, /continued on|goes on at/).length], [ways.length, 0]);
    // The next run is the worker's as well, when the viewer comes near the part that it begins with.
    await goesTo(w.job, who, 90);
    assert.deepEqual(w.first(), [0, 300, 100]);
  }
});

test('nothing was converted when its worker went: the film moves when less than 15 s are in hand', async () => {
  for (const hello of BOTH) {
    const { w, fake, who } = await idle({ seconds: 400, hello });
    w.leaves();
    pass(70_000);
    await goesTo(w.job, who, 95, 99);
    pass(5000);
    assert.deepEqual([from(fake), w.job.entry.entryId], [[], 'Garage'], '15 s are left');
    pass(500);
    await movedTo(fake, 100);
    assert.match(w.job.info!.hwFallback!, MOVED);
  }
});

test('nothing was converted when its worker went, and nobody knows what is in hand: 15 s from the first request for a missing part', async () => {
  for (const hello of BOTH) {
    const { w, fake, who } = await idle({ seconds: 400, hello, who: player({ handCounts: false }) });
    w.leaves();
    // (Right after a skip it is known: only what is finished from there on, which is 20 s here.)
    await goesTo(w.job, who, 95, 99);
    pass(70_000);
    const request = open(w.job, 100);
    pass(14_500);
    await stillWaits(request);
    assert.deepEqual([from(fake), w.job.entry.entryId], [[], 'Garage']);
    pass(500);
    await movedTo(fake, 100);
    assert.match((await answered(request))!, /^part 100 of the run from 100 /);
  }
});

test('a run that is lost with its worker, or was away for 60 s: the film moves as soon as it can, however much is in hand', async () => {
  for (const hello of BOTH) {
    const { w } = await playing({ seconds: 400, hello, next: [] });
    const run = procOf(w.job);
    w.leaves();
    pass(59_500);
    assert.deepEqual([run.exited, run.lost], hello.runs ? [false, false] : [true, true]);
    pass(1000);
    assert.deepEqual([run.exited, w.job.entry.entryId], [true, 'Garage']);
    // Another machine is there now.
    (w.job as unknown as { chain: object[] }).chain.push(softwareTarget());
    pass(500);
    assert.equal(w.job.entry.entryId, SOFTWARE_ENTRY);
  }
});

test('its run was lost, and the next one wasn\'t needed yet when the worker goes again: that is no lost run any more', async () => {
  const { w, fake, who } = await playing({ seconds: 400 });
  await goesTo(w.job, who, 0);
  w.leaves();
  w.returns([]);
  pass(1000);
  assert.deepEqual([said(w.job, /its run is lost/).length, w.starts().length], [1, 1]);
  w.leaves();
  pass(2000);
  assert.deepEqual([w.job.entry.entryId, w.job.info!.hwFallback ?? null, fake.runs.length], ['Garage', null, 0]);
});

test('two workers go at the same moment: the run that the first one lost says nothing about the second, and the film stays there', async () => {
  // (Older ones: a run ends with its worker's line.)
  const attic = await workerJob('Attic', {}, {});
  const { w, fake, who } = await playing({ seconds: 400, hello: {}, next: [(attic.job as unknown as { chain: object[] }).chain[0], softwareTarget()] });
  const goesOn = () => said(w.job, /goes on at/).length;
  await goesTo(w.job, who, 0);
  w.leaves();
  attic.leaves();
  assert.deepEqual([w.job.entry.entryId, goesOn()], ['Attic', 1]);
  pass(2000);
  assert.deepEqual([w.job.entry.entryId, goesOn(), fake.runs.length], ['Attic', 1, 0]);
  w.returns();
  attic.returns();
  pass(1000);
  // The next run is made there too, when the viewer comes near the part that it begins with.
  await goesTo(w.job, who, 90);
  assert.deepEqual([w.job.entry.entryId, goesOn(), fake.runs.length, w.first(), attic.first()], ['Attic', 1, 0, [0], [100]]);
});

test('its run comes to finished parts while the worker is away: nothing is lost with that, and the film stays there', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  skip(who, 100);
  void open(w.job, 100);
  await gives(w, 100, 109);
  skip(who, 97);
  void open(w.job, 97);
  pass(500);
  await gives(w, 97, 99);
  await goesTo(w.job, who, 97);
  assert.deepEqual(w.first(), [0, 100, 97]);
  const run = procOf(w.job);
  w.leaves();
  await w.put('list', listOf({ 97: 4, 98: 4, 99: 4 }));
  pass(5000);
  assert.deepEqual([run.exited, said(w.job, /it has come to a finished part/).length], [true, 1]);
  assert.deepEqual([w.job.entry.entryId, fake.runs.length], ['Garage', 0], 'it has 48 s');
  w.returns([run.jobId]);
  pass(500);
  assert.deepEqual(w.first(), [0, 100, 97, 110]);
});

test('a film that is finished stays where it is when its worker goes, also when nobody knows what is in hand', async () => {
  const ways: [string, { runs?: string[] }, (w: Shed) => unknown][] = [
    ['its run is over, as its list says', { runs: [] }, async (w) => {
      await w.put('list', listOf(Object.fromEntries(Array.from({ length: 10 }, (_, n) => [n, 4]))));
      pass(500);
      w.leaves();
    }],
    ['its run has only its end left, and counts as lost after 60 s', { runs: [] }, (w) => w.leaves()],
    ['the same with an older worker, where it is lost at once', {}, (w) => w.leaves()],
    ['the worker says goodbye', { runs: [] }, (w) => w.goodbye()],
    ['the worker is removed', { runs: [] }, (w) => reg.deleteWorker(w.worker.id)],
  ];
  for (const [what, hello, goes] of ways) {
    for (const handCounts of [true, false]) {
      const { w, fake, who } = await playing({ seconds: 24, durationSec: 40, hello, who: player({ handCounts }) });
      await gives(w, 6, 9);
      await goes(w);
      pass(1000);
      await take(w.job, who, 6, 9);
      pass(80_000);
      assert.deepEqual([w.job.entry.entryId, w.job.info!.hwFallback ?? null, w.job.failed, fake.runs.length], ['Garage', null, null, 0], what);
      assert.equal(said(w.job, /continued on|goes on at/).length, 0, what);
    }
  }
});

test('the end of the film is there, but somebody waits for a part before it: that one is made at the next machine', async () => {
  const { w, fake, who } = await playing({ seconds: 24, durationSec: 40, who: player({ handCounts: false }) });
  // (Part 6 was lost on its way.)
  await gives(w, 7, 9);
  w.leaves();
  const request = open(w.job, 6);
  await take(w.job, who, 7, 9);
  pass(14_500);
  await stillWaits(request);
  pass(500);
  await movedTo(fake, 6);
  assert.match((await answered(request))!, /^part 6 of the run from 6 /);
});

/* ------------------------------------- it moves ------------------------------------- */

test('away for longer: it moves to the next machine when less than 15 s are in hand', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  w.leaves();
  pass(8000);
  assert.deepEqual(from(fake), []);
  pass(2000);
  await movedTo(fake, 6);
  w.returns();
  assert.deepEqual(answers(w), ['end']);
  assert.match(w.job.info!.hwFallback!, MOVED);
  await take(w.job, who, 6, 8);
  assert.match(body(w.job, 6), /^part 6 of the run from 6 /);
  // It stays there, and what the worker still sends isn't taken.
  await w.put(400, by('worker', 400));
  assert.deepEqual([w.job.entry.entryId, w.starts().length, fake.runs.length, w.job.segmentExists(400)], [SOFTWARE_ENTRY, 1, 1, false]);
  assert.equal(said(w.job, /goes on at /).length, 1);
});

test('"If it fails: Stop" is about failures: a film whose worker is away moves all the same', async () => {
  const stops = ({ w }: Awaited<ReturnType<typeof playing>>) => Object.assign((w.job as unknown as { chain: object[] }).chain[0], { onFailure: 'stop' });
  const away = await playing({ seconds: 24 });
  stops(away);
  away.w.leaves();
  pass(10_000);
  await movedTo(away.fake, 6);

  const failed = await playing({ seconds: 24 });
  stops(failed);
  const request = open(failed.w.job, 6);
  for (let i = 0; i < 20 && !failed.w.job.failed; i++) {
    if (!procOf(failed.w.job).exited) failed.w.exit(1);
    pass(1000);
  }
  assert.equal(await answered(request), '410 conversion_failed');
  assert.deepEqual([failed.w.job.entry.entryId, failed.fake.runs.length], ['Garage', 0]);
});

test('a skip while its worker is away moves it at once', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  w.leaves();
  pass(1000);
  skip(who, 100);
  const request = open(w.job, 100);
  await movedTo(fake, 100);
  assert.match((await answered(request))!, /^part 100 of the run from 100 /);
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['end'], 1]);
});

test('nobody knows what is in hand: 15 s from the first request, also when the player asks again every 10 s', async () => {
  for (const can of [true, false]) {
    // A phone or a TV in Auto: what it seems to have doesn't count.
    const { w, fake } = await playing({ seconds: 24, who: player({ handCounts: false }), ...(can ? {} : ONE_HEADER) });
    w.leaves();
    pass(20_000);
    const closing = new AbortController();
    const first = open(w.job, 6, closing.signal);
    pass(10_000);
    await stillWaits(first);
    closing.abort();
    await answered(first);
    const again = open(w.job, 6);
    pass(4500);
    await stillWaits(again, '14.5 s after the first request');
    assert.deepEqual([from(fake), procOf(w.job).exited], [[], false]);
    pass(500);
    if (can) {
      await movedTo(fake, 6);
      assert.match((await answered(again))!, /^part 6 of the run from 6 /);
    } else assert.equal(await answered(again), START_AGAIN);
  }
});

test('finished parts on the server count as in hand', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  await gives(w, 6, 8);
  w.leaves();
  pass(20_000);
  assert.deepEqual(from(fake), [], '4 s with the player, and 12 s here');
  pass(1500);
  await movedTo(fake, 9);
});

test('two films on one worker: each goes by its own film in hand', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  const who = player();
  const second = filmJob({ film: who });
  Object.assign(second, { chain: [...(w.job as unknown as { chain: object[] }).chain] });
  second.start(0);
  await gives(w, 0, 9);
  await take(second, who, 0, 9);
  plays(who);
  const [run, other] = [procOf(w.job).jobId, procOf(second).jobId];
  w.leaves();
  pass(10_000);
  await movedTo(fake, 6);
  pass(5000);
  assert.deepEqual([w.job.entry.entryId, second.entry.entryId, procOf(second).exited], [SOFTWARE_ENTRY, 'Garage', false], '25 s are left to the second one');
  w.returns([run, other]);
  assert.deepEqual(answers(w), ['end', 'keep']);
  await gives(w, 10);
  await ask(second, 10);
  assert.deepEqual([w.starts().length, fake.runs.length], [2, 1]);
});

test('a worker that says goodbye: a film that can move does so at once', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.goodbye();
  await movedTo(fake, 6);
  assert.match(w.job.info!.hwFallback!, MOVED);
  w.leaves();
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['end'], 1]);

  // Also right after a skip: the pause between two of them isn't for this.
  const skipped = await playing({ seconds: 24 });
  skip(skipped.who, 100);
  void open(skipped.w.job, 100);
  assert.deepEqual(skipped.w.first(), [0, 100]);
  skipped.w.goodbye();
  await movedTo(skipped.fake, 100);
});

test('a film that moves while it has plenty takes its new place at once', async () => {
  const { w, fake, who } = await playing({ seconds: 8 });
  await gives(w, 2, 40);
  const places = () => ['Garage', SOFTWARE_ENTRY].map((id) => jobLoad.view().entry(id));
  assert.deepEqual(places(), [1, 0]);
  w.goodbye();
  assert.deepEqual(places(), [0, 1]);
  w.returns([]);
  pass(500);
  assert.deepEqual([w.job.entry.entryId, fake.begun, places(), w.job.busy], [SOFTWARE_ENTRY, 0, [0, 1], true]);
  await take(w.job, who, 2, 25);
  await movedTo(fake, 41);
  assert.deepEqual(places(), [0, 1]);
});

for (const [seconds, begin] of [[60, 'begin at once'], [100, 'can wait']] as const) {
  test(`three films of a lost worker with ${seconds} s in hand, whose next runs ${begin}: right after the goodbye all three stand at their next machine, and the list for a new film counts them`, async () => {
    set({ mode: 'advanced', balancing: 'priority', targets: [{ id: 'first', enabled: true, hwAccel: 'none', maxJobs: 3 }, { id: 'second', enabled: true, hwAccel: 'none' }] });
    const forNewFilm = () => firstTarget(FILM).entryId;
    still();
    const w = await workerJob('Three films', { film: player() }, { runs: [] });
    const fake = fakeConverter();
    await threeFilms(w, seconds, { ...softwareTarget(), entryId: 'first', maxJobs: 3 });
    assert.deepEqual([jobLoad.view().entry('Three films'), jobLoad.view().entry('first'), forNewFilm()], [3, 0, 'first']);
    w.goodbye();
    assert.deepEqual([jobLoad.view().entry('Three films'), jobLoad.view().entry('first'), forNewFilm()], [0, 3, 'second']);
    assert.equal(fake.begun, seconds === 60 ? 3 : 0);
  });
}

for (const [what, fullHd, maxJobs, behind, expected] of [
  ['can carry one: one goes there, two to what stands behind it', 1, null, [softwareTarget()], [0, 1, 2]],
  ['takes one by its own limit: one goes there, two to what stands behind it', 100, 1, [softwareTarget()], [0, 1, 2]],
  ['can carry one, and nobody else is left: all three go there', 1, null, [], [0, 3, 0]],
] as const) {
  test(`three films of a lost worker, and the next worker in the list ${what}`, async (t) => {
    set({ mode: 'advanced', balancing: 'priority' });
    still();
    const [its] = helper(t, 'Next', [processor({ fullHd })]).entries();
    const w = await workerJob('Lost', { film: player() }, { runs: [] });
    fakeConverter();
    await threeFilms(w, 100, { ...its, maxJobs }, ...behind);
    const places = () => ['Lost', its.entryId, SOFTWARE_ENTRY].map((id) => jobLoad.view().entry(id));
    assert.deepEqual(places(), [3, 0, 0]);
    w.goodbye();
    assert.deepEqual(places(), expected);
  });
}

test('three films of a lost worker, and the next in the list is a card of this server with a limit of one: all three go there, as ever', async () => {
  set({ mode: 'advanced', balancing: 'priority' });
  still();
  const w = await workerJob('Lost', { film: player() }, { runs: [] });
  fakeConverter();
  await threeFilms(w, 100, { ...CARD, maxJobs: 1 }, softwareTarget());
  w.goodbye();
  assert.deepEqual(['Lost', CARD.entryId, SOFTWARE_ENTRY].map((id) => jobLoad.view().entry(id)), [0, 3, 0]);
});

test('CPU fallback off, two workers, and the second one is full when the film begins: it goes on there at once when the first one is lost', async (t) => {
  still();
  const second = helper(t, 'Second', [processor({ fullHd: 1 })]);
  const { worker, ...first } = await workerJob('First', {}, { runs: [] });
  reg.saveReport(worker.id, reg.normaliseReport(report([processor()]))!);
  const cpu = { enabled: true, hwAccel: 'none', deviceKey: 'cpu' } as const;
  set({ mode: 'advanced', balancing: 'priority', softwareFallback: false, targets: [{ ...cpu, id: 'first', workerId: worker.id }, { ...cpu, id: 'second', workerId: second.id }] });
  takesPlace(t, { ...second.entries()[0], entryId: 'second' });
  const job = filmJob({ film: player() });
  job.start(0);
  for (let n = 0; n < 6; n++) assert.equal(await first.put(n, by('first', n)), 200);
  const places = () => ['first', 'second'].map((id) => jobLoad.view().entry(id));
  assert.deepEqual([job.entry.entryId, places()], ['first', [1, 1]]);
  first.goodbye();
  assert.deepEqual([job.entry.entryId, places(), job.busy, job.failed], ['second', [0, 2], true, null]);
});

/** Until the end of the test, or until this is called, another film is at this device, which can carry no more than one. */
function isFull(t: TestContext, at: ResolvedTarget) {
  const other = takesPlace(t, at);
  return () => jobLoad.delete(other);
}
const OPENS = 'Error while opening encoder';
const listOfJob = (job: object) => (job as { chain: ResolvedTarget[] }).chain.map((e) => e.entryId);

test('a worker is full when the film has to move, and has room when the next machine fails: the film goes on there', async (t) => {
  set({ mode: 'advanced', balancing: 'priority', softwareFallback: false });
  hurry();
  const [second] = helper(t, 'Second', [processor({ fullHd: 1 })]).entries();
  const { job, ...first } = await workerJob('First', { film: player() }, { runs: [] });
  Object.assign(job, { chain: [job.entry, second, CARD] });
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: OPENS }));
  const hasRoom = isFull(t, second);
  job.start(0);
  assert.equal(await first.put(0, by('first', 0)), 200);
  first.goodbye();
  assert.equal(job.entry.entryId, 'card');
  hasRoom();
  void open(job, 1);
  await until('the film to leave the card', () => job.entry.entryId !== 'card' || !!job.failed);
  assert.deepEqual([job.entry.entryId, job.failed, job.busy, fake.runs.length], [second.entryId, null, true, 1]);
});

for (const [what, ends] of [['is lost as well', (w: Shed) => w.goodbye()], ['fails', (w: Shed) => {
  w.say(`${OPENS}\n`);
  w.exit(1);
}]] as const) {
  test(`two workers are full when the film has to move, and the one that takes it ${what}: it goes to the one of them that has room by then, at once`, async (t) => {
    set({ mode: 'advanced', balancing: 'priority', softwareFallback: false });
    still();
    const [second, third] = ['Second', 'Third'].map((name) => helper(t, name, [processor({ fullHd: 1 })]).entries()[0]);
    const fourth = await workerJob('Fourth', {}, { runs: [] });
    const { job, ...first } = await workerJob('First', { film: player() }, { runs: [] });
    Object.assign(job, { chain: [job.entry, second, fourth.job.entry, third] });
    const [secondHasRoom] = [second, third].map((e) => isFull(t, e));
    job.start(0);
    assert.equal(await first.put(0, by('first', 0)), 200);
    first.goodbye();
    assert.deepEqual([job.entry.entryId, listOfJob(job), fourth.first()], ['Fourth', ['First', 'Fourth', third.entryId, second.entryId], [1]]);
    secondHasRoom();
    ends(fourth);
    assert.deepEqual([job.entry.entryId, listOfJob(job), fourth.starts().length, job.failed], [second.entryId, ['First', 'Fourth', second.entryId, third.entryId], 1, null]);
  });
}

test('a worker is full when the film has to move, and couldn\'t go on with it anyway: it isn\'t kept for later', async (t) => {
  set({ mode: 'advanced', balancing: 'priority' });
  // (A card writes another header than the processors.)
  const [second] = helper(t, 'Second', [card({ fullHd: 1 })]).entries();
  const { w } = await playing({ seconds: 8, ...FMP4, next: [second, softwareTarget()] });
  isFull(t, second);
  w.goodbye();
  assert.deepEqual([w.job.entry.entryId, listOfJob(w.job)], [SOFTWARE_ENTRY, ['Garage', second.entryId, SOFTWARE_ENTRY]]);
});

/**
 * The first worker goes before anything is made, and the second one is full: the film goes on at `last`, and the second worker is behind that.
 * Every run at `last` that is to make part 3 ends there, but for those that `works` names.
 */
async function passedOver(t: TestContext, last: ResolvedTarget, { works = [], device = processor({ fullHd: 1 }), ...o }: { works?: number[]; device?: Parameters<typeof helper>[2][0] } & Partial<TranscodeOptions> = {}) {
  set({ mode: 'advanced', balancing: 'priority', softwareFallback: last.entryId === SOFTWARE_ENTRY });
  hurry();
  const second = helper(t, 'Second', [device]);
  const [its] = second.entries();
  const who = player();
  const { job, ...first } = await workerJob('First', { film: who, ...o }, { runs: [] });
  Object.assign(job, { chain: [job.entry, its, last] });
  const fake = fakeConverter((run) => ({ FAKE_HEADER: 'the same', ...(works.includes(run) ? {} : { FAKE_FAIL_AT: 3, FAKE_MESSAGE: 'A hiccup' }) }));
  const hasRoom = isFull(t, its);
  job.start(0);
  first.goodbye();
  assert.deepEqual([job.entry.entryId, listOfJob(job)], [last.entryId, ['First', last.entryId, its.entryId]]);
  return { job, who, fake, second, its, hasRoom };
}
type PassedOver = Awaited<ReturnType<typeof passedOver>>;
/** The second worker goes, and so does its other film. */
const gone = ({ second, hasRoom }: PassedOver) => {
  second.leaves();
  hasRoom();
};

for (const [what, last, then, o] of [
  ['is gone by then', softwareTarget(), gone, {}],
  ['is gone by then', CARD, gone, {}],
  ['is still full', softwareTarget(), () => {}, {}],
  ['is still full', CARD, () => {}, {}],
  // (Nothing had gone out when the film came here. Now its player has the header of this machine, and a card writes another one.)
  ['has room, but writes another header', softwareTarget(), ({ hasRoom }: PassedOver) => hasRoom(), { ...FMP4, device: card({ fullHd: 1 }) }],
  ['has room, but its card is set aside by now', softwareTarget(), ({ hasRoom, its }: PassedOver) => {
    setAside({ key: its.physicalKey, hwAccel: 'nvenc', deviceKey: 'pci:1', name: 'The card', driverVersion: null, why: OPENS, film: null, reportRanAt: null, computer: 'Second' });
    assert.ok(isAside(its.physicalKey));
    hasRoom();
  }, { device: card({ fullHd: 1 }) }],
  ['has room, but is paused by now', softwareTarget(), ({ second, hasRoom }: PassedOver) => {
    second.is({ paused: true });
    hasRoom();
  }, {}],
] as const) {
  test(`one run fails on the last machine (${last.label}), and the worker that was passed over ${what}: it is tried again here, and the film plays on`, async (t) => {
    const film = await passedOver(t, last, { works: [2], ...o });
    const { job, who, fake } = film;
    if (job.segmentExt === 'm4s') await job.initSegment();
    await take(job, who, 0);
    then(film);
    await take(job, who, 1, 5);
    assert.deepEqual([job.entry.entryId, from(fake), job.failed], [last.entryId, [0, 3], null]);
    // (Nor is anything said against this machine.)
    assert.deepEqual([avoidedIn(FILM.input, last.physicalKey), isSuspected(FILM.input)], [null, false]);
  });
}

for (const last of [softwareTarget(), CARD]) {
  test(`every run fails on the last machine (${last.label}): after its three tries the film goes on at the worker that was passed over, though that is still full`, async (t) => {
    const { job, who, fake, its } = await passedOver(t, last);
    await take(job, who, 0, 2);
    void open(job, 3);
    await until('the film to leave this machine', () => job.entry.entryId !== last.entryId || !!job.failed);
    assert.deepEqual([job.entry.entryId, from(fake), job.failed, job.busy], [its.entryId, [0, 3, 3], null, true]);
  });
}

for (const [what, then] of [['is gone', ({ second }: PassedOver) => second.leaves()], ['is paused', ({ second }: PassedOver) => second.is({ paused: true })]] as const) {
  test(`every run fails on the last machine, and the worker that was passed over ${what}: the film can't be converted`, async (t) => {
    const film = await passedOver(t, softwareTarget());
    const { job, who, fake } = film;
    await take(job, who, 0, 2);
    then(film);
    await assert.rejects(take(job, who, 3), { statusCode: 410, code: 'conversion_failed' });
    assert.deepEqual(from(fake), [0, 3, 3]);
  });
}

test('every run fails on the last machine, and the worker that was passed over writes another header: its player starts again, after three tries', async (t) => {
  const { job, who, fake, hasRoom } = await passedOver(t, softwareTarget(), { ...FMP4, device: card({ fullHd: 1 }) });
  await job.initSegment();
  await take(job, who, 0, 2);
  hasRoom();
  await assert.rejects(take(job, who, 3), { statusCode: 410, code: 'start_again' });
  assert.deepEqual(from(fake), [0, 3, 3]);
});

test('the converter can\'t even be started on the last machine: after its three tries the film goes on at the worker that was passed over, though that is still full', async (t) => {
  const { job, who, fake, its } = await passedOver(t, softwareTarget());
  await take(job, who, 0, 2);
  let tries = 0;
  converterSpawn.run = () => {
    tries++;
    throw Object.assign(new Error('spawn EBUSY'), { code: 'EBUSY' });
  };
  void open(job, 3);
  await until('the film to leave this machine', () => job.entry.entryId !== SOFTWARE_ENTRY || !!job.failed);
  assert.deepEqual([job.entry.entryId, from(fake), tries, job.failed, job.busy], [its.entryId, [0], 3, null, true]);
});

/**
 * The film is at the card of the second worker, now the last of its list: that was full when the first worker went, and had room when a run
 * failed at `last`. `others` stand between the two and are full as well.
 */
async function atItsCard(t: TestContext, last: ResolvedTarget, ...others: ResolvedTarget[]) {
  hurry();
  const pc = helper(t, 'Second', [card({ fullHd: 1 }), processor()]);
  const its = { ...pc.entries().find((e) => e.hw === 'nvenc')!, entryId: 'its-card', softwareDecode: false };
  set({
    mode: 'advanced', balancing: 'priority', softwareFallback: last.entryId === SOFTWARE_ENTRY,
    targets: [{ id: its.entryId, enabled: true, hwAccel: 'nvenc', deviceKey: 'pci:1', workerId: pc.id }],
  });
  const { job, ...first } = await workerJob('First', { film: player() }, { runs: [] });
  Object.assign(job, { chain: [job.entry, its, ...others, last] });
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 1, FAKE_MESSAGE: 'A hiccup' }));
  const [hasRoom] = [its, ...others].map((e) => isFull(t, e));
  job.start(0);
  first.goodbye();
  hasRoom();
  void ask(job, 1).catch(() => {});
  await until('the film to come to that card', () => job.entry.entryId !== 'First' && job.entry.entryId !== last.entryId);
  assert.deepEqual([job.entry.entryId, from(fake)], [its.entryId, [0]]);
  const run = () => procOf(job)?.jobId;
  /** The card fails. */
  const fails = () => {
    const jobId = run();
    reg.onWorkerMessage(pc.id, { type: 'job.stderr', jobId, data: `${OPENS}\n` });
    reg.onWorkerMessage(pc.id, { type: 'job.exit', jobId, code: 1, signal: null });
  };
  return { job, its, run, fails, itsProcessor: `worker:${pc.id}:cpu` };
}

for (const [what, third] of [['', false], [', and the worker behind it has gone', true]] as const) {
  test(`a worker's card that was passed over is the last of the list by now, and fails${what}: that computer's processor goes on at once`, async (t) => {
    const pc = helper(t, 'Third', [processor({ fullHd: 1 })]);
    const { job, fails, itsProcessor } = await atItsCard(t, softwareTarget(), ...(third ? pc.entries() : []));
    if (third) pc.leaves();
    fails();
    assert.deepEqual([job.entry.physicalKey, job.failed, job.busy], [itsProcessor, null, true]);
  });
}

for (const [what, last, before] of [
  ['the film has had to leave that computer\'s processor a moment ago', softwareTarget(), (key: string) => avoid(FILM.input, key, OPENS)],
  ['CPU fallback is off', CARD, () => {}],
] as const) {
  test(`a worker's card that was passed over is the last of the list by now, and ${what}: the card gets its three tries`, async (t) => {
    const { job, its, run, fails, itsProcessor } = await atItsCard(t, last);
    before(itsProcessor);
    const runs: string[] = [];
    for (let n = 0; n < 3; n++) {
      await until(`try ${n + 1}`, () => !!run() && !runs.includes(run()));
      runs.push(run());
      assert.deepEqual([job.entry.entryId, job.failed], [its.entryId, null]);
      fails();
    }
    assert.deepEqual([job.entry.entryId, job.failed], [its.entryId, OPENS]);
  });
}

/** What becomes of a film while it is played (FilmState). */
const filmOf = (job: object) => (job as { film: { heightLimit: number | null; faster: boolean } }).film;
for (const [what, changes, goesTo] of [
  ['is as it began', () => {}, SOFTWARE_ENTRY],
  ['has got a smaller picture', (job: object) => void (filmOf(job).heightLimit = 720), 'second'],
  ['has got the faster setting', (job: object) => void (filmOf(job).faster = true), 'second'],
  ['began with a faster setting than films get now', null, 'second'],
] as const) {
  test(`a worker can't carry a further film like those that play now, and the one that moves ${what}: it goes to ${goesTo === 'second' ? 'that worker' : 'this server'}`, async (t) => {
    set({ mode: 'advanced', balancing: 'priority', preset: changes ? 'veryfast' : 'superfast' });
    still();
    const [its] = helper(t, 'Second', [processor({ fullHd: 1.75 })]).entries();
    const { bitrate, maxHeight, sourceHeight } = FULL_HD;
    const { job, ...first } = await workerJob('First', { film: player(), bitrate, maxHeight, sourceHeight }, { runs: [] });
    set({ preset: 'veryfast' });
    Object.assign(job, { chain: [job.entry, { ...its, entryId: 'second' }, softwareTarget()] });
    fakeConverter();
    takesPlace(t, its);
    job.start(0);
    changes?.(job);
    first.goodbye();
    assert.equal(job.entry.entryId, goesTo);
  });
}

/** What speaks against a new film at a computer, and how that is over again. */
type Helper = ReturnType<typeof helper>;
const TAKES_NONE: [string, (pc: Helper) => void, (pc: Helper) => void][] = [
  ['is paused', (pc) => pc.is({ paused: true }), (pc) => pc.is({})],
  ['runs on its battery', (pc) => pc.is({ battery: true }), (pc) => pc.is({})],
  ['is short of memory', (pc) => pc.is({ freeMemory: 0.4e9 }), (pc) => pc.is({ freeMemory: 8e9 })],
  ['is never to help', (pc) => void setUse(pc.id, 'never'), (pc) => void setUse(pc.id, 'busy')],
];
for (const [what, begins, ends] of TAKES_NONE) {
  test(`the next worker in the list ${what} when the film has to move: it goes past that, and there when it moves again and that is over`, async (t) => {
    set({ mode: 'advanced', balancing: 'priority', softwareFallback: false });
    hurry();
    const pc = helper(t, 'Second', [processor()]);
    const [second] = pc.entries();
    const { job, ...first } = await workerJob('First', { film: player() }, { runs: [] });
    Object.assign(job, { chain: [job.entry, second, CARD] });
    const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 1, FAKE_MESSAGE: OPENS }));
    job.start(0);
    begins(pc);
    first.goodbye();
    assert.deepEqual([job.entry.entryId, listOfJob(job)], ['card', ['First', 'card', second.entryId]]);
    ends(pc);
    void open(job, 1);
    await until('the film to leave the card', () => job.entry.entryId !== 'card' || !!job.failed);
    assert.deepEqual([job.entry.entryId, job.failed, job.busy, fake.runs.length], [second.entryId, null, true, 1]);
  });
}

test('the film that has to move has got a smaller picture, and the next worker has enough memory for that: it goes there', async (t) => {
  set({ mode: 'advanced', balancing: 'priority' });
  still();
  // (A 4K picture needs 2 GB, a smaller one of a 4K film 1.3.)
  const [second] = helper(t, 'Second', [processor()], { guest: { freeMemory: 1.5e9 } }).entries();
  fakeConverter();
  for (const [height, goesTo] of [[null, SOFTWARE_ENTRY], [1080, second.entryId]] as const) {
    const { job, ...first } = await workerJob('First', { ...TO_UHD, film: player() }, { runs: [] });
    Object.assign(job, { chain: [job.entry, second, softwareTarget()] });
    job.start(0);
    filmOf(job).heightLimit = height;
    first.goodbye();
    assert.equal(job.entry.entryId, goesTo, `no taller than ${height}`);
  }
});

test('the only other worker is paused when the film has to move: it waits, as if that were away, and goes there once the pause is over', async (t) => {
  set({ mode: 'advanced', balancing: 'priority', softwareFallback: false });
  const pc = helper(t, 'Second', [processor()], { guest: { paused: true } });
  const [second] = pc.entries();
  const { w } = await playing({ seconds: 24, next: [second] });
  w.goodbye();
  pass(5000);
  assert.deepEqual([w.job.entry.entryId, w.job.failed], ['Garage', null]);
  pc.is({ paused: false });
  pass(500);
  assert.deepEqual([w.job.entry.entryId, w.job.failed], [second.entryId, null]);
});

test('one run fails here, and the worker further down the list is paused by now: it is tried again here, and the film plays on', async (t) => {
  set({ mode: 'advanced', balancing: 'priority', softwareFallback: false });
  hurry();
  const [second] = helper(t, 'Second', [processor()], { guest: { paused: true } }).entries();
  const who = player();
  const job = filmJob({ film: who });
  Object.assign(job, { chain: [CARD, second], hw: 'nvenc' });
  const fake = fakeConverter((run) => ({ FAKE_MESSAGE: 'A hiccup', ...(run === 1 ? { FAKE_FAIL_AT: 1 } : {}) }));
  job.start(0);
  await take(job, who, 0, 3);
  assert.deepEqual([job.entry.entryId, from(fake), job.failed, avoidedIn(FILM.input, CARD.physicalKey)], ['card', [0, 1], null, null]);
});

for (const [what, more] of [['its processor', []], ['its other card', [1]]] as const) {
  test(`a worker's card fails, and that computer is paused by now: ${what} goes on all the same`, async (t) => {
    hurry();
    const pc = helper(t, 'Two cards', [card(), card({ key: 'pci:2', gpuIndex: 1 }), processor()]);
    const cards = pc.entries().filter((e) => e.hw === 'nvenc').map((e, i) => ({ ...e, entryId: `card-${i}`, softwareDecode: false }));
    set({ mode: 'advanced', balancing: 'priority', targets: [{ id: cards[0].entryId, enabled: true, hwAccel: 'nvenc', deviceKey: 'pci:1', workerId: pc.id }] });
    const job = filmJob({ film: player() });
    Object.assign(job, { chain: [cards[0], ...more.map((i) => cards[i]), softwareTarget()], hw: 'nvenc' });
    fakeConverter();
    job.start(0);
    pc.is({ paused: true });
    const { jobId } = procOf(job);
    reg.onWorkerMessage(pc.id, { type: 'job.stderr', jobId, data: `${OPENS}\n` });
    reg.onWorkerMessage(pc.id, { type: 'job.exit', jobId, code: 1, signal: null });
    assert.equal(job.entry.physicalKey, more.length ? cards[1].physicalKey : `worker:${pc.id}:cpu`);
  });
}

test('a film waits for its worker, and somebody has paused that when it is back: it goes on there', async () => {
  set({ mode: 'advanced', balancing: 'priority' });
  const { w } = await playing({ seconds: 24 });
  w.leaves();
  pass(2000);
  w.returns([]);
  reg.onWorkerMessage(w.worker.id, { type: 'guest', guest: { paused: true, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: 1, freeMemory: null } });
  assert.equal(reg.workerGuest(w.worker.id)?.paused, true);
  pass(500);
  assert.deepEqual([w.job.entry.entryId, w.first()], ['Garage', [0, 6]]);
});

for (const [what, happens] of [
  ['is paused', (_t: TestContext, pc: Helper) => pc.is({ paused: true })],
  ['is never to help', (_t: TestContext, pc: Helper) => setUse(pc.id, 'never')],
  ['is full', (t: TestContext, pc: Helper) => isFull(t, pc.entries()[0])],
] as const) {
  test(`the next worker in the list ${what}, but its entry wrote the header that the player has: the film goes there`, async (t) => {
    set({ mode: 'advanced', balancing: 'priority' });
    const pc = helper(t, 'Second', [processor({ fullHd: 1 })]);
    const [second] = pc.entries();
    const maker = JSON.stringify(['libx264', null, second.physicalKey, second.entryId, 720, 'auto', null, null, null]);
    still();
    const who = player();
    // (In Auto, for an earlier job of this quality. A player in a browser doesn't ask for the header again.)
    const w = await workerJob('First', { film: who, ...FMP4, headerMemory: { sent: { bytes: Buffer.from('the header'), maker } } }, { runs: [] });
    Object.assign(w.job, { chain: [w.job.entry, second, softwareTarget()] });
    fakeConverter();
    w.job.start(0);
    await gives(w, 0, 1);
    await take(w.job, who, 0, 1);
    plays(who);
    happens(t, pc);
    w.leaves();
    pass(5500);
    assert.equal(w.job.entry.entryId, second.entryId);
  });
}

for (const [what, who] of [['a film', () => player()], ['one that nobody watches', () => undefined]] as const) {
  test(`the next entry is the same device of a worker, which can carry just this one: ${what} goes on there`, async (t) => {
    set({ mode: 'advanced', balancing: 'priority' });
    still();
    const pc = helper(t, 'Twice in the list', [processor({ fullHd: 1 })]);
    const [its] = pc.entries();
    fakeConverter();
    const job = filmJob({ film: who() });
    Object.assign(job, { chain: [its, { ...its, entryId: 'again' }, softwareTarget()] });
    job.start(0);
    const { jobId } = procOf(job);
    reg.onWorkerMessage(pc.id, { type: 'job.stderr', jobId, data: `${OPENS}\n` });
    reg.onWorkerMessage(pc.id, { type: 'job.exit', jobId, code: 1, signal: null });
    assert.equal(job.entry.entryId, 'again');
  });
}

test('the next worker in the list is full while the film only waits for its own, and has room when that is lost: it keeps its turn', async (t) => {
  set({ mode: 'advanced', balancing: 'priority' });
  const [second] = helper(t, 'Second', [processor({ fullHd: 1 })]).entries();
  const { w, fake } = await playing({ seconds: 100, next: [second, CARD, softwareTarget()] });
  const hasRoom = isFull(t, second);
  w.leaves();
  pass(30_000);
  assert.deepEqual([w.job.entry.entryId, listOfJob(w.job)], ['Garage', ['Garage', second.entryId, 'card', SOFTWARE_ENTRY]]);
  hasRoom();
  pass(31_000);
  assert.deepEqual([w.job.entry.entryId, fake.begun], [second.entryId, 0]);
});

test('NVIDIA\'s limit is reached at a worker, and one of its two cards fails: the film goes on at the other one, for its own place there is free', async (t) => {
  set({ mode: 'advanced', balancing: 'priority' });
  hurry();
  const pc = helper(t, 'Two cards', [card({ fullHd: 100 }), card({ key: 'pci:2', gpuIndex: 1, fullHd: 100 })]);
  const [one, two] = pc.entries().map((e) => ({ ...e, softwareDecode: false }));
  const goesTo = () => {
    const job = filmJob({ film: player() });
    Object.assign(job, { chain: [one, two, softwareTarget()], hw: 'nvenc' });
    job.start(0);
    const { jobId } = procOf(job);
    reg.onWorkerMessage(pc.id, { type: 'job.stderr', jobId, data: `${OPENS}\n` });
    reg.onWorkerMessage(pc.id, { type: 'job.exit', jobId, code: 1, signal: null });
    return job.entry.entryId;
  };
  fakeConverter();
  for (let n = 0; n < 11; n++) takesPlace(t, one);
  assert.equal(goesTo(), two.entryId);
  // (That one is still there, so with the next film it would be thirteen.)
  assert.equal(goesTo(), SOFTWARE_ENTRY);
});

test('from a helper\'s processor to a card here: the place is the card\'s at once, and the helper\'s line is free', async () => {
  const { w, fake, who } = await playing({ seconds: 8, next: [CARD, softwareTarget()] });
  await gives(w, 2, 40);
  const works = () => ['worker:Garage', CARD.physicalKey, 'local:cpu'].map((key) => worksOn(key).length);
  assert.deepEqual([works(), mbpsOf(w.worker.id) > 0], [[1, 0, 0], true]);
  w.goodbye();
  assert.deepEqual([works(), mbpsOf(w.worker.id), jobLoad.view().entry(CARD.entryId), fake.begun], [[0, 1, 0], 0, 1, 0]);
  await take(w.job, who, 2, 25);
  await movedTo(fake, 41);
  assert.deepEqual([works(), jobLoad.view().entry(CARD.entryId)], [[0, 1, 0], 1]);
});

test('a film that has left its place, for all was made from the player\'s place to the end, takes one with its next run, and not when its worker is removed', async () => {
  const { w, fake, who } = await playing({ seconds: 8, durationSec: 240 });
  await gives(w, 2, 30);
  skip(who, 57);
  void open(w.job, 57);
  await gives(w, 57, 59);
  await w.put('list', listOf({ 57: 4, 58: 4, 59: 4 }));
  pass(500);
  await goesTo(w.job, who, 0);
  const places = () => ['Garage', SOFTWARE_ENTRY].map((id) => jobLoad.view().entry(id));
  assert.deepEqual([places(), w.job.busy], [[0, 0], false]);
  reg.deleteWorker(w.worker.id);
  pass(500);
  assert.deepEqual([w.job.entry.entryId, places(), w.job.busy, fake.begun], [SOFTWARE_ENTRY, [0, 0], false, 0]);
  await take(w.job, who, 1, 25);
  await movedTo(fake, 31);
  assert.deepEqual([places(), w.job.busy], [[0, 1], true]);
});

test('a worker that ends its converters after its goodbye: nothing has failed there', async () => {
  for (const [code, signal] of [[null, 'SIGTERM'], [255, null]] as const) {
    const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
    w.goodbye();
    const run = procOf(w.job);
    reg.onWorkerMessage(w.worker.id, { type: 'job.exit', jobId: run.jobId, code, signal });
    assert.deepEqual([run.exited, run.lost], [true, false]);
    pass(5000);
    w.leaves();
    w.returns([]);
    pass(500);
    assert.deepEqual([w.first(), w.job.entry.entryId, w.job.failed, w.job.info!.hwFallback ?? null, fake.runs.length], [[0, 6], 'Garage', null, null, 0]);
    assert.equal(said(w.job, /to be tried again/).length, 0);
  }
});

test('an older worker: a film that can move does so at once, one with a single header isn\'t given up', async () => {
  const can = await playing({ seconds: 24, hello: {} });
  can.w.leaves();
  await movedTo(can.fake, 6);
  assert.match(can.w.job.info!.hwFallback!, MOVED);

  const { w, fake } = await playing({ seconds: 24, hello: {}, ...ONE_HEADER });
  w.leaves();
  pass(10_000);
  assert.deepEqual([w.starts().length, w.job.failed, fake.runs.length], [1, null, 0]);
  w.returns();
  pass(500);
  assert.deepEqual([w.first(), w.job.entry.entryId], [[0, 6], 'Garage']);
  await gives(w, 6);
  await ask(w.job, 6);
});

test('a worker that is removed while it is away: a film that can move does so at once, and one that can\'t uses up what it has', async () => {
  for (const can of [true, false]) {
    const { w, fake } = await playing({ seconds: 24, ...(can ? {} : ONE_HEADER) });
    w.leaves();
    pass(1000);
    reg.deleteWorker(w.worker.id);
    if (can) {
      await movedTo(fake, 6);
      continue;
    }
    const request = open(w.job, 6);
    pass(21_500);
    await stillWaits(request);
    pass(1000);
    assert.equal(await answered(request), START_AGAIN);
  }
});

test('the next machine may write the same header: it is tried when less than 15 s are in hand', async () => {
  const { w, who } = await playing({ seconds: 24, ...FMP4 });
  const fake = fakeConverter(() => ({ FAKE_HEADER: 'the header' }));
  w.leaves();
  pass(9000);
  assert.deepEqual(from(fake), []);
  pass(500);
  await movedTo(fake, 6);
  await take(w.job, who, 6);
  assert.match(body(w.job, 6), /^part 6 of the run from 6 /);
});

/* ------------------------------------ start again ------------------------------------ */

test('one header: the player starts again only when its film is used up, and not in the first 5 s', async () => {
  const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
  w.leaves();
  pass(20_000);
  const waits = open(w.job, 6);
  pass(3000);
  await stillWaits(waits);
  await ask(w.job, 5);
  pass(2000);
  assert.equal(await answered(waits), START_AGAIN);
  assert.equal(said(w.job, /has to start again from here: the worker disconnected \(/).length, 1);
  assert.equal(w.job.busy, false, 'the new session finds the place free');
  w.returns();
  assert.deepEqual([answers(w), fake.runs.length], [['end'], 0]);

  // Nothing at all in hand.
  const empty = await playing({ seconds: 24, ...ONE_HEADER });
  empty.w.leaves();
  skip(empty.who, 100);
  const request = open(empty.w.job, 100);
  pass(4500);
  await stillWaits(request);
  pass(500);
  assert.equal(await answered(request), START_AGAIN);
});

test('one header: a worker that has left isn\'t waited for when nothing is in hand', async () => {
  const ways: ((w: Shed) => void)[] = [
    (w) => w.goodbye(),
    (w) => {
      w.goodbye();
      w.exit(255);
    },
    (w) => {
      w.leaves();
      reg.deleteWorker(w.worker.id);
    },
  ];
  for (const leaves of ways) {
    const { w, who } = await playing({ seconds: 24, ...ONE_HEADER });
    leaves(w);
    skip(who, 100);
    const request = open(w.job, 100);
    pass(500);
    assert.equal(await answered(request), START_AGAIN);
  }
});

test('nowhere to go: as with one header', async () => {
  const { w } = await playing({ seconds: 24, next: [] });
  w.leaves();
  pass(20_000);
  const waits = open(w.job, 6);
  pass(3000);
  await stillWaits(waits);
  pass(1000);
  assert.equal(await answered(waits), START_AGAIN);

  const back = await playing({ seconds: 24, next: [] });
  back.w.leaves();
  pass(22_000);
  back.w.returns();
  assert.deepEqual([answers(back.w), back.w.starts().length, back.w.job.failed], [['keep'], 1, null]);
});

/* ---------------------------------- the run is over ---------------------------------- */

test('after 60 s the run is lost; a film with one header still goes on there when the worker is back', async () => {
  const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(w, 6, 19);
  // Part 20 may be on its way.
  await gives(w, 21);
  const run = procOf(w.job);
  w.leaves();
  pass(59_500);
  assert.equal(run.exited, false);
  pass(500);
  assert.equal(run.exited, true);
  assert.equal(said(w.job, /ended the run from part 0 after part 21 \(its worker has been away for 60 s\)/).length, 1);
  pass(5000);
  assert.deepEqual([w.job.failed, w.starts().length], [null, 1]);
  // The worker doesn't know that yet.
  w.returns();
  assert.deepEqual(answers(w), ['end']);
  // At the next look, and not a second later as for a part that is only late.
  pass(500);
  assert.deepEqual([w.first(), w.job.entry.entryId, fake.runs.length], [[0, 20], 'Garage', 0]);
  await gives(w, 20, 20, 'next run');
  await ask(w.job, 20);
});

test('time in which the server stood still doesn\'t count for the 60 s', async () => {
  const { w } = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(w, 6, 19);
  const run = procOf(w.job);
  w.leaves();
  pass(50_000);
  const { now } = filmTiming;
  filmTiming.now = () => now() + 3_600_000;
  // (Nor does its player watch on without it: that is another matter.)
  w.job.opts.film!.hand.position(0, false, 1, filmTiming.now());
  pass(8500);
  assert.equal(run.exited, false);
  pass(1000);
  assert.equal(run.exited, true);
});

test('a wanted run that the worker no longer has starts at once', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.leaves();
  pass(2000);
  w.returns([]);
  // Neither a failed try nor another way there, and no reason to leave.
  assert.deepEqual([w.first(), w.job.entry.entryId, w.job.info!.hwFallback ?? null, fake.runs.length], [[0, 6], 'Garage', null, 0]);
  assert.equal(said(w.job, /to be tried again/).length, 0);
  await gives(w, 6, 6, 'next run');
  await ask(w.job, 6);

  // Nor does it wait like after a skip a moment ago, or for a part that may only be late.
  const other = await playing({ seconds: 24 });
  skip(other.who, 100);
  void open(other.w.job, 100);
  other.w.returns([]);
  assert.deepEqual(other.w.first(), [0, 100, 100]);
  const gap = await playing({ seconds: 24 });
  await gives(gap.w, 7);
  pass(500);
  gap.w.leaves();
  gap.w.returns([]);
  assert.deepEqual(gap.w.first(), [0, 6]);
});

test('a run that had failed there before its worker went: the next one starts at once as well when that is back', async () => {
  const { w } = await playing({ seconds: 24, next: [] });
  w.exit(1);
  pass(5000);
  assert.deepEqual(w.first(), [0], 'nobody waits for a part');
  w.leaves();
  pass(1000);
  assert.equal(said(w.job, /: run from part /).length, 1);
  w.returns([]);
  pass(500);
  assert.deepEqual(w.first(), [0, 6]);
});

test('while its worker is gone no run is started, not even one that was to be made in another way', async () => {
  const { w } = await playing({ seconds: 24, hello: {}, ...ONE_HEADER });
  w.leaves();
  Object.assign((w.job as unknown as { film: object }).film, { nextWhy: 'faster' });
  void open(w.job, 6);
  pass(4000);
  assert.equal(said(w.job, /: run from part /).length, 1);
});

test('ten times in a row the worker no longer has the run: the film isn\'t given up', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  for (let i = 0; i < 10; i++) {
    w.leaves();
    pass(500);
    w.returns([]);
  }
  assert.deepEqual([w.first(), w.job.failed, fake.runs.length], [[0, ...Array(10).fill(6)], null, 0]);
});

/** Another program with the same key takes the worker's line, which nobody here had seen break, and doesn't have the run. */
const takenOver = (w: Shed, hello: Playing['hello']) => {
  w.returns(hello?.runs && []);
  pass(1000);
};
for (const [what, hello] of [['', { runs: [] }], [', an older one', {}]] as const) {
  test(`a worker that is there all the time and loses the run three times in a row${what}: the film moves`, async () => {
    const { w, fake } = await playing({ seconds: 24, hello });
    const { chain } = w.job as unknown as { chain: object[] };
    // (Another entry of that computer is no way out.)
    chain.splice(1, 0, { ...chain[0], entryId: 'its other card' });
    takenOver(w, hello);
    takenOver(w, hello);
    assert.deepEqual([w.first(), fake.begun], [[0, 6, 6], 0], 'once or twice can be a program that was started again');
    // A finished part ends the count.
    await gives(w, 6);
    takenOver(w, hello);
    takenOver(w, hello);
    assert.deepEqual([w.first(), w.job.entry.entryId], [[0, 6, 6, 7, 7], 'Garage']);
    takenOver(w, hello);
    await movedTo(fake, 7);
    assert.match(w.job.info!.hwFallback!, MOVED);
    assert.deepEqual([w.first().length, w.job.entry.entryId, said(w.job, /has lost 3 runs in a row/).length], [5, SOFTWARE_ENTRY, 1]);
    // Nor does the film begin there in its next quality or session: at none of that computer's devices.
    assert.notEqual(avoidedIn(FILM.input, `worker:${w.worker.id}:cpu`), null);
    assert.deepEqual([avoidedIn(FILM.input, `worker:${w.worker.id}0:cpu`), avoidedIn(FILM.input, 'local:cpu')], [null, null]);
  });
}

test('a worker that is there all the time and loses the run three times in a row: a film that can\'t move starts again when it is used up', async () => {
  const { w, fake, who } = await playing({ seconds: 24, ...ONE_HEADER });
  for (let i = 0; i < 3; i++) takenOver(w, { runs: [] });
  const request = open(w.job, 6);
  pass(10_000);
  await stillWaits(request, 'there is film in hand');
  left(who, 6, 0.9);
  pass(500);
  assert.equal(await answered(request), START_AGAIN);
  assert.deepEqual([w.first(), fake.begun], [[0, 6, 6], 0]);
});

test('a worker that is there all the time and loses the run three times in a row: a paused film that can\'t move holds no place there', async () => {
  const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
  for (let i = 0; i < 2; i++) takenOver(w, { runs: [] });
  assert.equal(jobLoad.view().entry('Garage'), 1);
  takenOver(w, { runs: [] });
  pass(500);
  assert.deepEqual([jobLoad.view().entry('Garage'), w.first(), fake.begun, w.job.failed], [0, [0, 6, 6], 0, null]);
});

test('a card that failed on a worker that is still there isn\'t started again', async () => {
  const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
  w.exit(1);
  pass(10_000);
  assert.equal(w.starts().length, 1);
  // Nor when its worker goes, and is back.
  w.leaves();
  pass(2000);
  w.returns();
  pass(8000);
  const request = open(w.job, 6);
  await stillWaits(request);
  pass(4000);
  assert.equal(await answered(request), START_AGAIN);
  assert.deepEqual([w.starts().length, fake.runs.length], [1, 0]);
});

test('its last part was made just before the drop: nothing is made any more, and the worker hears that the run is over', async () => {
  const { w, fake } = await playing({ seconds: 24, durationSec: 40 });
  await gives(w, 6, 9);
  const run = procOf(w.job);
  w.leaves();
  await w.put('list', listOf(Object.fromEntries(Array.from({ length: 10 }, (_, n) => [n, 4]))));
  pass(500);
  assert.deepEqual([run.exited, w.job.busy], [true, false]);
  pass(80_000);
  w.returns();
  pass(500);
  assert.deepEqual([answers(w), w.starts().length, fake.runs.length, w.job.failed], [['end'], 1, 0, null]);
  await ask(w.job, 9);
});

test('it came to parts that are finished already just before the drop: its run ends, and none begins while the worker is away', async () => {
  const { w, who } = await playing({ seconds: 24, ...ONE_HEADER });
  skip(who, 100);
  void open(w.job, 100);
  await gives(w, 100, 109);
  skip(who, 97);
  void open(w.job, 97);
  pass(500);
  await gives(w, 97, 99);
  assert.deepEqual(w.first(), [0, 100, 97]);
  const run = procOf(w.job);
  w.leaves();
  await w.put('list', listOf({ 97: 4, 98: 4, 99: 4 }));
  pass(500);
  assert.equal(run.exited, true);
  assert.equal(said(w.job, /it has come to a finished part/).length, 1);
  pass(10_000);
  assert.equal(said(w.job, /: run from part /).length, 3);
  // It goes on behind them.
  w.returns([run.jobId]);
  pass(500);
  assert.deepEqual([answers(w), w.first()], [['end'], [0, 100, 97, 110]]);
});

/* ------------------------------- what nobody does meanwhile ------------------------------- */

test('while its worker is away it isn\'t stuck, and has no gap', async () => {
  // Its converter has said something before, or not. When that is only said again, it is nothing new.
  for (const words of ['', 'Last message repeated 3 times\n']) {
    const stuck = await playing({ seconds: 80, ...ONE_HEADER });
    const run = procOf(stuck.w.job);
    if (words) stuck.w.say(words);
    void open(stuck.w.job, 20);
    pass(1000);
    stuck.w.leaves();
    pass(25_000);
    assert.equal(run.exited, false, 'somebody has waited for more than 20 s');
    stuck.w.returns();
    if (words) stuck.w.saysAgain(words, 'converter');
    void open(stuck.w.job, 20);
    // From here on it counts again, and the time before that as well.
    pass(18_500);
    assert.equal(run.exited, false);
    pass(1500);
    assert.deepEqual([said(stuck.w.job, /nothing new for 2\d s/).length, stuck.w.first()], [1, [0, 20]]);
  }

  // It had made nothing for long before that, but nobody waited.
  const idle = await playing({ seconds: 80, ...ONE_HEADER });
  pass(25_000);
  const quiet = procOf(idle.w.job);
  idle.w.leaves();
  void open(idle.w.job, 20);
  pass(4000);
  assert.equal(quiet.exited, false);

  const { w } = await playing({ seconds: 80, ...ONE_HEADER });
  w.leaves();
  await gives(w, 21);
  pass(25_500);
  assert.deepEqual([procOf(w.job).exited, said(w.job, /: run from part /).length], [false, 1]);
  w.returns();
  pass(500);
  assert.deepEqual(w.first(), [0]);
  pass(1000);
  assert.deepEqual(w.first(), [0, 20]);
});

test('a film that its worker converts too slowly gets the faster setting when the worker is back, not while it is away', async () => {
  const { w } = await playing({ seconds: 80, next: [] });
  const run = procOf(w.job);
  for (let n = 20; n < 28; n++) {
    pass(6000);
    await gives(w, n);
  }
  // (A real converter sends its list with each of them.)
  await w.put('list', listOf(Object.fromEntries(Array.from({ length: 28 }, (_, n) => [n, 4]))));
  w.leaves();
  pass(25_000);
  void open(w.job, 28);
  pass(1000);
  assert.deepEqual([run.exited, said(w.job, /faster setting/).length], [false, 0]);
  w.returns();
  pass(500);
  assert.deepEqual([w.first(), said(w.job, /faster setting from part 28 on/).length], [[0, 28], 1]);
});

test('while its worker is away a film makes no room, and asks for none', async () => {
  const { w } = await playing({ seconds: 80, ...ONE_HEADER });
  const who = player();
  const second = filmJob({ ...FMP4, film: who });
  Object.assign(second, { chain: [...(w.job as unknown as { chain: object[] }).chain] });
  second.start(0);
  await gives(w, 0, 19);
  await second.initSegment();
  await take(second, who, 0, 19);
  plays(who);
  const runs = [procOf(w.job), procOf(second)];
  const standing = () => runs.map((run) => run.toStandStill);
  pass(500);
  assert.deepEqual(standing(), [false, false]);
  w.leaves();
  // Its player has nothing any more, and waits.
  skip(who, 100);
  void open(second, 100);
  pass(4000);
  assert.deepEqual(standing(), [false, false]);
  w.returns(runs.map((run) => run.jobId));
  pass(500);
  assert.deepEqual([standing()[0], w.first()], [true, [0, 0, 100]]);
});

test('while its worker is away the film still says whether its run is to stand still, and the worker hears that when it is back', async () => {
  // More than 45 parts ahead only by those that arrive meanwhile.
  const far = await playing({ seconds: 80 });
  await gives(far.w, 20, 60);
  pass(500);
  assert.deepEqual(far.w.signals(), [], '41 parts');
  far.w.leaves();
  await gives(far.w, 61, 70);
  pass(1000);
  far.w.returns();
  assert.deepEqual([answers(far.w), far.w.starts().length], [['pause'], 1]);

  // It stood still, and its player comes near the end of what is made.
  const near = await playing({ seconds: 80 });
  await gives(near.w, 20, 70);
  pass(500);
  assert.deepEqual(near.w.signals(), ['SIGSTOP']);
  near.w.leaves();
  await take(near.w.job, near.who, 20, 55);
  pass(1000);
  near.w.returns();
  assert.deepEqual([answers(near.w), near.w.starts().length], [['keep'], 1]);
});

test('the part that was being made when its worker went isn\'t timed', async () => {
  const { w } = await playing({ seconds: 24 });
  const speed = (w.job as unknown as { film: { speed: InstanceType<typeof DelayMeter> } }).film.speed;
  for (let n = 6; n < 11; n++) {
    pass(2000);
    await gives(w, n);
    pass(0);
    await ask(w.job, n);
  }
  const before = speed.averageUpTo(16);
  assert.equal(before, 2);
  w.leaves();
  pass(4000);
  w.returns();
  pass(4000);
  await gives(w, 11);
  await ask(w.job, 11);
  assert.equal(speed.averageUpTo(16), before);
  pass(1000);
  await gives(w, 12);
  await ask(w.job, 12);
  assert.ok(speed.averageUpTo(16)! > before, 'the next one is');
});

/** After its worker's absence so many batches of parts arrive, with so much time before each. Then the converter makes the next ones. */
for (const [what, batches, together, everyMs, speedAfter] of [
  ['several at once', 3, 3, 500, 1.6],
  ['one after the other', 5, 1, 1200, 1.6],
  // Then it isn't that they were made long ago: it goes on like this.
  ['a line that is slower than the film', 2, 1, 5000, 16 / 11],
] as const) {
  test(`the parts that were made while the worker was gone aren't timed when they come in afterwards: ${what}`, async () => {
    const { w } = await playing({ seconds: 24 });
    const speed = (w.job as unknown as { film: { speed: InstanceType<typeof DelayMeter> } }).film.speed;
    let n = 6;
    const comes = async (ms: number, parts = 1) => {
      pass(ms);
      await gives(w, n, n + parts - 1);
      n += parts;
      await ask(w.job, n - 1);
    };
    for (let i = 0; i < 5; i++) await comes(2000);
    assert.equal(speed.averageUpTo(16), 2);
    w.leaves();
    pass(20_000);
    w.returns();
    // (The worker tries again a moment later.)
    pass(500);
    for (let i = 0; i < batches; i++) {
      // The first of them is on its way all the time.
      const upload = w.upload(n);
      const said = w.answer(upload);
      upload.write(by('worker', n).slice(0, 200));
      await until('the upload', () => procOf(w.job).arriving.length === 1);
      pass(everyMs);
      upload.end(by('worker', n).slice(200));
      assert.equal(await said, 200);
      if (together > 1) await gives(w, n + 1, n + together - 1);
      n += together;
      await ask(w.job, n - 1);
    }
    if (everyMs < 2000) {
      assert.equal(speed.averageUpTo(16), 2);
      // This one was begun before the last of those was here.
      await comes(1500);
      assert.equal(speed.averageUpTo(16), 2);
      await comes(4000);
    }
    assert.equal(speed.averageUpTo(16), speedAfter);
  });
}

test('a part that the worker\'s list calls short waits for the word that the run has ended there', async () => {
  const short = listOf({ 0: 4, 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 1.5 });
  const { w } = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(w, 6);
  await w.put('list', short);
  w.leaves();
  const request = open(w.job, 6);
  pass(4000);
  await stillWaits(request);
  // Its source had dropped out there.
  w.returns([]);
  await until('the next run', () => w.starts().length === 2);
  assert.deepEqual([w.first(), w.job.segmentExists(6)], [[0, 6], false]);
  await gives(w, 6, 6, 'next run');
  assert.match((await answered(request))!, /^part 6 by the next run /);

  // Nor does it count as in hand.
  const dry = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(dry.w, 6);
  await dry.w.put('list', short);
  left(dry.who, 6, 0.5);
  dry.w.leaves();
  const last = open(dry.w.job, 6);
  pass(4500);
  await stillWaits(last);
  pass(500);
  assert.equal(await answered(last), START_AGAIN);
});

test('a prepared film waits for its worker', async () => {
  const w = await workerJob('Prepared', { film: player() }, { runs: [] });
  still();
  (w.job as unknown as { chain: object[] }).chain.push(softwareTarget());
  const fake = fakeConverter();
  w.job.hold(2);
  w.job.start(0);
  w.leaves();
  pass(20_000);
  assert.deepEqual([from(fake), w.job.failed], [[], null]);
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['keep'], 1]);
});

const LADDER: HlsRendition[] = [720, 480].map((height, id) => ({ id, height, width: Math.round((height * 16) / 9), videoKbps: 4000 - id * 1500, bandwidth: 4_500_000 - id * 1_500_000, label: `${height}p` }));

test('Auto: a quality that its player leaves while the worker is away ends, and moves nowhere', async () => {
  still();
  const w = await workerJob('Both', {}, { runs: [] });
  const [entry] = (w.job as unknown as { chain: object[] }).chain;
  const who = player();
  const fake = fakeConverter();
  const m = createRenditionManager(`film-${process.pid}-left`, { ...FILM, film: who }, LADDER, 0, 0);
  cleanup.push(() => m.stop());
  // (The list is made with the job, and a worker without a report isn't on it.)
  const first = m.activeJob as unknown as typeof w.job;
  const { createJob } = m.o;
  Object.assign(m.o, { createJob: (...o: Parameters<typeof createJob>) => Object.assign(createJob(...o), { chain: [entry, softwareTarget()] }) });
  Object.assign(first, { chain: [entry, softwareTarget()] });
  await until('the run here', () => fake.runs.length === 1);
  // From part 100 on the worker converts it.
  skip(who, 100);
  void m.segment(0, 100).catch(() => {});
  await until('its run', () => w.starts().length === 1);
  await gives(w, 100, 105);
  for (let n = 100; n < 106; n++) {
    await m.segment(0, n);
    who.hand.sent(n * 4000, (n + 1) * 4000);
  }
  who.hand.position(400_000, true, 1, filmTiming.now());
  const run = procOf(first);
  w.leaves();
  pass(2000);
  void m.segment(1, 106).catch(() => {});
  assert.equal(run.exited, true);
  assert.equal(said(first, /the player has left this quality/).length > 0, true);
  pass(500);
  assert.equal(first.busy, false);
  w.returns([run.jobId]);
  assert.equal(answers(w)[0], 'end');
  pass(80_000);
  assert.equal(first.entry.entryId, 'Both');
});

test('an error in one film doesn\'t keep the others from moving when their worker goes', async () => {
  const { w } = await playing({ seconds: 24 });
  const who = player();
  const second = filmJob({ film: who });
  Object.assign(second, { chain: [...(w.job as unknown as { chain: object[] }).chain] });
  second.start(0);
  await gives(w, 0, 5);
  await take(second, who, 0, 5);
  plays(who);
  const fake = fakeConverter();
  const { hand } = w.job.opts.film!;
  hand.next = () => {
    throw new Error('this film is in trouble');
  };
  w.goodbye();
  await movedTo(fake, 6);
  assert.deepEqual([second.entry.entryId, second.failed], [SOFTWARE_ENTRY, null]);
  assert.equal(recentLogLines(5000).filter((l) => l.includes(w.job.id) && l.includes('this film is in trouble')).length, 1);
  assert.equal(w.job.entry.entryId, 'Garage');
});
