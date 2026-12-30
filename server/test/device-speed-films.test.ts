// What films show of a device's speed (services/deviceSpeed.ts) as they are converted: what is measured, when it counts, and that a film never suffers
// from it. The converters are stand-ins (film-stand-in.ts). What is made of it then: device-speed.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { DelayMeter } from '../src/services/keepUp.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { Job } from './film-jobs.ts';
import type { Computer } from './film-stand-in.ts';

const { db } = await import('../src/db.ts');
const { figureLimits, filmShows, filmSpeed, forgetFigures, shownByFilms } = await import('../src/services/deviceSpeed.ts');
const { atWorkOn, jobLoad, otherConversion, softwareTarget } = await import('../src/services/gpuSelect.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { disk } = await import('../src/services/readTest.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { chooseMachine, filmWork } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');
const { card, processor, takesPlace, thisServer } = await import('./computers.ts');
const { sleep, until } = await import('./film-fake.ts');
const { cleanup, filmJob } = await import('./film-jobs.ts');
const { BIG, Hand, QUICKEST, allLook, asksFor, atWork, filmOf, from, getsOn, helping, near, pass, plays, playsOn, settled, sharedDisk, short, sideBySide, standIns, time, viewer, watchOn, watched } = await import('./film-stand-in.ts');

const CPU = 'local:cpu';
const FASTER = { faster: true };

/** How fast this device does the film of this job by all that is known now; `o`: it is made in another way. */
const figureAt = (at: ResolvedTarget, { opts }: Job, o: Partial<TranscodeOptions> = {}) => filmSpeed(at, filmWork({ ...opts, ...o }, at));
const HERE = softwareTarget();
/** What has been measured since the last value was taken. */
const measured = (job: Job) => (job as unknown as { film: { shows: DelayMeter } }).film.shows.measured;
/** So many parts of 4 s that are measured show something: when it is less than the figure, and when it is more. */
const [LESS, MORE] = [figureLimits.filmS / 4, figureLimits.upFilmS / 4];
let titles = 0;
/** A film that hasn't been there before. (All others here are the same one.) */
const another = () => ({ input: path.resolve(`/films/another-${++titles}.mkv`) });

test('a film is faster than its device\'s figure: that counts once seven minutes of it are measured', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 2 })]);
  const film = atWork(runs, {});
  await sideBySide([film], MORE, 3);
  assert.deepEqual([measured(film.job).film, figureAt(HERE, film.job)], [416, 2], 'its first part isn\'t measured');
  await sideBySide([film], 1, 3);
  near(figureAt(HERE, film.job), 3, 'its figure');
  // Every seven minutes it shows something once more.
  await sideBySide([film], MORE, 4);
  near(figureAt(HERE, film.job), 3.5, 'the median of the two');
});

test('one odd film of an hour among normal ones: the figure is that of the normal ones', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 2.4 })]);
  sharedDisk();
  const plays = async (parts: number, speed: number) => {
    const film = atWork(runs, another());
    await sideBySide([film], parts, speed);
    film.job.stop();
    await sleep(5);
    return Number(figureAt(HERE, film.job).toFixed(2));
  };
  const minutes = (n: number) => (n * 60) / 4;
  assert.deepEqual([await plays(minutes(5), 2.2), await plays(minutes(20), 2.3)], [2.2, 2.25]);
  assert.deepEqual([await plays(minutes(60), 0.9), await plays(minutes(8), 2.3)], [2.2, 2.25]);
});

test('a film is slower than its device\'s figure: that counts from one minute on, when it is over', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 2 })]);
  const files = sharedDisk();
  for (const [parts, expected] of [[LESS, 2], [LESS + 1, 1.6]]) {
    const film = atWork(runs, {});
    await sideBySide([film], parts, 1.6);
    assert.equal(figureAt(HERE, film.job), 2);
    film.job.stop();
    near(figureAt(HERE, film.job), expected, `${parts} parts`);
  }
  assert.equal(files.asked, 0, 'it isn\'t so much slower that the disk could be why');
});

for (const [what, o] of [['two films of one kind', another], ['two qualities of one film', () => ({ film: filmOf(new Hand(20)), adaptive: true })]] as [string, () => Partial<TranscodeOptions>][]) {
  test(`${what} side by side: each gets half of the device, and both show what it can do`, async (t) => {
    const runs = standIns();
    thisServer(t, [processor({ fullHd: 2 })]);
    const same = o();
    const both = [same, what === 'two films of one kind' ? o() : same].map((it) => atWork(runs, it));
    await sideBySide(both, MORE + 1, 1.2);
    near(figureAt(HERE, both[0].job), 2.4, 'its figure');
  });
}

test('another conversion begins and ends beside a film: what was measured with one number at work is a value of its own, and the parts in which it changed are none', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 5 })]);
  sharedDisk();
  const film = atWork(runs, {});
  const now = () => [measured(film.job).film, Number(figureAt(HERE, film.job).toFixed(2))];
  await sideBySide([film], LESS + 1, 4);
  assert.deepEqual(now(), [60, 5]);
  // (A converted download.)
  const over = otherConversion(CPU, () => true, filmWork(film.job.opts, HERE));
  cleanup.push(over);
  await sideBySide([film], 1, 3);
  assert.deepEqual(now(), [0, 4]);
  await sideBySide([film], LESS, 1.8);
  assert.deepEqual(now(), [60, 4]);
  over();
  await sideBySide([film], 1, 2);
  assert.deepEqual(now(), [0, 3.8], '4 and 3.6');
  await sideBySide([film], LESS - 1, 1);
  film.job.stop();
  assert.equal(figureAt(HERE, film.job).toFixed(2), '3.80', 'less than a minute says nothing');
});

/** A channel is converted here, until this is called. */
function channel(): () => void {
  const job = filmJob({ mode: 'live', durationSec: null, input: 'http://tuner.example/1.ts' });
  job.start(0);
  return () => job.stop();
}
for (const [what, fullHd, expected] of [['slower than', 5, 5], ['faster than', 3, 4]] as const) {
  test(`a channel is converted beside a film, which is ${what} the figure: nobody knows how much of the device that takes, so the film ${expected === 5 ? 'changes nothing' : 'raises the figure, by its own speed alone'}`, async (t) => {
    const runs = standIns();
    thisServer(t, [processor({ fullHd })]);
    const files = sharedDisk();
    const film = atWork(runs, {});
    channel();
    assert.deepEqual(atWorkOn(CPU), { count: 2, live: true });
    await sideBySide([film], MORE + 1, 4);
    assert.equal(figureAt(HERE, film.job), expected);
    await sideBySide([film], LESS + 1, 2);
    film.job.stop();
    assert.deepEqual([figureAt(HERE, film.job), files.asked], [expected, 0], 'nor does it lower it later on');
  });
}

test('a channel begins or ends beside a film: what was measured before that is a value of its own, also when there are as many at work as before', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 5 })]);
  sharedDisk();
  const film = atWork(runs, {});
  const now = () => [measured(film.job).film, Number(figureAt(HERE, film.job).toFixed(2))];
  await sideBySide([film], LESS + 1, 4);
  assert.deepEqual(now(), [60, 5]);
  const ends = channel();
  await sideBySide([film], 1, 3.5);
  assert.deepEqual(now(), [0, 4]);
  await sideBySide([film], LESS, 3.5);
  assert.deepEqual(now(), [60, 4]);
  // A converted download begins just as the channel ends.
  ends();
  cleanup.push(otherConversion(CPU, () => true, filmWork(film.job.opts, HERE)));
  await sideBySide([film], 1, 2);
  assert.deepEqual(now(), [0, 4]);
  await sideBySide([film], LESS, 1.9);
  film.job.stop();
  assert.deepEqual(now(), [0, 3.9], '4 and twice 1.9');
});

for (const [what, fullHd] of [['too high', 3.4], ['too low', 1.5]] as const) {
  test(`Full HD beside 4K HDR for an evening, and both figures were ${what}: they are right afterwards`, async (t) => {
    const runs = standIns();
    conversionTest.pause = 'signals';
    thisServer(t, [processor({ fullHd })]);
    sharedDisk();
    const [hd, uhd] = [viewer(runs, {}), viewer(runs, { sourceWidth: 3840, sourceHeight: 2160, hdr: true, maxHeight: 1080 })];
    const figures = () => [hd, uhd].map(({ job }) => figureAt(HERE, job));
    const before = figures();
    // (4K HDR is more than this processor can do: its viewer waits again and again.)
    for (let sec = 0; sec < 2400; sec += 0.5) await watchOn([hd, uhd], (v, working) => (v === hd ? 2.4 : 0.8) / working);
    assert.ok(hd.run.sent.filter((s) => s === 'SIGSTOP').length > 1, 'the quick one was paused, and the other one alone then');
    assert.equal(runs.length, 2);
    for (const [i, right] of [2.4, 0.8].entries()) {
      assert.ok(Math.abs(before[i] / right - 1) > 0.25 && Math.abs(figures()[i] / right - 1) < 0.1, `${figures()[i]} for ${right}, it was ${before[i]}`);
    }
  });
}

// (The quicker ones are paused when they are far enough ahead of a player that asks a minute ahead.)
for (const [times, least] of [[2, 250], [3, 330], [5, 270]] as const) {
  test(`five films looked into for two minutes each, with an opening four times as fast, on a device of ${times}x: the figure stays`, async (t) => {
    const runs = standIns();
    conversionTest.pause = 'signals';
    thisServer(t, [processor({ fullHd: times })]);
    for (let i = 0; i < 5; i++) {
      const film = viewer(runs, another());
      for (let sec = 0; sec < 120; sec += 0.5) await watchOn([film], () => (film.next < 10 ? 4 * times : times));
      const { film: made, speed } = measured(film.job);
      assert.ok(made > least && speed > 1.05 * times, `${speed} over ${made} s`);
      film.job.stop();
      assert.equal(figureAt(HERE, film.job), times);
    }
  });
}

/** The database takes no figures, as when the disk is full. Everything else as ever. */
function noRoomForFigures() {
  db.exec("CREATE TRIGGER no_figures BEFORE INSERT ON settings WHEN NEW.key = 'deviceSpeeds' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  cleanup.push(() => db.exec('DROP TRIGGER no_figures'));
}
/** Nothing is left of this film: its converter is ended, its place is free, and its folder goes. */
async function isStopped(job: Job) {
  assert.equal(jobLoad.view().entry(job.entry.entryId), 0, 'its place');
  assert.equal((job as unknown as { killed: boolean }).killed, true);
  await until('its folder to be removed', () => !fs.existsSync(job.dir), 5000);
}

test('what a film shows can\'t be written: it plays on, that counts all the same, and when it is stopped nothing is left of it', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 2 })]);
  noRoomForFigures();
  const film = atWork(runs, {});
  await sideBySide([film], MORE + 1, 3);
  assert.deepEqual([film.job.failed, film.run.sent, runs.length], [null, [], 1]);
  near(figureAt(HERE, film.job), 3, 'its figure');
  // (The minute is over in which nothing is written: the next one is tried at once.)
  forgetFigures('');
  await sideBySide([film], LESS, 1.6);
  film.job.stop();
  assert.deepEqual(film.run.sent, ['SIGKILL']);
  near(figureAt(HERE, film.job), 1.6, 'its figure');
  await isStopped(film.job);
});

test('a film at another computer is stopped, and what is known of that one can\'t even be read: it is stopped all the same', async (t) => {
  standIns();
  const pc = await helping('PC', [processor({ fullHd: 3 })]);
  thisServer(t, [processor({ fullHd: 1 })]);
  const job = watched(new Hand(20), BIG);
  job.start(0);
  await madeThere(pc, job, 0, LESS + 1, 2.5, 'converter');
  const get = t.mock.method(db, 'get', () => {
    throw new Error('database disk image is malformed');
  });
  job.stop();
  assert.ok(get.mock.callCount() > 0);
  get.mock.restore();
  await isStopped(job);
  assert.equal(figureAt(job.entry, job), 3);
});

test('pauses, the start of each run, and time in which the server slept say nothing about the speed', async (t) => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  thisServer(t, [processor({ fullHd: 5 })]);
  sharedDisk();
  const film = atWork(runs, {});
  await sideBySide([film], 5, 4);
  pass(500);
  film.job.hold(0);
  allLook();
  pass(60_000);
  film.job.release();
  pass(500);
  film.run.part(film.job, film.next++);
  allLook();
  await sideBySide([film], 5, 4);
  time.jumped += 60_000;
  pass(20_000);
  film.run.part(film.job, film.next++);
  allLook();
  await sideBySide([film], 3, 4);
  asksFor(film.job, 300);
  await settled(film.job);
  Object.assign(film, { run: runs.at(-1)!, next: 300 });
  await sideBySide([film], 1, 0.2);
  await sideBySide([film], LESS - 13, 4);
  assert.deepEqual([film.run.from, measured(film.job).film], [300, 60]);
  film.job.stop();
  near(figureAt(HERE, film.job), 4, 'its figure');
});

for (const [what, mbps, speed, expected] of [
  ['a disk that is too slow for it', 0.8, 0.5, 5], ['a disk that is fast enough to play the film, and not for the converter', 5, 3, 5],
  ['a quick disk', 1000, 0.5, 0.5], ['a disk that is just quick enough', 6.5, 3, 3],
] as const) {
  // (The film has 1 MB for each second.)
  test(`far slower than the figure, and ${what}: ${expected === speed ? 'that counts' : 'nothing changes'}`, async (t) => {
    const runs = standIns();
    thisServer(t, [processor({ fullHd: 5 })]);
    const files = sharedDisk();
    files.mbps = mbps;
    const film = atWork(runs, {});
    await sideBySide([film], LESS + 1, speed);
    assert.equal(files.asked, 0);
    film.job.stop();
    await until('the disk\'s answer', () => files.asked === 1 && files.open === 0);
    await sleep(5);
    near(figureAt(HERE, film.job), expected, 'its figure');
  });
}

for (const [what, parts] of [['made to its last part', 60], ['stopped 40 s before its end', 50]] as const) {
  test(`far slower than the figure, and the film was ${what}: nothing is left that the disk could be asked for, so nobody knows whether that was why. Nothing changes`, async (t) => {
    const runs = standIns();
    thisServer(t, [processor({ fullHd: 5 })]);
    const files = sharedDisk();
    files.mbps = 5;
    // Its last four minutes.
    const film = atWork(runs, { startSec: 6960 });
    await sideBySide([film], parts, 3);
    if (parts === 60) film.run.end(0);
    await sleep(5);
    assert.equal(measured(film.job).film, (parts - 1) * 4);
    film.job.stop();
    await until('the disk\'s answer', () => files.asked === 1 && files.open === 0);
    await sleep(5);
    assert.deepEqual([files.at.length, figureAt(HERE, film.job)], [0, 5]);
  });
}

for (const leaves of [true, false]) {
  test(`a film is too slow in its last minutes, where nothing is left that its disk could be asked for, and ${leaves ? 'leaves the computer that has it' : 'is played to its end where it is'}: it shows nothing of the device`, async (t) => {
    const runs = standIns();
    const files = sharedDisk();
    files.mbps = 0.6;
    const pc = await helping('PC', [card({ fullHd: 12 })]);
    thisServer(t, [processor({ fullHd: leaves ? 2.5 : 0.2 })]);
    const job = runsShort({ startSec: leaves ? 7140 : 7128 });
    job.start(0);
    const there = job.entry;
    await getsOn(job, runs, [pc], 0, 0.6, { most: leaves ? 15 : 18 });
    assert.deepEqual([job.entry.workerId, files.asked > 0, files.at.length], [leaves ? null : pc.id, true, 0]);
    job.stop();
    await until('the disk\'s answer', () => files.open === 0);
    await sleep(5);
    assert.deepEqual(shownAt(there, job), []);
  });
}

for (const [what, mbps, expected] of [['too slow', 1.5, 7], ['fast enough', 1000, 0.9]] as const) {
  test(`slower than it plays, and the film has found out already that its disk is ${what}: that isn't asked again`, async (t) => {
    const runs = standIns();
    thisServer(t, [processor({ fullHd: 5 })]);
    const files = sharedDisk();
    files.mbps = mbps;
    const job = watched(short(), { ...BIG, ...QUICKEST, adaptive: true });
    job.start(0);
    await playsOn(job, runs, 0, 0.9, LESS + 1);
    assert.deepEqual([runs.length, files.asked, measured(job).film, figureAt(HERE, job)], [1, 1, 60, 7]);
    job.stop();
    await sleep(5);
    assert.equal(files.asked, 1);
    near(figureAt(HERE, job), expected, 'its figure');
  });
}

test('the film has found out that its disk is fast enough to play it, but it was made three times as fast since: the disk is asked for that', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 5 })]);
  const files = sharedDisk();
  files.mbps = 5;
  const hand = new Hand(5);
  const job = watched(hand, { ...BIG, ...QUICKEST, adaptive: true });
  job.start(0);
  const film = { job, run: runs[0], next: await playsOn(job, runs, 0, 0.9, 10) };
  assert.equal(files.asked, 1);
  hand.inHand = 20;
  // (It is measured anew when another conversion has come and gone.)
  const over = otherConversion(CPU, () => true, filmWork(job.opts, HERE));
  cleanup.push(over);
  await sideBySide([film], 1, 1);
  over();
  await sideBySide([film], LESS + 1, 3);
  assert.equal(measured(job).film, 60);
  job.stop();
  await until('the disk\'s answer', () => files.asked === 2 && files.open === 0);
  await sleep(5);
  assert.equal(figureAt(HERE, job), 7);
});

test('far slower than the figure, and the file can\'t be opened any more: nothing changes', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 5 })]);
  let asked = 0;
  disk.open = async () => {
    asked++;
    throw Object.assign(new Error('gone'), { code: 'ENOENT' });
  };
  const film = atWork(runs, {});
  await sideBySide([film], LESS + 1, 0.5);
  film.job.stop();
  await sleep(5);
  assert.deepEqual([asked, figureAt(HERE, film.job)], [1, 5]);
});

for (const [what, speed, expected] of [['slower than the figure', 1.5, 2], ['faster than the figure', 3, 3]] as const) {
  test(`a film from an address that is ${what}: ${expected === 2 ? 'the provider can be why, so nothing changes' : 'that counts'}`, async (t) => {
    const runs = standIns();
    thisServer(t, [processor({ fullHd: 2 })]);
    const film = atWork(runs, { input: 'http://127.0.0.1:9/film.mkv' });
    await sideBySide([film], MORE + 1, speed);
    near(figureAt(HERE, film.job), expected, 'its figure');
  });
}

/** A film at this computer: it makes so many parts at this speed, and its run says that it waits for this (an older worker's says nothing). */
async function madeThere(pc: Computer, job: Job, first: number, parts: number, speed: number, waitsFor?: 'network' | 'converter') {
  if (waitsFor) pc.says(job, waitsFor);
  for (let n = first; n < first + parts; n++) {
    pass(4000 / speed);
    await pc.part(job, n);
    allLook();
    await job.waitForSegment(n);
  }
  return first + parts;
}
for (const [what, waitsFor, speed, expected] of [
  ['whose converter is slower than its figure', 'converter', 1.5, 1.5], ['whose line is slow', 'network', 1.5, 2],
  ['of 1.0.62, which doesn\'t say why it is slow', undefined, 1.5, 2], ['of 1.0.62 that is faster than its figure', undefined, 3, 3],
] as const) {
  test(`a film at a worker ${what}: ${expected === 2 ? 'nothing changes' : 'that counts'}`, async (t) => {
    standIns();
    sharedDisk();
    const pc = await helping('PC', [processor({ fullHd: 2 })]);
    thisServer(t, [processor({ fullHd: 1 })]);
    const job = watched(new Hand(20), BIG);
    job.start(0);
    assert.equal(job.entry.workerId, pc.id);
    await madeThere(pc, job, 0, MORE + 1, speed, waitsFor);
    near(figureAt(job.entry, job), expected, 'its figure');
    assert.equal(figureAt(HERE, job), 1, 'and it says nothing about this server');
  });
}

test('other programs leave a film half of a computer\'s processor: alone it would be twice as fast', async (t) => {
  standIns();
  const pc = await helping('PC', [processor({ fullHd: 3 })]);
  thisServer(t, [processor({ fullHd: 1 })]);
  reg.onWorkerMessage(pc.id, { type: 'guest', guest: { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: 0.5, freeMemory: null } });
  const job = watched(new Hand(20), BIG);
  job.start(0);
  await madeThere(pc, job, 0, LESS + 1, 1.25, 'converter');
  job.stop();
  near(figureAt(job.entry, job), 2.5, 'its figure');
});

test('a film goes on at another machine: what it has shown is about the one that it leaves, and there it begins anew', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [processor({ fullHd: 5 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const hand = new Hand(20);
  const job = watched(hand, { ...BIG, ...QUICKEST });
  job.start(0);
  const there = job.entry;
  assert.equal(there.workerId, pc.id);
  const n = await madeThere(pc, job, 0, LESS + 5, 0.7, 'converter');
  assert.equal(figureAt(there, job), 7, 'the faster setting');
  // Now its player runs short.
  hand.inHand = 5;
  const at = await getsOn(job, runs, [pc], n, 0.7);
  await until('its figure there', () => figureAt(there, job) < 1);
  near(figureAt(there, job), 0.7, 'there');
  assert.deepEqual([job.entry.workerId, figureAt(HERE, job), measured(job).film], [null, 3.5, 0]);
  await settled(job);
  hand.inHand = 20;
  await getsOn(job, runs, [pc], at, 3, { most: LESS + 1 });
  assert.equal(measured(job).film, 60, 'without the first part here');
  job.stop();
  near(figureAt(HERE, job), 3, 'here');
  near(figureAt(there, job), 0.7, 'still, there');
});

/* ------------------------------ it leaves, for it was too slow there ------------------------------ */

/** A film whose player runs short from the start. Each is another one. */
const runsShort = (o: Partial<TranscodeOptions> = {}) => watched(short(), { ...BIG, ...another(), ...o });
/** What films have shown there of films like this one: how fast they were, or nothing. */
const shownAt = ({ physicalKey }: ResolvedTarget, job: Job, o: Partial<TranscodeOptions> = {}) => {
  const { size, preset } = filmWork({ ...job.opts, ...o }, HERE);
  return shownByFilms().filter(({ device, work }) => device === physicalKey && work.size === size && work.preset === preset).flatMap(({ values }) => values);
};
const isAway = async (job: Job, there: ResolvedTarget) => {
  assert.notEqual(job.entry.physicalKey, there.physicalKey, 'it has left');
  await settled(job);
  job.stop();
  await sleep(5);
};

test('a film leaves a computer half a minute after it began, for its card is too slow: that counts at once, so the next film begins elsewhere', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [card({ fullHd: 12 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const job = runsShort();
  job.start(0);
  const there = job.entry;
  assert.equal(there.workerId, pc.id);
  const parts = await getsOn(job, runs, [pc], 0, 0.6);
  assert.ok(parts * 4 < figureLimits.filmS, `${parts} parts`);
  await isAway(job, there);
  near(figureAt(there, job), 0.6, 'its figure there');
  assert.equal(figureAt(HERE, job), 2.5);
  assert.equal(runsShort().entry.workerId, null, 'the next film');
});

test('the same on a processor, where the film has gone over to the faster setting before: the next film, which asks for its own one, begins elsewhere too', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [processor({ fullHd: 5 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const job = runsShort();
  job.start(0);
  const there = job.entry;
  const n = await getsOn(job, runs, [pc], 0, 0.6);
  assert.deepEqual([job.entry, pc.sizes(job)], [there, [[0, 'veryfast', 0], [n, 'superfast', 0]]]);
  await getsOn(job, runs, [pc], n, 0.84);
  await isAway(job, there);
  assert.deepEqual([shownAt(there, job), shownAt(there, job, FASTER)], [[], [0.84]], 'one value, for the setting that it had when it left');
  near(figureAt(there, job), 0.84, 'its figure there');
  assert.equal(runsShort().entry.workerId, null, 'the next film');
});

test('two films at a card that is too slow for both: the one that leaves shows what the card could do for one alone', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [card({ fullHd: 12 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const job = runsShort();
  const there = job.entry;
  takesPlace(t, there);
  job.start(0);
  await getsOn(job, runs, [pc], 0, 0.6);
  await isAway(job, there);
  near(figureAt(there, job), 1.2, 'its figure there');
});

test('a film that was quick for some minutes leaves a computer that has become too slow for it: what counts is how it got on when it left', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [card({ fullHd: 12 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const hand = new Hand(20);
  const job = watched(hand, { ...BIG, ...another() });
  job.start(0);
  const there = job.entry;
  const n = await madeThere(pc, job, 0, 40, 4, 'converter');
  hand.inHand = 5;
  await getsOn(job, runs, [pc], n, 0.6, { most: 60 });
  await isAway(job, there);
  assert.ok(figureAt(there, job) < 1, `${figureAt(there, job)}`);
});

test('a film leaves a computer that is as slow as its figure says: that isn\'t raised by it', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [card({ fullHd: 12 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const job = runsShort();
  job.start(0);
  const there = job.entry;
  filmShows(there, filmWork(job.opts, there), 0.4, 'another film');
  await getsOn(job, runs, [pc], 0, 0.6);
  await isAway(job, there);
  assert.deepEqual(shownAt(there, job), [0.4]);
});

test('a film leaves a computer whose line has become too slow for it: that says nothing about the card there, nor does what it made before', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [card({ fullHd: 12 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const job = runsShort();
  job.start(0);
  const there = job.entry;
  const n = await getsOn(job, runs, [pc], 0, 3, { most: 8 });
  assert.ok(measured(job).film >= 16 && measured(job).film < figureLimits.filmS);
  await getsOn(job, runs, [pc], n, 0.6, { waitsFor: 'network' });
  await isAway(job, there);
  assert.deepEqual(shownAt(there, job), []);
  assert.equal(runsShort().entry.workerId, pc.id, 'the next film goes there');
});

test('a film is too slow at a computer, for its file is read too slowly: it stays there, and shows nothing', async (t) => {
  const runs = standIns();
  const files = sharedDisk();
  files.mbps = 0.6;
  const pc = await helping('PC', [card({ fullHd: 12 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const job = runsShort();
  job.start(0);
  await getsOn(job, runs, [pc], 0, 0.6, { most: LESS - 1 });
  const { entry } = job;
  assert.deepEqual([entry.workerId, files.asked], [pc.id, 1]);
  job.stop();
  await sleep(5);
  assert.deepEqual(shownAt(entry, job), []);
});

for (const [what, mbps, counts] of [['slow by now', 0.6, false], ['still quick', 1000, true]] as const) {
  test(`a film found out more than five minutes ago that its disk is fast enough, and leaves a machine that is too slow for it: the disk is asked once more. It is ${what}, so that ${counts ? 'counts' : 'says nothing about the machine'}`, async (t) => {
    const runs = standIns();
    const files = sharedDisk();
    const pc = await helping('PC', [card({ fullHd: 12 })]);
    thisServer(t, [processor({ fullHd: 9 })]);
    const job = runsShort({ ...QUICKEST });
    job.start(0);
    const next = await getsOn(job, runs, [pc], 0, 0.6);
    assert.deepEqual([job.entry.workerId, files.asked], [null, 1]);
    await settled(job);
    // It gets on here just well enough.
    const film = { job, run: runs.at(-1)!, next };
    await sideBySide([film], 80, 1);
    files.mbps = mbps;
    const other = await helping('Another PC', [card({ fullHd: 5 })]);
    await getsOn(job, runs, [pc, other], film.next, 0.6);
    assert.equal(job.entry.workerId, other.id);
    await until('the disk\'s answer', () => files.asked === 2 && files.open === 0);
    await isAway(job, HERE);
    assert.equal(shownAt(HERE, job).length, counts ? 1 : 0);
  });
}

test('a player runs short through no fault of the converter, or because that stands still for a while: the film stays, and shows nothing', async (t) => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  sharedDisk();
  const pc = await helping('PC', [card({ fullHd: 12 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const job = runsShort();
  job.start(0);
  const there = job.entry;
  let n = await getsOn(job, runs, [pc], 0, 1.3, { most: 6 });
  // By the clock on the wall the next ones are made at a third of the film's speed.
  for (; n < 13; n++) {
    pass(1500);
    job.hold(0);
    pass(9000);
    job.release();
    pass(1500);
    await pc.part(job, n);
    allLook();
    await job.waitForSegment(n);
  }
  const { film, speed } = measured(job);
  assert.deepEqual([job.entry.workerId, film], [pc.id, 48]);
  assert.ok(speed > 1.2, `${speed}`);
  job.stop();
  await sleep(5);
  assert.deepEqual(shownAt(there, job), []);
});

for (const beside of [true, false]) {
  test(`a film leaves this server for a faster computer${beside ? ', and a channel is converted beside it: how much that takes nobody knows, so it says nothing about this server' : ': that counts for this server'}`, async (t) => {
    const runs = standIns();
    sharedDisk();
    const pc = await helping('PC', [processor({ fullHd: 3 })]);
    thisServer(t, [processor({ fullHd: 9 })]);
    const job = runsShort({ ...QUICKEST });
    job.start(0);
    assert.equal(job.entry.workerId, null);
    if (beside) channel();
    await getsOn(job, runs, [pc], 0, 0.6);
    await isAway(job, HERE);
    assert.deepEqual(shownAt(HERE, job), beside ? [] : [0.6]);
  });
}

for (const [what, o, left] of [['in its own setting', QUICKEST, 0.6], ['with the faster setting, to which it had gone over', {}, 0.84]] as const) {
  test(`one bad half minute at this server, ${what}: films go to a computer that is far slower for a week, and then they begin here again`, async (t) => {
    const runs = standIns();
    sharedDisk();
    const pc = await helping('PC', [processor({ fullHd: 1.8 })]);
    thisServer(t, [processor({ fullHd: 9 })]);
    const job = runsShort(o);
    job.start(0);
    assert.equal(job.entry.workerId, null);
    // (Where nothing faster is left, the film leaves at once.)
    const n = left === 0.6 ? 0 : await playsOn(job, runs, 0, 0.6);
    await getsOn(job, runs, [pc], n, left);
    await isAway(job, HERE);
    assert.deepEqual(from(runs).map(([, preset]) => preset), left === 0.6 ? ['superfast'] : ['veryfast', 'superfast']);
    assert.deepEqual([shownAt(HERE, job, { preset: 'veryfast' }), shownAt(HERE, job, { preset: 'superfast' })], [[], [left]]);
    const before = time.jumped;
    t.after(() => (time.jumped = before));
    assert.deepEqual([0, 1, 6.9, 7.1, 7.1, 8, 30].map((days) => {
      time.jumped = before + days * 86_400_000;
      return chooseMachine(`day-${days}`, { ...job.opts, ...another() })!.chain[0].workerId ? 'PC' : 'here';
    }), ['PC', 'PC', 'PC', 'PC', 'here', 'here', 'here'], 'the first one after the week brings it out');
    assert.equal(figureAt(HERE, job).toFixed(1), left === 0.6 ? '12.6' : '9.0');
  });
}

for (const [where, expected] of [['here: that goes on with its own number, so it shows nothing any more', 2], ['at a worker, whose processor has nothing to do with it: that counts', 3]] as const) {
  test(`the setting for the threads changes while a film is converted ${where}`, async (t) => {
    const runs = standIns();
    sharedDisk();
    const pc = expected === 3 ? await helping('PC', [processor({ fullHd: 2 })]) : null;
    thisServer(t, [processor({ fullHd: pc ? 1 : 2 })]);
    const film = pc ? null : atWork(runs, {});
    const job = film?.job ?? watched(new Hand(20), BIG);
    if (pc) job.start(0);
    assert.equal(job.entry.workerId, pc?.id ?? null);
    updateSettings({ transcoding: { ...getSettings().transcoding, threads: 2 } });
    if (pc) await madeThere(pc, job, 0, MORE + 1, 3, 'converter');
    else await sideBySide([film!], MORE + 1, 3);
    job.stop();
    near(figureAt(job.entry, job), expected, 'its figure');
  });
}

test('a film goes on with the faster setting: that is another kind of film for its device', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 2 })]);
  sharedDisk();
  const hand = new Hand(20);
  const job = watched(hand, BIG);
  job.start(0);
  await plays(job, runs, 0, LESS + 4, 1.5);
  hand.inHand = 5;
  const n = await playsOn(job, runs, LESS + 5, 0.9);
  hand.inHand = 20;
  assert.deepEqual(from(runs).map(([, preset]) => preset), ['veryfast', 'superfast']);
  const slower = figureAt(HERE, job);
  assert.ok(slower > 1.2 && slower < 1.5, `${slower}`);
  assert.ok(Math.abs(figureAt(HERE, job, FASTER) - 2.8) < 0.01);
  await plays(job, runs, n, n + LESS, 2.2);
  job.stop();
  near(figureAt(HERE, job, FASTER), 2.2, 'with the faster setting');
  assert.equal(figureAt(HERE, job), slower);
});

test('a film whose picture is only copied shows nothing, whatever is converted beside it', async (t) => {
  const runs = standIns();
  thisServer(t, [processor({ fullHd: 5 })]);
  const [copied, film] = [atWork(runs, { videoCopy: true }), atWork(runs, {})];
  await sideBySide([copied, film], LESS + 1, 4);
  assert.deepEqual([copied, film].map(({ job }) => measured(job).film), [0, 60]);
  film.job.stop();
  near(figureAt(HERE, film.job), 4, 'the other one has the processor for itself');
});
